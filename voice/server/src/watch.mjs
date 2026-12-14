// The project watcher (Bolin v0, DECISIONS 62; 2026-12-11): rules over local files and commands, no AI model. When a
// rule fires, the owner is told once through the hub's notices (spoken and shown, as /notify; the phone holds it in quiet
// mode); again only after it has cleared, or after `remindAfter` while it keeps firing; a "resolved" notice is shown,
// never spoken. Optional: off unless a config file exists (GOBLIN_WATCH_CONFIG, default
// ~/.config/goblinworks/watch.json). The rules for a project live there, outside any repo. See README.md "Watching".
import { readFileSync, writeFileSync, renameSync, mkdirSync, statSync, existsSync } from 'node:fs'
import { open, readFile, stat, readdir } from 'node:fs/promises'
import { execFile } from 'node:child_process'
import { homedir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { since } from './clock.mjs'

const KINDS = ['command', 'file-age', 'file-match', 'repeat', 'memory']
const NUMBERS = ['minutes', 'count', 'distinct', 'swapPercent', 'memPercent']
const OUT_MAX = 300          // the check's output in a message
const KEEP_MAX = 1000        // …and in GET /watch
const TAIL_BYTES = 512 * 1024

export function watchConfigPath(env = process.env, home = homedir()) {
  return env.GOBLIN_WATCH_CONFIG || join(env.XDG_CONFIG_HOME || join(home, '.config'), 'goblinworks', 'watch.json')
}

const tilde = p => typeof p === 'string' && p.startsWith('~/') ? join(homedir(), p.slice(2)) : p
const cut = (s, n) => { s = String(s ?? '').trim(); return s.length > n ? s.slice(0, n - 1) + '…' : s }
const regex = r => new RegExp(r, 'm')

/** One rule checked and filled with defaults; throws with what is wrong. */
function normalize(r) {
  if (!r || typeof r !== 'object') throw new Error('a rule is an object')
  if (typeof r.id !== 'string' || !/^[\w.-]{1,40}$/.test(r.id)) throw new Error('a rule needs an id (letters, digits, - _ .)')
  const c = r.check
  if (!c || !KINDS.includes(c.kind)) throw new Error(`${r.id}: check.kind is one of ${KINDS.join(', ')}`)
  if (c.kind === 'command' && !(Array.isArray(c.cmd) && c.cmd.length && c.cmd.every(x => typeof x === 'string'))) throw new Error(`${r.id}: check.cmd is a list of strings`)
  if (['file-age', 'file-match', 'repeat'].includes(c.kind) && typeof c.path !== 'string') throw new Error(`${r.id}: check.path is needed`)
  if (c.kind === 'repeat' && typeof c.regex !== 'string') throw new Error(`${r.id}: check.regex is needed`)
  const fire = r.fire ?? (c.kind === 'command' ? { exit: 'nonzero' } : null)
  if (!fire || typeof fire !== 'object') throw new Error(`${r.id}: fire (when it is bad) is needed`)
  if (r.clear != null && typeof r.clear !== 'object') throw new Error(`${r.id}: clear is an object`)
  for (const x of [c.regex, c.select, fire.match, fire.noMatch, r.clear?.match, r.clear?.noMatch]) if (x != null) {
    try { regex(x) } catch (e) { throw new Error(`${r.id}: ${e.message}`) }
  }
  return {
    id: r.id, title: cut(r.title || r.id, 120),
    every: Math.max(5, Number(r.every) || 60), remindAfter: Math.max(60, Number(r.remindAfter) || 7200),
    check: c, fire, clear: r.clear ?? null,
    speak: typeof r.speak === 'string' ? r.speak : null,
    message: typeof r.message === 'string' ? r.message : null,
  }
}

/** The config: a list of rules, or { rules: [...] }. Good rules are kept, the bad ones named in `errors`. */
export function parseConfig(text) {
  let doc
  try { doc = JSON.parse(text) } catch (e) { return { rules: [], errors: [`not JSON: ${e.message}`] } }
  const list = Array.isArray(doc) ? doc : doc && typeof doc === 'object' && Array.isArray(doc.rules) ? doc.rules : null
  if (!list) return { rules: [], errors: ['the config is a list of rules, or { "rules": [...] }'] }
  const rules = [], errors = []
  for (const r of list) {
    try {
      const n = normalize(r)
      if (rules.some(x => x.id === n.id)) throw new Error(`${n.id}: a second rule with this id`)
      rules.push(n)
    } catch (e) { errors.push(e.message) }
  }
  return { rules, errors }
}

/** The real machine: files, commands, /proc/meminfo. Tests pass their own. */
export const realIo = {
  readText: p => readFile(p, 'utf8'),
  async tail(p, lines) {
    const fh = await open(p, 'r')
    try {
      const { size } = await fh.stat()
      const len = Math.min(size, TAIL_BYTES)
      const buf = Buffer.alloc(len)
      await fh.read(buf, 0, len, size - len)
      const all = buf.toString('utf8').split('\n')
      if (len < size) all.shift()          // a line cut in half
      return all.filter(l => l !== '').slice(-lines)
    } finally { await fh.close() }
  },
  mtime: async p => (await stat(p)).mtimeMs,
  list: dir => readdir(dir),
  run: (cmd, { timeoutMs }) => new Promise((done, fail) => execFile(cmd[0], cmd.slice(1), { timeout: timeoutMs, maxBuffer: 256 * 1024, encoding: 'utf8' },
    (err, stdout, stderr) => {
      if (err && (err.code === 'ENOENT' || err.code === 'EACCES')) return fail(err)
      // too much output: the child was stopped, its exit is not known (review, 2026-12-11): an error, never an alert
      if (err && err.code === 'ERR_CHILD_PROCESS_STDIO_MAXBUFFER') return fail(new Error('more than 256 KB of output'))
      if (err && err.killed) return fail(new Error(`timed out after ${timeoutMs / 1000} s`))
      done({ code: err ? (typeof err.code === 'number' ? err.code : 1) : 0, stdout: stdout || stderr || '' })
    })),
  meminfo: () => readFile('/proc/meminfo', 'utf8'),
}

/** The files a path names: itself, or the matches of * and ? in its last part. */
async function expand(path, io) {
  path = tilde(path)
  const name = basename(path)
  if (!/[*?]/.test(name)) return [path]
  const re = new RegExp('^' + name.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$')
  const dir = dirname(path)
  return (await io.list(dir)).filter(n => re.test(n)).sort().map(n => join(dir, n))
}

function jsonPath(doc, path) {
  let v = doc
  for (const k of String(path).split('.').filter(Boolean)) { if (v == null) return undefined; v = v[k] }
  return v
}

/** What a check reads now: `output` (text), and numbers its conditions compare (exit, minutes, count, value …). */
export async function readCheck(c, io = realIo, now = Date.now()) {
  switch (c.kind) {
    case 'command': {
      const r = await io.run(c.cmd.map(tilde), { timeoutMs: Math.max(1, Number(c.timeout) || 20) * 1000 })
      return { exit: r.code, output: String(r.stdout ?? '').trim() }
    }
    case 'file-age': {
      const files = await expand(c.path, io)
      if (!files.length) throw new Error(`no file matches ${c.path}`)
      const newest = Math.max(...await Promise.all(files.map(f => io.mtime(f))))
      const minutes = (now - newest) / 60_000
      return { minutes, output: `${Math.floor(minutes)} min since ${c.path} last changed` }
    }
    case 'file-match': {
      const [file] = (await expand(c.path, io)).slice(-1)
      if (!file) throw new Error(`no file matches ${c.path}`)
      if (c.json != null) {
        const value = jsonPath(JSON.parse(await io.readText(file)), c.json)
        return { value, output: `${c.json} = ${JSON.stringify(value)}` }
      }
      let lines = await io.tail(file, Math.max(1, Number(c.lines) || 200))
      if (c.select) { const re = regex(c.select); lines = lines.filter(l => re.test(l)).slice(-1) }
      return { output: lines.join('\n') }
    }
    case 'repeat': {
      const [file] = (await expand(c.path, io)).slice(-1)
      if (!file) throw new Error(`no file matches ${c.path}`)
      const re = regex(c.regex)
      const counts = new Map()
      for (const l of await io.tail(file, Math.max(1, Number(c.lines) || 500))) {
        const m = l.match(re)
        if (!m) continue
        const sig = m.length > 1 ? m.slice(1).filter(x => x != null).join(' ') : m[0]
        counts.set(sig, (counts.get(sig) || 0) + 1)
      }
      let signature = null, count = 0
      for (const [s, n] of counts) if (n > count) { signature = s; count = n }
      return { count, distinct: counts.size, signature, output: signature == null ? 'no match' : `"${signature}" ${count} time(s); ${counts.size} different` }
    }
    case 'memory': {
      const kb = {}
      for (const l of String(await io.meminfo()).split('\n')) { const m = l.match(/^(\w+):\s+(\d+)/); if (m) kb[m[1]] = Number(m[2]) }
      const swapPercent = kb.SwapTotal ? Math.round((kb.SwapTotal - kb.SwapFree) / kb.SwapTotal * 100) : 0
      const memPercent = kb.MemTotal ? Math.round((kb.MemTotal - kb.MemAvailable) / kb.MemTotal * 100) : 0
      return { swapPercent, memPercent, output: `swap ${swapPercent}% used, memory ${memPercent}% used` }
    }
  }
  throw new Error(`unknown check ${c.kind}`)
}

/**
 * Whether a condition holds for a reading. mode "fire": any of its tests (numbers: at or above). mode "clear": all of
 * them (numbers: below). Tests: exit "nonzero", match / noMatch (regex over the output), minutes, count, distinct,
 * swapPercent, memPercent, equals / notEquals / above / below (the JSON value). `for` is not a test (see Watcher).
 */
export function holds(cond, r, mode = 'fire') {
  const tests = []
  for (const [k, v] of Object.entries(cond)) {
    if (k === 'for') continue
    if (k === 'exit') tests.push(r.exit != null && r.exit !== 0)
    else if (k === 'match') tests.push(regex(v).test(r.output ?? ''))
    else if (k === 'noMatch') tests.push(!regex(v).test(r.output ?? ''))
    else if (NUMBERS.includes(k)) tests.push(typeof r[k] === 'number' && (mode === 'clear' ? r[k] < v : r[k] >= v))
    else if (k === 'equals') tests.push(r.value === v)
    else if (k === 'notEquals') tests.push(r.value !== v)
    else if (k === 'above') tests.push(typeof r.value === 'number' && r.value > v)
    else if (k === 'below') tests.push(typeof r.value === 'number' && r.value < v)
  }
  if (!tests.length) return false
  return mode === 'clear' ? tests.every(Boolean) : tests.some(Boolean)
}

/** {output} {title} {minutes} {count} {signature} {value} … filled in; the output cut short. */
function fill(template, rule, r) {
  return template.replace(/\{(\w+)\}/g, (all, k) => {
    if (k === 'title') return rule.title
    if (k === 'output') return cut(r.output, OUT_MAX)
    const v = r[k]
    if (v === undefined) return all
    return cut(typeof v === 'number' ? String(Math.round(v * 10) / 10) : typeof v === 'string' ? v : JSON.stringify(v), OUT_MAX)
  })
}

const clock = t => new Date(t).toISOString().slice(11, 16) + ' UTC'

export class Watcher {
  /**
   * configFile: the rules. stateFile: what fired and cleared (kept over a restart). notify({speak, text, silent}): the
   * hub's notice. now: the clock. io: files and commands (realIo). Never throws out of tick().
   */
  constructor({ configFile, stateFile, notify, log = () => {}, now = Date.now, io = realIo }) {
    Object.assign(this, { configFile, stateFile, notify, log, now, io })
    this.rules = []; this.errors = []; this.configMtime = null; this.timer = null; this.busy = false
    this.state = {}
    try { this.state = JSON.parse(readFileSync(stateFile, 'utf8')).rules || {} } catch {}
    this.reload()
  }

  /** The config again when its file changed (a stat each tick). */
  reload() {
    let m
    try { m = statSync(this.configFile).mtimeMs } catch (e) { m = null }
    if (m === this.configMtime) return
    this.configMtime = m
    let text = ''
    try { text = readFileSync(this.configFile, 'utf8') } catch (e) { this.rules = []; this.errors = [`cannot read ${this.configFile}: ${e.message}`]; return }
    const { rules, errors } = parseConfig(text)
    this.rules = rules; this.errors = errors
    this.log(`watch: ${rules.length} rule(s) from ${this.configFile}${errors.length ? `; ${errors.length} skipped: ${errors.join('; ')}` : ''}`)
  }

  save() {
    try {
      mkdirSync(dirname(this.stateFile), { recursive: true })
      const tmp = `${this.stateFile}.${process.pid}.tmp`
      writeFileSync(tmp, JSON.stringify({ rules: this.state }, null, 1))
      renameSync(tmp, this.stateFile)
    } catch (e) { this.log(`watch: state not saved: ${e.message}`) }
  }

  tell(n) {
    try { this.notify(n) } catch (e) { this.log(`watch: notice failed: ${e.message}`) }
  }

  /** Every rule that is due, one after another. */
  async tick() {
    if (this.busy) return
    this.busy = true
    try {
      try { this.reload() } catch (e) { this.errors = [e.message] }
      let changed = false
      for (const rule of this.rules) {
        const s = this.state[rule.id] ??= { state: 'ok' }
        if (s.lastCheck && since(this.now(), s.lastCheck) < rule.every * 1000) continue
        if (await this.checkRule(rule, s)) changed = true
      }
      if (changed) this.save()
    } catch (e) { this.log(`watch: ${e.message}`) }
    finally { this.busy = false }
  }

  /** One rule read and its state moved on; whether anything worth saving changed. */
  async checkRule(rule, s) {
    const now = this.now()
    s.lastCheck = now
    let r
    try { r = await readCheck(rule.check, this.io, now) }
    catch (e) {
      const was = s.state
      s.lastOutput = cut(e.message, KEEP_MAX)
      // an error is not an alert (a typo would page him); shown at GET /watch, said in the log once
      if (was !== 'error' && was !== 'firing') { s.state = 'error'; s.since = now; this.log(`watch: ${rule.id}: ${e.message}`); return true }
      return false
    }
    s.lastOutput = cut(r.output, KEEP_MAX)
    const bad = holds(rule.fire, r, 'fire')
    if (s.state === 'firing') {
      const cleared = rule.clear ? holds(rule.clear, r, 'clear') : !bad
      if (cleared) {
        Object.assign(s, { state: 'ok', since: now, badSince: null })
        this.tell({ text: `Resolved: ${rule.title}`, silent: true })
        this.log(`watch: ${rule.id} cleared`)
        return true
      }
      if (since(now, s.alertedAt) >= rule.remindAfter * 1000) {
        s.alertedAt = now
        this.tell({ speak: `Still: ${rule.title}`, text: `Still (since ${clock(s.since)}): ${this.text(rule, r)}` })
        return true
      }
      return false
    }
    if (!bad) {
      const changed = s.state !== 'ok'
      if (changed) Object.assign(s, { state: 'ok', since: now, badSince: null })
      return changed
    }
    if (!s.badSince || s.state === 'ok' || s.state === 'error') s.badSince = now
    const forMs = (Number(rule.fire.for) || 0) * 1000
    if (since(now, s.badSince) < forMs) {
      const changed = s.state !== 'pending'
      if (changed) { s.state = 'pending'; s.since = now }
      return changed
    }
    Object.assign(s, { state: 'firing', since: now, alertedAt: now })
    this.tell({ speak: cut(fill(rule.speak || rule.title, rule, r), 120), text: this.text(rule, r) })
    this.log(`watch: ${rule.id} fired: ${cut(r.output, 120)}`)
    return true
  }

  text(rule, r) { return fill(rule.message || '{title}: {output}', rule, r) }

  /** GET /watch: each rule's state, last check and last output. */
  status() {
    return {
      enabled: true, config: this.configFile, errors: this.errors,
      rules: this.rules.map(r => {
        const s = this.state[r.id] || {}
        return { id: r.id, title: r.title, state: s.state || 'ok', since: s.since ?? null, lastCheck: s.lastCheck ?? null,
          lastOutput: s.lastOutput ?? null, every: r.every }
      }),
    }
  }

  start(tickMs = 5000) {
    if (this.timer) return
    this.tick()
    this.timer = setInterval(() => this.tick(), tickMs)
    this.timer.unref?.()
  }
  stop() { clearInterval(this.timer); this.timer = null }
}

/** The hub's watcher, or null when there is no config (one line said either way). */
export function startWatch({ env = process.env, stateDir, notify, log = () => {} }) {
  const configFile = watchConfigPath(env)
  if (!existsSync(configFile)) { log(`watch: off (no ${configFile})`); return null }
  const w = new Watcher({ configFile, stateFile: join(stateDir, 'watch-state.json'), notify, log })
  return w
}
