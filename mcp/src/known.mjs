// The tokens this MCP has checked good with the hub in the last day (review 3 of S1c): known tokens skip the wait for
// a slot, so a flood of junk never keeps them out. Kept as hashes only — never a token, and not the hash the hub's
// token book keeps either — in a private file, so a restart or a second MCP process on the same file knows them too.
// The hub is still asked about each one every few seconds: being known only skips the queue, never the check.
//
// The file is written a second after a change (merged with what is on disk, so two processes keep each other's), and
// read again when another process has changed it. A broken file is said in the log and read as empty.
import { createHash, randomBytes } from 'node:crypto'
import { mkdirSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

export const KNOWN_MS = 24 * 3600_000
const KNOWN_MAX = 10_000

/** The key a token is known by: its hash, salted for this use. */
export const tokenKey = (token) => createHash('sha256').update(`goblinworks-mcp known\n${token}`).digest('hex')

export class KnownTokens {
  /** `file`: where they are kept (null: in memory only); `now`: the clock; `log`. */
  constructor({ file = null, now = Date.now, log = () => {}, writeDelayMs = 1000 } = {}) {
    this.file = file; this.now = now; this.log = log; this.writeDelayMs = writeDelayMs
    this.at = new Map()       // key → when last checked good, oldest first
    this.gone = new Map()     // key → when it was refused (so a merge does not bring it back)
    this.stamp = null; this.timer = null
    this.#reload()
  }

  #stampOf() { try { const s = statSync(this.file); return `${s.mtimeMs}:${s.size}:${s.ino}` } catch { return null } }

  #read() {
    let v
    try { v = JSON.parse(readFileSync(this.file, 'utf8')) } catch (e) {
      if (e.code !== 'ENOENT') this.log(`known tokens: ${this.file} could not be read (${e.message}); starting without it`)
      return new Map()
    }
    if (!v || v.version !== 1 || typeof v.known !== 'object' || v.known === null) { this.log(`known tokens: ${this.file} is not a file this version reads; starting without it`); return new Map() }
    const old = this.now() - KNOWN_MS
    return new Map(Object.entries(v.known).filter(([k, at]) => /^[0-9a-f]{64}$/.test(k) && Number.isFinite(at) && at > old))
  }

  #merge(disk) {
    for (const [k, at] of disk) {
      if ((this.gone.get(k) ?? -Infinity) >= at) continue
      if ((this.at.get(k) ?? -Infinity) < at) { this.at.delete(k); this.at.set(k, at) }
    }
    this.#trim()
  }

  #trim() {
    const old = this.now() - KNOWN_MS
    for (const [k, at] of this.at) { if (this.at.size <= KNOWN_MAX && at > old) break; this.at.delete(k) }
    for (const [k, at] of this.gone) if (at <= old) this.gone.delete(k)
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
    if (fresh()) return true
    this.#reload()
    return fresh()
  }

  add(key) { this.gone.delete(key); this.at.delete(key); this.at.set(key, this.now()); this.#trim(); this.#later() }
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
      mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })   // made private; a folder that is there is left as it is
      const tmp = `${this.file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
      try {
        writeFileSync(tmp, JSON.stringify({ version: 1, known: Object.fromEntries(this.at) }), { mode: 0o600, flag: 'wx' })
        renameSync(tmp, this.file)
      } finally { rmSync(tmp, { force: true }) }
      this.stamp = this.#stampOf()
    } catch (e) { this.log(`known tokens: ${this.file} could not be written (${e.message})`) }
  }
}
