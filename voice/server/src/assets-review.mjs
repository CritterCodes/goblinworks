// Assets review (request 36; the owner via Bolin, 2026-12-14: "Build a Goblin Goods tab in the owner's app … Start
// small: gallery plus approve queue first"). General: a set of assets a chief's team made (pictures, a status each, a
// critic's notes), sent whole by the chief (PUT /chief/assets/<set>, his token: src/http.mjs), shown on the owner's
// phone, each given a verdict there. "Goblin Goods" is only a set's title, from its manifest.
//
// On disk, under <stateDir>/assets/<set>/ (the owner's only: folders 0700, files 0600):
//   current.json     {version}: which version folder is the set; written to a temporary file and renamed (atomic)
//   v-<stamp>-<rand>/manifest.json, v-…/files/<relative path>: one whole set; a new one is written beside the old,
//                    made current, then the old removed — a reader sees the old set or the new, never half of one
//   verdicts.jsonl   {id, verdict, note, at, rev, clientId?} per line, appended; kept across new versions of the set
//
// Request 40 (the fresh review of #44, 2026-12-15): a set can be removed (the owner's DELETE: src/http.mjs); a verdict
// may carry the app's client id, and one sent again with it is taken once; PUTs and removals run one at a time, their
// files written asynchronously; what a crash left (.tmp-* folders, current.json.tmp-* files) goes when the hub starts.
//
// Revisions (Codex on #44, 2026-12-14): the set's `revision` is its version folder's name, new with every PUT (the phone
// keys its pictures by it, and asks for a picture of that revision only). Each asset's `rev` is a hash of what the
// owner sees of it: its name, pictures (paths and bytes), critic's notes and `updated` — not its status or verdict.
// An asset's status is its manifest's, unless the last verdict on it was given on the revision stored now: then the
// verdict's (owner_approved / changes_requested). So the owner's verdict shows at once and stays when the chief sends
// the same asset again before pulling it, and new artwork (even under the same paths) is shown as he says — whatever
// the clocks on either machine say. A verdict naming a revision that is no longer stored is refused (409).
import { createHash, randomBytes } from 'node:crypto'
import { appendFileSync, existsSync, readFileSync, readdirSync, rmSync, lstatSync } from 'node:fs'
import { chmod, mkdir, rename, rm, writeFile } from 'node:fs/promises'
import { dirname, join } from 'node:path'

/** An asset's id and a set's name: lowercase letters, digits, _ and -, 1 to 64 (the request's rule). */
export const ASSET_ID = /^[a-z0-9_-]{1,64}$/
export const STATUSES = ['draft', 'critic_passed', 'owner_approved', 'changes_requested']
export const VERDICTS = { approved: 'owner_approved', changes: 'changes_requested' }
export const IMAGE_MAX_BYTES = 5 * 1024 * 1024
export const SET_MAX_BYTES = 50 * 1024 * 1024
export const NOTE_MAX = 2000
/** The most pixels a picture may have on either side (the second review of #44): bigger ones crash the phone. */
export const PIXELS_MAX = 4096
/** The largest PUT body: all the pictures in base64 (4/3) and room for the manifest. */
export const BODY_MAX_BYTES = Math.ceil(SET_MAX_BYTES * 4 / 3) + 2 * 1024 * 1024
// Claude's choices, for the owner to change: how many sets, assets, pictures an asset, and how long the words.
export const SETS_MAX = 8
export const ASSETS_MAX = 500
export const IMAGES_MAX = 20
export const CRITIC_MAX = 20_000
export const NAME_MAX = 200
export const TITLE_MAX = 80

/** Each extension's type and how its bytes begin. */
export const IMAGE_TYPES = {
  gif: { type: 'image/gif', is: b => b.subarray(0, 6).toString('latin1') === 'GIF87a' || b.subarray(0, 6).toString('latin1') === 'GIF89a' },
  png: { type: 'image/png', is: b => b.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) },
  jpg: { type: 'image/jpeg', is: b => b.length >= 3 && b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff },
  webp: { type: 'image/webp', is: b => b.subarray(0, 4).toString('latin1') === 'RIFF' && b.subarray(8, 12).toString('latin1') === 'WEBP' },
}
IMAGE_TYPES.jpeg = IMAGE_TYPES.jpg

