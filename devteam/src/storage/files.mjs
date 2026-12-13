// The files adapter: the storage contract (index.mjs) in a folder of private JSON files, one per collection, each written
// whole (harness state files) — for trying Goblinworks without a database. One hub process at a time holds the folder
// (fileLock.mjs); a second is refused. A file that cannot be read whole is said to be broken, never read as empty.
//
// An append-only collection (a log: the event history) is a JSON-lines file instead, <name>.jsonl: an insert appends
// one line (never a rewrite of the whole), and only an update, a remove or a removeMany writes it again — once, off the
// event loop's back (event review 1, 2026-12-13: a whole-file rewrite per event held the hub ~20 ms each, and a prune of
// 2000 up to 2.8 s, with a voice call on the same process). A last line cut short by a kill was never answered, and is
// let go when the file is read; a broken line anywhere else is broken — its error is `unreadable` and names the file, so
// the hub tells the owner (devteam/README.md, "A broken events file"), and it is remembered: given again without reading
// the file until the file's mtime changes or the hub restarts (event review 3: 50 000 events re-read ~63 ms per event).
// A failed write (a full disk, permissions) is a `broken` error too, but never `unreadable`: the file is as it was.
// A rewrite's temp file a crash left is removed when it is first read.
import { closeSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, rmSync, statSync, truncateSync, writeSync } from 'node:fs'
import { appendFile, open as openFile, rename, rm } from 'node:fs/promises'
import { dirname, join } from 'node:path'
import { readState, writeState } from '../../../harness/src/state.mjs'
import { takeLock, releaseLock } from '../fileLock.mjs'
import { StorageError, NAME, checkCounter, checkDoc, checkQuery, checkRemoveWhere, matches, sorter } from './index.mjs'
import { collectionOf } from './memory.mjs'

const yieldNow = () => new Promise((r) => setImmediate(r))
const CHUNK = 2000 // documents looked at between yields to the event loop

/** Writes `text` to a private temp file beside `file`, synced, then renames it over — all without blocking. */
async function writeWhole(file, text) {
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    const fh = await openFile(tmp, 'w', 0o600)
    try { await fh.chmod(0o600); await fh.writeFile(text); await fh.sync() } finally { await fh.close() }
    await rename(tmp, file)
    try { const d = await openFile(dirname(file), 'r'); try { await d.sync() } finally { await d.close() } } catch { /* not every system syncs a folder */ }
  } catch (e) { await rm(tmp, { force: true }); throw e }
}

