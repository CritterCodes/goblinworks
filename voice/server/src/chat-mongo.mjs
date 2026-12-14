// The chat history in MongoDB (see chat.mjs), used when GOBLIN_MONGO_URI is set in the hub's .env (DECISIONS 47, 56).
// The driver is optional (`npm install` brings it as an optional dependency); without it, or with the database not
// reachable at the start (after up to 2 minutes of trying), the hub keeps the history on files and says so in its log;
// the next start with the database merges those files into it (bug, 2026-12-14). Two collections: voice_chat (one
// document per item, _id "<session>/<id>") and voice_chat_meta (where each session's transcript was last read).
import { rename } from 'node:fs/promises'
import { existsSync } from 'node:fs'
import { join } from 'node:path'
import { filesAdapter } from './chat-files.mjs'
import { Backoff } from './backoff.mjs'

const hide = m => String(m).replace(/\/\/[^@/]*@/g, '//[hidden]@')
const strip = ({ _id, session, ...item }) => item

/** The adapter on a database handle (`db.collection(name)`, the driver's API): what the tests give a stand-in for. */
export function mongoAdapter(db, { prefix = '' } = {}) {
  const items = db.collection(`${prefix}voice_chat`)
  const metas = db.collection(`${prefix}voice_chat_meta`)
  const indexed = items.createIndex({ session: 1, seq: 1 }).catch(() => {})
  return {
    kind: 'mongo',
    async load(session) {
      await indexed
      const docs = await items.find({ session }).sort({ seq: 1 }).toArray()
      const meta = await metas.findOne({ _id: session })
      return { items: docs.map(strip), meta: meta ? strip(meta) : {} }
    },
    /** Each item, oldest first, from a cursor (a search, without the whole list in memory; round 3). */
    async scan(session, fn) {
      await indexed
      for await (const d of items.find({ session }).sort({ seq: 1 })) fn(strip(d))
    },
    async put(session, item) {
      await items.replaceOne({ _id: `${session}/${item.id}` }, { ...item, session }, { upsert: true })
    },
    async putMeta(session, meta) {
      await metas.replaceOne({ _id: session }, { ...meta }, { upsert: true })
    },
    async sessions() {
      return (await items.distinct('session')).filter(s => typeof s === 'string' && !s.includes('~'))
    },
    async archive(session) {
      // Copied under new _ids (the old ones hold the session's name: a new session of that name would write over them).
      const put = `${session}~removed-${new Date().toISOString()}`
      const docs = await items.find({ session }).sort({ seq: 1 }).toArray()
      if (docs.length) await items.insertMany(docs.map(d => ({ ...strip(d), session: put, _id: `${put}/${d.id}` })))
      await items.deleteMany({ session })
      await metas.deleteOne({ _id: session })
    },
  }
}

/** The real connect: the driver's client (closed again when it can't connect). */
async function driverConnect(uri) {
  let MongoClient
  try { ({ MongoClient } = await import('mongodb')) } catch {
    const e = new Error('the mongodb driver is not installed (npm install in voice/server)'); e.final = true; throw e
  }
  const client = new MongoClient(uri, /serverSelectionTimeoutMS=/.test(uri) ? {} : { serverSelectionTimeoutMS: 8000 })
  try { await client.connect() } catch (e) { client.close().catch(() => {}); throw e }
  return client
}

/**
 * The adapter the hub's settings ask for: GOBLIN_STORE=files|mongo, else mongo when GOBLIN_MONGO_URI is set, else files
 * in `dir`. A database not reachable at the start (a reboot: the hub up before the network) is tried again with backoff
 * for up to `waitMs` (2 minutes) before the history is kept on files (said in the log). Once in the database, what an
 * earlier fallback kept on files is merged into it (bug, 2026-12-14). `connect`, `sleep`, `now`: for the tests.
 */
export async function chatAdapterFromEnv(env, dir, log = () => {},
  { waitMs = 120_000, connect = driverConnect, sleep = ms => new Promise(r => setTimeout(r, ms)), now = Date.now } = {}) {
  const kind = env.GOBLIN_STORE || (env.GOBLIN_MONGO_URI ? 'mongo' : 'files')
  if (kind !== 'mongo' || !env.GOBLIN_MONGO_URI) return filesAdapter(dir)
  const uri = env.GOBLIN_MONGO_URI
  const backoff = new Backoff({ initialMs: 2000, maxMs: 30_000 })
  const t0 = now()
  for (;;) {
    let client
    try {
      client = await connect(uri)
    } catch (e) {
      const delay = backoff.next()
      if (!e.final && now() - t0 + delay <= waitMs) {
        log(`chat history: the database is not reachable yet (${hide(e.message)}); trying again in ${Math.round(delay / 1000)} s`)
        await sleep(delay)
        continue
      }
      const waited = Math.round((now() - t0) / 1000)
      log(`chat history: the database can't be used (${hide(e.message)}${waited ? `; tried for ${waited} s` : ''}); kept on files instead`)
      return filesAdapter(dir)
    }
    log('chat history: in the database')
    const adapter = mongoAdapter(client.db())
    try { await mergeFiles(dir, adapter, log) } catch (e) { log(`chat history: merging the files into the database failed (${hide(e.message)}); left on files`) }
    // closed when the hub stops, after its last writes (ChatLog.close)
    return { ...adapter, close: () => client.close() }
  }
}

/**
 * What a hub that fell back to files kept there, merged into the database (bug, 2026-12-14): per session, the file items
 * from the first one newer than the database's last item on, renumbered after its last seq, ids already there skipped;
 * where the transcript was read to, taken from the files when they read further. Each merged file is then renamed
 * `<session>.merged-<time>.jsonl` (and the index likewise), so it is never merged twice nor read as a session.
 */
export async function mergeFiles(dir, into, log = () => {}) {
  if (!existsSync(dir)) return
  const files = filesAdapter(dir)
  const names = await files.sessions()
  if (!names.length) return
  const stamp = new Date().toISOString().replace(/[:.]/g, '-')
  for (const session of names) {
    const { items: kept, meta: fileMeta } = await files.load(session)
    const { items: there, meta: dbMeta } = await into.load(session)
    const ids = new Set(there.map(i => i.id))
    const last = there.at(-1)
    // The cutoff comes only from items the files do not hold: one a merge that failed part way already wrote must not
    // move it, or the rest sharing its time (or with none) would be skipped (review of #43); ids keep them from doubling.
    const keptIds = new Set(kept.map(i => i.id))
    const lastTs = there.reduce((t, i) => (i.ts && !keptIds.has(i.id) && (!t || i.ts > t) ? i.ts : t), null)
    const from = lastTs ? kept.findIndex(i => i.ts && i.ts > lastTs) : 0
    let seq = last?.seq ?? 0, n = 0
    for (const item of from < 0 ? [] : kept.slice(from)) {
      if (ids.has(item.id)) continue
      await into.put(session, { ...item, seq: ++seq })
      ids.add(item.id); n++
    }
    if (n && fileMeta?.file && (!dbMeta?.newest || (fileMeta.newest && fileMeta.newest > dbMeta.newest))) await into.putMeta(session, fileMeta)
    await rename(join(dir, `${session}.jsonl`), join(dir, `${session}.merged-${stamp}.jsonl`))
    log(`chat history: merged ${n} items kept on files into the database for ${session}${n ? ` (seq ${seq - n + 1}–${seq})` : ''}`)
  }
  try { await rename(join(dir, 'index.json'), join(dir, `index.merged-${stamp}.json`)) } catch {}
}
