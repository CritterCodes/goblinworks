// The memory adapter: the storage contract (index.mjs) in this process only — for tests, and the smallest example of an
// adapter. Every document is kept as JSON text, so nothing a caller holds can change what is stored.
import { StorageError, NAME, checkDoc, checkQuery, checkRemoveWhere, checkCounter, matches, sorter } from './index.mjs'

const fail = (code, message) => { throw new StorageError(code, message) }

/** The contract over a Map of id → JSON text; `mapOf()` gives the map (loaded on first use by the files adapter). */
export function collectionOf(mapOf) {
  const m = () => mapOf()
  return {
    async get(id) { const t = m().get(id); return t === undefined ? null : JSON.parse(t) },
    async insert(doc) {
      checkDoc(doc)
      if (m().has(doc.id)) fail('duplicate', `${doc.id} is already there.`)
      const d = { ...doc, v: 1 }
      m().set(doc.id, JSON.stringify(d))
      return structuredClone(d)
    },
    async update(id, v, doc) {
      checkDoc(doc)
      if (doc.id !== id) fail('invalid', 'The id never changes.')
      const t = m().get(id)
      if (t === undefined || JSON.parse(t).v !== v) return null
      const d = { ...doc, v: v + 1 }
      m().set(id, JSON.stringify(d))
      return structuredClone(d)
    },
    async remove(id, v) {
      const t = m().get(id)
      if (t === undefined || JSON.parse(t).v !== v) return false
      m().delete(id)
      return true
    },
    async removeMany(where) {
      const w = checkRemoveWhere(where), map = m()
      let gone = 0
      for (const [id, t] of [...map]) if (matches(JSON.parse(t), w)) { map.delete(id); gone++ }
      return gone
    },
    async find(q = {}) {
      const { where, sort, limit } = checkQuery(q)
      const out = [...m().values()].map((t) => JSON.parse(t)).filter((d) => matches(d, where)).sort(sorter(sort))
      return limit ? out.slice(0, limit) : out
    },
  }
}

export function open() {
  const collections = new Map(), counters = new Map()
  return {
    collection(name) {
      if (!NAME.test(name)) fail('invalid', `A collection name: lowercase letters, digits and _ (not "${name}").`)
      if (!collections.has(name)) { const map = new Map(); collections.set(name, collectionOf(() => map)) }
      return collections.get(name)
    },
    async next(name) { checkCounter(name); const n = (counters.get(name) ?? 0) + 1; counters.set(name, n); return n },
    async close() { collections.clear(); counters.clear() },
  }
}
