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
  'request.filed', 'request.claimed', 'request.ready', 'request.shipping', 'request.shipped', 'request.stopped', 'request.handedBack', 'request.refiled', 'request.withdrawn',
  'pr.opened', 'pr.held', 'pr.unheld', 'pr.merged', 'pr.closed',
  'runner.up', 'runner.down', 'runner.updated', 'runner.rolledBack', 'runner.watchdog',
  'notice', 'memory.alert',
]
const TYPE = /^[a-z][a-zA-Z0-9]{0,30}(\.[a-z][a-zA-Z0-9]{0,30}){0,3}$/
export const validType = (t) => typeof t === 'string' && t.length <= 64 && TYPE.test(t)
// a time with its zone (event review 1: a zone-less time is read in the hub's own zone, and 2026-02-30 as March 2nd)
const ISO_SINCE = /^(\d{4})-(\d{2})-(\d{2})T(\d{2}):(\d{2})(?::(\d{2})(?:\.\d{1,3})?)?(?:Z|([+-])(\d{2}):(\d{2}))$/
/** The ISO time `s` names, or null: a real day, hour 0–23, minutes and seconds 0–59, a zone (Z or ±hh:mm, up to 14 hours). */
export function sinceTime(s) {
  const m = ISO_SINCE.exec(s)
  if (!m) return null
  const [Y, MO, D, H, MI, S = 0, , ZH = 0, ZM = 0] = m.slice(1).map((x) => (x === undefined ? undefined : Number(x)))
  if (MO < 1 || MO > 12 || D < 1 || H > 23 || MI > 59 || S > 59 || ZH > 14 || ZM > 59) return null
  if (new Date(Date.UTC(Y, MO - 1, D)).getUTCDate() !== D) return null // 2026-02-30
  const t = Date.parse(s)
  return Number.isNaN(t) ? null : new Date(t).toISOString()
}
const DAY = 24 * 3600_000
const READ_DEFAULT = 100, READ_MAX = 1000
// the files storage reads every event in when first asked, and a prune rewrites the file (event review 2, measured on
// BenchGoblin: 200 000 events took 820 ms to load and held the event loop 193 ms a prune; 50 000 about a quarter of that)
export const FILES_EVENTS_MAX = 50_000

class EventError extends Error { constructor(message) { super(message); this.code = 'invalid' } }
const fail = (m) => { throw new EventError(m) }

/**
 * The bounds from the hub's settings: GOBLIN_EVENTS_DAYS (1 to 3650; 90) and GOBLIN_EVENTS_MAX (100 to 10 000 000 on
 * MongoDB, to FILES_EVENTS_MAX on the files storage; 20 000). The storage is told as storageFromEnv tells it.
 */
export function eventSettingsFromEnv(env = process.env) {
  const whole = (name, lo, hi, dflt) => {
    const v = env[name]
    if (v === undefined || v === '') return dflt
    const n = /^\d{1,8}$/.test(String(v).trim()) ? Number(String(v).trim()) : NaN
    if (!(n >= lo && n <= hi)) throw Object.assign(new Error(`${name}: a whole number from ${lo} to ${hi} (not ${JSON.stringify(v)}); fix it in the hub's .env.`), { code: 'settings' })
    return n
  }
  const files = (env.GOBLIN_STORE || (env.GOBLIN_MONGO_URI ? 'mongo' : 'files')) === 'files'
  if (files) {
    const v = String(env.GOBLIN_EVENTS_MAX ?? '').trim()
    if (/^\d{1,8}$/.test(v) && Number(v) > FILES_EVENTS_MAX) throw Object.assign(new Error(`GOBLIN_EVENTS_MAX: up to ${FILES_EVENTS_MAX} on the files storage (not ${v}): every event is read into memory when the hub starts, and each prune rewrites the file. More needs MongoDB (GOBLIN_MONGO_URI); fix it in the hub's .env.`), { code: 'settings' })
  }
  return { maxDays: whole('GOBLIN_EVENTS_DAYS', 1, 3650, 90), maxEvents: whole('GOBLIN_EVENTS_MAX', 100, 10_000_000, 20_000) }
}

