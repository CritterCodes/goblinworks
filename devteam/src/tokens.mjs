// Who may use the hub's request API (job 2c; DECISIONS 40, the owner 2026-12-10: his teammates and the automation file
// requests too, each with a token he issues and can withdraw). Three kinds of caller besides the owner, whose token is the
// hub's own:
// - filer: a teammate or a program (the night shift, a failing check) — files requests, reads them, withdraws its own;
// - runner: one machine's runner — claims, reports and tidies; its machine name is in its token, so it claims only as itself;
// - session: one build session — reports on its own request only, and only while the claim that made it lasts. Not
//   stored: made from the hub's secret when the runner claims, naming the claim's count and the runner's token, so it
//   ends when the request is filed again, withdrawn or shipped, or that runner's token is withdrawn.
// The book keeps only a hash of each token (the token is shown once, when issued); a withdrawn token stays listed, refused.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { statSync, mkdirSync, readFileSync, writeFileSync, chmodSync, openSync, closeSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { readState, writeState } from '../../harness/src/state.mjs'

export const ROLES = ['filer', 'runner']
const NAME = /^[A-Za-z0-9][\w .-]{0,47}$/
const MACHINE = /^[A-Za-z0-9][\w.-]{0,63}$/
const PROJECT = /^[a-z0-9][a-z0-9-]{0,47}$/
const sha = (s) => createHash('sha256').update(s).digest()
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b)

export class TokenError extends Error { constructor(message) { super(message); this.code = 'invalid' } }
const fail = (m) => { throw new TokenError(m) }

export const validProject = (p) => typeof p === 'string' && PROJECT.test(p)

/** The issued tokens, in `file` (made private). Read again whenever the file changes, so an issue or a withdrawal by the
 *  command line takes effect in a running hub. */
export class TokenBook {
  constructor({ file, now = () => new Date() }) {
    this.file = file
    this.now = now
    this.seen = null
    this.tokens = []
  }

