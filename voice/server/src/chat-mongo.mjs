// The chat history in MongoDB (see chat.mjs), used when GOBLIN_MONGO_URI is set in the hub's .env (DECISIONS 47, 56).
// The driver is optional (`npm install` brings it as an optional dependency); without it, or with the database not
// reachable at the start, the hub keeps the history on files and says so in its log. Two collections: voice_chat (one
// document per item, _id "<session>/<id>") and voice_chat_meta (where each session's transcript was last read).
import { filesAdapter } from './chat-files.mjs'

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

/**
 * The adapter the hub's settings ask for: GOBLIN_STORE=files|mongo, else mongo when GOBLIN_MONGO_URI is set, else files
 * in `dir`. A database that can't be used at the start leaves the history on files (said in the log).
 */
export async function chatAdapterFromEnv(env, dir, log = () => {}) {
  const kind = env.GOBLIN_STORE || (env.GOBLIN_MONGO_URI ? 'mongo' : 'files')
  if (kind !== 'mongo' || !env.GOBLIN_MONGO_URI) return filesAdapter(dir)
  try {
    let MongoClient
    try { ({ MongoClient } = await import('mongodb')) } catch { throw new Error('the mongodb driver is not installed (npm install in voice/server)') }
    const uri = env.GOBLIN_MONGO_URI
    const client = new MongoClient(uri, /serverSelectionTimeoutMS=/.test(uri) ? {} : { serverSelectionTimeoutMS: 8000 })
    await client.connect()
    log('chat history: in the database')
    // closed when the hub stops, after its last writes (ChatLog.close)
    return { ...mongoAdapter(client.db()), close: () => client.close() }
  } catch (e) {
    log(`chat history: the database can't be used (${hide(e.message)}); kept on files instead`)
    return filesAdapter(dir)
  }
}
