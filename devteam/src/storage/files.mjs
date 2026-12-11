// The files adapter: the storage contract (index.mjs) in a folder of private JSON files, one per collection, each written
// whole (harness state files) — for trying Goblinworks without a database. One hub process at a time holds the folder
// (fileLock.mjs); a second is refused. A file that cannot be read whole is said to be broken, never read as empty.
import { closeSync, existsSync, mkdirSync, openSync, writeSync } from 'node:fs'
import { join } from 'node:path'
import { readState, writeState } from '../../../harness/src/state.mjs'
import { takeLock, releaseLock } from '../fileLock.mjs'
import { StorageError, NAME, checkCounter } from './index.mjs'
import { collectionOf } from './memory.mjs'

const fail = (code, message) => { throw new StorageError(code, message) }

function privateFile(file, value) {
  if (existsSync(file)) return
  const fd = openSync(file, 'wx', 0o600)
  try { writeSync(fd, JSON.stringify(value)) } finally { closeSync(fd) }
}

export function open({ dir }) {
  try { mkdirSync(dir, { recursive: true, mode: 0o700 }) } catch (e) { fail('broken', `The storage folder ${dir} cannot be made (${e.code ?? e.message}).`) }
  const lock = join(dir, '.lock')
  try { takeLock(lock, dir) } catch (e) { if (e.code === 'locked') fail('locked', e.message); throw e }
  let open = true
  const loaded = new Map()
  const fileOf = (name) => join(dir, `${name}.json`)
  const load = (name) => {
    if (!open) fail('broken', 'The storage is closed.')
    if (loaded.has(name)) return loaded.get(name)
    const file = fileOf(name)
    const r = readState(file)
    if (r.state === 'broken' || (r.state === 'ok' && (!r.value || typeof r.value !== 'object' || !Array.isArray(r.value.docs)))) fail('broken', `${file} cannot be read whole; look at it.`)
    const map = new Map((r.state === 'ok' ? r.value.docs : []).map((d) => [d.id, JSON.stringify(d)]))
    loaded.set(name, map)
    return map
  }
  const save = (name) => {
    const file = fileOf(name)
    try {
      privateFile(file, { docs: [] })
      writeState(file, { docs: [...loaded.get(name).values()].map((t) => JSON.parse(t)) })
    } catch (e) { fail('broken', `${file} could not be written (${e.code ?? e.message}); nothing was changed.`) }
  }
  // every change is written before the call returns; a failed write puts memory back as it was
  const guarded = (name) => {
    const inner = collectionOf(() => load(name))
    // one change at a time per collection, so a failed write puts back exactly what was there before it
    let queue = Promise.resolve()
    const write = (fn) => (...a) => {
      const run = queue.then(async () => {
        const m = load(name), before = new Map(m)
        try {
          const out = await fn(...a)
          if (out !== null && out !== false) save(name)
          return out
        } catch (e) { m.clear(); for (const [k, v] of before) m.set(k, v); throw e }
      })
      queue = run.catch(() => {})
      return run
    }
    return { get: inner.get, find: inner.find, insert: write(inner.insert), update: write(inner.update), remove: write(inner.remove) }
  }
  const collections = new Map()
  return {
    collection(name) {
      if (!NAME.test(name)) fail('invalid', `A collection name: lowercase letters, digits and _ (not "${name}").`)
      if (!collections.has(name)) collections.set(name, guarded(name))
      return collections.get(name)
    },
    async next(name) {
      checkCounter(name)
      const c = this.collection('counters')
      for (;;) {
        const d = await c.get(name)
        if (!d) { try { await c.insert({ id: name, n: 1 }); return 1 } catch (e) { if (e.code !== 'duplicate') throw e; continue } }
        const u = await c.update(d.id, d.v, { id: d.id, n: d.n + 1 })
        if (u) return u.n
      }
    },
    async close({ drop = false } = {}) {
      if (!open) return
      open = false
      releaseLock(lock)
      if (drop) { const { rmSync } = await import('node:fs'); rmSync(dir, { recursive: true, force: true }) }
    },
  }
}
