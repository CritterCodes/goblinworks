// A session bridge's link to the hub (src/bridge.mjs uses it). Words for the session come in; each is put into the
// session once (an id already put in is not put in again: the hub sends again what it has no receipt for) and
// confirmed with {type:'delivered', id} only when it went in. Replies go out with a replyId made once per `reply`
// call; one the hub has not confirmed — it was away, restarting or stalled — is kept and sent again, under the same
// replyId, when the link is back; the hub stores and shows a replyId once (critic items 2, 4 and 10, 2026-12-11).
import WebSocket from 'ws'
import { randomUUID } from 'node:crypto'
import { Backoff } from './backoff.mjs'
import { marked } from './delivery.mjs'

const KEEP_IDS = 500          // message ids remembered as put in
const KEEP_REPLIES = 50       // replies kept while the hub is away
/** The hub's close code for a bridge a newer one for the same session replaced (src/hub.mjs): final, no reconnect. */
export const REPLACED = 4001
/**
 * Refused: a bridge naming the chief without his own sign-in (his token, from his listed address; review, 2026-12-13).
 * The hub never lets it near his real bridge; the link stops for good (its settings are wrong, retrying changes nothing).
 */
export const CHIEF_ONLY = 4003

/**
 * `idleMs`: a remote hub (the chief's link, over Tailscale) that sends nothing — no words, no ping (the hub pings every
 * bridge every 20 s) — for this long is taken as gone: a half-open socket never closes by itself, so the link drops it
 * and connects again (review of the chief hub, 2026-12-12). null: off (a hub on this machine closes cleanly).
 */