/**
 * A picture's size in pixels from its header ({width, height}), or null when it cannot be read: PNG's IHDR, GIF's
 * logical screen, WebP's VP8 / VP8L / VP8X chunk, a JPEG's frame (SOFn) marker.
 */
export function imageSize(type, b) {
  try {
    if (type === 'image/png') return b.subarray(12, 16).toString('latin1') === 'IHDR' ? { width: b.readUInt32BE(16), height: b.readUInt32BE(20) } : null
    if (type === 'image/gif') return { width: b.readUInt16LE(6), height: b.readUInt16LE(8) }
    if (type === 'image/webp') {
      const chunk = b.subarray(12, 16).toString('latin1')
      if (chunk === 'VP8 ') return b[23] === 0x9d && b[24] === 0x01 && b[25] === 0x2a ? { width: b.readUInt16LE(26) & 0x3fff, height: b.readUInt16LE(28) & 0x3fff } : null
      if (chunk === 'VP8L') { if (b[20] !== 0x2f) return null; const v = b.readUInt32LE(21); return { width: (v & 0x3fff) + 1, height: ((v >>> 14) & 0x3fff) + 1 } }
      if (chunk === 'VP8X') return { width: b.readUIntLE(24, 3) + 1, height: b.readUIntLE(27, 3) + 1 }
      return null
    }
    if (type === 'image/jpeg') {
      let i = 2
      while (i + 4 <= b.length) {
        if (b[i] !== 0xff) return null
        const marker = b[i + 1]
        if (marker === 0xff) { i++; continue }                       // fill
        if (marker === 0xd8 || marker === 0x01 || (marker >= 0xd0 && marker <= 0xd7)) { i += 2; continue }
        if (marker === 0xda || marker === 0xd9) return null           // the image data, or its end, before any frame
        const len = b.readUInt16BE(i + 2)
        if (len < 2) return null
        if (marker >= 0xc0 && marker <= 0xcf && marker !== 0xc4 && marker !== 0xc8 && marker !== 0xcc) return { width: b.readUInt16BE(i + 7), height: b.readUInt16BE(i + 5) }
        i += 2 + len
      }
      return null
    }
  } catch {}
  return null
}

/** One segment of a picture's path: letters, digits, _, - and dots, never starting with a dot (so never "." or ".."). */
const SEGMENT = /^[A-Za-z0-9_-][A-Za-z0-9_.-]{0,99}$/
const PATH_MAX = 300, DEPTH_MAX = 8
const BASE64 = /^[A-Za-z0-9+/]*={0,2}$/

const sha = b => createHash('sha256').update(b).digest('hex')
/** An asset's revision: what the owner sees of it (not its status or verdict), its pictures by their bytes. */
export function assetRev(a, bytesOf) {
  return revOf(a, p => sha(bytesOf(p) ?? Buffer.alloc(0)))
}
/** The same, from each picture's hash (`hashOf`: path → sha-256 hex of its bytes). */
function revOf(a, hashOf) {
  const h = createHash('sha256').update(JSON.stringify([a.id, a.name, a.images, a.critic ?? null, a.updated ?? null]))
  for (const p of a.images) h.update(`\0${p}\0${hashOf(p)}`)
  return h.digest('hex').slice(0, 32)
}
/** The event loop's turn: other requests are answered between the pictures of a large set. */
const yieldNow = () => new Promise(r => setImmediate(r))
/** A verdict's client id (the app's, so one sent twice is taken once): 8 to 64 letters, digits, _ and -. */
export const CLIENT_ID = /^[A-Za-z0-9_-]{8,64}$/
/** `?since=`: the time of a verdict exactly as the hub writes it (`at`: ISO 8601, UTC, milliseconds). */
export const SINCE = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}\.\d{3}Z$/
/** True when `s` is such a time, and a real one. */
export const isSince = s => typeof s === 'string' && SINCE.test(s) && Number.isFinite(Date.parse(s)) && new Date(Date.parse(s)).toISOString() === s

const fail = (status, message) => Object.assign(new Error(message), { status })
const isObject = v => v !== null && typeof v === 'object' && !Array.isArray(v)

