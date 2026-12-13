// The hub's event history (DECISIONS 82, the owner 2026-12-13: "yes"): one append-only, timestamped, typed log of what
// the hub sees and what the runners tell it, read by `GET /events` (api.mjs) for the owner and the reader role. Kept
// through the storage interface (DECISIONS 47–48; collection `events`, any adapter), bounded by age and by count.
//
// An event: { id (a rising whole number, from the storage's counter), at (ISO), type, project? (absent when it is
// machine-wide), data }. Types to start are EVENT_TYPES; any other well-formed type is kept and read back as it is.
// What goes in `data` is cleaned first (cleanData): never a token, a secret, a prompt or a transcript; text capped.
//
// Order: ids rise in the order this hub recorded them (its appends run one at a time). Hubs sharing one storage each
// take ids from the same counter, so one id can land a moment after a higher one from another hub; a follower that
// must not miss one asks again a little behind its last id (devteam/README.md, "The event history").
import { validProject } from './tokens.mjs'

export const EVENT_TYPES = [
  'session.start', 'session.end',
  'request.filed', 'request.claimed', 'request.ready', 'request.shipped', 'request.stopped', 'request.handedBack', 'request.refiled', 'request.withdrawn',
  'pr.opened', 'pr.held', 'pr.unheld', 'pr.merged', 'pr.closed',
  'runner.up', 'runner.down', 'runner.updated', 'runner.rolledBack', 'runner.watchdog',
  'notice', 'memory.alert',
]
const TYPE = /^[a-z][a-zA-Z0-9]{0,30}(\.[a-z][a-zA-Z0-9]{0,30}){0,3}$/
export const validType = (t) => typeof t === 'string' && t.length <= 64 && TYPE.test(t)
const ISO_SINCE = /^\d{4}-\d{2}-\d{2}(T\d{2}:\d{2}(:\d{2}(\.\d{1,3})?)?(Z|[+-]\d{2}:\d{2})?)?$/
const DAY = 24 * 3600_000
const READ_DEFAULT = 100, READ_MAX = 1000

class EventError extends Error { constructor(message) { super(message); this.code = 'invalid' } }
const fail = (m) => { throw new EventError(m) }

/** The bounds from the hub's settings: GOBLIN_EVENTS_DAYS (1 to 3650; 90) and GOBLIN_EVENTS_MAX (100 to 10 000 000; 20 000). */
export function eventSettingsFromEnv(env = process.env) {
  const whole = (name, lo, hi, dflt) => {
    const v = env[name]
    if (v === undefined || v === '') return dflt
    const n = /^\d{1,8}$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN
    if (!(n >= lo && n <= hi)) throw Object.assign(new Error(`${name}: a whole number from ${lo} to ${hi} (not ${JSON.stringify(v)}); fix it in the hub's .env.`), { code: 'settings' })
    return n
  }
  return { maxDays: whole('GOBLIN_EVENTS_DAYS', 1, 3650, 90), maxEvents: whole('GOBLIN_EVENTS_MAX', 100, 10_000_000, 20_000) }
}

// ── what an event may carry ──
const TEXT_MAX = 500, DATA_MAX = 4096, DEPTH_MAX = 3, LIST_MAX = 50, KEYS_MAX = 40
// keys never kept, whatever they hold; a key naming a token is kept only for counts (session.end's tokens)
const SECRET_KEY = /secret|passw|authoriz|cookie|prompt|transcript|api.?key|credential|private.?key/i
const counts = (v) => typeof v === 'number' || (v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'number'))
const HIDE = [
  [/\bgws?_[A-Za-z0-9_-]{8,}/g, '[hidden]'], // this hub's own tokens
  [/\bBearer\s+\S+/gi, 'Bearer [hidden]'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '[hidden]'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[hidden]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, '[hidden]'],
  [/\/\/[^\s/@]+@/g, '//[hidden]@'], // a user and password in an address
  [/\b(password|passwd|secret|token|api[_-]?key)(\s*[=:]\s*)\S+/gi, '$1$2[hidden]'],
]
const text = (s, max) => { let t = s; for (const [re, to] of HIDE) t = t.replace(re, to); return t.length > max ? `${t.slice(0, max - 1)}…` : t }

/** `data` as an event keeps it: plain JSON, secrets out, text capped, small. Anything else: {}. */
export function cleanData(data, { textMax = TEXT_MAX } = {}) {
  const walk = (x, depth) => {
    if (x === null || typeof x === 'boolean') return x
    if (typeof x === 'number') return Number.isFinite(x) ? x : undefined
    if (typeof x === 'string') return text(x, textMax)
    if (depth >= DEPTH_MAX) return undefined
    if (Array.isArray(x)) return x.slice(0, LIST_MAX).map((y) => walk(y, depth + 1)).filter((y) => y !== undefined)
    if (typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) {
      const out = {}
      for (const [k, v] of Object.entries(x).slice(0, KEYS_MAX)) {
        if (k.startsWith('$') || k.includes('.') || k.includes('\u0000') || k === '_id') continue
        if (SECRET_KEY.test(k) || (/token/i.test(k) && !counts(v))) continue
        const w = walk(v, depth + 1)
        if (w !== undefined) out[k] = w
      }
      return out
    }
    return undefined
  }
  if (!data || typeof data !== 'object' || Array.isArray(data)) return {}
  let out = walk(data, 0) ?? {}
  if (JSON.stringify(out).length > DATA_MAX) out = textMax > 100 ? cleanData(data, { textMax: 100 }) : { cut: true }
  return out
}

