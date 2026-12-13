// The hub's storage (S1f; DECISIONS 47–48): one small interface every store sits on, with an adapter per database, so
// a project picks its database and the dev team's code never imports a driver. The contract (test/storage.test.mjs runs
// it on every adapter):
//
//   storage.collection(name, { indexes, appendOnly }) a collection of JSON documents, each with a string `id` and a
//                                       version `v`; indexes: [[[field, 1|-1], …], …] the finds it will do, a hint a database
//                                       may keep (the in-process adapters leave it); appendOnly: mostly inserted, rarely
//                                       changed (a log) — a hint: the files adapter keeps it as JSON lines, appended to
//     .get(id)                          the document, or null
//     .insert(doc)                      v = 1; StorageError 'duplicate' when the id is taken
//     .update(id, v, doc)               replaces it only if it is still at version v (compare-and-set): the new document
//                                       with v + 1, or null when it moved on or is gone — the caller reads it again
//     .remove(id, v)                    true when removed at version v
//     .removeMany(where)                removes every document matching `where` (as find's; never empty) in one go, whatever
//                                       its version: how many went (event review 1, 2026-12-13: the history's prune)
//     .find({ where, sort, limit })     where: { field: value | { in: [values] } | { gt?, gte?, lt?, lte? } } on top-level
//                                       fields (a range's bounds numbers or strings, matching only values of the same type:
//                                       ISO times compare as strings); sort: [[field, 1|-1]]
//   storage.next(name)                  a counter: 1, 2, 3 … each number given once, however many ask at once
//   storage.close({ drop })             let go (drop: remove everything — tests only)
//
// Documents are plain JSON (strings, numbers, booleans, null, arrays, objects): no dates, no keys starting with $ or
// holding a dot, so every database stores them the same. Several hubs or machines may share a database: every change is a
// compare-and-set, never a lock. Errors are StorageError: invalid, duplicate, broken (cannot be read whole), locked (the
// files adapter, held by another process), down (the database cannot be reached).
export class StorageError extends Error { constructor(code, message) { super(message); this.code = code } }
const fail = (code, message) => { throw new StorageError(code, message) }

export const NAME = /^[a-z][a-z0-9_]{0,47}$/
const ID = /^[\w.:-]{1,128}$/
/** Throws unless `name` is a counter's name (the same characters as an id). */
export function checkCounter(name) { if (typeof name !== 'string' || !ID.test(name)) fail('invalid', `A counter's name: letters, digits and . _ : - (not ${JSON.stringify(name)}).`) }

/** Throws unless `doc` is plain JSON with a good id and no key a database would read specially. */
export function checkDoc(doc, { allowV = false } = {}) {
  if (!doc || typeof doc !== 'object' || Array.isArray(doc)) fail('invalid', 'A document is an object.')
  if (typeof doc.id !== 'string' || !ID.test(doc.id)) fail('invalid', 'A document has a string id (letters, digits, . _ : -, up to 128).')
  if ('v' in doc && !allowV) fail('invalid', 'v is the storage\'s own (the version); leave it out.')
  const walk = (x, depth) => {
    if (depth > 32) fail('invalid', 'Nested too deep.')
    if (x === null || typeof x === 'string' || typeof x === 'boolean') return
    if (typeof x === 'number') { if (!Number.isFinite(x)) fail('invalid', 'Numbers only finite.'); return }
    if (Array.isArray(x)) { for (const y of x) walk(y, depth + 1); return }
    if (typeof x === 'object' && Object.getPrototypeOf(x) === Object.prototype) {
      for (const [k, v] of Object.entries(x)) { if (k.startsWith('$') || k.includes('.') || k.includes('\u0000') || k === '_id') fail('invalid', `The key "${k}" is not allowed (no $ at the start, no dots, no _id).`); if (v !== undefined) walk(v, depth + 1) }
      return
    }
    fail('invalid', 'Plain JSON only: strings, numbers, booleans, null, arrays and objects.')
  }
  walk(doc, 0)
}

/** Checks a removeMany's where: as a find's, and never empty (that would be everything). */
export function checkRemoveWhere(where) {
  if (!where || typeof where !== 'object' || Array.isArray(where) || !Object.keys(where).length) fail('invalid', 'removeMany: a where with at least one field (never everything).')
  return checkQuery({ where }).where
}

/** Checks a find's where/sort/limit: top-level fields only. */
export function checkQuery({ where = {}, sort = [], limit = null } = {}) {
  const field = (f) => { if (typeof f !== 'string' || !/^[A-Za-z][\w]{0,63}$/.test(f)) fail('invalid', `A field to find or sort by is a top-level name: "${f}".`) }
  for (const [f, v] of Object.entries(where)) {
    field(f)
    const bad = () => fail('invalid', `${f}: a value, { in: [values] }, or a range { gt, gte, lt, lte } of numbers or strings.`)
    if (v && typeof v === 'object' && !Array.isArray(v)) {
      const ks = Object.keys(v)
      if (ks.length === 1 && ks[0] === 'in') { if (!Array.isArray(v.in)) bad() }
      else if (!ks.length || !ks.every((k) => RANGE.includes(k) && (typeof v[k] === 'string' || (typeof v[k] === 'number' && Number.isFinite(v[k]))))) bad()
    } else if (v !== null && !['string', 'number', 'boolean'].includes(typeof v)) bad()
  }
  if (!Array.isArray(sort)) fail('invalid', 'sort: [[field, 1 | -1]].')
  for (const s of sort) { if (!Array.isArray(s) || ![1, -1].includes(s[1])) fail('invalid', 'sort: [[field, 1 | -1]].'); field(s[0]) }
  if (limit !== null && (!Number.isSafeInteger(limit) || limit < 1)) fail('invalid', 'limit: a whole number from 1.')
  return { where, sort, limit }
}

