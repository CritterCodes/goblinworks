// The middle: phones on one side, several Claude Code sessions (each through its bridge) on the other.
// One session is active: what the owner says goes there. Answers from any session reach the phone, tagged with the
// session; the hub remembers which other session answered last, so "go there" (or a double tap) jumps to it.
import { parseClientFrame, normalizeReply } from './protocol.mjs'
import { parseCommand } from './commands.mjs'
import { withAttachments } from './uploads.mjs'
import { randomUUID } from 'node:crypto'

export function createHub({ store, registry, log = () => {}, control = {}, rcUrl = () => null }) {
  const phones = new Set()
  const bridges = new Map()   // session name → ws
  const pending = new Map()   // session name → deliveries waiting for its bridge
  const states = new Map()    // session name → 'idle' | 'thinking'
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
  }

  function setState(name, state) {
    if (!name || stateOf(name) === state) return
    states.set(name, state)
    // A turn's end clears what it was doing (but not "needs you": that comes after it); a new turn clears everything.
    if (state === 'thinking' || !/^needs_/.test(activities.get(name) || '')) activities.delete(name)
    if (name === registry.active) toPhones({ type: 'status', state }) // v1 phones: the active session's state
    publishSessions()
  }

  /** Spoken by the phone, not stored: the hub's own short answers ("Switched to demo."). */
  const announce = (said, extra = {}) => toPhones({ type: 'announce', said, ...extra })

  function deliver(name, d) {
    const ws = bridges.get(name)
    if (ws?.readyState === 1) return send(ws, { type: 'deliver', ...d })
    const q = pending.get(name) || []
    q.push(d)
    pending.set(name, q)
  }

  /**
   * `images`: pictures already saved for the session (src/uploads.mjs); Claude gets their paths with the words.
   * `typed`: written in the app, so never a voice command ("goodbye" or "back" typed there is for Claude).
   */
  function say(text, id = null, images = [], { typed = false } = {}) {
    const command = images.length || typed ? null : parseCommand(text, registry.names)
    if (command) return runCommand(command)
    const name = registry.active
    if (!name) { announce('There is no session yet. Make one in the app.'); return null }
    const msgId = id || `m-${randomUUID().slice(0, 8)}`
    const m = store.append({ from: 'you', id: msgId, text, session: name, unprompted: false,
      ...(images.length ? { images: images.map(p => `/upload/${name}/${p.split('/').pop()}`) } : {}) })
    toPhones(asWire(m))
    deliver(name, { id: msgId, text: withAttachments(text, images), ...(images.length ? { files: images } : {}) })
    setState(name, 'thinking')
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

  function recordAnswer(name, m) {
    toPhones(asWire(m))
    if (name && name !== registry.active) { lastAnswered = name; publishSessions() }
    setState(name, 'idle')
  }

  /**
   * The `reply` tool, from session `name`'s bridge. `replyId` names one call of the tool (its tool-use id when Claude
   * Code gives it): the same call sent again (a slow ack, a retry) is not stored twice.
   */
  function reply(name, args, replyId = null) {
    const seen = replyId ? store.messages.find(m => m.src === replyId && m.session === name) : null
    if (seen) { log(`→ ${name}: a repeat of ${replyId}, ignored`); return seen }
    const m = store.append({ ...normalizeReply(args), session: name, ...(replyId ? { src: replyId } : {}) })
    recordAnswer(name, m)
    log(`→ ${name}: ${m.speak.slice(0, 80)}`)
    return m
  }

  /** From a script, or a session's Stop hook (from: "claude", session: its name). */
  function notice({ speak, text, from, session, src }) {
    const s = String(speak || '').trim()
    const t = String(text || '').trim()
    if (!s && !t) throw new Error('notice needs speak or text')
    const name = session && registry.get(session) ? session : null
    const m = store.append({ ...normalizeReply({ speak: s, text: t }), from: from === 'claude' ? 'claude' : 'notice', session: name,
      ...(typeof src === 'string' && src ? { src: src.slice(0, 80) } : {}) })
    if (m.from === 'claude') recordAnswer(name, m)
    else toPhones(asWire(m))
    log(`→ ${m.from}${name ? ` ${name}` : ''}: ${m.speak.slice(0, 80)}`)
    return m
  }

  function attachPhone(ws) {
    phones.add(ws)
    ws.on('close', () => phones.delete(ws))
    ws.on('message', async raw => {
      const f = parseClientFrame(raw)
      if (f.error) return send(ws, { type: 'error', error: f.error })
      try {
        switch (f.type) {
          case 'hello':
            // A phone that knew another log (the file was lost and numbering started again) gets the whole new log.
            send(ws, { type: 'log', id: store.logId })
            for (const m of store.since(f.log && f.log !== store.logId ? 0 : f.since)) send(ws, asWire(m))
            send(ws, sessionsFrame())
            send(ws, { type: 'ready', lastSeq: store.lastSeq, state: stateOf(registry.active), active: registry.active, log: store.logId })
            break
          case 'say': say(f.text, f.id, [], { typed: f.typed === true }); break
          case 'interrupt': {
            // The app's stop button: Escape in the session's pane stops Claude's turn (its Stop hook doesn't run then,
            // so the hub ends "thinking", and any "needs you", itself). Only a busy session: Escape twice at an empty
            // prompt opens Claude Code's rewind menu, which would look like a hang.
            const name = f.session || registry.active
            if (!name || !registry.get(name)) throw new Error(`There is no session called ${name}`)
            const busy = stateOf(name) === 'thinking' || /^needs_/.test(activities.get(name) || '')
            if (!busy || !control.interrupt) break
            if (!await control.interrupt(name)) throw new Error(`Couldn't stop it: ${name} didn't take the key`)
            setState(name, 'idle'); setActivity(name, null); log(`stopped ${name}'s turn`)
            break
          }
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
          case 'projects': send(ws, { type: 'projects', list: control.projects?.() ?? [] }); break
          case 'project': send(ws, { type: 'project', ...(await control.project?.(f.dir)) ?? { dir: f.dir } }); break
          case 'conversations': send(ws, { type: 'conversations', dir: f.dir, list: control.conversations?.(f.dir) ?? [] }); break
          case 'history': {
            // control.history: a list, or a page {items, more}; `before` asks for the page before that time.
            const opts = { ...(f.before ? { before: f.before } : {}), ...(f.limit ? { limit: f.limit } : {}) }
            const h = control.history?.(f.session, opts) ?? []
            send(ws, { type: 'history', session: f.session, items: Array.isArray(h) ? h : h.items,
              ...(f.before ? { before: f.before } : {}), more: !Array.isArray(h) && !!h.more })
            break
          }
        }
      } catch (e) {
        send(ws, { type: 'error', error: e.message })
      }
    })
  }

  function attachBridge(ws, name) {
    if (!registry.get(name)) { send(ws, { type: 'error', error: `unknown session ${name}` }); return ws.close() }
    bridges.get(name)?.close()
    bridges.set(name, ws)
    log(`bridge up: ${name}`)
    ws.on('close', () => { if (bridges.get(name) === ws) { bridges.delete(name); publishSessions(); log(`bridge down: ${name}`) } })
    ws.on('message', raw => {
      let j
      try { j = JSON.parse(String(raw)) } catch { return }
      if (j.type === 'reply') {
        try {
          const m = reply(name, j.args || {}, typeof j.replyId === 'string' && j.replyId ? j.replyId.slice(0, 80) : null)
          send(ws, { type: 'replied', call: j.call, seq: m.seq, phones: phones.size })
        } catch (e) {
          send(ws, { type: 'replied', call: j.call, error: e.message })
        }
      }
    })
    for (const d of pending.get(name) || []) send(ws, { type: 'deliver', ...d })
    pending.delete(name)
    publishSessions()
  }

  return {
    attachPhone, attachBridge, say, reply,
    get active() { return registry.active }, notice, setState, setActivity, switchTo, publishSessions,
    get state() { return stateOf(registry.active) },
    get clients() { return phones.size },
    get lastAnswered() { return lastAnswered },
  }
}