const shown = (d) => ({ id: d.n, at: d.at, type: d.type, ...(d.project ? { project: d.project } : {}), data: d.data })

/** The event history, in the hub's storage. */
export class EventLog {
  /** `storage`: an open storage, or a function giving one; `log`: where an event not kept is said (the hub's log). */
  constructor({ storage, now = () => new Date(), maxEvents = 20_000, maxDays = 90, pruneEvery = 50, log = (m) => process.stderr.write(`[goblinworks events] ${m}\n`) }) {
    this.open = typeof storage === 'function' ? storage : () => storage
    Object.assign(this, { now, maxEvents, maxDays, pruneEvery, log })
    this.chain = Promise.resolve()
  }

  async #events() { return (await this.open()).collection('events', { indexes: [[['n', 1]], [['type', 1], ['n', 1]], [['project', 1], ['n', 1]], [['at', 1]]] }) }

  /**
   * Keeps one event: `type`, `project` (null: machine-wide), `data` (cleaned). Returns it as read back, or null when it
   * was not kept — a bad type or project, or a storage that cannot take it, said in the log. Never throws: what the hub
   * was doing goes on.
   */
  record(type, { project = null, data = {} } = {}) {
    if (!validType(type)) { this.log(`an event not kept: its type ${JSON.stringify(type)} is not one (a.b, letters and digits)`); return Promise.resolve(null) }
    if (project !== null && !validProject(project)) { this.log(`an event not kept: its project ${JSON.stringify(project)} is not one`); return Promise.resolve(null) }
    const run = this.chain.then(() => this.#append(type, project, cleanData(data)))
    this.chain = run.catch(() => {})
    return run.catch((e) => { this.log(`a ${type} event was not kept: ${e.message}`); return null })
  }

  async #append(type, project, data) {
    const s = await this.open()
    const c = await this.#events()
    const n = await s.next('events')
    const doc = { id: `ev_${n}`, n, at: this.now().toISOString(), type, ...(project ? { project } : {}), data }
    await c.insert(doc)
    if (n % this.pruneEvery === 0) await this.#prune(c, n).catch((e) => this.log(`old events not let go: ${e.message}`))
    return shown(doc)
  }

  /** Lets go the events past the count kept and those older than the days kept (a few hundred at a time). */
  async #prune(c, n) {
    const cutoff = new Date(this.now().getTime() - this.maxDays * DAY).toISOString()
    for (const where of [{ n: { lte: n - this.maxEvents } }, { at: { lt: cutoff } }]) {
      if (where.n && where.n.lte < 1) continue
      for (let round = 0; round < 20; round++) {
        const old = await c.find({ where, sort: [['n', 1]], limit: 500 })
        for (const d of old) await c.remove(d.id, d.v)
        if (old.length < 500) break
      }
    }
  }

  /**
   * The events, oldest first: `since` an id (those after it) or an ISO time (at or after it); `type` one or a comma list;
   * `project` one; `projects` the caller's (a reader kept to some projects: machine-wide events are not theirs); `limit`
   * up to 1000 (100). With no since, the latest `limit`. Returns { events, last (the highest id given, or the since's), more }.
   * Throws invalid for a bad ask, and the storage's errors.
   */
  async read({ since, type, project, projects, limit } = {}) {
    const where = {}
    let after = null
    if (since !== undefined && since !== null && since !== '') {
      const s = String(since)
      if (/^\d{1,15}$/.test(s)) { after = Number(s); where.n = { gt: after } }
      else if (ISO_SINCE.test(s) && !Number.isNaN(Date.parse(s))) where.at = { gte: new Date(s).toISOString() }
      else fail('since: an event\'s id, or a time (ISO, e.g. 2026-12-13T10:00:00Z).')
    }
    if (type !== undefined && type !== null && type !== '') {
      const ts = String(type).split(',').map((x) => x.trim())
      if (ts.length > 20 || !ts.every(validType)) fail('type: an event\'s type (e.g. request.filed), or several with commas.')
      where.type = ts.length === 1 ? ts[0] : { in: ts }
    }
    if (project !== undefined && project !== null && project !== '') {
      if (!validProject(project)) fail('project: a project\'s name.')
      if (projects && !projects.includes('*') && !projects.includes(project)) return { events: [], last: after, more: false }
      where.project = project
    } else if (projects && !projects.includes('*')) where.project = { in: projects.filter(validProject) }
    let n = READ_DEFAULT
    if (limit !== undefined && limit !== null && limit !== '') {
      if (!/^\d{1,9}$/.test(String(limit)) || Number(limit) < 1) fail('limit: a whole number from 1.')
      n = Math.min(Number(limit), READ_MAX)
    }
    const c = await this.#events()
    const newest = since === undefined || since === null || since === ''
    let got = await c.find({ where, sort: [['n', newest ? -1 : 1]], limit: n + 1 })
    const more = got.length > n
    got = got.slice(0, n)
    if (newest) got.reverse()
    const events = got.map(shown)
    return { events, last: events.length ? events.at(-1).id : after, more }
  }
}