// ── what an event may carry ──
const TEXT_MAX = 500, DATA_MAX = 4096, DEPTH_MAX = 3, LIST_MAX = 50, KEYS_MAX = 40
// keys never kept, whatever they hold; a key naming a token is kept only for counts (session.end's tokens)
const SECRET_KEY = /secret|passw|authoriz|cookie|prompt|transcript|api.?key|credential|private.?key|^(?:pw|pwd|auth)$/i
// keys a plain object takes as its own machinery: never kept, and said (event review 1)
const PROTO_KEY = new Set(['__proto__', 'constructor', 'prototype'])
const counts = (v) => typeof v === 'number' || (v && typeof v === 'object' && !Array.isArray(v) && Object.values(v).every((x) => typeof x === 'number'))
const HIDE = [
  [/\bgws?_[A-Za-z0-9_-]{8,}/g, '[hidden]'], // this hub's own tokens
  [/\bBearer\s+\S+/gi, 'Bearer [hidden]'],
  [/\bsk-[A-Za-z0-9_-]{16,}/g, '[hidden]'],
  [/\b(?:gh[pousr]_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,})/g, '[hidden]'],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, '[hidden]'],
  [/\/\/[^\s/@]+@/g, '//[hidden]@'], // a user and password in an address
  [/\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/g, '[hidden]'], // AWS access keys
  [/\beyJ[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}\.[A-Za-z0-9_-]{5,}/g, '[hidden]'], // a JWT: three base64url parts, a JSON header
  [/\b(password|passwd|pwd|pw|secret|token|api[_-]?key|auth|authorization|credentials?)(\s*[=:]\s*)\S+/gi, '$1$2[hidden]'],
]
const text = (s, max) => { let t = s; for (const [re, to] of HIDE) t = t.replace(re, to); return t.length > max ? `${t.slice(0, max - 1)}…` : t }

/**
 * `data` as an event keeps it: plain JSON, secrets out, text capped, small. Anything else: {}. `said(words)` hears of a
 * key left out that is an object's machinery (`__proto__`, `constructor`, `prototype`).
 */