export function hubLink({ url, headers = {}, deliver, log = () => {}, backoff = new Backoff(Backoff.LOCAL_HUB), replyTimeoutMs = 5000, idleMs = null }) {
  let ws = null, calls = 0, stopped = false, timer = null, replaced = false, idle = null
  // when this process started: the hub keeps the newer of two bridges for one session, whatever order they connect in
  const started = String(Math.round(Date.now() - process.uptime() * 1000))
  const waiting = new Map()   // call → resolve
  const unsent = new Map()    // replyId → args, until the hub confirms it
  const handled = new Map()   // message id → a promise (going in: whether it did) | 'done'

  const open = () => ws?.readyState === 1
  // again: it had already gone in (the hub sent it again), so no new turn starts from it
  const ack = (id, again = false) => { if (open()) ws.send(JSON.stringify({ type: 'delivered', id, ...(again ? { again: true } : {}) })) }
  const sendReply = (call, replyId, args) => ws.send(JSON.stringify({ type: 'reply', call, replyId, args }))

  async function onDeliver({ id, text, files, call, kind, from }) {
    const was = handled.get(id)
    if (was === 'done') return ack(id, true)
    if (was) { if (await was) ack(id, true); return }        // the same id while it is still going in: confirm it with the first
    let done
    handled.set(id, new Promise(r => { done = r }))
    let ok = false
    try { ok = (await deliver({ id, text, files, ...(call ? { call: true } : {}), ...(marked(kind) ? { kind, from } : {}) })) !== false } catch (e) { log(`could not deliver ${id}: ${e.message}`) }
    done(ok)
    if (!ok) { handled.delete(id); return }
    handled.set(id, 'done')
    if (handled.size > KEEP_IDS) handled.delete(handled.keys().next().value)
    ack(id)
  }

  function connect() {
    if (stopped) return
    const sock = ws = new WebSocket(url, { headers: { ...headers, 'x-goblin-receipts': '1', 'x-goblin-started': started } })
    // heard from the hub: the idle clock starts again
    const alive = () => {
      if (!idleMs) return
      clearTimeout(idle)
      idle = setTimeout(() => { log(`nothing from the hub in ${Math.round(idleMs / 1000)} s; connecting again`); sock.terminate() }, idleMs)
    }
    alive()
    ws.on('ping', alive)
    ws.on('open', () => {
      alive()
      backoff.reset(); log('connected to the hub')
      for (const [replyId, args] of unsent) sendReply(++calls, replyId, args)   // kept while it was away
    })
    ws.on('message', raw => {
      alive()
      let j
      try { j = JSON.parse(String(raw)) } catch { return }
      if (j.type === 'deliver' && j.id && j.text) onDeliver(j)
      if (['replied', 'told', 'asked', 'proposed', 'nudged', 'sessionsNow', 'noted', 'briefed', 'usageNow'].includes(j.type)) {
        if (j.replyId) unsent.delete(j.replyId)          // stored (or refused for good): never sent again
        const w = waiting.get(j.call)
        if (w) { waiting.delete(j.call); w(j) }
      }
    })
    ws.on('close', code => {
      clearTimeout(idle)
      ws = null
      // A newer bridge for this session took over (an old Claude Code still running, say): reconnecting would take it
      // back, and the two would take turns forever (test drive, 2026-12-11). This one stops.
      if (code === REPLACED) { stopped = replaced = true; log('replaced by a newer bridge for this session; not reconnecting'); return }
      if (code === CHIEF_ONLY) {
        stopped = true; replaced = 'refused'
        log("refused: this session has the chief's name, which opens only with the chief's own token from his machine; not reconnecting")
        return
      }
      if (!stopped) timer = setTimeout(connect, backoff.next())
    })
    ws.on('error', () => {})
  }

  /**
   * Send a reply (`replyId`: one per tool call, e.g. Claude Code's tool-use id). Resolves with the hub's answer ({seq, phones} or {error}), or {queued: 'down'} (the hub is away;
   * sent when it is back) or {queued: 'slow'} (no answer in time; sent again after a reconnect unless it arrived).
   */
  function reply(args, replyId = randomUUID()) {
    // replaced: nothing here reaches the hub again, so Claude is told, not "kept"
    if (replaced === 'refused') return Promise.resolve({ error: "The hub refused this bridge: the chief's name opens only with the chief's own token from his machine. The owner will not get this." })
    if (replaced) return Promise.resolve({ error: 'This bridge was replaced by a newer one for this session; the owner will not get this.' })
    unsent.set(replyId, args)
    if (unsent.size > KEEP_REPLIES) unsent.delete(unsent.keys().next().value)
    if (!open()) return Promise.resolve({ queued: 'down' })
    return new Promise(resolve => {
      const call = ++calls
      waiting.set(call, resolve)
      sendReply(call, replyId, args)
      setTimeout(() => { if (waiting.delete(call)) resolve({ queued: 'slow' }) }, replyTimeoutMs)
    })
  }

  /**
   * tell_bolin: a line for the chief, from this session (the hub puts its name on it). Resolves with the hub's answer
   * ({queued: whether he is away and it is kept for him} or {error}). Not kept here: with the hub unreachable, Claude is
   * told so and can try again later.
   */
  const tell = text => request({ type: 'tell', text })

  /** ask_session (the chief's bridge only): a question for `session`; the hub's answer as tell's ({queued} or {error}). */
  const ask = (session, question) => request({ type: 'ask', session, question })

  /** propose_to_session (the chief's bridge only): the hub's answer {id} (waiting for the owner's OK) or {error}. */
  const propose = (session, message, why) => request({ type: 'propose', session, message, why })

  /** nudge_session (the chief's bridge only): the hub's answer as ask's ({queued} or {error}). */
  const nudge = (session, what) => request({ type: 'nudge', session, request: what })

  /** sessions_now (the chief's bridge only): the hub's answer {sessions:[…]} or {error}. */
  const sessionsNow = () => request({ type: 'sessions?' })

  /** note_day (the chief's bridge only; DECISIONS 74): the hub's answer {id} or {error}. */
  const note = (text, kind) => request({ type: 'note', text, kind })

  /** brief (the chief's bridge only; DECISIONS 76): the hub's answer {id, seq, phones} or {error}. */
  const brief = (kind, spoken, text, replyId) => request({ type: 'brief', kind, spoken, text, replyId })

  /** usage (the chief's bridge only; 2026-12-13): the hub's answer {usage} (its usage frame) or {error}. */
  const usage = () => request({ type: 'usage?' })

  /** One frame to the hub, answered by its `call` (told, asked); not kept here when the hub is away. */
  function request(frame) {
    if (!open()) return Promise.resolve({ error: 'The voice hub is not reachable now; nothing was sent. Try again later.' })
    return new Promise(resolve => {
      const call = ++calls
      waiting.set(call, resolve)
      ws.send(JSON.stringify({ ...frame, call }))
      setTimeout(() => { if (waiting.delete(call)) resolve({ error: 'The voice hub did not answer in time; it may or may not have it.' }) }, replyTimeoutMs)
    })
  }

  function stop() { stopped = true; clearTimeout(timer); clearTimeout(idle); ws?.terminate() }

  /**
   * The engine gate (src/engine.mjs; DECISIONS 94): pause() leaves the hub without reconnecting (another engine answers
   * the session now; the hub keeps the words for whichever bridge is connected); resume() connects again, also after
   * the other engine's bridge replaced this one. Never after a refusal (the chief's name without his sign-in).
   */
  function pause() { stopped = true; clearTimeout(timer); clearTimeout(idle); ws?.close(1000, 'other engine') }
  function resume() {
    if (replaced === 'refused') return
    replaced = false; stopped = false
    clearTimeout(timer)
    if (!ws) connect()          // still closing: its close handler reconnects, now that it is not stopped
  }

  return { connect, reply, tell, ask, nudge, propose, sessionsNow, note, brief, usage, stop, pause, resume, get connected() { return open() } }
}