const RANGE = ['gt', 'gte', 'lt', 'lte']
const inRange = (x, r) => Object.entries(r).every(([k, b]) => typeof x === typeof b && (k === 'gt' ? x > b : k === 'gte' ? x >= b : k === 'lt' ? x < b : x <= b))
/** Whether a document matches a checked `where` (the in-process adapters' find). */
export function matches(doc, where) {
  // a missing field matches null, as in every database
  const at = (f) => (doc[f] === undefined ? null : doc[f])
  return Object.entries(where).every(([f, v]) => (v && typeof v === 'object' ? ('in' in v ? v.in.some((x) => x === at(f)) : inRange(at(f), v)) : at(f) === v))
}
/** Sorts documents by a checked `sort`, types in MongoDB's order: missing and null, numbers, strings, objects, arrays, booleans. */
const RANK = (x) => (x === null || x === undefined ? 0 : typeof x === 'number' ? 1 : typeof x === 'string' ? 2 : typeof x === 'boolean' ? 5 : Array.isArray(x) ? 4 : 3)
export function sorter(sort) {
  return (a, b) => {
    for (const [f, dir] of sort) {
      const x = a[f], y = b[f], rx = RANK(x), ry = RANK(y)
      if (rx !== ry) return (rx - ry) * dir
      if (rx === 0 || x === y) continue
      if (rx === 3 || rx === 4) { const sx = JSON.stringify(x), sy = JSON.stringify(y); if (sx === sy) continue; return (sx < sy ? -1 : 1) * dir }
      return (x < y ? -1 : 1) * dir
    }
    return 0
  }
}

/**
 * Reads, changes and writes one document, again from the start whenever another writer got there first: `change(doc)`
 * returns the new document (the same id). Returns the written document, or null when there is none. Whatever `change`
 * throws is thrown, and nothing is written.
 */
export async function mutate(collection, id, change, { tries = 50 } = {}) {
  for (let i = 0; i < tries; i++) {
    const doc = await collection.get(id)
    if (!doc) return null
    const { v, ...rest } = doc
    const next = await change(structuredClone(rest))
    const { v: _drop, ...body } = next
    const out = await collection.update(id, v, body)
    if (out) return out
    await new Promise((r) => setTimeout(r, Math.min(50, 2 ** i)))
  }
  fail('down', `Too many writers at once on ${id}; try again.`)
}

/**
 * Keeps (or, with null, clears) a short note for the owner in the `imports` collection under `key` — why an old file was
 * left unimported — by insert or compare-and-set.
 */
export async function setNote(storage, key, note) {
  const c = storage.collection('imports')
  for (let i = 0; i < 20; i++) {
    const d = await c.get(key)
    if (!d) {
      if (note === null) return
      try { await c.insert({ id: key, note }); return } catch (e) { if (e.code !== 'duplicate') throw e; continue }
    }
    if (d.note === note) return
    const { v, ...body } = d
    if (await c.update(key, v, { ...body, note })) return
  }
  fail('down', `Too many writers at once on ${key}; try again.`)
}
/** The note kept under `key`, or null. */
export async function getNote(storage, key) { return (await storage.collection('imports').get(key))?.note ?? null }

/**
 * Opens storage from settings: { kind: 'memory' } | { kind: 'files', dir } | { kind: 'mongo', uri, prefix? }.
 * An adapter for another database is a module with the same open() — see memory.mjs for the smallest one.
 */
export async function openStorage(settings = {}) {
  const { kind } = settings
  if (kind === 'memory') return (await import('./memory.mjs')).open(settings)
  if (kind === 'files') { if (!settings.dir) fail('invalid', 'The files storage needs a folder (dir).'); return (await import('./files.mjs')).open(settings) }
  if (kind === 'mongo') { if (!settings.uri) fail('invalid', 'The mongo storage needs its address (uri).'); return (await import('./mongo.mjs')).open(settings) }
  fail('invalid', `A storage kind: memory, files or mongo (not ${JSON.stringify(kind)}).`)
}

/**
 * The storage settings from the environment: GOBLIN_STORE=mongo with GOBLIN_MONGO_URI, or files in `filesDir`. The memory
 * storage is refused unless `allowMemory` (tests): a hub or command line on it would import the old files into a store
 * that is gone when it exits.
 */
export function storageFromEnv(env, filesDir, { allowMemory = false } = {}) {
  const kind = env.GOBLIN_STORE || (env.GOBLIN_MONGO_URI ? 'mongo' : 'files')
  if (kind === 'memory' && !allowMemory) fail('invalid', 'GOBLIN_STORE=memory is for tests only: it keeps nothing once the process ends. Use files or mongo.')
  return kind === 'mongo' ? { kind, uri: env.GOBLIN_MONGO_URI } : kind === 'files' ? { kind, dir: filesDir } : { kind }
}
