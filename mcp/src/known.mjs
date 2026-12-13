// The tokens this MCP has checked good with the hub in the last day (reviews 3 and 4 of S1c): known tokens skip the
// wait for a slot, so a flood of junk tokens never keeps them out. The hub is still asked about each one every few
// seconds: being known only skips the queue, never the check.
//
// Kept in a private file (known.json) so a restart, or another MCP process on the same file, knows them too. A token is
// kept as an HMAC-SHA256 under this install's own secret (`key`, beside it, made on first run, 0600): never the token,
// and nothing that can be checked against a guessed token without that secret. Removals are kept too (for a day), so
// one process cannot put back a token another found withdrawn. The file is written a second after a change, merged with
// what is on disk, and read again when another process has changed it. A broken known.json is said in the log and read
// as empty; a broken key, or a folder or file others may write (the key: read), stops the MCP at start.
import { createHmac, randomBytes } from 'node:crypto'
import { linkSync, mkdirSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const KNOWN_MS = 24 * 3600_000
const KNOWN_MAX = 10_000
const KEY = /^[0-9a-f]{64}$/

class UnsafeState extends Error {}

/** Refuses a path others may write (`mask` 0o022), or for the key also read (0o077), or that is another user's. */
function checkPrivate(path, what, mask = 0o022) {
  let st
  try { st = statSync(path) } catch (e) { if (e.code === 'ENOENT') return false; throw e }
  if ((st.mode & mask) !== 0) throw new UnsafeState(`${what} ${path} can be ${mask === 0o022 ? 'written' : 'read or written'} by others (mode ${(st.mode & 0o777).toString(8)}): make it private (chmod ${st.isDirectory() ? '700' : '600'}) and start again.`)
  if (typeof process.getuid === 'function' && st.uid !== process.getuid()) throw new UnsafeState(`${what} ${path} belongs to another user: the MCP keeps its state in a folder of its own.`)
  return true
}

const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)

/**
 * This install's secret: read from `file`, or made there on first run (private, never overwritten). Made whole: written
 * to a temporary file beside it, then linked into place, so another copy starting at the same moment either makes it
 * first (EEXIST: theirs is read) or reads a whole key, never a half-written one. An empty key is looked at once more. On
 * a filesystem without hard links, the key is written in place instead (`wx`: never over another's).
 */
