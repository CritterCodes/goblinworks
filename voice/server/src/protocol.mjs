// The wire protocol between the phone and this server (JSON text frames on /ws). Version 1.
//
// phone → server   {type:"hello", since:<seq>}        what I last saw; send me what I missed
//                  {type:"say", id:<string>, text}      something the owner said (or typed)
//                  {type:"switch", session} {type:"jump"} {type:"back"}       change the active session
//                  {type:"create", name, dir, from?}  {type:"remove", session}  manage sessions
//                  {type:"projects"} {type:"conversations", dir}            find old conversations to bring back
//                  {type:"history", session}                              the session's real conversation
//                  {type:"project", dir}                                  the project's dashboard facts
//                  {type:"newProject", name, github}  {type:"importRepo", url}     start or bring in a project
// server → phone   {type:"ready", lastSeq, state}       after hello (missed messages come first)
//                  {type:"message", seq, from, text, speak?, replyTo?, unprompted, ts}
//                                                       from: "you" | "claude" | "notice"
//                  {type:"status", state}               "idle" | "thinking"
//                  {type:"error", error}
//                  {type:"sessions", active, previous, lastAnswered, list:[{name, dir, state, connected, rcUrl}]}
//                  {type:"announce", said, kind?, session?, replaySeq?}   the hub's own short spoken answers
//                  {type:"projects", list} {type:"conversations", dir, list}
//                  {type:"history", session, items:[{role, text, ts, via?, kind?}]}
//                  {type:"project", dir, git, branch, changes, commits:[{sha, subject, ts}], github}
//                  {type:"projectReady", dir, session, github}       a project made or brought in, its session started
// Every message carries `session` (null for a script's notice). v1 phones ignore what they don't know.
// Every `say` with an id is answered {type:"ack", id} (words and commands); one whose id the hub already handled is
// not run, stored or delivered again. The app re-sends what was not acked, with `session` (where it was spoken).
// Announce kinds (2026-12-11): "switched", "conversation", "queued" (not running, or mid-turn), "compacting".
// Bridge ↔ hub (/bridge, this machine): {type:"deliver", id, text, files?} → {type:"delivered", id} (header
// x-goblin-receipts: 1); {type:"reply", call, replyId, args} → {type:"replied", call, replyId, seq, phones | error}.

export const PROTOCOL_VERSION = 1
export const MAX_TEXT = 4000
export const MAX_SPEAK = 400

export function parseClientFrame(raw) {
  let j
  try { j = JSON.parse(String(raw)) } catch { return { error: 'not JSON' } }
  if (!j || typeof j !== 'object') return { error: 'not an object' }
  switch (j.type) {
    case 'hello': {
      const since = Number(j.since ?? 0)
      if (!Number.isInteger(since) || since < 0) return { error: 'bad since' }
      return { type: 'hello', since }
    }
    case 'say': {
      const text = typeof j.text === 'string' ? j.text.trim() : ''
      if (!text) return { error: 'empty text' }
      if (text.length > MAX_TEXT) return { error: 'text too long' }
      const id = typeof j.id === 'string' && /^[\w.:-]{1,64}$/.test(j.id) ? j.id : null
      const session = typeof j.session === 'string' && /^[a-z0-9-]{1,24}$/.test(j.session) ? j.session : null
      return { type: 'say', id, text, ...(session ? { session } : {}) }   // session: the one it was spoken to (a re-send names it)
    }
    case 'history':
    case 'switch':
    case 'remove':
      return typeof j.session === 'string' && j.session ? { type: j.type, session: j.session } : { error: 'no session' }
    case 'jump':
    case 'back':
    case 'projects':
      return { type: j.type }
    case 'conversations':
      return typeof j.dir === 'string' && j.dir.startsWith('/') ? { type: 'conversations', dir: j.dir } : { error: 'bad dir' }
    case 'create': {
      if (typeof j.name !== 'string' || typeof j.dir !== 'string' || !j.dir.startsWith('/')) return { error: 'create needs name and dir' }
      const from = typeof j.from === 'string' && /^[0-9a-f-]{36}$/.test(j.from) ? j.from : null
      return { type: 'create', name: j.name.trim(), dir: j.dir, from }
    }
    case 'project':
      return typeof j.dir === 'string' && j.dir ? { type: 'project', dir: j.dir } : { error: 'project needs a dir' }
    case 'newProject':
      return typeof j.name === 'string' && j.name.trim() ? { type: 'newProject', name: j.name.trim(), github: j.github !== false } : { error: 'newProject needs a name' }
    case 'importRepo':
      return typeof j.url === 'string' && j.url.trim() ? { type: 'importRepo', url: j.url.trim() } : { error: 'importRepo needs a url' }
    default:
      return { error: `unknown type ${JSON.stringify(j.type)}` }
  }
}

/** The first one or two sentences, for when a reply comes without its own spoken summary. */
export function firstSentences(text, count = 2, max = MAX_SPEAK) {
  const flat = String(text).replace(/```[\s\S]*?```/g, ' ').replace(/[#*_`>|]/g, '').replace(/\s+/g, ' ').trim()
  const parts = flat.match(/[^.!?]+[.!?]+(\s|$)|[^.!?]+$/g) || [flat]
  let out = parts.slice(0, count).join('').trim()
  if (out.length > max) out = out.slice(0, max - 1).replace(/\s+\S*$/, '') + '…'
  return out
}

/** Arguments of the `reply` tool → a stored message. */
export function normalizeReply(args = {}) {
  const text = typeof args.text === 'string' ? args.text.trim() : ''
  let speak = typeof args.speak === 'string' ? args.speak.trim() : ''
  if (!text && !speak) throw new Error('reply needs text or speak')
  if (!speak) speak = firstSentences(text)
  if (speak.length > MAX_SPEAK) speak = firstSentences(speak, 2, MAX_SPEAK)
  const replyTo = typeof args.in_reply_to === 'string' && args.in_reply_to ? args.in_reply_to : null
  return { from: 'claude', text: text || speak, speak, replyTo, unprompted: !replyTo }
}
