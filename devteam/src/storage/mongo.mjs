// The MongoDB adapter: the storage contract (index.mjs) on a MongoDB database (DECISIONS 47). The driver is loaded only
// when this adapter is used (`npm install mongodb` beside the dev team). Each collection is a Mongo collection named
// with the optional prefix; a document's id is its _id; compare-and-set is one findOneAndUpdate on { _id, v }, so any
// number of hubs and machines can share the database. The address comes from settings (GOBLIN_MONGO_URI), never code.
import { StorageError, NAME, checkDoc, checkQuery, checkRemoveWhere, checkCounter } from './index.mjs'

const fail = (code, message) => { throw new StorageError(code, message) }
const hide = (m) => String(m).replace(/\/\/[^@/]*@/g, '//[hidden]@')
const out = (d) => { if (!d) return null; const { _id, ...rest } = d; return { id: _id, ...rest } }

// a checked where as a MongoDB filter; a range: $gt/$gte/$lt/$lte, which MongoDB compares within a type only (a string
// bound never matches a number)
const op = (v) => ('in' in v ? { $in: v.in } : Object.fromEntries(Object.entries(v).map(([k, b]) => [`$${k}`, b])))
const filterOf = (where) => Object.fromEntries(Object.entries(where).map(([f, v]) => [f === 'id' ? '_id' : f, v && typeof v === 'object' ? op(v) : v]))

export async function open({ uri, prefix = '' }) {
  let MongoClient
  try { ({ MongoClient } = await import('mongodb')) } catch { fail('down', 'The mongo storage needs the mongodb driver: npm install mongodb (in devteam/).') }
  let client
  try { client = new MongoClient(uri, { serverSelectionTimeoutMS: 8000 }) } catch (e) { fail('down', `The database address is not usable: ${hide(e.message)}`) }
  try { await client.connect() } catch (e) { await client.close().catch(() => {}); fail('down', `The database cannot be reached: ${hide(e.message)}`) }
  const db = client.db()
  const made = new Set(), indexed = new Set()
  const call = async (fn) => {
    try { return await fn() } catch (e) {
      if (e instanceof StorageError) throw e
      if (e?.code === 11000) fail('duplicate', 'That id is already there.')
      fail('down', `The database failed: ${hide(e.message)}`)
    }
  }
  const collection = (name, { indexes = [] } = {}) => {
    if (!NAME.test(name)) fail('invalid', `A collection name: lowercase letters, digits and _ (not "${name}").`)
    const full = `${prefix}${name}`
    made.add(full)
    const c = db.collection(full)
    // each index asked for made once per process, in the background: a find before it exists only reads more
    for (const ix of indexes) {
      const spec = ix.map(([f, d]) => [f === 'id' ? '_id' : f, d])
      const key = `${full}\n${JSON.stringify(spec)}`
      if (indexed.has(key) || !spec.every(([f, d]) => /^[A-Za-z_][\w]{0,63}$/.test(f) && (d === 1 || d === -1))) continue
      indexed.add(key)
      c.createIndex(spec).catch(() => indexed.delete(key))
    }
    return {
      get: (id) => call(async () => out(await c.findOne({ _id: id }))),
      insert: (doc) => call(async () => { checkDoc(doc); const { id, ...rest } = doc; await c.insertOne({ _id: id, ...rest, v: 1 }); return { ...structuredClone(doc), v: 1 } }),
      update: (id, v, doc) => call(async () => {
        checkDoc(doc)
        if (doc.id !== id) fail('invalid', 'The id never changes.')
        const { id: _i, ...rest } = doc
        return out(await c.findOneAndReplace({ _id: id, v }, { ...rest, v: v + 1 }, { returnDocument: 'after' }))
      }),
      remove: (id, v) => call(async () => (await c.deleteOne({ _id: id, v })).deletedCount === 1),
      removeMany: (where) => call(async () => (await c.deleteMany(filterOf(checkRemoveWhere(where)))).deletedCount),
      find: (q = {}) => call(async () => {
        const { where, sort, limit } = checkQuery(q)
        let cur = c.find(filterOf(where))
        if (sort.length) cur = cur.sort(sort.map(([f, d]) => [f === 'id' ? '_id' : f, d]))
        if (limit) cur = cur.limit(limit)
        return (await cur.toArray()).map(out)
      }),
    }
  }
  return {
    collection,
    next: (name) => call(async () => {
      checkCounter(name)
      const r = await db.collection(`${prefix}counters`).findOneAndUpdate({ _id: name }, { $inc: { n: 1 } }, { upsert: true, returnDocument: 'after' })
      made.add(`${prefix}counters`)
      return r.n
    }),
    async close({ drop = false } = {}) {
      try { if (drop) for (const name of made) await db.collection(name).drop().catch(() => {}) } finally { await client.close() }
    },
  }
}