const fail = (code, message) => { throw new StorageError(code, message) }
// a file that cannot be read or written: the error names it (`file`); `unreadable` when a line in it cannot be read, the
// one the hub tells the owner (events.mjs), is made in load
const failFile = (file, message) => { throw Object.assign(new StorageError('broken', message), { file }) }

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
  // an append-only collection: id → { t: its JSON text, d: the same parsed (looked at, never handed out) }, in file order
  const appendOnly = (name) => {
    const file = join(dir, `${name}.jsonl`)
    let map = null, dirty = false // dirty: an append failed part-way, so the next write is a whole one
    let unreadable = null // { error, mtimeMs }: the file had a line that cannot be read, when it had that mtime
    const load = () => {
      if (!open) fail('broken', 'The storage is closed.')
      if (map) return map
      if (unreadable) {
        let mtimeMs = null
        try { mtimeMs = statSync(file).mtimeMs } catch { /* gone: read again */ }
        if (mtimeMs === unreadable.mtimeMs) throw unreadable.error
        unreadable = null
      }
      // a rewrite cut off by a crash leaves its temp file (writeWhole): nobody else's, as this process holds the folder
      // (event review 2) — removed now, before the file is read
      try {
        for (const f of readdirSync(dir)) if (f.startsWith(`${name}.jsonl.`) && f.endsWith('.tmp')) rmSync(join(dir, f), { force: true })
      } catch { /* a temp file left is only space; the history reads the same */ }
      let text = '', mtimeMs = null
      try { mtimeMs = statSync(file).mtimeMs } catch { /* not there yet */ }
      try { text = readFileSync(file, 'utf8') } catch (e) { if (e.code !== 'ENOENT') failFile(file, `${file} cannot be read (${e.code ?? e.message}).`) }
      const lines = text.split('\n'), torn = lines.pop() // '' when it ends with a newline; else a line cut short
      const m = new Map()
      lines.forEach((l, i) => {
        if (!l) return
        let d
        try { d = JSON.parse(l) } catch { d = null }
        if (!d || typeof d !== 'object' || typeof d.id !== 'string') {
          const error = Object.assign(new StorageError('broken', `${file} line ${i + 1} cannot be read whole; look at it.`), { file, unreadable: true })
          unreadable = { error, mtimeMs }
          throw error
        }
        m.set(d.id, { t: l, d })
      })
      if (torn) { try { truncateSync(file, Buffer.byteLength(text) - Buffer.byteLength(torn)) } catch (e) { failFile(file, `${file} ends in a line cut short, and cannot be trimmed (${e.code ?? e.message}).`) } }
      map = m
      return map
    }
    const writeAll = async (m) => {
      const ts = [...m.values()].map((x) => x.t)
      try { await writeWhole(file, ts.length ? `${ts.join('\n')}\n` : '') } catch (e) { failFile(file, `${file} could not be written (${e.code ?? e.message}); nothing was changed.`) }
      dirty = false
      map = m
    }
    let queue = Promise.resolve()
    const one = (fn) => (...a) => { const run = queue.then(() => fn(...a)); queue = run.catch(() => {}); return run }
    const entry = (d) => ({ t: JSON.stringify(d), d })
    return {
      async get(id) { const x = load().get(id); return x ? JSON.parse(x.t) : null },
      async find(q = {}) {
        const { where, sort, limit } = checkQuery(q)
        const by = sorter(sort)
        const got = [...load().values()].filter((x) => matches(x.d, where)).sort((a, b) => by(a.d, b.d))
        return (limit ? got.slice(0, limit) : got).map((x) => JSON.parse(x.t))
      },
      insert: one(async (doc) => {
        checkDoc(doc)
        const m = load()
        if (m.has(doc.id)) fail('duplicate', `${doc.id} is already there.`)
        const x = entry({ ...doc, v: 1 })
        if (dirty) { const next = new Map(m); next.set(doc.id, x); await writeAll(next) } else {
          try { await appendFile(file, `${x.t}\n`, { mode: 0o600 }) } catch (e) { dirty = true; failFile(file, `${file} could not be added to (${e.code ?? e.message}); nothing was kept.`) }
          m.set(doc.id, x)
        }
        return JSON.parse(x.t)
      }),
      update: one(async (id, v, doc) => {
        checkDoc(doc)
        if (doc.id !== id) fail('invalid', 'The id never changes.')
        const m = load(), x = m.get(id)
        if (!x || x.d.v !== v) return null
        const next = new Map(m), y = entry({ ...doc, v: v + 1 })
        next.set(id, y)
        await writeAll(next)
        return JSON.parse(y.t)
      }),
      remove: one(async (id, v) => {
        const m = load(), x = m.get(id)
        if (!x || x.d.v !== v) return false
        const next = new Map(m); next.delete(id)
        await writeAll(next)
        return true
      }),
      removeMany: one(async (where) => {
        const w = checkRemoveWhere(where)
        const m = load(), next = new Map()
        let gone = 0, i = 0
        for (const [id, x] of m) {
          if (matches(x.d, w)) gone++; else next.set(id, x)
          if (++i % CHUNK === 0) await yieldNow()
        }
        if (gone) await writeAll(next)
        return gone
      }),
    }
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
          if (out !== null && out !== false && out !== 0) save(name)
          return out
        } catch (e) { m.clear(); for (const [k, v] of before) m.set(k, v); throw e }
      })
      queue = run.catch(() => {})
      return run
    }
    return { get: inner.get, find: inner.find, insert: write(inner.insert), update: write(inner.update), remove: write(inner.remove), removeMany: write(inner.removeMany) }
  }
  const collections = new Map()
  return {
    collection(name, { appendOnly: log = false } = {}) {
      if (!NAME.test(name)) fail('invalid', `A collection name: lowercase letters, digits and _ (not "${name}").`)
      if (!collections.has(name)) collections.set(name, log ? appendOnly(name) : guarded(name))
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
