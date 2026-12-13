// The phone's own key (DECISIONS 80, 2026-12-13). The shared token (GOBLIN_VOICE_TOKEN) opens the hub for the phone and
// for every session on this machine alike, so it can't tell them apart. A phone key is made at pairing (bin/pair.mjs, at
// a terminal) or, once, by the app's one-tap upgrade while the hub holds none (src/hub.mjs), and is held by the phone
// only. The hub keeps a SHA-256 of each, in `phone-keys.json` in its state folder (0600), never the key; the phone-only
// actions (Approve / Deny, a prompt's answer, Merge, Close) take it, beside the shared token, never instead of it.
// The pairing script and the hub both write the file (whole, through a temp file); each reads it again when it changed.
// The one-tap upgrade opens once (the security review, 2026-12-13): the first key ever made, by either way, leaves a
// marker beside the file (`phone-keys.json.used`) and a flag in it, so unpairing, removing every key or deleting the
// file never opens it again: after that a key comes only from `npm run pair` at a terminal.
import { randomBytes, createHash, timingSafeEqual } from 'node:crypto'
import { readFileSync, writeFileSync, renameSync, mkdirSync, statSync, chmodSync, rmSync, existsSync } from 'node:fs'
import { dirname } from 'node:path'

/** The header a phone sends its key in, beside `Authorization: Bearer <shared token>`. */
export const PHONE_KEY_HEADER = 'x-goblin-phone-key'
/** What a phone-only action without the phone's key is told. */
export const PHONE_KEY_NEEDED = "Only this phone's own key can do that: this connection has the shared token only. Upgrade this phone's key (Settings › Server), or pair it again (npm run pair on the hub)."

const KEY = /^gwp_[0-9a-f]{64}$/
const hash = key => createHash('sha256').update(key).digest()

export function newPhoneKey() { return `gwp_${randomBytes(32).toString('hex')}` }

/** One-line text for a label: no control characters, at most 40 characters. */
const cleanLabel = s => String(s ?? '').replace(/[\x00-\x1f\x7f\u2028\u2029\u200b-\u200f\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim().slice(0, 40) || 'phone'

export class PhoneKeys {
  /** `file`: where the hashes are kept (null: in memory only, for tests). */
  constructor({ file = null, now = () => Date.now() } = {}) {
    this.file = file
    this.now = now
    this.keys = []          // [{ id, hash (hex), label, at, via }]
    this.broken = null      // why the file could not be read: then no key counts and none is made
    this.seen = null        // the file's mtime and size when last read
    this.used = false       // a key was made here once (the file's flag, or its marker): no more one-tap upgrades
    this.read()
  }

  /** Reads the file again if it changed since the last look (the pairing script writes it while the hub runs). */
  read() {
    if (!this.file) return
    let st
    try { st = statSync(this.file) } catch (e) {
      if (e.code === 'ENOENT') { this.keys = []; this.broken = null; this.seen = null; return }
      this.broken = `${this.file} cannot be read: ${e.message}`; this.keys = []; return
    }
    const mark = `${st.mtimeMs}:${st.size}:${st.ino}`
    if (mark === this.seen) return
    this.seen = mark
    try {
      const v = JSON.parse(readFileSync(this.file, 'utf8'))
      if (!Array.isArray(v?.keys)) throw new Error('no key list')
      this.keys = v.keys.filter(k => k && /^pk_[0-9a-f]{8}$/.test(k.id) && /^[0-9a-f]{64}$/.test(k.hash))
      if (v.upgradeUsed === true || this.keys.length) this.used = true
      this.broken = null
    } catch (e) {
      this.keys = []
      this.broken = `${this.file} is broken (${e.message}); look at it, then fix or remove it`
    }
  }

  write() {
    if (!this.file) return
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    try {
      writeFileSync(tmp, JSON.stringify({ keys: this.keys, ...(this.used ? { upgradeUsed: true } : {}) }, null, 2) + '\n', { mode: 0o600 })
      chmodSync(tmp, 0o600)
      renameSync(tmp, this.file)
    } catch (e) { rmSync(tmp, { force: true }); throw e }
    this.seen = null
    this.read()
  }

  get count() { this.read(); return this.keys.length }

  /** The marker that outlives the keys file: written before the first key, never removed by the hub. */
  get marker() { return this.file ? `${this.file}.used` : null }

  /**
   * Whether the app's one-tap upgrade may make a key: never once any key was made here (the file's flag or its marker),
   * nor while the file is broken. An unreadable state reads as used.
   */
  get upgradeOpen() {
    this.read()
    if (this.broken || this.used || this.keys.length) return false
    if (this.marker) { try { if (existsSync(this.marker)) { this.used = true; return false } } catch { return false } }
    return true
  }

  markUsed() {
    if (this.marker && !existsSync(this.marker)) {
      mkdirSync(dirname(this.marker), { recursive: true, mode: 0o700 })
      writeFileSync(this.marker, 'A phone key was made on this hub: the one-tap upgrade stays closed. Keys: npm run pair.\n', { mode: 0o600 })
    }
    this.used = true
  }

  /** A new key, kept as its hash. Returns { id, key }: the key is given to the phone once and never again. */
  issue({ label = 'phone', via = 'pair' } = {}) {
    this.read()
    if (this.broken) throw new Error(this.broken)
    this.markUsed()
    const key = newPhoneKey()
    let id
    do id = `pk_${randomBytes(4).toString('hex')}`; while (this.keys.some(k => k.id === id))
    this.keys.push({ id, hash: hash(key).toString('hex'), label: cleanLabel(label), at: new Date(this.now()).toISOString(), via: via === 'upgrade' ? 'upgrade' : 'pair' })
    this.write()
    return { id, key }
  }

  /** The key's entry ({ id, label, at, via }) when the hub holds it; else null. Constant-time per stored key. */
  check(key) {
    this.read()
    if (this.broken || typeof key !== 'string' || !KEY.test(key)) return null
    const h = hash(key)
    let hit = null
    for (const k of this.keys) if (timingSafeEqual(h, Buffer.from(k.hash, 'hex')) && !hit) hit = k
    return hit ? { id: hit.id, label: hit.label, at: hit.at, via: hit.via } : null
  }

  /** Whether the key with this id is still held (a key revoked while its phone is connected stops counting at once). */
  has(id) { this.read(); return !this.broken && !!id && this.keys.some(k => k.id === id) }

  /** Removes one key (unpairing). Whether it was there. */
  revoke(id) {
    this.read()
    if (this.broken) throw new Error(this.broken)
    const before = this.keys.length
    this.keys = this.keys.filter(k => k.id !== id)
    if (this.keys.length === before) return false
    this.write()
    return true
  }

  /** Removes every key. How many there were. */
  revokeAll() {
    this.read()
    if (this.broken) throw new Error(this.broken)
    const n = this.keys.length
    if (n) { this.keys = []; this.write() }
    return n
  }

  /** The keys held, without their hashes. */
  list() { this.read(); return this.keys.map(({ id, label, at, via }) => ({ id, label, at, via })) }
}
