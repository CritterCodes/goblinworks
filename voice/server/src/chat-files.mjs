// The chat history on files (the default; see chat.mjs): one append-only JSONL per session (each line an item as it
// now is; the last line of an id wins), and an index of where each session's transcript was last read. A file holding
// many old versions (the tool line grows a line per tool call) is written again, whole, when it is next opened.
import { readFile, appendFile, writeFile, rename, mkdir, readdir } from 'node:fs/promises'
import { createReadStream, existsSync } from 'node:fs'
import { createInterface } from 'node:readline'
import { join } from 'node:path'

const NAME = /^[a-z0-9][a-z0-9-]{0,23}$/

export function filesAdapter(dir) {
  const fileOf = s => { if (!NAME.test(s)) throw new Error(`bad session name ${s}`); return join(dir, `${s}.jsonl`) }
  const indexFile = join(dir, 'index.json')
  let index = null
  const ready = mkdir(dir, { recursive: true, mode: 0o700 })
  const readIndex = async () => {
    await ready
    if (!index) { try { index = JSON.parse(await readFile(indexFile, 'utf8')) } catch { index = {} } index.sessions ||= {} }
    return index
  }
  let writing = Promise.resolve()
  const saveIndex = () => (writing = writing.then(async () => {
    const tmp = `${indexFile}.tmp`
    await writeFile(tmp, JSON.stringify(index), { mode: 0o600 })
    await rename(tmp, indexFile)
  }))

  return {
    kind: 'files',
    async load(session) {
      await ready
      const file = fileOf(session)
      let text = ''
      try { text = await readFile(file, 'utf8') } catch {}
      const byId = new Map()
      let lines = 0
      for (const l of text.split('\n')) {
        if (!l.startsWith('{')) continue
        lines++
        try { const it = JSON.parse(l); if (it?.id) byId.set(it.id, it) } catch {}
      }
      const items = [...byId.values()].sort((a, b) => a.seq - b.seq)
      if (lines > 2 * items.length + 200) {
        const tmp = `${file}.tmp`
        await writeFile(tmp, items.map(i => JSON.stringify(i) + '\n').join(''), { mode: 0o600 })
        await rename(tmp, file)
      }
      return { items, meta: (await readIndex()).sessions[session] || {} }
    },
    /** Each item line by line, oldest first (a search, without the whole list in memory; round 3). */
    async scan(session, fn) {
      await ready
      const file = fileOf(session)
      if (!existsSync(file)) return
      const lines = createInterface({ input: createReadStream(file, { encoding: 'utf8' }), crlfDelay: Infinity })
      for await (const l of lines) if (l.startsWith('{')) { try { fn(JSON.parse(l)) } catch {} }
    },
    async put(session, item) {
      await ready
      await appendFile(fileOf(session), JSON.stringify(item) + '\n', { mode: 0o600 })
    },
    async putMeta(session, meta) {
      const ix = await readIndex()
      ix.sessions[session] = { ...meta }
      await saveIndex()
    },
    async sessions() {
      await ready
      return (await readdir(dir)).map(f => f.match(/^([a-z0-9][a-z0-9-]{0,23})\.jsonl$/)?.[1]).filter(Boolean)
    },
    async archive(session) {
      const ix = await readIndex()
      const stamp = new Date().toISOString().replace(/[:.]/g, '-')
      try { await rename(fileOf(session), join(dir, `${session}.removed-${stamp}.jsonl`)) } catch {}
      delete ix.sessions[session]
      await saveIndex()
    },
  }
}

/** Nothing kept: for tests, and a hub told to keep no history. */
export function memoryAdapter() {
  const items = new Map(), metas = new Map()
  return {
    kind: 'memory',
    async load(session) { return { items: [...(items.get(session)?.values() ?? [])].map(i => structuredClone(i)), meta: structuredClone(metas.get(session) || {}) } },
    async put(session, item) { if (!items.has(session)) items.set(session, new Map()); items.get(session).set(item.id, structuredClone(item)) },
    async putMeta(session, meta) { metas.set(session, structuredClone(meta)) },
    async sessions() { return [...items.keys()] },
    async archive(session) { items.delete(session); metas.delete(session) },
  }
}
