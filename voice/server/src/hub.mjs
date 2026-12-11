// The middle: phones on one side, several Claude Code sessions (each through its bridge) on the other.
// One session is active: what the owner says goes there. Answers from any session reach the phone, tagged with the
// session; the hub remembers which other session answered last, so "go there" (or a double tap) jumps to it.
import { parseClientFrame, normalizeReply } from './protocol.mjs'
import { parseCommand } from './commands.mjs'
import { withAttachments } from './uploads.mjs'
import { randomUUID } from 'node:crypto'
import { Outbox } from './outbox.mjs'

/** How long Claude Code must say a session is idle before a "thinking" the hub still shows is ended (item 3). */
export const STUCK_MS = 15_000

/**
 * `outbox`: words waiting for a session's bridge to confirm them (src/outbox.mjs, on disk in the hub).
 * `liveStatus(name)`: Claude Code's own status for the session ('idle', 'busy', 'waiting' …, or null), for the watchdog.
 */
export function createHub({ store, registry, log = () => {}, control = {}, rcUrl = () => null,
  outbox = new Outbox(), liveStatus = () => null, now = Date.now }) {
  const phones = new Set()
  const bridges = new Map()   // session name → ws
  const receipts = new WeakSet() // bridges that confirm each delivery ({type:'delivered', id})
  const states = new Map()    // session name → 'idle' | 'thinking'
  const idleSeen = new Map()  // session name → when Claude Code was first seen idle while the hub shows it thinking
  let lastAnswered = null     // another session that answered since we left it

  const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)) }
  const toPhones = obj => { for (const ws of phones) send(ws, obj) }
  const stateOf = name => states.get(name) || 'idle'
  const asWire = m => ({ type: 'message', ...m })

  function sessionsFrame() {
    return {
      type: 'sessions',
      active: registry.active,
      previous: registry.previous,
      lastAnswered,
      list: registry.sessions.map(s => ({
        name: s.name, dir: s.dir, state: stateOf(s.name), connected: bridges.has(s.name), rcUrl: rcUrl(s),
        activity: activities.get(s.name) ?? null,
      })),
    }
  }
  const publishSessions = () => toPhones(sessionsFrame())

  // What each session is doing, from its hooks (src/activity.mjs), for Bolin; cleared when a turn ends.
  const activities = new Map()
  function setActivity(name, activity) {
    if (!name || (activities.get(name) ?? null) === activity) return
    if (activity) activities.set(name, activity); else activities.delete(name)
    publishSessions()
    // A compaction takes a minute or more with no answer: say so, so it does not look like a lost turn (item 9).
    if (activity === 'compacting') announce(`${name} is compacting.`, { kind: 'compacting', session: name })
  }

  function setState(name, state) {
    if (!name || stateOf(name) === state) return
    states.set(name, state)
    idleSeen.delete(name)
    // A turn's end clears what it was doing (but not "needs you": that comes after it); a new turn clears everything.
    if (state === 'thinking' || !/^needs_/.test(activities.get(name) || '')) activities.delete(name)
    if (name === registry.active) toPhones({ type: 'status', state }) // v1 phones: the active session's state
    publishSessions()
  }

  /** Spoken by the phone, not stored: the hub's own short answers ("Switched to demo."). */
  const announce = (said, extra = {}) => toPhones({ type: 'announce', said, ...extra })

  /** Words to a session: kept (on disk) until its bridge confirms them; an older bridge without receipts is sent to once. */
  function deliver(name, d) {
    const ws = bridges.get(name)
    if (ws?.readyState === 1 && !receipts.has(ws)) return send(ws, { type: 'deliver', ...d })
    outbox.add(name, d)
    if (ws?.readyState === 1) send(ws, { type: 'deliver', ...d })
  }

  /** `images`: pictures already saved for the session (src/uploads.mjs); Claude gets their paths with the words. */
  function say(text, id = null, images = []) {
    // The phone sends again what it sent but never saw echoed (item 11): the same id is stored and delivered once.
    const seen = id && store.messages.find(m => m.from === 'you' && m.id === id)
    if (seen) { toPhones(asWire(seen)); return seen }
    const command = images.length ? null : parseCommand(text, registry.names)
    if (command) return runCommand(command)
    const name = registry.active
    if (!name) { announce('There is no session yet. Make one in the app.'); return null }
    const msgId = id || `m-${randomUUID().slice(0, 8)}`
    const m = store.append({ from: 'you', id: msgId, text, session: name, unprompted: false,
      ...(images.length ? { images: images.map(p => `/upload/${name}/${p.split('/').pop()}`) } : {}) })
    toPhones(asWire(m))
    const connected = bridges.get(name)?.readyState === 1, busy = stateOf(name) === 'thinking'
    deliver(name, { id: msgId, text: withAttachments(text, images), ...(images.length ? { files: images } : {}) })
    // Never silent (item 2): a session that is not running, or mid-turn, is said at once.
    if (!connected) announce(`${name} isn't running; it gets this when it's back.`, { kind: 'queued', session: name })
    else {
      if (busy) announce(`Queued for ${name}.`, { kind: 'queued', session: name })
      setState(name, 'thinking')
    }
    log(`← you → ${name}: ${text.slice(0, 80)}`)
    return m
  }

  function switchTo(name, { replay = false } = {}) {
    if (!registry.switchTo(name)) { announce(`There is no session called ${name}.`); return false }
    const replaySeq = replay ? [...store.since(0)].reverse().find(m => m.session === name && m.from !== 'you')?.seq ?? null : null
    if (lastAnswered === name) lastAnswered = null
    publishSessions()
    announce(`Switched to ${name}.`, { kind: 'switched', session: name, replaySeq })
    toPhones({ type: 'status', state: stateOf(name) })
    log(`switched to ${name}`)
    return true
  }

  function runCommand(c) {
    if (c.cmd === 'switch') return switchTo(c.session)
    if (c.cmd === 'jump') {
      if (!lastAnswered) { announce('No other session has answered.'); return false }
      return switchTo(lastAnswered, { replay: true })
    }
    if (c.cmd === 'back') {
      if (!registry.previous) { announce('There is no session to go back to.'); return false }
      return switchTo(registry.previous)
    }
    if (c.cmd === 'conversation') {
      // The phone does the listening; the hub only says it and tells the phone.
      announce(c.on ? 'Conversation on. Go ahead.' : 'Conversation ended.', { kind: 'conversation', on: c.on })
      return true
    }
    if (c.cmd === 'list') {
      const names = registry.names
      announce(names.length ? `Sessions: ${names.join(', ')}. You are in ${registry.active}.` : 'There are no sessions yet.')
      return true
    }
    return false
  }

  // A `reply` can come mid-turn: only the turn's end (the Stop hook's notice) or the watchdog ends "thinking" (item 3).
  function recordAnswer(name, m, { endsTurn = false } = {}) {
    toPhones(asWire(m))
    if (name && name !== registry.active) { lastAnswered = name; publishSessions() }
    if (endsTurn) setState(name, 'idle')
  }

  /**
   * The `reply` tool, from session `name`'s bridge. `replyId` is made once per tool call and kept when the bridge
   * sends it again (after a hub restart or stall): one already stored is not stored or shown again (item 4).
   */
  function reply(name, args, replyId = null) {
    const seen = replyId && store.messages.find(m => m.replyId === replyId)
    if (seen) return seen
    const m = store.append({ ...normalizeReply(args), session: name, ...(replyId ? { replyId } : {}) })
    recordAnswer(name, m)
    log(`→ ${name}: ${m.speak.slice(0, 80)}`)
    return m
  }

  /** From a script, or a session's Stop hook (from: "claude", session: its name). */
  function notice({ speak, text, from, session }) {
    const s = String(speak || '').trim()
    const t = String(text || '').trim()
    if (!s && !t) throw new Error('notice needs speak or text')
    const name = session && registry.get(session) ? session : null
    const m = store.append({ ...normalizeReply({ speak: s, text: t }), from: from === 'claude' ? 'claude' : 'notice', session: name })
    if (m.from === 'claude') recordAnswer(name, m, { endsTurn: true })
    else toPhones(asWire(m))
    log(`→ ${m.from}${name ? ` ${name}` : ''}: ${m.speak.slice(0, 80)}`)
    return m
  }

  /** Every 20 s (hubd): a phone that did not answer the last ping is dropped (item 11). */
  function pingPhones() {
    for (const ws of phones) {
      if (ws.alive === false) { phones.delete(ws); ws.terminate(); continue }
      ws.alive = false
      try { ws.ping() } catch {}
    }
  }

  /** Every few seconds (hubd): "thinking" that Claude Code says has been idle for STUCK_MS ends (item 3). */
  function checkStuck() {
    for (const s of registry.sessions) {
      const name = s.name
      if (stateOf(name) !== 'thinking' || outbox.has(name)) { idleSeen.delete(name); continue }
      let status = null
      try { status = liveStatus(name) } catch {}
      if (status !== 'idle') { idleSeen.delete(name); continue }
      if (!idleSeen.has(name)) { idleSeen.set(name, now()); continue }
      if (now() - idleSeen.get(name) >= STUCK_MS) { log(`${name}: Claude Code is idle; the turn is over`); setState(name, 'idle') }
    }
  }

  function attachPhone(ws) {
    phones.add(ws)
    ws.alive = true
    ws.on('pong', () => { ws.alive = true })
    ws.on('close', () => phones.delete(ws))
    ws.on('message', async raw => {
      const f = parseClientFrame(raw)
      if (f.error) return send(ws, { type: 'error', error: f.error })
      try {
        switch (f.type) {
          case 'hello':
            for (const m of store.since(f.since)) send(ws, asWire(m))
            send(ws, sessionsFrame())
            send(ws, { type: 'ready', lastSeq: store.lastSeq, state: stateOf(registry.active), active: registry.active })
            break
          case 'say': say(f.text, f.id); break
          case 'switch': switchTo(f.session); break
          case 'jump': runCommand({ cmd: 'jump' }); break
          case 'back': runCommand({ cmd: 'back' }); break
          case 'create': {
            const s = await control.create?.(f)
            publishSessions()
            if (s) switchTo(s.name)
            break
          }
          case 'remove': await control.remove?.(f.session); publishSessions(); break
          case 'newProject':
          case 'importRepo': {
            // Make or clone the project, start a voice session in it and go there (DECISIONS 27).
            const p = await (f.type === 'newProject' ? control.newProject?.(f) : control.importRepo?.(f))
            if (!p) break
            const s = await control.create?.({ name: p.session, dir: p.dir })
            publishSessions()
            if (s) switchTo(s.name)
            send(ws, { type: 'projectReady', dir: p.dir, session: s?.name ?? null, github: p.github ?? null })
            break
          }
          case 'projects': send(ws, { type: 'projects', list: (await control.projects?.()) ?? [] }); break
          case 'project': send(ws, { type: 'project', ...(await control.project?.(f.dir)) ?? { dir: f.dir } }); break
          case 'conversations': send(ws, { type: 'conversations', dir: f.dir, list: control.conversations?.(f.dir) ?? [] }); break
          case 'history': send(ws, { type: 'history', session: f.session, items: control.history?.(f.session) ?? [] }); break
        }
      } catch (e) {
        send(ws, { type: 'error', error: e.message })
      }
    })
  }

  /** `withReceipts`: the bridge confirms each delivery; until it does, the words stay in the outbox (item 2). */
  function attachBridge(ws, name, { withReceipts = false } = {}) {
    if (!registry.get(name)) { send(ws, { type: 'error', error: `unknown session ${name}` }); return ws.close() }
    bridges.get(name)?.close()
    bridges.set(name, ws)
    if (withReceipts) receipts.add(ws)
    log(`bridge up: ${name}`)
    ws.on('close', () => {
      if (bridges.get(name) !== ws) return
      bridges.delete(name)
      // No bridge, no turn the hub can see end: "thinking" would stay forever (item 3).
      if (stateOf(name) === 'thinking') setState(name, 'idle'); else publishSessions()
      log(`bridge down: ${name}`)
    })
    ws.on('message', raw => {
      let j
      try { j = JSON.parse(String(raw)) } catch { return }
      if (j.type === 'delivered' && typeof j.id === 'string') outbox.done(name, j.id)
      if (j.type === 'reply') {
        const replyId = typeof j.replyId === 'string' && j.replyId ? j.replyId : null
        try {
          const m = reply(name, j.args || {}, replyId)
          send(ws, { type: 'replied', call: j.call, replyId, seq: m.seq, phones: phones.size })
        } catch (e) {
          send(ws, { type: 'replied', call: j.call, replyId, error: e.message })
        }
      }
    })
    // Whatever waited, or was sent and never confirmed, goes (again) now; the bridge ignores an id it already put in.
    const waiting = outbox.of(name)
    for (const d of waiting) send(ws, { type: 'deliver', ...d })
    if (!withReceipts) outbox.clear(name)
    if (waiting.length) setState(name, 'thinking')
    publishSessions()
  }

  return {
    attachPhone, attachBridge, say, reply, pingPhones, checkStuck, stateOf,
    get active() { return registry.active }, notice, setState, setActivity, switchTo, publishSessions,
    get state() { return stateOf(registry.active) },
    get clients() { return phones.size },
    get lastAnswered() { return lastAnswered },
  }
}