export function cleanData(data, { textMax = TEXT_MAX, said = () => {} } = {}) {
  const walk = (x, depth) => {
    if (x === null || typeof x === 'boolean') return x
    if (typeof x === 'number') return Number.isFinite(x) ? x : undefined
    if (typeof x === 'string') return text(x, textMax)
    if (depth >= DEPTH_MAX) return undefined
    if (Array.isArray(x)) return x.slice(0, LIST_MAX).map((y) => walk(y, depth + 1)).filter((y) => y !== undefined)
    if (typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) {
      const out = {}
      for (const [k, v] of Object.entries(x).slice(0, KEYS_MAX)) {
        if (PROTO_KEY.has(k)) { said(`its data had a ${JSON.stringify(k)} key, left out`); continue }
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
  /**
   * `maxWaiting`: events waiting their turn at most (a storage that does not answer must not grow the hub without end):
   * past it, an event is said in the log and let go.
   */
  /**
   * `tell({ speak, text })`: what the owner sees (the voice hub's notice) — once, when the history's own file has a line
   * that cannot be read and nothing is recorded or read until a person fixes it (event review 2). A write that failed
   * (a full disk, permissions) is not that: it is said in the log and counted in `lost`, as a drop is (event review 3).
   */
  constructor({ storage, now = () => new Date(), maxEvents = 20_000, maxDays = 90, pruneEvery = 50, maxWaiting = 1000, log = (m) => process.stderr.write(`[goblinworks events] ${m}\n`), tell = null }) {
    this.open = typeof storage === 'function' ? storage : () => storage
    Object.assign(this, { now, maxEvents, maxDays, pruneEvery, maxWaiting, log, tell })
    this.chain = Promise.resolve()
    this.waiting = 0
    this.dropped = 0 // events let go in this stall
    this.lost = 0 // events let go in this hub's life: dropped in a stall, or a write that failed
    this.toldBroken = false
    this.pruning = null
  }

  async #events() { return (await this.open()).collection('events', { appendOnly: true, indexes: [[['n', 1]], [['type', 1], ['n', 1]], [['project', 1], ['n', 1]], [['at', 1]]] }) }

  /**
   * Keeps one event: `type`, `project` (null: machine-wide), `data` (cleaned). Returns it as read back, or null when it
   * was not kept — a bad type or project, or a storage that cannot take it, said in the log. Never throws: what the hub
   * was doing goes on.
   */
  record(type, { project = null, data = {} } = {}) {
    if (!validType(type)) { this.log(`an event not kept: its type ${JSON.stringify(type)} is not one (a.b, letters and digits)`); return Promise.resolve(null) }
    if (project !== null && !validProject(project)) { this.log(`an event not kept: its project ${JSON.stringify(project)} is not one`); return Promise.resolve(null) }
    if (this.waiting >= this.maxWaiting) { // said once for the stall, and its count when it is over (event review 2)
      this.lost++
      if (this.dropped++ === 0) this.log(`the storage is not keeping up: ${this.waiting} events are waiting for it, and more are let go until it does (a ${type} event first)`)
      return Promise.resolve(null)
    }
    const clean = cleanData(data, { said: (m) => this.log(`a ${type} event: ${m}`) })
    this.waiting++
    const run = this.chain.then(() => this.#append(type, project, clean))
    this.chain = run.catch(() => {}).finally(() => {
      this.waiting--
      // over only once the waiting is down to about half, so a storage that is slow, not stopped, is not said on and
      // off with every event let through (event review 3)
      if (this.dropped && this.waiting <= this.maxWaiting / 2) { this.log(`the storage is answering again: ${this.dropped} event${this.dropped === 1 ? ' was' : 's were'} let go while it stalled`); this.dropped = 0 }
    })
    return run.catch((e) => { this.lost++; this.log(`a ${type} event was not kept (${this.lost} let go since the hub started): ${e.message}`); this.#broken(e); return null })
  }

  /** A storage error saying its file has a line that cannot be read (the files adapter's `unreadable`): told to the owner once in this hub's life. */
  #broken(e) {
    if (e?.code !== 'broken' || !e.unreadable || !e.file || this.toldBroken || !this.tell) return
    this.toldBroken = true
    try {
      this.tell({
        speak: 'The hub\'s event history cannot use its file, so events are not being kept. The notice says why.',
        text: `${e.message} While it lasts, GET /events answers 503 and every event is let go (each said in the hub's log). How to fix it: devteam/README.md, "The event history", "A broken events file".`,
      })
    } catch (x) { this.log(`the owner could not be told the history is broken: ${x.message}`) }
  }

  /** When every event asked for is kept or let go, and any prune running is done (tests; a reader that must see them). */
  async settled() { await this.chain; await this.pruning }

  async #append(type, project, data) {
    const s = await this.open()
    const c = await this.#events()
    const n = await s.next('events')
    const doc = { id: `ev_${n}`, n, at: this.now().toISOString(), type, ...(project ? { project } : {}), data }
    await c.insert(doc)
    if (n % this.pruneEvery === 0) this.prune() // beside the appends, never inside one (event review 1)
    return shown(doc)
  }

  /**
   * Lets go the events past the count kept, and those older than the days kept counted back from the newest event (so a
   * clock that jumps ahead lets nothing go): one removeMany each. One prune at a time; a second ask while one runs gets
   * it. Never throws: a prune that fails is said in the log. Gives { bySize, byAge }.
   */
  prune() {
    if (this.pruning) return this.pruning
    const run = (async () => {
      const c = await this.#events()
      const [newest] = await c.find({ sort: [['n', -1]], limit: 1 })
      if (!newest) return { bySize: 0, byAge: 0 }
      const bySize = newest.n - this.maxEvents >= 1 ? await c.removeMany({ n: { lte: newest.n - this.maxEvents } }) : 0
      const from = Math.min(this.now().getTime(), Date.parse(newest.at) || Infinity)
      const byAge = Number.isFinite(from) ? await c.removeMany({ at: { lt: new Date(from - this.maxDays * DAY).toISOString() } }) : 0
      return { bySize, byAge }
    })().catch((e) => { this.log(`old events not let go: ${e.message}`); return { bySize: 0, byAge: 0 } }).finally(() => { this.pruning = null })
    this.pruning = run
    return run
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
      else if (sinceTime(s)) where.at = { gte: sinceTime(s) }
      else fail('since: an event\'s id, or a time in ISO with its zone (e.g. 2026-12-13T10:00:00Z or 2026-12-13T12:00:00+02:00).')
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
    // what this hub was asked to record before this read, if the storage takes it soon (never held up long)
    await Promise.race([this.chain, new Promise((r) => setTimeout(r, 200).unref())])
    const newest = since === undefined || since === null || since === ''
    let got
    try { got = await (await this.#events()).find({ where, sort: [['n', newest ? -1 : 1]], limit: n + 1 }) } catch (e) { this.#broken(e); throw e }
    const more = got.length > n
    got = got.slice(0, n)
    if (newest) got.reverse()
    const events = got.map(shown)
    return { events, last: events.length ? events.at(-1).id : after, more }
  }
}