  #load() {
    let stamp = null
    try { const s = statSync(this.file); stamp = `${s.mtimeMs}:${s.size}:${s.ino}` } catch { /* none yet */ }
    if (stamp === this.seen) return
    const read = readState(this.file)
    if (read.state === 'broken') throw Object.assign(new Error(`${this.file} is broken (${read.why}): no token is accepted until a person fixes it`), { code: 'broken' })
    const v = read.state === 'ok' ? read.value : { version: 1, tokens: [] }
    if (!v || v.version !== 1 || !Array.isArray(v.tokens)) throw Object.assign(new Error(`${this.file} is not a token book this version reads`), { code: 'broken' })
    this.tokens = v.tokens
    this.seen = stamp
  }

  // the command line's changes, one at a time: two at once would each rewrite the file from what it read
  #change(fn) {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    const lock = `${this.file}.lock`
    for (let i = 0; ; i++) {
      try { const fd = openSync(lock, 'wx', 0o600); try { writeFileSync(fd, String(process.pid)) } finally { closeSync(fd) } break } catch (e) {
        if (e.code !== 'EEXIST') throw e
        // a lock whose holder has died is taken away; a live holder keeps it however long it takes (two commands that
        // find the same dead lock at once can both go ahead — the command line, rare; the hub only reads)
        let pid = null; try { pid = Number.parseInt(readFileSync(lock, 'utf8'), 10) || null } catch { continue }
        let alive = false; if (pid) try { process.kill(pid, 0); alive = true } catch (x) { alive = x.code === 'EPERM' }
        if (pid && !alive) { rmSync(lock, { force: true }); continue }
        let age = 0; try { age = Date.now() - statSync(lock).mtimeMs } catch { continue } // gone meanwhile: try again
        if (!pid && age > 10_000) { rmSync(lock, { force: true }); continue } // empty: a kill mid-write
        if (i > 200) throw new Error(`${lock} is held; another change is under way (remove it if none is)`)
        Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 25)
      }
    }
    try { this.seen = null; this.#load(); return fn() } finally { rmSync(lock, { force: true }) }
  }

  #save() {
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    try { statSync(this.file) } catch { writeFileSync(this.file, '', { mode: 0o600 }) } // private before it holds anything
    writeState(this.file, { version: 1, tokens: this.tokens }, 2)
    chmodSync(this.file, 0o600)
    this.seen = null
  }

  /** Issues a token; returns it (shown once) and its entry. `projects`: the project names it may act on, or ['*']. */
  issue(o) { return this.#change(() => this.#issue(o)) }
  #issue({ name, role, machine = null, projects = ['*'] }) {
    if (typeof name !== 'string' || !NAME.test(name)) fail('A name: up to 48 letters, digits, spaces, dots, dashes or underscores.')
    if (!ROLES.includes(role)) fail(`A role: ${ROLES.join(' or ')}.`)
    if (role === 'runner' && (typeof machine !== 'string' || !MACHINE.test(machine))) fail('A runner token names its machine (its host name).')
    if (role !== 'runner' && machine !== null) fail('Only a runner token names a machine.')
    if (!Array.isArray(projects) || !projects.length || !projects.every((p) => p === '*' || validProject(p))) fail('Projects: names, or *.')
    if (this.tokens.some((t) => !t.revokedAt && t.name.toLowerCase() === name.toLowerCase())) fail(`There is already a token called ${name}; withdraw it first.`)
    const id = randomBytes(6).toString('hex')
    const secret = randomBytes(24).toString('base64url')
    const token = `gw_${id}_${secret}`
    const entry = { id, name, role, machine, projects: [...new Set(projects)], hash: sha(token).toString('hex'), createdAt: this.now().toISOString(), revokedAt: null }
    this.tokens.push(entry)
    this.#save()
    return { token, entry: { ...entry, hash: undefined } }
  }

  /** Withdraws a token by its name or id; returns its entry. */
  revoke(ref) { return this.#change(() => this.#revoke(ref)) }
  #revoke(ref) {
    const t = this.tokens.find((x) => !x.revokedAt && (x.id === ref || x.name.toLowerCase() === String(ref).toLowerCase()))
    if (!t) fail(`No live token is called ${ref}.`)
    t.revokedAt = this.now().toISOString()
    this.#save()
    return { ...t, hash: undefined }
  }

  list() {
    this.#load()
    return this.tokens.map((t) => ({ ...t, hash: undefined }))
  }

  /** Whether the token with this id is issued and not withdrawn. */
  live(id) {
    this.#load()
    return this.tokens.some((t) => t.id === id && !t.revokedAt)
  }

  /** The live entry a presented token is, or null. */
  check(token) {
    if (typeof token !== 'string') return null
    const m = /^gw_([0-9a-f]{12})_[A-Za-z0-9_-]{32}$/.exec(token)
    if (!m) return null
    this.#load()
    const t = this.tokens.find((x) => x.id === m[1])
    if (!t || t.revokedAt || typeof t.hash !== 'string' || !same(Buffer.from(t.hash, 'hex'), sha(token))) return null
    return { ...t, hash: undefined }
  }
}

/** The hub's secret for session tokens, in `file` (made once, private). */
export function hubSecret(file) {
  try {
    const s = readFileSync(file, 'utf8').trim()
    if (/^[0-9a-f]{64}$/.test(s)) return s
    throw new Error(`${file} is not the hub's secret (64 hex characters); a person removes it, and every session token made from it stops working`)
  } catch (e) { if (e.code !== 'ENOENT') throw e }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const s = randomBytes(32).toString('hex')
  try { writeFileSync(file, `${s}\n`, { mode: 0o600, flag: 'wx' }) } catch (e) { if (e.code === 'EEXIST') return hubSecret(file); throw e }
  return s
}

const sessionMac = (secret, c) => createHmac('sha256', secret).update(`session\n${c.project}\n${c.id}\n${c.k}\n${c.by}`).digest('base64url')
/** The token a build session reports with: one claim (`k`, by the runner token `by`) of one request of one project. */
export const sessionToken = (secret, c) => `gws_${c.project}.${c.id}.${c.k}.${c.by}.${sessionMac(secret, c)}`
/** { project, id, k, by } a session token names, or null when this hub did not make it. Whether that claim still lasts
 *  is the caller's to check. */
export function checkSessionToken(secret, token) {
  const m = typeof token === 'string' && /^gws_([a-z0-9][a-z0-9-]{0,47})\.(req_[0-9a-f]{12})\.([1-9]\d{0,8})\.([0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/.exec(token)
  if (!m) return null
  const c = { project: m[1], id: m[2], k: Number(m[3]), by: m[4] }
  return same(Buffer.from(m[5]), Buffer.from(sessionMac(secret, c))) ? c : null
}