const NO_LINKS = ['EPERM', 'ENOTSUP', 'ENOSYS', 'EXDEV']
function installKey(file, link = linkSync) {
  if (checkPrivate(file, 'The key file', 0o077)) {
    let k = readFileSync(file, 'utf8').trim()
    if (!k) { pause(100); k = readFileSync(file, 'utf8').trim() }
    if (!KEY.test(k)) throw new UnsafeState(`The key file ${file} is not a key (64 hex characters): remove it to make a new one (the tokens it knew must sign in again).`)
    return Buffer.from(k, 'hex')
  }
  const k = randomBytes(32).toString('hex')
  const tmp = `${file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
  try {
    writeFileSync(tmp, `${k}\n`, { mode: 0o600, flag: 'wx' })
    try { link(tmp, file) } catch (e) {
      if (e.code === 'EEXIST') return installKey(file, link)
      if (!NO_LINKS.includes(e.code)) throw e
      try { writeFileSync(file, `${k}\n`, { mode: 0o600, flag: 'wx' }) } catch (x) { if (x.code === 'EEXIST') return installKey(file, link); throw x }
    }
  } finally { rmSync(tmp, { force: true }) }
  return Buffer.from(k, 'hex')
}

export class KnownTokens {
  /** `file`: known.json (its folder holds the key too; null: memory only, with a key for this process); `now`; `log`. */
  constructor({ file = null, now = Date.now, log = () => {}, writeDelayMs = 1000, link = linkSync } = {}) {
    this.file = file; this.now = now; this.log = log; this.writeDelayMs = writeDelayMs
    this.at = new Map()       // key → when last checked good, oldest first
    this.gone = new Map()     // key → when it was refused (kept on disk too, so a merge does not bring it back)
    this.stamp = null; this.timer = null
    if (file) {
      const dir = dirname(file)
      // only the state folder itself is made private: missing parents get the normal mode; a folder that is there is
      // checked, never changed
      mkdirSync(dirname(dir), { recursive: true })
      try { mkdirSync(dir, { mode: 0o700 }) } catch (e) { if (e.code !== 'EEXIST') throw e }
      checkPrivate(dir, 'The state folder')
      checkPrivate(file, 'The known-tokens file')
      // key temporary files a copy left when it was killed mid-start: a minute old is long past any start
      for (const f of readdirSync(dir)) {
        if (!/^key\.\d+\.[0-9a-f]{8}\.tmp$/.test(f)) continue
        try { if (Date.now() - statSync(join(dir, f)).mtimeMs > 60_000) rmSync(join(dir, f), { force: true }) } catch { /* gone meanwhile */ }
      }
      this.secret = installKey(join(dir, 'key'), link)
    } else this.secret = randomBytes(32)
    this.#reload()
  }

  /** The key a token is known by: an HMAC under this install's secret. */
  keyOf(token) { return createHmac('sha256', this.secret).update(token).digest('hex') }

  #stampOf() { try { const s = statSync(this.file); return `${s.mtimeMs}:${s.size}:${s.ino}` } catch { return null } }

  #read() {
    let v
    try { v = JSON.parse(readFileSync(this.file, 'utf8')) } catch (e) {
      if (e.code !== 'ENOENT') this.log(`known tokens: ${this.file} could not be read (${e.message}); starting without it`)
      return { known: new Map(), gone: new Map() }
    }
    if (!v || v.version !== 1 || typeof v.known !== 'object' || v.known === null) { this.log(`known tokens: ${this.file} is not a file this version reads; starting without it`); return { known: new Map(), gone: new Map() } }
    const t = this.now(), old = t - KNOWN_MS
    // a time after now (a clock set wrong, an edited file) counts from now: never for longer than a day
    const entries = (o) => Object.entries(o && typeof o === 'object' ? o : {}).filter(([k, at]) => KEY.test(k) && Number.isFinite(at) && at > old).map(([k, at]) => [k, Math.min(at, t)])
    return { known: new Map(entries(v.known)), gone: new Map(entries(v.gone)) }
  }

  #merge({ known, gone }) {
    for (const [k, at] of gone) if ((this.gone.get(k) ?? -Infinity) < at) this.gone.set(k, at)
    for (const [k, at] of known) if ((this.at.get(k) ?? -Infinity) < at) { this.at.delete(k); this.at.set(k, at) }
    for (const [k, at] of this.gone) if ((this.at.get(k) ?? Infinity) <= at) this.at.delete(k)
    this.#trim()
  }

  #trim() {
    const old = this.now() - KNOWN_MS
    for (const [k, at] of this.at) { if (this.at.size <= KNOWN_MAX && at > old) break; this.at.delete(k) }
    for (const [k, at] of this.gone) if (at <= old) this.gone.delete(k)
    if (this.gone.size > KNOWN_MAX) for (const k of [...this.gone.keys()].slice(0, this.gone.size - KNOWN_MAX)) this.gone.delete(k)
  }

  #reload() {
    if (!this.file) return
    const stamp = this.#stampOf()
    if (stamp === this.stamp) return
    this.stamp = stamp
    if (stamp !== null) this.#merge(this.#read())
  }

  /** Whether the token with this key was checked good in the last day (here, or by another process on the file). */
  has(key) {
    const fresh = () => { const at = this.at.get(key); return at !== undefined && this.now() - at < KNOWN_MS }
    if (!fresh()) { this.#reload(); if (!fresh()) return false }
    return true
  }

  add(key) { this.gone.delete(key); this.at.delete(key); this.at.set(key, this.now()); this.#trim(); this.#later() }
  // only a key that was known is recorded as removed: junk tokens leave nothing behind
  delete(key) { if (this.at.delete(key)) { this.gone.set(key, this.now()); this.#later() } }

  #later() {
    if (!this.file || this.timer) return
    this.timer = setTimeout(() => { this.timer = null; this.flush() }, this.writeDelayMs)
    this.timer.unref?.()
  }

  /** Writes the file now: merged with what is on disk, whole (a temporary file renamed), private. */
  flush() {
    if (!this.file) return
    if (this.timer) { clearTimeout(this.timer); this.timer = null }
    try {
      this.#merge(this.#read())
      const tmp = `${this.file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
      try {
        writeFileSync(tmp, JSON.stringify({ version: 1, known: Object.fromEntries(this.at), gone: Object.fromEntries(this.gone) }), { mode: 0o600, flag: 'wx' })
        renameSync(tmp, this.file)
      } finally { rmSync(tmp, { force: true }) }
      this.stamp = this.#stampOf()
    } catch (e) { this.log(`known tokens: ${this.file} could not be written (${e.message})`) }
  }
}