/** A picture's path, relative, of known segments and a known type; its extension's entry, else null. */
export function imagePath(p) {
  if (typeof p !== 'string' || !p || p.length > PATH_MAX) return null
  const parts = p.split('/')
  if (parts.length > DEPTH_MAX || !parts.every(s => SEGMENT.test(s))) return null
  const ext = p.slice(p.lastIndexOf('.') + 1)
  return p.includes('.') && Object.hasOwn(IMAGE_TYPES, ext) ? IMAGE_TYPES[ext] : null
}

/** Words shown on the phone: control characters and bidi overrides become spaces, zero-width ones go; trimmed. */
function words(s, max, { lines = false } = {}) {
  let out = s.replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(lines ? /[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g : /[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ')
    .trim()
  if (!lines) out = out.replace(/ {2,}/g, ' ')
  return [...out].length > max ? null : out
}

function optionalString(v, max, what, opts) {
  if (v === undefined || v === null) return undefined
  if (typeof v !== 'string') throw fail(400, `${what} is a string`)
  const s = words(v, max, opts)
  if (s === null) throw fail(400, `${what} is at most ${max} characters`)
  return s
}

/**
 * A PUT's body, checked whole: {manifest, files: {"<relative path>": base64}}. Returns {manifest, files: Map<path,
 * Buffer>}; throws with `status` 400 (shape, ids, paths, types) or 413 (a picture over 5 MB, all over 50 MB).
 */
export function checkSet(body) {
  if (!isObject(body)) throw fail(400, 'the body is {manifest, files}')
  const { manifest: m, files: f } = body
  if (!isObject(m)) throw fail(400, 'manifest is an object')
  if (!isObject(f)) throw fail(400, 'files is an object of "<relative path>": base64')
  const files = new Map()
  let total = 0
  for (const path of Object.keys(f)) {
    const kind = imagePath(path)
    if (!kind) throw fail(400, `${JSON.stringify(path.slice(0, 120))}: a relative path of letters, digits, _, - and dots (no "..", no dot first), ending .gif, .png, .jpg, .jpeg or .webp`)
    const data = f[path]
    if (typeof data !== 'string' || data.length % 4 !== 0 || !BASE64.test(data)) throw fail(400, `${path}: not base64`)
    const size = data.length / 4 * 3 - (data.endsWith('==') ? 2 : data.endsWith('=') ? 1 : 0)
    if (size > IMAGE_MAX_BYTES) throw fail(413, `${path}: over ${IMAGE_MAX_BYTES / 1024 / 1024} MB`)
    total += size
    if (total > SET_MAX_BYTES) throw fail(413, `all the pictures: over ${SET_MAX_BYTES / 1024 / 1024} MB`)
    const bytes = Buffer.from(data, 'base64')
    if (!kind.is(bytes)) throw fail(400, `${path}: its bytes are not a ${kind.type}`)
    // too many pixels and the phone runs out of memory drawing it (the second review of #44)
    const px = imageSize(kind.type, bytes)
    if (!px || !(px.width > 0) || !(px.height > 0)) throw fail(400, `${path}: its size in pixels cannot be read`)
    if (px.width > PIXELS_MAX || px.height > PIXELS_MAX) throw fail(400, `${path}: ${px.width} × ${px.height} pixels, over ${PIXELS_MAX} on a side`)
    files.set(path, bytes)
  }
  // a picture's path that is a folder of another's ("a.png" and "a.png/b.png") could not be written
  for (const path of files.keys()) {
    const parts = path.split('/')
    for (let i = 1; i < parts.length; i++) {
      const folder = parts.slice(0, i).join('/')
      if (files.has(folder)) throw fail(400, `${folder} is a picture and a folder of ${path}`)
    }
  }
  if (!Array.isArray(m.assets)) throw fail(400, 'manifest.assets is a list')
  if (m.assets.length > ASSETS_MAX) throw fail(400, `at most ${ASSETS_MAX} assets`)
  const ids = new Set()
  const assets = m.assets.map((a, i) => {
    if (!isObject(a)) throw fail(400, `asset ${i}: an object`)
    if (typeof a.id !== 'string' || !ASSET_ID.test(a.id)) throw fail(400, `asset ${i}: its id is [a-z0-9_-], 1 to 64`)
    if (ids.has(a.id)) throw fail(400, `${a.id}: two assets of one id`)
    ids.add(a.id)
    const name = typeof a.name === 'string' ? words(a.name, NAME_MAX) : null
    if (!name) throw fail(400, `${a.id}: a name of 1 to ${NAME_MAX} characters`)
    if (!STATUSES.includes(a.status)) throw fail(400, `${a.id}: status is one of ${STATUSES.join(', ')}`)
    if (!Array.isArray(a.images) || a.images.length > IMAGES_MAX) throw fail(400, `${a.id}: images is a list of at most ${IMAGES_MAX} paths`)
    for (const p of a.images) {
      if (!imagePath(p)) throw fail(400, `${a.id}: ${JSON.stringify(String(p).slice(0, 120))} is not a picture's relative path`)
      if (!files.has(p)) throw fail(400, `${a.id}: ${p} is not in files`)
    }
    const out = { id: a.id, name, status: a.status, images: [...a.images] }
    const critic = optionalString(a.critic, CRITIC_MAX, `${a.id}: critic`, { lines: true })
    if (critic !== undefined) out.critic = critic
    if (a.verdict !== undefined && a.verdict !== null) {
      if (JSON.stringify(a.verdict).length > 4096) throw fail(400, `${a.id}: verdict is at most 4 KB`)
      out.verdict = a.verdict
    }
    const updated = optionalString(a.updated, 64, `${a.id}: updated`)
    if (updated !== undefined) out.updated = updated
    return out
  })
  const manifest = { assets }
  const generated = optionalString(m.generated, 64, 'generated')
  if (generated !== undefined) manifest.generated = generated
  const title = optionalString(m.title, TITLE_MAX, 'title')
  if (title) manifest.title = title
  return { manifest, files }
}

/** The verdicts by their client ids (the first with each). */
function byClient(verdicts) {
  const m = new Map()
  for (const v of verdicts) if (typeof v.clientId === 'string' && !m.has(v.clientId)) m.set(v.clientId, v)
  return m
}

/** "goblin-goods" → "Goblin Goods": a set's title when its manifest has none. */
export const titleOf = set => set.split(/[-_]+/).filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ') || set

async function writeAtomic(file, data) {
  const tmp = `${file}.tmp-${randomBytes(4).toString('hex')}`
  try {
    await writeFile(tmp, data, { mode: 0o600 })
    await rename(tmp, file)
  } catch (e) { await rm(tmp, { force: true }).catch(() => {}); throw e }
}

/** What a crash left in a set's folder: a temporary version folder, or current.json's temporary file. */
const isLeftover = n => n.startsWith('.tmp-') || n.startsWith('current.json.tmp-')

export class AssetsReview {
  /** `dir`: where the sets are kept (<stateDir>/assets). */
  constructor({ dir, now = Date.now, log = () => {} }) {
    this.dir = dir
    this.now = now
    this.log = log
    this.sets = new Map()   // set → {set, version, manifest, receivedAt, verdicts: [...], byClient: Map<clientId, entry>}
    this.chain = Promise.resolve()   // PUTs and removals, one at a time
    if (!existsSync(dir)) return
    for (const set of readdirSync(dir)) {
      if (!ASSET_ID.test(set)) continue
      try {
        for (const n of readdirSync(join(dir, set))) if (isLeftover(n)) rmSync(join(dir, set, n), { recursive: true, force: true })
      } catch {}
      try { this.load(set) } catch (e) { log(`assets ${set}: ${e.message}`) }
    }
  }

  /** `work` run after every PUT and removal before it (each sees the store as the one before left it). */
  serial(work) {
    const run = this.chain.then(work)
    this.chain = run.catch(() => {})
    return run
  }

  load(set) {
    const base = join(this.dir, set)
    const { version, receivedAt } = JSON.parse(readFileSync(join(base, 'current.json'), 'utf8'))
    if (!/^v-[a-z0-9-]+$/.test(version)) throw new Error('current.json names no version')
    const manifest = JSON.parse(readFileSync(join(base, version, 'manifest.json'), 'utf8'))
    for (const a of manifest.assets) {
      if (typeof a.rev !== 'string') a.rev = assetRev(a, p => { try { return readFileSync(join(base, version, 'files', p)) } catch { return null } })
    }
    const verdicts = []
    try {
      for (const line of readFileSync(join(base, 'verdicts.jsonl'), 'utf8').split('\n')) {
        if (!line.trim()) continue
        try { const v = JSON.parse(line); if (v && typeof v.id === 'string' && Object.hasOwn(VERDICTS, v.verdict) && Number.isFinite(Date.parse(v.at))) verdicts.push(v) } catch {}
      }
    } catch {}
    this.sets.set(set, { set, version, manifest, receivedAt: Number(receivedAt) || 0, verdicts, byClient: byClient(verdicts) })
  }

  /**
   * The set whole, from a PUT's body: checked (checkSet), written beside the old, made current, the old removed. A
   * promise (of the set's summary): one PUT or removal at a time, the pictures hashed and written without holding the
   * event loop (request 40).
   */
  put(set, body) {
    if (typeof set !== 'string' || !ASSET_ID.test(set)) return Promise.reject(fail(400, 'a set\'s name is [a-z0-9_-], 1 to 64'))
    return this.serial(() => this.putNow(set, body))
  }

  async putNow(set, body) {
    if (!this.sets.has(set) && this.sets.size >= SETS_MAX) throw fail(409, `at most ${SETS_MAX} sets: remove one first (DELETE /chief/assets/<set>)`)
    const { manifest, files } = checkSet(body)
    const hashes = new Map()
    for (const [path, bytes] of files) { hashes.set(path, sha(bytes)); await yieldNow() }
    for (const a of manifest.assets) a.rev = revOf(a, p => hashes.get(p))
    const base = join(this.dir, set)
    const receivedAt = this.now()
    const version = `v-${receivedAt.toString(36)}-${randomBytes(4).toString('hex')}`
    const tmp = join(base, `.tmp-${randomBytes(6).toString('hex')}`)
    try {
      await mkdir(base, { recursive: true, mode: 0o700 })
      await chmod(this.dir, 0o700); await chmod(base, 0o700)
      await mkdir(join(tmp, 'files'), { recursive: true, mode: 0o700 })
      for (const [path, bytes] of files) {
        const file = join(tmp, 'files', path)
        await mkdir(dirname(file), { recursive: true, mode: 0o700 })
        await writeFile(file, bytes, { mode: 0o600 })
      }
      await writeFile(join(tmp, 'manifest.json'), JSON.stringify(manifest), { mode: 0o600 })
      await rename(tmp, join(base, version))
      await writeAtomic(join(base, 'current.json'), JSON.stringify({ version, receivedAt }))
    } catch (e) {
      await rm(tmp, { recursive: true, force: true }).catch(() => {})
      // the hub's log has the whole error; the answer names no path on the hub's disk
      this.log(`assets ${set}: ${e.message}`)
      throw fail(500, 'the hub could not store the set')
    }
    // the verdicts as they are now: one given while the set was being written is kept
    const old = this.sets.get(set)
    this.sets.set(set, { set, version, manifest, receivedAt, verdicts: old?.verdicts ?? [], byClient: old?.byClient ?? new Map() })
    // the old versions (and any temporary folder or file a crash left) go
    for (const n of readdirSync(base)) {
      if ((n.startsWith('v-') && n !== version) || isLeftover(n)) await rm(join(base, n), { recursive: true, force: true }).catch(() => {})
    }
    return this.summary(set)
  }

  /**
   * A set removed whole (the owner's DELETE, request 40): its versions, pictures and verdicts. A promise: true, or false
   * when there is no such set. Its slot is free again (at most SETS_MAX).
   */
  remove(set) {
    return this.serial(async () => {
      if (typeof set !== 'string' || !ASSET_ID.test(set) || !this.sets.has(set)) return false
      this.sets.delete(set)
      try { await rm(join(this.dir, set), { recursive: true, force: true }) }
      catch (e) { this.log(`assets ${set}: removing: ${e.message}`) }
      return true
    })
  }

  /** An asset's status as shown: its manifest's, or that of the last verdict given on the revision stored now. */
  statusOf(s, a) {
    let status = a.status
    for (const v of s.verdicts) if (v.id === a.id && v.rev === a.rev) status = VERDICTS[v.verdict]
    return status
  }

  /** The manifest as the phone sees it: each asset's status as shown. Null: no such set. */
  get(set) {
    const s = this.sets.get(set)
    if (!s) return null
    return { ...s.manifest, title: s.manifest.title ?? titleOf(set), revision: s.version, receivedAt: s.receivedAt,
      assets: s.manifest.assets.map(a => ({ ...a, status: this.statusOf(s, a) })) }
  }

  summary(set) {
    const m = this.get(set)
    const counts = Object.fromEntries(STATUSES.map(k => [k, 0]))
    for (const a of m.assets) counts[a.status]++
    return { set, title: m.title, generated: m.generated ?? null, revision: m.revision, receivedAt: m.receivedAt, counts }
  }

  /** Every set, by name: {set, title, generated, revision, receivedAt, counts}. */
  list() { return [...this.sets.keys()].sort().map(k => this.summary(k)) }

  /**
   * A picture of a set, by its relative path: {bytes, type}, or null (no such set, path or file, or `revision` named
   * and not the set's now: never the new picture under an old revision's name).
   */
  file(set, path, revision = null) {
    const s = this.sets.get(set)
    const kind = imagePath(path)
    if (!s || !kind || (revision != null && revision !== s.version)) return null
    const file = join(this.dir, set, s.version, 'files', path)
    try {
      const st = lstatSync(file)
      if (!st.isFile() || st.size > IMAGE_MAX_BYTES) return null
      return { bytes: readFileSync(file), type: kind.type }
    } catch { return null }
  }

  /**
   * The owner's verdict on an asset: {id, verdict: approved|changes, note?, rev, clientId?}. `rev`: the asset's revision he looked
   * at (required, 400; the app always sends it); not the one stored now: refused (409). Appended to the set's log as {id, verdict, note, at, rev} (`at`: an ISO
   * time, each later than the one before; `rev`: the revision stored now). Returns {entry, asset, repeat} (the asset as
   * now shown). `clientId` (request 40): the app's id for this verdict; one already taken with it is not taken again —
   * {entry: the first, repeat: true}, nothing logged; the same id for another asset or verdict is refused (409).
   */
  verdict(set, { id, verdict, note, rev, clientId } = {}) {
    const s = this.sets.get(set)
    if (!s) throw fail(404, `no set ${set}`)
    if (!Object.hasOwn(VERDICTS, verdict)) throw fail(400, 'verdict is approved or changes')
    if (clientId !== undefined && clientId !== null && (typeof clientId !== 'string' || !CLIENT_ID.test(clientId))) throw fail(400, 'clientId is 8 to 64 letters, digits, _ and -')
    const first = clientId ? s.byClient.get(clientId) : undefined
    if (first) {
      if (first.id !== id || first.verdict !== verdict) throw fail(409, 'that clientId was used for another verdict')
      const now = s.manifest.assets.find(x => x.id === id)
      return { entry: first, asset: now ? { ...now, status: this.statusOf(s, now) } : null, repeat: true }
    }
    const a = s.manifest.assets.find(x => x.id === id)
    if (!a) throw fail(404, `no asset ${id} in ${set}`)
    if (typeof rev !== 'string' || !rev) throw fail(400, 'rev is the asset\'s revision you looked at')
    if (rev !== a.rev) throw fail(409, `${a.name} was sent again since you looked: look at it again`)
    const said = optionalString(note, NOTE_MAX, 'note', { lines: true })
    const last = s.verdicts.length ? Date.parse(s.verdicts.at(-1).at) : -Infinity
    const entry = { id, verdict, note: said || null, at: new Date(Math.max(this.now(), last + 1)).toISOString(), rev: a.rev }
    if (clientId) entry.clientId = clientId
    const file = join(this.dir, set, 'verdicts.jsonl')
    appendFileSync(file, JSON.stringify(entry) + '\n', { mode: 0o600 })
    s.verdicts.push(entry)
    if (clientId) s.byClient.set(clientId, entry)
    return { entry, asset: { ...a, status: this.statusOf(s, a) }, repeat: false }
  }

  /**
   * The verdicts of a set after `since` (none: all), oldest first; null: no such set. `since` is a verdict's `at` as
   * the hub writes it (isSince: ISO 8601, UTC, milliseconds) and nothing else: anything else throws (400, request 40).
   */
  verdicts(set, since = null) {
    if (since !== null && since !== undefined && !isSince(since)) throw fail(400, 'since is a verdict\'s time as the hub writes it: 2026-12-15T10:00:00.000Z')
    const s = this.sets.get(set)
    if (!s) return null
    const t = since == null ? -Infinity : Date.parse(since)
    return s.verdicts.filter(v => Date.parse(v.at) > t)
  }
}
