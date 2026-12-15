// The middle: phones on one side, several Claude Code sessions (each through its bridge) on the other.
// One session is active: what the owner says goes there. Answers from any session reach the phone, tagged with the
// session; the hub remembers which other session answered last, so "go there" (or a double tap) jumps to it.
import { parseClientFrame, normalizeReply, firstSentences, MAX_TEXT } from './protocol.mjs'
import { parseCommand } from './commands.mjs'
import { withAttachments, saveFiles } from './uploads.mjs'
import { randomUUID } from 'node:crypto'
import { Outbox, SeenIds, SavedPrompts, payload } from './outbox.mjs'
import { SpokenBlocks, TranscriptTail, textBlocks } from './follow.mjs'
import { REPLACED, CHIEF_ONLY } from './link.mjs'
import { validName } from './sessions.mjs'
import { NOTE_KINDS } from './chief-day.mjs'
import { BRIEF_KINDS, BRIEF_PAGE, listed } from './chief-briefs.mjs'
import { fromSession } from './delivery.mjs'
import { wire } from './chat.mjs'
import { samePrompt, wirePrompt, spokenPrompt, paneShows, parsePane, keysFor, dialogText } from './approvals.mjs'
import { PHONE_KEY_NEEDED } from './phone-keys.mjs'
import { since } from './clock.mjs'

/** A prompt the pane has stopped showing this many looks in a row (one every few seconds) was answered elsewhere. */
export const PROMPT_MISSES = 2
/** A prompt is first looked for in the pane after this long (Claude Code may still be drawing it). */
export const PROMPT_LOOK_AFTER_MS = 3000

/** How long Claude Code must say a session is idle before a "thinking" the hub still shows is ended (item 3). */
export const STUCK_MS = 15_000
/** Unconfirmed words are sent again this often, this many sends in all; words older than KEEP_MS are dropped (review 1). */
export const RESEND_MS = 30_000
export const MAX_TRIES = 3
export const KEEP_MS = 60 * 60_000
const SEEN_SAYS = 500
/**
 * The hub shows idle but Claude Code says busy (a hub restart, a bridge back mid-turn, a turn the hub missed): after
 * two looks this far apart it shows thinking; never this soon after the hub itself ended a turn or he stopped one,
 * while Claude Code's own record catches up (test drive, 2026-12-11).
 */
export const BUSY_MS = 4000
export const IDLE_GRACE_MS = 10_000
/** A session made from the phone this recently whose bridge isn't up yet is "starting", not "not running" (round 3). */
export const NEW_SESSION_GRACE_MS = 90_000

/** In a call, the followed transcript is read this often (a stat, and the new bytes only). */
export const FOLLOW_MS = 400

/**
 * The chief's "thinking" ends when his hooks (on his machine) have posted nothing for this long: a Stop post that never
 * arrived would leave it on for good, and the watchdog can't read his pane (review, 2026-12-13).
 */
export const CHIEF_QUIET_MS = 10 * 60_000

/** A proposal of the chief's not answered in this long expires, and he is told (DECISIONS 66). */
export const PROPOSAL_TTL_MS = 24 * 60 * 60_000
/** At most this many wait at once: one more is refused (his phone's list stays readable). */
export const MAX_PROPOSALS = 20
/** A proposal's message and its why, at most (review, 2026-12-12: he must read all of it on his phone before Approve). */
export const MAX_PROPOSAL = 1200
export const MAX_WHY = 300

/** What a session's hooks say it is doing (src/activity.mjs), in words: the app's core/ChatText.kt `doing`. */
const DOING = { coding: 'Editing code', testing: 'Running tests', reading: 'Reading files', searching: 'Searching the code',
  terminal: 'Running a command', git_commit: 'Committing', git_merge: 'Merging', agent_spawn: 'Sending out a helper',
  needs_approval: 'Waiting for the owner\'s OK', needs_input: 'Waiting for the owner' }
/** A kept file's address on the hub, from the last two parts of its path (hubd passes its own, which checks the folder). */
const defaultImageUrl = p => { const m = String(p).match(/\/([a-z0-9-]{1,24})\/([\w.-]{1,80})$/); return m ? `/upload/${m[1]}/${m[2]}` : null }
/** An answer's first line, without markdown's marks at its start (the app's core/Overview.kt `firstLine`). */
const firstLine = text => String(text ?? '').split('\n').map(l => l.trim().replace(/^[#>*\- ]+/, '')).find(Boolean)?.slice(0, 200) ?? ''

/**
 * `outbox`: words waiting for a session's bridge to confirm them (src/outbox.mjs, on disk in the hub).
 * `liveStatus(name)`: Claude Code's own status for the session ('idle', 'busy', 'waiting' …, or null), for the watchdog.
 * `transcriptOf(name)`: the session's transcript file (null: unknown), followed in a call so Claude is heard as it writes.
 * `savedPrompts`: the open prompts on disk (src/outbox.mjs), so a restart keeps their buttons and the words held behind them.
 * `chief`: the chief's session name (Bolin, DECISIONS 64), or null. His bridge runs on another machine (src/auth.mjs
 * bridgeAccess); he is not in the registry or the sessions list: phones get him in a `chief` frame, talk to him with say
 * addressed to his name, and every other session can tell him things (`tell`, the bridges' tell_bolin).
 * `savedProposals`: the chief's proposals waiting for the owner's OK, on disk (same shape of store as `savedPrompts`).
 * `day`: the chief's day log (src/chief-day.mjs, DECISIONS 74), or null: what passes through the hub for him is written
 * down, and his note_day.
 * `briefs`: the chief's briefs (src/chief-briefs.mjs, DECISIONS 76), or null: what he sends with his `brief` tool.
 * `mind`: the chief's status for the Mind view (src/chief-mind.mjs, DECISIONS 95), or null: what his machine PUTs at /chief/mind.
 * `phoneKeys`: the phones' own keys (src/phone-keys.mjs, DECISIONS 80), or null: then no phone-only action is taken.
 * `feeds`: the chief's project feeds (src/chief-feeds.mjs, DECISIONS 87), or null: what he PUTs at /chief/feeds/<name>.
 * `assets`: assets review (src/assets-review.mjs, request 36), or null: the sets the chief PUTs at /chief/assets/<set>.
 * `uploadsDir`: where files are kept (src/uploads.mjs), or null: then a reply's files are refused. `imageUrl(path)`: a
 * file kept there → the address the phones fetch it from (/upload/<session>/<file>), or null.
 */
export function createHub({ store, registry, log = () => {}, control = {}, rcUrl = () => null,
  outbox = new Outbox(), liveStatus = () => null, now = Date.now, startGraceMs = 5000,
  transcriptOf = () => null, followEveryMs = FOLLOW_MS, seen = new SeenIds(), chat = null, usage = null,
  savedPrompts = new SavedPrompts(), crashes = null, chief = null, savedProposals = new SavedPrompts(), day = null, briefs = null, phoneKeys = null, feeds = null, mind = null, assets = null,
  uploadsDir = null, imageUrl = defaultImageUrl }) {
  const startedAt = now()      // just after a start, a missing bridge is reconnecting, not "not running"
  const madeAt = new Map()     // session name → when it was made from the phone, until its bridge is first up (round 3)
  const seenSays = new Map()   // say ids already handled (commands too, which are not stored), oldest first
  // `seen`: the same ids on disk (src/outbox.mjs), so a phone re-sending one after a hub restart is not run again
  const phones = new Set()
  const bridges = new Map()   // session name → ws
  const receipts = new WeakSet() // bridges that confirm each delivery ({type:'delivered', id})
  const bridgeStarted = new WeakMap() // bridge → when its process started (0: not said)
  const states = new Map()    // session name → 'idle' | 'thinking'
  const idleSeen = new Map()  // session name → when Claude Code was first seen idle while the hub shows it thinking
  const busySeen = new Map()  // session name → when Claude Code was first seen busy while the hub shows it idle
  const idleAt = new Map()    // session name → when the hub last ended a turn (or he stopped one)
  let lastAnswered = null     // another session that answered since we left it
  const inCall = new Set()    // phones in a call (conversation mode): {type:'call', on}
  const follows = new Map()   // session name → { tail, timer }: its transcript, followed while a call is on
  const spokenBy = new Map()  // session name → SpokenBlocks: what its current (or last) turn has had spoken
  // session name → { muted, waitFor }: he talked over Claude in this turn (kept apart from the follow, which a phone
  // reconnecting ends and starts again; review of round 2, 2026-12-11). A turn starting or ending clears it.
  const hushed = new Map()
  // Sessions whose current turn a session's line started (the chief's question, ask_session): not the owner's, so in a
  // call nothing of it is spoken. Cleared when the turn ends or his own words go in (review, 2026-12-12).
  const sessionTurn = new Set()
  let chiefHeard = null       // when the chief last answered (a reply), for the phones' chief frame
  let chiefAt = null          // when his hooks last changed his state or step (DECISIONS 74: his live line)
  let chiefHookAt = null      // when his hooks last posted anything (the same step again too): CHIEF_QUIET_MS

  /** A session words may go to and a bridge may name: one in the registry, or the chief. */
  const known = name => !!registry.get(name) || (!!chief && name === chief)
  /** His name as said and written ("Bolin"). */
  const chiefTitle = () => chief ? `${chief[0].toUpperCase()}${chief.slice(1)}` : ''

  const send = (ws, obj) => { if (ws.readyState === 1) ws.send(JSON.stringify(obj)) }
  const toPhones = obj => { for (const ws of phones) send(ws, obj) }
  /** A block said mid-turn in a call: spoken by the phones in the call; others show it, marked said (test drive). */
  const toPhonesLive = obj => { for (const ws of phones) send(ws, inCall.has(ws) || obj.said ? obj : { ...obj, said: true }) }
  const stateOf = name => states.get(name) || 'idle'
  const asWire = m => ({ type: 'message', ...m })

  /**
   * The chat list (src/chat.mjs, DECISIONS 56): what the hub says itself goes in at once, under the id the transcript's
   * copy will carry. Its failure never stops a message.
   */
  const toChat = (name, item) => { if (chat && name) chat.add(name, item).catch(e => log(`chat ${name}: ${e.message}`)) }
  /** Items added or changed in a session's list, to every phone. */
  const publishChat = (session, items) => toPhones({ type: 'chat', session, items: items.map(i => wire(i)) })

  function sessionsFrame() {
    return {
      type: 'sessions',
      active: registry.active,
      previous: registry.previous,
      lastAnswered,
      // the chief has his own place in the app (his frame), never the sidebar or Projects (DECISIONS 64)
      list: registry.sessions.filter(s => s.name !== chief).map(s => ({
        name: s.name, dir: s.dir, state: stateOf(s.name), connected: bridges.has(s.name), rcUrl: rcUrl(s),
        activity: activities.get(s.name) ?? null,
        prompt: wirePrompt(frontOf(s.name)) ?? null,
      })),
    }
  }
  /**
   * The chief: his name, whether his bridge is up, when he last answered (ms; null: not since the hub started), and his
   * live line from his hooks (DECISIONS 74): `state` (thinking | idle; null until his hooks first report), `activity`
   * (his current step, as a session's) and `activityAt` (when either last changed: "Idle since 6:05 PM").
   */
  const chiefFrame = () => ({ type: 'chief', name: chief, connected: bridges.get(chief)?.readyState === 1, lastActivity: chiefHeard,
    state: states.get(chief) ?? null, activity: activities.get(chief) ?? null, activityAt: chiefAt })
  // Sent with every sessions list (and so on each change: his bridge up or down, his answer).
  const publishSessions = () => { toPhones(sessionsFrame()); if (chief) toPhones(chiefFrame()) }

  /** Bolin's day (DECISIONS 74): one entry written down and sent to the phones as it happens. Never stops what it records. */
  function dayAdd(kind, text, session = null) {
    if (!chief || !day) return null
    try {
      const e = day.add({ kind, text, session })
      toPhones({ type: 'chiefDay', entries: [e], added: true })
      return e
    } catch (err) { log(`chief's day: ${err.message}`); return null }
  }

  // What each session is doing, from its hooks (src/activity.mjs), for Bolin; cleared when a turn ends.
  const activities = new Map()

  // ---- permission prompts and Claude's questions (src/approvals.mjs, DECISIONS 56) ----
  // session name → its prompts, oldest first: { id, kind, tool, detail, match, question, options, at (the hook's clock),
  // since (the hub's, as the front one), misses, busy, dialog (the dialog's text when first seen on screen) }. Only the
  // first is shown and answered: Claude Code shows parallel calls' dialogs one at a time, in order (review 1: the phone
  // showed the second while the pane showed the first). Answered only by the phone's buttons, with keys in the pane
  // while it still shows that prompt.
  const prompts = new Map()
  const frontOf = name => prompts.get(name)?.[0]
  // Sessions whose pane is being looked at before the words kept for them go (a bridge just up): nothing is sent meanwhile.
  // (a count: a bridge reconnecting mid-look starts a second look, and the first ending must not end the hold; review)
  const looking = new Map()
  /** Words for the session wait: a prompt is open, or its pane is being looked at for one. */
  const holding = name => !!frontOf(name) || looking.has(name)

  /**
   * Kept on disk at every change (test drive round 4, 2026-12-11: a restart forgot an open prompt, then sent the words
   * held behind it into the dialog). Only what says which prompt it is; a failed write never stops the hub.
   */
  const KEPT = ['id', 'kind', 'tool', 'detail', 'match', 'question', 'options', 'at', 'dialog']
  function savePrompts() {
    const out = {}
    for (const [name, q] of prompts) out[name] = q.map(p => Object.fromEntries(KEPT.filter(k => p[k] !== undefined).map(k => [k, p[k]])))
    try { savePrompts.store?.save(out) } catch (e) { log(`prompts: ${e.message}`) }
  }
  // At start: the prompts open when the hub stopped, for sessions still there. Their words stay held; the pane is looked
  // at again (checkPrompts), and one it no longer shows is dropped after PROMPT_MISSES looks.
  for (const [name, q] of Object.entries(savedPrompts.load())) {
    if (!registry.get(name) || !Array.isArray(q)) continue
    const ok = q.filter(p => p && typeof p.id === 'string' && typeof p.kind === 'string').map(p => ({ ...p, since: now(), misses: 0 }))
    if (ok.length) prompts.set(name, ok)
  }
  savePrompts.store = savedPrompts
  // written again at once: entries for sessions removed meanwhile go now, not with the next prompt (review)
  savePrompts()
  if (prompts.size) log(`prompts kept from before the restart: ${[...prompts.keys()].join(', ')}`)

  /** The front prompt is new: shown, and said once. */
  function showFront(name) {
    const p = frontOf(name)
    publishSessions()
    if (!p) return
    p.since = now(); p.misses = 0
    announce(spokenPrompt(name, p), { kind: p.kind, session: name, prompt: wirePrompt(p) })
    log(`${name} asks: ${p.tool ?? ''} ${(p.detail ?? p.question ?? '').slice(0, 80)}`)
  }

  function openPrompt(name, p, at) {
    const q = prompts.get(name) ?? []
    if (q.some(x => samePrompt(x, p))) return
    q.push({ ...p, id: `a-${randomUUID().slice(0, 8)}`, at: Number.isFinite(at) ? at : null, since: now(), misses: 0 })
    prompts.set(name, q)
    savePrompts()
    if (q.length === 1) showFront(name)
  }

  /** The front prompt is done (answered, or gone from the screen): the next one, if any, is shown. */
  function dropFront(name, why) {
    const q = prompts.get(name)
    if (!q?.length) return false
    q.shift()
    log(`${name}: prompt cleared (${why})`)
    if (!q.length) prompts.delete(name)
    savePrompts()
    showFront(name)
    release(name)
    return true
  }

  function clearPrompts(name, why) {
    if (!prompts.delete(name)) return false
    savePrompts()
    log(`${name}: prompts cleared (${why})`)
    release(name)
    return true
  }

  /**
   * From the activity hook. `prompt`: what a PermissionRequest hook read (needs_approval / needs_input); `at`: when the
   * hook ran (its clock), so a post from before a prompt opened (both hooks run in the background) cannot clear it.
   */
  function setActivity(name, activity, { prompt = null, at = null } = {}) {
    if (!name) return
    // The chief's step (DECISIONS 74): shown on his line only. His dialogs and pane are on his machine: no prompts here.
    if (chief && name === chief) {
      chiefHookAt = now()
      if ((activities.get(name) ?? null) === activity) return
      if (activity) activities.set(name, activity); else activities.delete(name)
      chiefAt = now()
      return publishSessions()
    }
    const q = prompts.get(name)
    if (/^needs_/.test(activity || '')) {
      if (prompt) openPrompt(name, prompt, at)
      // The Notification that follows a prompt (a question's says "permission" too) changes nothing.
      else if (q?.length) return
      // No hook said what it is (a session started before the hook was there): read the dialog from the pane.
      else if (activity === 'needs_approval') lookAtPane(name)
    } else if (q?.length) {
      // Another tool started: the prompts opened before its hook ran are done.
      const keep = q.filter(p => Number.isFinite(at) && p.at != null && at < p.at)
      if (keep.length === q.length) return
      const front = q[0]
      if (keep.length) prompts.set(name, keep); else prompts.delete(name)
      savePrompts()
      if (!keep.length) release(name)
      log(`${name}: ${q.length - keep.length} prompt(s) cleared (the session moved on)`)
      if (keep[0] && keep[0] !== front) showFront(name)
      else if ((activities.get(name) ?? null) === activity) publishSessions()
    }
    if ((activities.get(name) ?? null) === activity) return
    if (activity) activities.set(name, activity); else activities.delete(name)
    publishSessions()
    // A compaction takes a minute or more with no answer: say so, so it does not look like a lost turn (item 9).
    if (activity === 'compacting') announce(`${name} is compacting.`, { kind: 'compacting', session: name })
  }

  /** What the pane shows now; null when it could not be read (not the same as "no dialog"). */
  async function paneOf(name) {
    try { const p = await control.pane(name); return typeof p === 'string' ? p : null } catch { return null }
  }

  async function lookAtPane(name) {
    if (!control.pane) return
    const p = parsePane(await paneOf(name))
    if (p && !prompts.get(name)?.length) openPrompt(name, p, null)
  }

  /**
   * The phone's Approve / Deny, or an option's number: the keys go to the pane only if it shows this prompt, as the
   * same dialog first seen there, on two looks in a row (review 1). Deny is Escape, which ends Claude's turn (no Stop
   * hook then): the hub ends "thinking" itself.
   */
  async function answerPrompt(name, id, choice) {
    const p = frontOf(name)
    if (!p || p.id !== id || p.busy) { publishSessions(); throw new Error(`That prompt is no longer waiting in ${name}.`) }
    const keys = keysFor(p, choice)
    if (!keys) throw new Error(`That isn't an answer to ${name}'s prompt.`)
    if (!control.pane || !control.keys) throw new Error('This hub cannot answer prompts.')
    p.busy = true
    try {
      const pane = await paneOf(name)
      if (pane == null) throw new Error(`Couldn't read ${name}'s window; nothing was sent.`)
      const d = dialogText(pane)
      if (!paneShows(pane, p) || (p.dialog && p.dialog !== d)) {
        p.busy = false; dropFront(name, 'not on screen when answered')
        throw new Error(`${name} isn't showing that prompt any more; nothing was sent.`)
      }
      if (!p.dialog) { p.dialog = d; savePrompts() }
      // Just before the key: still the same dialog (not answered at the terminal, another not opened in its place).
      if (dialogText(await paneOf(name)) !== d) throw new Error(`${name}'s window changed; nothing was sent.`)
      if (!await control.keys(name, keys)) throw new Error(`Couldn't answer it: ${name} didn't take the key.`)
      p.busy = false
      log(`${name}: answered ${choice} (${keys.join(' ')})`)
      if (choice === 'deny') {
        // Words held behind the prompt go in as it clears: then the session has a turn to take, not an idle one.
        const held = outbox.has(name)
        clearPrompts(name, 'denied'); setState(name, held ? 'thinking' : 'idle'); setActivity(name, null); publishSessions()
      }
      else { activities.set(name, 'working'); dropFront(name, `answered ${choice}`) }
    } finally { p.busy = false }
  }

  /** Every few seconds (checkStuck): a prompt the pane stopped showing was answered there, or the turn moved on. */
  function checkPrompts() {
    if (!control.pane) return
    for (const [name, q] of prompts) {
      const p = q[0]
      if (!p || p.busy || p.looking || since(now(), p.since) < PROMPT_LOOK_AFTER_MS) continue
      p.looking = true
      paneOf(name).then(pane => {
        p.looking = false
        if (frontOf(name) !== p || p.busy || pane == null) return     // a capture that failed is not a miss
        if (!p.dialog && paneShows(pane, p)) { p.dialog = dialogText(pane); savePrompts() }
        p.misses = paneShows(pane, p, { strict: false }) ? 0 : p.misses + 1
        if (p.misses >= PROMPT_MISSES) dropFront(name, 'no longer on screen')
      })
    }
  }

  /**
   * `found`: not a new turn but one already on that the hub had missed (Claude Code says busy: a restart, a bridge back
   * mid-turn): a prompt open in it stays (round 4, 2026-12-11).
   */
  function setState(name, state, { found = false } = {}) {
    // (the chief's first report counts even when it is "idle": his line shows it, DECISIONS 74)
    if (chief && name === chief) chiefHookAt = now()
    if (!name || (stateOf(name) === state && !(chief && name === chief && !states.has(name)))) return
    states.set(name, state)
    if (chief && name === chief) chiefAt = now()
    sessionTurn.delete(name)
    idleSeen.delete(name); busySeen.delete(name)
    if (state === 'idle') idleAt.set(name, now())
    // A new turn, or the end of one: no dialog is open any more.
    if (!found) clearPrompts(name, `turn ${state === 'thinking' ? 'started' : 'ended'}`)
    // A turn starts: nothing of it is spoken yet; in a call, Claude is heard as it writes. A turn ends: the last of it.
    // (what he talked over stays unspoken in the old turn's last look, then the mute ends with it)
    if (state === 'thinking') { stopFollow(name); hushed.delete(name); spokenBy.delete(name); if (name === registry.active && inCall.size) follow(name) }
    else { stopFollow(name); hushed.delete(name) }
    // A turn's end clears what it was doing (but not "needs you": that comes after it); a new turn clears everything.
    if (state === 'thinking' || !/^needs_/.test(activities.get(name) || '')) activities.delete(name)
    if (name === registry.active) toPhones({ type: 'status', state }) // v1 phones: the active session's state
    publishSessions()
  }

  // ---- in a call: speak as Claude writes (src/follow.mjs) ----

  /** Follow a session's transcript from its end: each new text block is spoken as it lands. */
  function follow(name) {
    if (follows.has(name)) return
    let file = null
    try { file = transcriptOf(name) } catch {}
    if (!file) return
    if (!spokenBy.has(name)) spokenBy.set(name, new SpokenBlocks())
    const f = { tail: new TranscriptTail(file), timer: setInterval(() => readFollowed(name), followEveryMs) }
    f.timer.unref?.()
    follows.set(name, f)
    log(`following ${name} (a call)`)
  }

  /** What the followed transcript gained since the last look: each block not spoken yet goes to the phones. */
  function readFollowed(name) {
    const f = follows.get(name)
    if (!f) return
    let rows = []
    try { rows = f.tail.read() } catch (e) { log(`following ${name}: ${e.message}`); return }
    const spoken = spokenBy.get(name)
    const blocks = []
    for (const r of rows) {
      // a turn the chief's question started: written, never spoken (counted as spoken, so the Stop hook won't either)
      if (sessionTurn.has(name)) { for (const b of textBlocks([r])) spoken.add(b); continue }
      // He talked over Claude: what it goes on writing for his old message is not said (counted as spoken), from the
      // moment he started (`muted`, the phone's barge) until his new message shows in the transcript (queued, or a new
      // turn); what follows that answers him. Claude Code's queue-operation row (written ~40 ms after delivery, with the
      // channel text) is not that: Claude hasn't seen his words yet (round 2, 2026-12-11).
      const h = hushed.get(name)
      if (h && (h.waitFor || h.muted)) {
        if (h.waitFor && r?.type !== 'assistant' && r?.type !== 'queue-operation' && JSON.stringify(r).includes(h.waitFor)) hushed.delete(name)
        else { for (const b of textBlocks([r])) spoken.add(b); continue }
      }
      blocks.push(...textBlocks([r]))
    }
    for (const b of blocks) {
      // by row id (the same short words in two rows are both said), or words the hook or a reply said ahead of it
      if (spoken.rowSpoken(b)) continue
      spoken.add(b)
      // `live`: said mid-turn, more may follow (the phone waits for the turn's end before it listens again)
      const m = store.append({ ...normalizeReply({ text: b.text }, { live: true }), session: name, live: true, ...(b.id ? { src: b.id } : {}) })
      recordAnswer(name, m, { live: true })
      if (b.id) toChat(name, { id: b.id, role: 'claude', text: b.text, ts: m.ts })
      log(`→ ${name} (as it wrote): ${m.speak.slice(0, 80)}`)
    }
  }

  /** Stop following, after one last look (the turn's last block may have just landed). */
  function stopFollow(name) {
    const f = follows.get(name)
    if (!f) return
    readFollowed(name)
    clearInterval(f.timer)
    follows.delete(name)
  }

  /** A phone's call on or off: the first one on follows the active session if it is working; the last one off stops. */
  function setCall(ws, on) {
    const was = inCall.size > 0
    if (on) inCall.add(ws); else inCall.delete(ws)
    if (!was && inCall.size && stateOf(registry.active) === 'thinking') follow(registry.active)
    if (was && !inCall.size) for (const name of [...follows.keys()]) { clearInterval(follows.get(name).timer); follows.delete(name) }
  }

  /**
   * The phone heard him start talking over Claude (`on`), or that it was nothing (`on: false`, no words came): from
   * now the old turn's writing is not spoken, until his words show in the transcript (or the turn ends).
   */
  function barge(name, on) {
    if (!name || stateOf(name) !== 'thinking') return
    const h = hushed.get(name) ?? {}
    if (on) hushed.set(name, { ...h, muted: true })
    else if (!h.waitFor) hushed.delete(name)
  }

  /**
   * He is talking over Claude in this session (the barge mute), or waiting for his new words to land: what Claude says
   * now is shown, marked said, and not spoken; its words count as spoken, so its row is not said later (round 4).
   */
  function quiet(name) {
    const h = hushed.get(name)
    // Only while a call is on: a call ended mid-barge (no "barge off" sent) must not silence the rest of the turn (review).
    if (!inCall.size || !h || !(h.muted || h.waitFor)) return false
    if (!spokenBy.has(name)) spokenBy.set(name, new SpokenBlocks())
    return true
  }

  /** Already spoken in this session's turn (by row id or words): the Stop hook or a reply must not say it again. */
  function alreadySpoken(name, { id = null, text = '' }) {
    if (follows.has(name)) readFollowed(name)
    return spokenBy.get(name)?.has({ id, text }) ?? false
  }

  /**
   * Spoken by the phone, not stored: the hub's own short answers ("Switched to demo."). `to`: only the phone that spoke
   * (its "Queued", its "Call ended"), so another phone's call does not hear them (test drive round 4, 2026-12-11).
   */
  const announce = (said, extra = {}, to = null) => to ? send(to, { type: 'announce', said, ...extra }) : toPhones({ type: 'announce', said, ...extra })

  /**
   * Words to a session: kept (on disk) until its bridge confirms them; an older bridge without receipts is sent to once.
   * While a prompt waits in the session they stay in the outbox, so his words never answer it (DECISIONS 56: never
   * approved by voice; round 3, 2026-12-11), and go when it clears (`release`).
   */
  function deliver(name, d) {
    const ws = bridges.get(name)
    const up = ws?.readyState === 1
    if (up && !receipts.has(ws) && !holding(name)) return send(ws, { type: 'deliver', ...d })
    outbox.add(name, { ...d, at: now(), tries: 0, sent: 0 })
    pump(name)
  }

  /** The session's prompts are all gone: the words held behind them go in now. */
  function release(name) {
    if (holding(name) || !outbox.has(name)) return
    const ws = bridges.get(name)
    if (ws?.readyState !== 1) return
    if (receipts.has(ws)) return pump(name)
    for (const d of outbox.of(name)) send(ws, { type: 'deliver', ...payload(d) })
    outbox.clear(name)
  }

  /**
   * In order (test drive, 2026-12-11: each item had its own re-send timer, so a later one could go in first): a bridge
   * with receipts is sent only a session's first waiting words; the next go when those are confirmed (or dropped).
   */
  function pump(name) {
    const ws = bridges.get(name)
    if (ws?.readyState !== 1 || !receipts.has(ws) || holding(name)) return
    const d = outbox.of(name)[0]
    if (!d || d.tries) return
    send(ws, { type: 'deliver', ...payload(d) })
    outbox.update(name, d.id, { tries: 1, sent: now() })
  }

  /**
   * Every few seconds (from checkStuck): words older than KEEP_MS are dropped, and said; words a bridge with receipts
   * did not confirm are sent again every RESEND_MS, MAX_TRIES sends in all, then dropped and said (review 1, 2026-12-11).
   */
  function tendOutbox() {
    for (const name of outbox.names()) {
      // a session's line to the chief, too old: dropped quietly (the owner never sent it; review, 2026-12-12)
      const oldTells = outbox.removeWhere(name, d => fromSession(d.kind) && now() - d.at > KEEP_MS)
      if (oldTells) log(`${name}: dropped ${oldTells} old line(s) from sessions`)
      // the owner's approved message (DECISIONS 66): kept for the proposal's whole window, not the hour (review, 2026-12-12)
      const lapsed = d => d.kind === 'approved' && now() > (d.keepUntil ?? d.at + PROPOSAL_TTL_MS)
      for (const d of outbox.of(name).filter(lapsed)) undelivered(name, d, 'never delivered')
      outbox.removeWhere(name, lapsed)
      const old = outbox.removeWhere(name, d => d.kind !== 'approved' && now() - d.at > KEEP_MS)
      if (old) { announce(`Dropped ${old} old message${old > 1 ? 's' : ''} for ${name}.`, { kind: 'dropped', session: name }); log(`${name}: dropped ${old} old message(s)`) }
      const ws = bridges.get(name)
      // held behind a prompt: not sent, so not counted as failing to go in
      if (ws?.readyState !== 1 || !receipts.has(ws) || holding(name)) continue
      const failing = d => d.tries >= MAX_TRIES && since(now(), d.sent) >= RESEND_MS
      for (const d of outbox.of(name).filter(d => d.kind === 'approved' && failing(d))) undelivered(name, d, 'never confirmed')
      const failed = outbox.removeWhere(name, failing)
      if (failed) {
        announce(`Couldn't deliver to ${name}.`, { kind: 'undelivered', session: name }); log(`${name}: ${failed} message(s) never confirmed`)
        // Its "thinking" was for words that never got in: with nothing else behind it (no words waiting, Claude Code
        // not busy) it ends now, not stuck until the watchdog (test drive, 2026-12-11).
        if (!outbox.has(name) && stateOf(name) === 'thinking' && [null, 'idle'].includes(statusOf(name) ?? null)) setState(name, 'idle')
      }
      const d = outbox.of(name)[0]                 // only the first: the rest wait for it (pump)
      if (d && d.tries && since(now(), d.sent) >= RESEND_MS) { send(ws, { type: 'deliver', ...payload(d) }); outbox.update(name, d.id, { tries: d.tries + 1, sent: now() }) }
      else pump(name)
    }
  }

  const statusOf = name => { try { return liveStatus(name) } catch { return null } }

  /** Claude Code says busy while the hub shows idle, and the hub did not just end a turn: show thinking (item 1). */
  const busyButIdle = name => stateOf(name) === 'idle' && statusOf(name) === 'busy' && since(now(), idleAt.get(name) ?? -Infinity) >= IDLE_GRACE_MS

  /**
   * The owner's approved message for `name` (DECISIONS 66) never got in: the chief hears "[undelivered] <session>: …"
   * and the owner gets a quiet notice (shown, not spoken; review, 2026-12-12).
   */
  function undelivered(name, d, why) {
    const text = String(d.text ?? '').replace(/^\[The owner approved, via [^\]]*\]\s*/, '')
    toChiefLine(`[undelivered] ${name}: ${text}`, name)
    try { notice({ text: `Your approved message for ${name} was ${why}: ${text}`, speak: `Your approved message for ${name} was not delivered.`, silent: true }) }
    catch (e) { log(`undelivered notice: ${e.message}`) }
    log(`${name}: an approved message was ${why}`)
  }

  /** A session removed: nothing waits for it any more (review 1); the chief's proposals for it go, and he is told. */
  function forgetSession(name) {
    for (const p of [...proposals.values()].filter(p => p.session === name)) {
      dropProposal(p.id)
      toChiefLine(`[expired] ${name}: ${p.text} (the session was removed)`, name)
    }
    stopFollow(name); spokenBy.delete(name); hushed.delete(name); sessionTurn.delete(name)
    outbox.clear(name); states.delete(name); activities.delete(name); idleSeen.delete(name)
    if (prompts.delete(name)) savePrompts()
    busySeen.delete(name); idleAt.delete(name); madeAt.delete(name)
  }

  /**
   * `images`: pictures already saved for the session (src/uploads.mjs); Claude gets their paths with the words.
   * `typed`: written in the app, so never a voice command ("goodbye" or "back" typed there is for Claude).
   * `session`: the session the words were spoken to (a phone re-sending after a reconnect, a notification's reply names
   * it); else the active. One that is not there (removed) takes nothing: an error naming the session (round 4).
   * `ws`: the phone that spoke; its "Queued" and commands' answers go to it only (round 4).
   * An id already handled — stored words, or a command (never stored) — is not run, stored or delivered again (item 11,
   * review 1: a replayed "go back" switched his session).
   */
  function say(text, id = null, images = [], { typed = false, session = null, call = false, ws = null } = {}) {
    if (id && seenSays.has(id)) return seenSays.get(id)
    const stored = id && store.messages.find(m => m.from === 'you' && m.id === id)
    if (stored) { toPhones(asWire(stored)); return stored }
    if (id && seen.has(id)) { log(`say ${id}: handled before a restart, not run again`); return null }
    const r = sayOnce(text, id, images, typed, session, call, ws)
    if (id) {
      seenSays.set(id, r); if (seenSays.size > SEEN_SAYS) seenSays.delete(seenSays.keys().next().value)
      // handled: kept on disk too; failing to write it must not make the phone think it was not taken (and send it again)
      try { seen.add(id) } catch (e) { log(`say ids: ${e.message}`) }
    }
    return r
  }

  function sayOnce(text, id, images, typed, session, call, ws) {
    // Words for the chief are all for him: "go back" said on his page is never a command.
    let toChief = !!chief && session === chief
    const command = images.length || typed || toChief ? null : parseCommand(text, registry.names, { chief })
    // "Bolin, …" said in any session (DECISIONS 66): his words go to the chief, as from his page
    if (command?.cmd === 'chief') { session = chief; toChief = true }
    else if (command) return runCommand(command, ws)
    // Words naming a session that is not there (a notification's reply after it was removed) go nowhere: never to the
    // active session (test drive round 4, 2026-12-11). The phone is told; `final`: sending them again will not help.
    if (session && !known(session)) {
      const said = `There's no session called ${session}.`
      if (!typed) announce(said, { kind: 'noSession', session }, ws)
      throw Object.assign(new Error(said), { final: true })
    }
    const name = session || registry.active
    if (!name) { announce('There is no session yet. Make one in the app.', {}, ws); return null }
    const msgId = id || `m-${randomUUID().slice(0, 8)}`
    const m = store.append({ from: 'you', id: msgId, text, session: name, unprompted: false,
      ...(images.length ? { images: images.map(p => `/upload/${name}/${p.split('/').pop()}`) } : {}) })
    toPhones(asWire(m))
    toChat(name, { id: msgId, role: 'you', text, ts: m.ts, via: 'voice', ...(m.images ? { images: m.images } : {}) })
    const connected = bridges.get(name)?.readyState === 1, busy = stateOf(name) === 'thinking'
    // In a call the session is told (call="1"): it answers like a phone call, a short sentence before long work.
    deliver(name, { id: msgId, text: withAttachments(text, images), ...(images.length ? { files: images } : {}), ...(call ? { call: true } : {}) })
    // Never silent (item 2): a session that is not running, or mid-turn, is said at once. One just made from the
    // phone is starting (round 3: the grace was counted from the hub's start only).
    if (!connected) announce(now() - (madeAt.get(name) ?? -Infinity) < NEW_SESSION_GRACE_MS ? `${name} is starting; it gets this in a moment.`
      : now() - startedAt < startGraceMs ? `Reconnecting to ${name}; it gets this in a moment.`
      : `${name} isn't running; it gets this when it's back.`, { kind: 'queued', session: name }, ws)
    // The chief: his turns are reported by his own hooks from his machine (DECISIONS 74: turn start, steps, the end), not
    // started here; no "Queued for" either: he takes words mid-turn, and his answer says he is done.
    else if (!toChief) {
      // Held behind a prompt (round 3): his words wait for its buttons.
      if (frontOf(name)) announce(`${name} needs your OK first; it gets this after.`, { kind: 'queued', session: name }, ws)
      // In a call he talked over Claude to say this: "Queued for demo." would only get in the way.
      else if (busy && !call) announce(`Queued for ${name}.`, { kind: 'queued', session: name }, ws)
      // Mid-turn in a call: he talked over Claude. Catch up first, then wait for his words in the transcript. Only the
      // followed (active) session: another's transcript is not read, so nothing would ever end the wait (round 4).
      // (and only when it is followed: with no transcript to read, nothing would ever end the wait; review)
      if (call && busy && name === registry.active && follows.has(name)) { readFollowed(name); hushed.set(name, { ...hushed.get(name), waitFor: msgId }) }
      // Not behind a prompt: a new turn would clear the prompt and send his words into it (review, 2026-12-11).
      if (!frontOf(name)) setState(name, 'thinking')
      if (call && name === registry.active) follow(name)
    }
    log(`← you → ${name}: ${text.slice(0, 80)}`)
    return m
  }

  function switchTo(name, { replay = false } = {}) {
    if (!registry.switchTo(name)) { announce(`There is no session called ${name}.`); return false }
    const replaySeq = replay ? [...store.since(0)].reverse().find(m => m.session === name && m.from !== 'you')?.seq ?? null : null
    if (lastAnswered === name) lastAnswered = null
    // Only the active session is heard as it writes: another's blocks would each say "demo has an answer".
    for (const other of [...follows.keys()]) if (other !== name) stopFollow(other)
    if (inCall.size && stateOf(name) === 'thinking') follow(name)
    publishSessions()
    announce(`Switched to ${name}.`, { kind: 'switched', session: name, replaySeq })
    toPhones({ type: 'status', state: stateOf(name) })
    log(`switched to ${name}`)
    return true
  }

  /** `ws`: the phone that said it; "Call started/ended" is for that phone only (round 4). */
  function runCommand(c, ws = null) {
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
      announce(c.on ? 'Call started.' : 'Call ended.', { kind: 'conversation', on: c.on }, ws)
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
  function recordAnswer(name, m, { endsTurn = false, live = false } = {}) {
    if (live) toPhonesLive(asWire(m)); else toPhones(asWire(m))
    if (chief && name === chief) { chiefHeard = now(); publishSessions() }
    else if (name && name !== registry.active) { lastAnswered = name; publishSessions() }
    if (endsTurn) endTurn(name)
  }

  /**
   * The Stop hook's turn end. In a call where he talked over Claude and his words are not in the transcript yet, the
   * old turn ended first and Claude Code starts a new one for them next: "thinking" stays (no idle flash, test drive).
   */
  function endTurn(name) {
    if (hushed.get(name)?.waitFor) { log(`${name}: the old turn ended; his new words are next`); return }
    setState(name, 'idle')
  }

  /**
   * The `reply` tool, from session `name`'s bridge. `replyId` names one call of the tool (its tool-use id when Claude
   * Code gives it, else made by the bridge) and is kept when the bridge sends it again (a slow ack, a hub restart):
   * one already stored is not stored or shown again (item 4). Stored as `src`, which the phone matches with the history.
   */
  function reply(name, args, replyId = null, { brief = null } = {}) {
    const seen = replyId ? store.messages.find(m => m.src === replyId && m.session === name) : null
    if (seen) { log(`→ ${name}: a repeat of ${replyId}, ignored`); return seen }
    const { attachments, ...words } = args ?? {}
    const r = { ...normalizeReply(words), ...(brief ? { brief } : {}) }
    // files sent with it (2026-12-14, src/reply-files.mjs): kept in the session's upload folder, shown on the phones as
    // the owner's are (`images`, hub addresses); the bytes themselves are never stored with the message
    if (Array.isArray(attachments) && attachments.length && !uploadsDir) throw new Error('this hub does not keep files')
    const files = Array.isArray(attachments) && attachments.length ? saveFiles(uploadsDir, name, attachments) : []
    const images = files.map(imageUrl).filter(Boolean)
    // In a call its words may have been heard already as Claude wrote them: shown, not said again (`said`).
    // Matched as Claude wrote them: the transcript holds the words before they were shaped for the ear (src/ear.mjs).
    const written = (typeof args?.speak === 'string' && args.speak.trim()) || firstSentences(r.text)
    const heard = alreadySpoken(name, { text: written })
    const said = heard || quiet(name)
    // said now (not before): the row that will hold these words must not say them again
    spokenBy.get(name)?.add({ id: replyId })
    if (!heard) spokenBy.get(name)?.addSaid(written, r.text)
    const m = store.append({ ...r, session: name, ...(replyId ? { src: replyId } : {}), ...(said ? { said: true } : {}),
      ...(files.length ? { files } : {}), ...(images.length ? { images } : {}) })
    recordAnswer(name, m)
    toChat(name, { id: replyId || `r-${m.seq}`, role: 'claude', text: m.text, ts: m.ts, ...(images.length ? { images } : {}) })
    // his answer to the owner, its first line, in his day (DECISIONS 74); a brief is written down as one (DECISIONS 76)
    if (chief && name === chief && !brief) dayAdd('reply', firstLine(m.text) || m.speak)
    log(`→ ${name}: ${m.speak.slice(0, 80)}`)
    return m
  }

  /**
   * From a script, or a session's Stop hook (from: "claude", session: its name). `silent`: shown, never spoken (marked
   * said; the watcher's "resolved" notices, src/watch.mjs).
   */
  function notice({ speak, text, from, session, src, silent = false }) {
    const s = String(speak || '').trim()
    const t = String(text || '').trim()
    if (!s && !t) throw new Error('notice needs speak or text')
    const name = session && registry.get(session) ? session : null
    // The Stop hook's answer, all heard already as Claude wrote it (a call): the turn ends, nothing is said again.
    // Matched by its words only: the hook can run before the final row is written, and then names an earlier row.
    if (from === 'claude' && name && alreadySpoken(name, { text: t || s })) {
      endTurn(name)
      log(`→ claude ${name}: the turn's end, already spoken`)
      return { spoken: true }
    }
    // He talked over Claude: the old turn's last words are shown, marked said, not spoken over him (round 4).
    const hush = from === 'claude' && name && quiet(name)
    // Spoken now: the final row, landing after this, must not be spoken again as Claude's writing.
    if (from === 'claude' && name) spokenBy.get(name)?.addSaid(t || s)
    const m = store.append({ ...normalizeReply({ speak: s, text: t }), from: from === 'claude' ? 'claude' : 'notice', session: name,
      ...(typeof src === 'string' && src ? { src: src.slice(0, 80) } : {}), ...(hush || silent === true ? { said: true } : {}) })
    if (m.from === 'claude') recordAnswer(name, m, { endsTurn: true })
    else toPhones(asWire(m))
    // The Stop hook's answer under its row's id (matched by words if the row turns out another); a script's, a note.
    toChat(name, m.from === 'claude' ? { id: m.src || `n-${m.seq}`, role: 'claude', text: m.text, ts: m.ts }
      : { id: `n-${m.seq}`, role: 'note', text: m.text, ts: m.ts })
    log(`→ ${m.from}${name ? ` ${name}` : ''}: ${m.speak.slice(0, 80)}`)
    return m
  }

  /**
   * tell_bolin (DECISIONS 64): a line from session `from` to the chief, put in as a channel message from its name
   * ("[from demo] …"), so he knows the why of what he sees. Kept like the owner's words (the outbox, on disk, an hour)
   * while he is away, and delivered when his bridge is back: `queued` says so. In his chat list as a note.
   */
  function tell(from, text) {
    if (!chief) throw new Error('There is no chief on this hub (GOBLIN_CHIEF_SESSION is not set).')
    if (from === chief) throw new Error('The chief does not tell himself.')
    if (!registry.get(from) || !validName(from)) throw new Error(`unknown session ${from}`)
    const t = oneLine(text)
    const line = `[from ${from}] ${t}`
    const id = `t-${randomUUID().slice(0, 8)}`
    const queued = bridges.get(chief)?.readyState !== 1
    // marked: a session's line, not the owner's words (the chief's bridge says so to Claude, src/delivery.mjs)
    deliver(chief, { id, text: line, kind: 'tell', from })
    toChat(chief, { id, role: 'note', text: line })
    // kind by where it came from: a session's line is a tell, whatever it says ("[alert] …" too; review, 2026-12-13)
    dayAdd('tell', t, from)
    log(`${from} → ${chief}${queued ? ' (kept: he is away)' : ''}: ${t.slice(0, 80)}`)
    return { id, queued }
  }

  /** A session's line, on one line: a newline or control character can't start a faked "[from other]" (review, 2026-12-12). */
  function oneLine(text) {
    const t = typeof text === 'string' ? text.replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim() : ''
    if (!t) throw new Error('empty text')
    if (t.length > MAX_TEXT) throw new Error(`too long (at most ${MAX_TEXT} characters)`)
    return t
  }

  /**
   * The chief's own words (ask, nudge, propose), on one line, with anything that looks like the owner's approval mark or a
   * message's envelope defanged: only the hub writes "[The owner approved …" (review, 2026-12-12).
   */
  function chiefLine(text) {
    return oneLine(text)
      .replace(/\[(\s*the owner approved)/gi, '($1')
      .replace(/kind\s*=\s*"?approved"?/gi, 'kind approved')
      .replace(/<(\s*\/?\s*channel)/gi, '‹$1')
      .replace(/\[(\s*goblin-voice)/gi, '($1')
  }

  /**
   * ask_session (the owner, 2026-12-12, option A: "i need him to get caught up"): the chief asks session `session` a
   * question, nothing more. It is put in as "[Bolin asks] …", marked a session's line (kind 'ask', from him): the session's
   * instructions say to answer with tell_bolin and change nothing for it, and its turn is never read to the owner
   * (src/transcript.mjs). A session that is away gets it when it is back (the outbox, an hour), as a tell; one not on the
   * list is an error naming the sessions there are. In its chat list, and his, as a note.
   */
  function ask(from, session, question) {
    if (!chief || from !== chief) throw new Error('Only the chief may ask sessions questions.')
    const name = chiefTarget(session)
    const q = chiefLine(question)
    const line = `[${chief[0].toUpperCase()}${chief.slice(1)} asks] ${q}`
    const id = `k-${randomUUID().slice(0, 8)}`
    const queued = bridges.get(name)?.readyState !== 1
    deliver(name, { id, text: line, kind: 'ask', from: chief })
    toChat(name, { id, role: 'note', text: line })
    toChat(chief, { id, role: 'note', text: `[asked ${name}] ${q}` })
    dayAdd('ask', q, name)
    log(`${chief} asks ${name}${queued ? ' (kept: it is away)' : ''}: ${q.slice(0, 80)}`)
    return { id, queued }
  }

  /**
   * nudge_session (DECISIONS 66, option B of 65): the chief's small, safe request to session `session` — re-run a failed
   * job, rebase, restart a stuck process, re-check something. Put in as "[Bolin requests] …", a session's line (kind
   * 'nudge', from him): the session's instructions say what it may do for it and to answer him with tell_bolin; its turn
   * is never read to the owner (as an ask). The owner is told each time, quietly: a note in Bolin's chat, and a
   * {type:'nudge'} frame the app shows as a silent notification. Kept like a question while the session is away.
   */
  function nudge(from, session, request) {
    if (!chief || from !== chief) throw new Error('Only the chief may send sessions requests.')
    const name = chiefTarget(session)
    const r = chiefLine(request)
    const line = `[${chiefTitle()} requests] ${r}`
    const id = `n-${randomUUID().slice(0, 8)}`
    const queued = bridges.get(name)?.readyState !== 1
    deliver(name, { id, text: line, kind: 'nudge', from: chief })
    toChat(name, { id, role: 'note', text: line })
    toChat(chief, { id, role: 'note', text: `[requested of ${name}] ${r}` })
    dayAdd('nudge', r, name)
    toPhones({ type: 'nudge', id, from: chief, session: name, request: r })
    log(`${chief} requests of ${name}${queued ? ' (kept: it is away)' : ''}: ${r.slice(0, 80)}`)
    return { id, queued }
  }

  /**
   * note_day (DECISIONS 74), the chief's bridge only: what the hub can't see, for the owner to read later on his tab —
   * what he looked at, an alert he chose not to raise and why, a workshop build. `kind`: one of NOTE_KINDS.
   */
  function noteDay(from, text, kind) {
    if (!chief || from !== chief) throw new Error('Only the chief keeps a day.')
    if (!NOTE_KINDS.includes(kind)) throw new Error(`kind is one of ${NOTE_KINDS.join(', ')}`)
    if (!day) throw new Error('This hub keeps no day for the chief.')
    const e = day.add({ kind, text })
    toPhones({ type: 'chiefDay', entries: [e], added: true })
    log(`${chief} noted (${kind}): ${e.text.slice(0, 80)}`)
    return e
  }

  /**
   * brief (DECISIONS 76), the chief's bridge only: a morning, evening or other brief. Sent to the phones like his reply
   * (`spoken` said in the glasses, by his replies' speaking rules; `text` the full markdown), kept in full for 30 days
   * (`briefs`), pushed to the phones' list without its text ({type:"briefs", list:[b], added:true}) and written in his day. `src`: the
   * tool call's id; the same call sent again is kept once. Returns {brief, message}.
   */
  function brief(from, { kind, spoken, text } = {}, src = null) {
    if (!chief || from !== chief) throw new Error('Only the chief sends briefs.')
    if (!briefs) throw new Error('This hub keeps no briefs for the chief.')
    if (!BRIEF_KINDS.includes(kind)) throw new Error(`kind is one of ${BRIEF_KINDS.join(', ')}`)
    const body = typeof text === 'string' ? text.trim() : ''
    if (!body) throw new Error('a brief needs its text')
    const kept = briefs.bySrc(src)
    if (kept) { log(`${chief}: a repeat of brief ${kept.id}, ignored`); return { brief: kept, message: store.messages.find(m => m.brief === kept.id) ?? null } }
    // shaped for the ear as his reply is; the same words are kept with the brief
    const said = normalizeReply({ speak: typeof spoken === 'string' ? spoken : '', text: body })
    const b = briefs.add({ kind, spoken: said.speak, text: body, src })
    const m = reply(from, { speak: said.speak, text: b.text }, src, { brief: b.id })
    toPhones({ type: 'briefs', list: [listed(b)], added: true })
    dayAdd('brief', `${kind === 'other' ? 'Brief' : `${kind[0].toUpperCase()}${kind.slice(1)} brief`}: ${b.spoken}`)
    log(`${chief} sent a ${kind} brief (${b.id})`)
    return { brief: b, message: m }
  }

  /**
   * His status for the Mind view (DECISIONS 95): one his machine PUT (src/http.mjs: his token, from his address), kept
   * and sent to the phones ({type:"chiefMind", mind}). Throws with status 400 on a bad body, 404 with no chief.
   */
  function putMind(body) {
    if (!chief || !mind) throw Object.assign(new Error('This hub keeps no status for the chief.'), { status: 404 })
    const m = mind.put(body)
    toPhones({ type: 'chiefMind', mind: m })
    return m
  }

  /**
   * His project feeds (DECISIONS 87): one he PUT (src/http.mjs: his token, from his address), kept and sent to the
   * phones ({type:"chiefFeed", feed}). Throws with `status` (400, 409) on a bad name or body, or too many. Returns
   * {feed, trimmed}.
   */
  function putFeed(name, body) {
    if (!chief || !feeds) throw Object.assign(new Error('This hub keeps no feeds for the chief.'), { status: 404 })
    const r = feeds.put(name, body)
    toPhones({ type: 'chiefFeed', feed: r.feed })
    log(`${chief}'s feed ${name} updated${r.trimmed.length ? ` (cut: ${r.trimmed.slice(0, 5).join(', ')})` : ''}`)
    return r
  }

  /** The owner deleted one: gone from the phones too ({type:"chiefFeed", name, removed:true}). False: there was none. */
  function removeFeed(name) {
    if (!chief || !feeds || !feeds.remove(name)) return false
    toPhones({ type: 'chiefFeed', name, removed: true })
    log(`${chief}'s feed ${name} deleted`)
    return true
  }

  /** Assets review (request 36): every set's {set, title, generated, receivedAt, counts}; none without a chief. */
  const assetSetsFrame = () => ({ type: 'assetSets', sets: chief && assets ? assets.list() : [] })

  /** A whole set the chief PUT (src/http.mjs): kept, and the phones told. Rejects with `status` (400, 409, 413, 500). */
  async function putAssets(set, body) {
    if (!chief || !assets) throw Object.assign(new Error('This hub keeps no assets for the chief.'), { status: 404 })
    const r = await assets.put(set, body)
    toPhones(assetSetsFrame())
    log(`${chief}'s assets ${set}: ${r.counts.critic_passed} waiting for a look`)
    return r
  }

  /** A set removed by the owner (DELETE, request 40): gone with its verdicts, and the phones told. False: none such. */
  async function removeAssets(set) {
    if (!chief || !assets || !(await assets.remove(set))) return false
    toPhones(assetSetsFrame())
    log(`${chief}'s assets ${set} removed`)
    return true
  }

  /**
   * The owner's verdict on an asset (the phone's POST): logged and the asset marked (src/assets-review.mjs), the phones
   * told, and the chief told by a hub notice through his bridge (kind 'outcome', like a proposal's: never the owner's
   * typed words; kept for him while his bridge is away): 'Asset "<name>" (<id>): approved' or '… changes requested.
   * The owner's note: "<note>"'. The name is the chief's own data: quoted, on one line, the owner's approval mark and a
   * message's envelope defanged (chiefLine), so it cannot pass for the owner; only the note is his words, marked so
   * (the second review of #44, 2026-12-14).
   */
  function assetVerdict(set, body) {
    if (!chief || !assets) throw Object.assign(new Error('This hub keeps no assets for the chief.'), { status: 404 })
    const r = assets.verdict(set, body ?? {})
    // the same verdict sent again with its client id (request 40): taken once, the chief told once
    if (r.repeat) return r
    toPhones(assetSetsFrame())
    const what = `Asset ${JSON.stringify(chiefLine(r.asset.name))} (${r.asset.id})`
    const text = r.entry.verdict === 'approved' ? `${what}: approved`
      : `${what}: changes requested${r.entry.note ? `. The owner's note: ${JSON.stringify(oneLine(r.entry.note))}` : ''}`
    try {
      const id = `o-${randomUUID().slice(0, 8)}`
      deliver(chief, { id, text, kind: 'outcome', from: 'assets' })
      toChat(chief, { id, role: 'note', text })
    } catch (e) { log(`assets verdict for ${chief}: ${e.message}`) }
    return r
  }

  /** A session the chief may address (ask, propose, nudge): on the list and not himself; else an error naming those there are. */
  function chiefTarget(session) {
    const name = typeof session === 'string' ? session.trim() : ''
    if (!validName(name) || !registry.get(name) || name === chief) {
      const there = registry.names.filter(n => n !== chief)
      throw new Error(`There is no session called ${name || '(none)'}. Sessions: ${there.length ? there.join(', ') : 'none'}.`)
    }
    return name
  }

  // ---- the owner's OK on a plan (DECISIONS 66: "a path for me to give him explicit permission on a plan") ----
  // id → { id, from: the chief, session, text, why, at }. Shown on the phones beside the permission prompts, answered
  // only by a phone's Approve / Deny (the `answer` frame; the chief's bridge has no way to answer). Kept on disk.
  const proposals = new Map()
  const wireProposal = p => ({ id: p.id, kind: 'proposal', from: p.from, session: p.session, text: p.text, why: p.why ?? null,
    at: p.at, expiresAt: p.at + PROPOSAL_TTL_MS })
  const proposalsFrame = () => ({ type: 'proposals', list: [...proposals.values()].map(wireProposal) })
  function saveProposals() {
    try { savedProposals.save(Object.fromEntries(proposals)) } catch (e) { log(`proposals: ${e.message}`) }
  }
  // No chief on this hub (any more): none are loaded, and the file is emptied (review, 2026-12-12).
  for (const p of chief ? Object.values(savedProposals.load()) : []) {
    if (p && typeof p.id === 'string' && /^p-[\w-]{1,36}$/.test(p.id) && typeof p.session === 'string' && typeof p.text === 'string' && Number.isFinite(p.at))
      proposals.set(p.id, { id: p.id, from: String(p.from || chief || ''), session: p.session, text: p.text, why: typeof p.why === 'string' ? p.why : null, at: p.at })
  }
  if (proposals.size) log(`proposals kept from before the restart: ${proposals.size}`)
  if (!chief) saveProposals()
  const publishProposals = () => toPhones(proposalsFrame())

  /** A line from the hub to the chief about his proposal ("[approved] demo: …"): not the owner speaking (kind 'outcome'). */
  function toChiefLine(text, about) {
    if (!chief) return
    const id = `o-${randomUUID().slice(0, 8)}`
    deliver(chief, { id, text, kind: 'outcome', from: about })
    toChat(chief, { id, role: 'note', text })
    dayAdd('outcome', text, about)
  }

  /**
   * propose_to_session (DECISIONS 66): the chief puts a message for session `session` in front of the owner. Nothing
   * reaches the session until a phone taps Approve; then it goes in as the owner's own word ("[The owner approved, via
   * Bolin] …", kind 'approved'). Said once on the phones ("Bolin asks your OK for demo."), listed with the prompts.
   */
  function propose(from, session, message, why) {
    if (!chief || from !== chief) throw new Error('Only the chief may propose to sessions.')
    const name = chiefTarget(session)
    const text = chiefLine(message)
    // he must be able to read all of it before he taps Approve (review, 2026-12-12)
    if (text.length > MAX_PROPOSAL) throw new Error(`The message is ${text.length} characters; the owner reads it on his phone, at most ${MAX_PROPOSAL}. Shorten it.`)
    let w = null
    try { w = chiefLine(why) } catch (e) { if (!/empty/.test(e.message)) throw e }
    if (w && w.length > MAX_WHY) throw new Error(`The why is ${w.length} characters; at most ${MAX_WHY}. Shorten it.`)
    if (proposals.size >= MAX_PROPOSALS) throw new Error(`${MAX_PROPOSALS} proposals already wait for the owner; wait for his answers.`)
    const p = { id: `p-${randomUUID().slice(0, 8)}`, from: chief, session: name, text, why: w, at: now() }
    proposals.set(p.id, p)
    saveProposals()
    publishProposals()
    announce(`${chiefTitle()} asks your OK for ${name}.`, { kind: 'proposal', session: name, prompt: wireProposal(p) })
    toChat(chief, { id: p.id, role: 'note', text: `[proposed to ${name}] ${text}${w ? ` (why: ${w})` : ''}` })
    dayAdd('proposal', `${text}${w ? `\nWhy: ${w}` : ''}`, name)
    log(`${chief} proposes to ${name}: ${text.slice(0, 80)}`)
    return { id: p.id }
  }

  /** The proposal is done (answered, expired): off the list, on disk and on the phones. */
  function dropProposal(id) {
    if (!proposals.delete(id)) return
    saveProposals()
    publishProposals()
  }

  /**
   * A phone's Approve / Deny on a proposal (the same `answer` frame as a prompt's). Approve: the session gets it as the
   * owner's word and works on it as his turn (spoken as usual); the chief gets "[approved] …". Deny: "[declined] …".
   */
  function answerProposal(session, id, choice) {
    const p = chief ? proposals.get(id) : null
    if (!p || p.session !== session) { publishProposals(); throw new Error('That proposal is no longer waiting.') }
    if (choice !== 'approve' && choice !== 'deny') throw new Error('A proposal is answered with Approve or Deny.')
    dropProposal(id)
    if (choice === 'deny') { toChiefLine(`[declined] ${p.session}: ${p.text}`, p.session); log(`proposal ${id} for ${p.session}: declined`); return }
    if (!registry.get(p.session)) {
      toChiefLine(`[expired] ${p.session}: ${p.text} (the session is gone)`, p.session)
      throw new Error(`There's no session called ${p.session} any more; nothing was sent.`)
    }
    const name = p.session
    // kept for a session that is away for the proposal's 24 h, not the outbox's hour (review, 2026-12-12)
    deliver(name, { id: p.id, text: `[The owner approved, via ${chiefTitle()}] ${p.text}`, kind: 'approved', from: p.from, keepUntil: now() + PROPOSAL_TTL_MS })
    // in its chat as his own message, marked "via Bolin"
    toChat(name, { id: p.id, role: 'you', text: p.text, via: 'bolin' })
    // his turn, as his words would start one (held behind a prompt, like them)
    if (!frontOf(name)) setState(name, 'thinking')
    toChiefLine(`[approved] ${name}: ${p.text}`, name)
    log(`proposal ${id} for ${name}: approved`)
  }

  /**
   * sessions_now (DECISIONS 66: "Bolin sees what every session is doing"): for each session but him, what the phones'
   * Projects tab shows (the sessions list, its last answer; the app's core/Overview.kt nowLine), from what the hub
   * already sends phones. `state`: "waiting" (a prompt open for the owner), "thinking" or "idle".
   */
  function sessionsNow(from) {
    if (!chief || from !== chief) throw new Error('Only the chief may look at every session.')
    return registry.sessions.filter(s => s.name !== chief).map(s => {
      const name = s.name
      const prompt = wirePrompt(frontOf(name)) ?? null
      const running = bridges.get(name)?.readyState === 1
      const state = prompt ? 'waiting' : stateOf(name)
      const activity = activities.get(name) ?? null
      const last = store.messages.findLast(m => m.session === name && m.from === 'claude')
      const line = prompt ? (prompt.kind === 'approval' ? `Waiting for the owner's OK${prompt.tool ? `: ${prompt.tool}` : ''}` : 'Asking the owner a question')
        : !running ? 'Session not running'
        : state === 'thinking' ? `${DOING[activity] ?? (activity === 'compacting' ? 'Compacting its memory' : 'Working')}…`
        : 'Idle'
      return {
        name, dir: s.dir, running, active: registry.active === name, state, activity, now: line,
        lastAnswer: last ? firstLine(last.text) || null : null, lastAnswerAt: last?.ts ?? null,
        waiting: { prompt, proposals: [...proposals.values()].filter(p => p.session === name).map(p => ({ id: p.id, text: p.text })) },
      }
    })
  }

  /** Every few seconds (checkStuck): a proposal older than PROPOSAL_TTL_MS expires; the chief is told. */
  function tendProposals() {
    for (const p of [...proposals.values()]) {
      if (now() - p.at < PROPOSAL_TTL_MS) continue
      dropProposal(p.id)
      toChiefLine(`[expired] ${p.session}: ${p.text}`, p.session)
      log(`proposal ${p.id} for ${p.session}: expired`)
    }
  }

  /** Every 20 s (hubd): a phone that did not answer the last ping is dropped (item 11). */
  function pingPhones() {
    for (const ws of phones) {
      if (ws.alive === false) { phones.delete(ws); ws.terminate(); continue }
      ws.alive = false
      try { ws.ping() } catch {}
    }
  }

  /**
   * Every 20 s (hubd, with pingPhones): a bridge that did not answer the last ping is dropped, so a half-open socket (the
   * chief's machine gone off the tailnet) shows as away and his lines are kept, not claimed delivered (review, 2026-12-12).
   * Its close runs as usual (bridge down). The link on his side notices a silent hub too (src/link.mjs idleMs).
   */
  function pingBridges() {
    for (const ws of new Set(bridges.values())) {
      if (ws.alive === false) { log('a bridge stopped answering; dropped'); ws.terminate(); continue }
      ws.alive = false
      try { ws.ping() } catch {}
    }
  }

  /** Every few seconds (hubd): "thinking" that Claude Code says has been idle for STUCK_MS ends (item 3). */
  function checkStuck() {
    tendOutbox()
    checkPrompts()
    tendProposals()
    if (chief && stateOf(chief) === 'thinking' && chiefHookAt != null && since(now(), chiefHookAt) > CHIEF_QUIET_MS) {
      log(`${chief}: no word from his hooks in ${CHIEF_QUIET_MS / 60_000} min; his turn is taken as over`)
      setState(chief, 'idle')
    }
    for (const s of registry.sessions) {
      const name = s.name
      // Idle on the phone while Claude Code works (a missed turn start): thinking, after two looks (item 1, test drive).
      if (busyButIdle(name)) {
        if (!busySeen.has(name)) busySeen.set(name, now())
        else if (since(now(), busySeen.get(name)) >= BUSY_MS) { log(`${name}: Claude Code is busy; a turn is on`); setState(name, 'thinking', { found: true }) }
        continue
      }
      busySeen.delete(name)
      const status = statusOf(name)
      // words waiting hold "thinking" on while something can still take them: a bridge, or Claude Code still running
      if (stateOf(name) !== 'thinking' || (outbox.has(name) && (bridges.has(name) || status != null))) { idleSeen.delete(name); continue }
      // no bridge and Claude Code not busy (gone, or idle): as good as idle; a bridge that left mid-turn kept "thinking"
      const over = status === 'idle' || (!bridges.has(name) && status !== 'busy')
      if (!over) { idleSeen.delete(name); continue }
      if (!idleSeen.has(name)) { idleSeen.set(name, now()); continue }
      if (since(now(), idleSeen.get(name)) >= STUCK_MS) { log(`${name}: Claude Code is idle; the turn is over`); setState(name, 'idle') }
    }
  }

  /**
   * The phone's own key (DECISIONS 80): whether this phone socket came with a key the hub still holds (one revoked while
   * it is connected stops counting at once). Local sessions hold the shared token, never a phone key.
   */
  const keyed = ws => !!ws.phoneKey && !!phoneKeys?.has(ws.phoneKey)
  /** `own`: this connection has its key; `offered`: it sent one (held or not); `canUpgrade`: the one-tap upgrade would work. */
  const keyStateOf = ws => ({ type: 'keyState', own: keyed(ws), offered: !!ws.keyOffered,
    canUpgrade: !keyed(ws) && !!phoneKeys && phoneKeys.upgradeOpen })
  const publishKeyState = () => { for (const ws of phones) send(ws, keyStateOf(ws)) }
  /** A phone-only action from a socket without the phone's key: refused, said plainly, the app offers the upgrade. */
  const refuseUnkeyed = (ws, what) => { log(`${what} without the phone's own key: refused`); send(ws, { type: 'error', error: PHONE_KEY_NEEDED, needsPhoneKey: true }) }

  /**
   * The one-tap upgrade (DECISIONS 80, migration): a phone paired before phone keys asks for one over its socket. Given
   * only while the hub holds none at all — the first key; after that a key is made only by pairing at the hub's own
   * terminal (bin/pair.mjs) — never on connect by itself (anything with the shared token connects, the test client too),
   * and every phone is told one was made, so a key taken by something else is seen. The key goes to the asking socket
   * only, never to the log.
   */
  function upgradeKey(ws, label) {
    if (keyed(ws)) return send(ws, { type: 'phoneKey', already: true })
    if (!phoneKeys) throw new Error('This hub keeps no phone keys.')
    if (!phoneKeys.upgradeOpen) throw new Error('This hub already gave a phone its own key once, so the one-tap upgrade is closed. A phone gets a key by pairing: on the hub, at a terminal, npm run pair.')
    const { id, key } = phoneKeys.issue({ label, via: 'upgrade' })
    ws.phoneKey = id
    ws.keyOffered = true
    const name = phoneKeys.list().find(k => k.id === id)?.label ?? 'phone'
    send(ws, { type: 'phoneKey', id, key })
    log(`phone key ${id} made by the app's upgrade, for "${name}"`)
    publishKeyState()
    notice({ text: `A phone key was made for ${name} (${id}). If that wasn't you, remove it on the hub: npm run pair -- --unpair ${id}`, silent: true })
  }

  function attachPhone(ws, { phoneKey = null, offered = false } = {}) {
    phones.add(ws)
    ws.phoneKey = phoneKey
    ws.keyOffered = offered
    ws.alive = true
    ws.on('pong', () => { ws.alive = true })
    ws.on('close', () => { phones.delete(ws); setCall(ws, false) })
    ws.on('message', async raw => {
      const f = parseClientFrame(raw)
      if (f.error) return send(ws, { type: 'error', error: f.error })
      try {
        switch (f.type) {
          case 'hello':
            // After a hub restart the hub shows idle; Claude Code's own word says whether a turn is on (round 3), so a
            // call that rode out the restart doesn't take "ready" for the turn's end. The watchdog ends it later.
            if (registry.active && busyButIdle(registry.active)) { log(`${registry.active}: Claude Code is busy; a turn is on`); setState(registry.active, 'thinking', { found: true }) }
            // A phone that knew another log (the file was lost and numbering started again) gets the whole new log.
            send(ws, { type: 'log', id: store.logId })
            for (const m of store.since(f.log && f.log !== store.logId ? 0 : f.since)) send(ws, asWire(m))
            send(ws, sessionsFrame())
            // no chief: said, so an app forgets one that was removed
            send(ws, chief ? chiefFrame() : { type: 'chief', name: null })
            // the chief's proposals waiting for his OK (an empty list too: the app forgets ones answered elsewhere)
            send(ws, proposalsFrame())
            // his status for the Mind view (DECISIONS 95): the latest, or null (none yet, or no chief)
            send(ws, { type: 'chiefMind', mind: chief && mind ? mind.get() : null })
            // his project feeds (DECISIONS 87), all of them (an empty list too: the app forgets deleted ones)
            send(ws, { type: 'chiefFeeds', feeds: chief && feeds ? feeds.all() : [] })
            // assets review (request 36): each set's title and counts (an empty list too: the app forgets removed ones)
            send(ws, assetSetsFrame())
            send(ws, { type: 'ready', lastSeq: store.lastSeq, state: stateOf(registry.active), active: registry.active, log: store.logId })
            // Claude usage (src/usage.mjs), when the hub has a source and a reading
            if (usage?.enabled && usage.frame) send(ws, usage.frame)
            // whether this connection carries the phone's own key (DECISIONS 80)
            send(ws, keyStateOf(ws))
            break
          // acked by id whatever it was (words, a command, typed), so the phone stops tracking it (review 1); words the
          // hub could not take are not acked: an error naming the id, and the phone keeps them (round 2, 2026-12-11)
          case 'say':
            try { say(f.text, f.id, [], { typed: f.typed === true, session: f.session ?? null, call: inCall.has(ws), ws }) }
            catch (e) {
              log(`say ${f.id ?? ''} failed: ${e.message}`)
              send(ws, { type: 'error', error: e.final ? e.message : `Not taken: ${e.message}`, ...(f.id ? { id: f.id } : {}), ...(e.final ? { final: true } : {}) })
              break
            }
            if (f.id) send(ws, { type: 'ack', id: f.id })
            break
          case 'barge': barge(f.session || registry.active, f.on); break
          case 'interrupt': {
            // The app's stop button: Escape in the session's pane stops Claude's turn (its Stop hook doesn't run then,
            // so the hub ends "thinking", and any "needs you", itself). Only a busy session: Escape twice at an empty
            // prompt opens Claude Code's rewind menu, which would look like a hang.
            const name = f.session || registry.active
            if (!name || !registry.get(name)) throw new Error(`There is no session called ${name}`)
            const waitsOnHim = /^needs_/.test(activities.get(name) || '')
            const busy = stateOf(name) === 'thinking' || waitsOnHim
            if (!busy || !control.interrupt) break
            // Escape at a permission prompt is Deny: the owner's answer, so the phone's own key (the security review)
            if (waitsOnHim && !keyed(ws)) { refuseUnkeyed(ws, `stopping ${name} while it waits on the owner`); break }
            if (!await control.interrupt(name)) throw new Error(`Couldn't stop it: ${name} didn't take the key`)
            setState(name, 'idle'); setActivity(name, null); log(`stopped ${name}'s turn`)
            break
          }
          case 'call': setCall(ws, f.on); break
          // A prompt's button (never his voice, DECISIONS 56): keys in the pane, if it still shows the prompt.
          // The same buttons answer the chief's proposals (DECISIONS 66): only a phone, never his bridge.
          // Both need the phone's own key (DECISIONS 80): a session holding the shared token never answers.
          case 'answer':
            if (!keyed(ws)) { refuseUnkeyed(ws, `an answer to ${f.session}`); break }
            if (/^p-/.test(f.id)) answerProposal(f.session, f.id, f.choice)
            else await answerPrompt(f.session, f.id, f.choice)
            break
          case 'phoneKey?': upgradeKey(ws, f.label); break
          // unpairing (DECISIONS 80): the phone's key is removed on the hub; the shared token is the owner's to change
          case 'unpair': {
            if (!keyed(ws)) throw new Error('This connection has no phone key to remove.')
            phoneKeys.revoke(ws.phoneKey)
            log(`phone key ${ws.phoneKey} removed: the phone unpaired`)
            ws.phoneKey = null
            send(ws, { type: 'unpaired' })
            publishKeyState()
            break
          }
          case 'switch': switchTo(f.session); break
          case 'jump': runCommand({ cmd: 'jump' }); break
          case 'back': runCommand({ cmd: 'back' }); break
          case 'create': {
            const s = await control.create?.(f)
            if (s) madeAt.set(s.name, now())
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
            if (s) madeAt.set(s.name, now())
            publishSessions()
            if (s) switchTo(s.name)
            send(ws, { type: 'projectReady', dir: p.dir, session: s?.name ?? null, github: p.github ?? null })
            break
          }
          case 'projects': send(ws, { type: 'projects', list: (await control.projects?.()) ?? [] }); break
          // the phone names its time zone, so "today" starts at its midnight (2026-12-11)
          case 'usage?': send(ws, usage ? await usage.ask({ zone: typeof f.zone === 'string' ? f.zone : null }) : { type: 'usage', available: false }); break
          // The app crashed (2026-12-11): logged, kept in crashes/, and acked so the phone deletes its copy. A failed
          // write is not acked: the phone sends it again on its next connect.
          case 'crash': {
            log(`app crash ${f.id} (app ${f.version ?? '?'}, ${f.at ?? 'time unknown'}, thread ${f.thread ?? '?'}):\n${f.trace.split('\n').slice(0, 12).join('\n')}`)
            try { crashes?.save({ id: f.id, version: f.version, at: f.at, thread: f.thread, trace: f.trace }) }
            catch (e) { log(`crash ${f.id}: could not save: ${e.message}`); break }
            send(ws, { type: 'crashSaved', id: f.id })
            break
          }
          case 'project': send(ws, { type: 'project', ...(await control.project?.(f.dir)) ?? { dir: f.dir } }); break
          case 'conversations': send(ws, { type: 'conversations', dir: f.dir, list: control.conversations?.(f.dir) ?? [] }); break
          case 'history': {
            // control.history: a list, or a page {items, more}; `before` asks for the page before that time.
            const opts = { ...(f.before ? { before: f.before } : {}), ...(f.limit ? { limit: f.limit } : {}),
              ...(f.beforeSeq ? { beforeSeq: f.beforeSeq } : {}), ...(f.fromSeq ? { fromSeq: f.fromSeq } : {}) }
            const h = (await control.history?.(f.session, opts)) ?? []
            send(ws, { type: 'history', session: f.session, items: Array.isArray(h) ? h : h.items,
              ...(f.before ? { before: f.before } : {}), ...(f.beforeSeq ? { beforeSeq: f.beforeSeq } : {}),
              ...(f.fromSeq ? { fromSeq: f.fromSeq } : {}), more: !Array.isArray(h) && !!h.more, ...(h.store ? { store: true } : {}) })
            break
          }
          // Bolin's day (DECISIONS 74): newest first, from `since` (the phone's midnight); empty with no chief
          case 'chiefDay':
            send(ws, { type: 'chiefDay', entries: chief && day ? day.list({ since: f.since ?? null }) : [], ...(f.since != null ? { since: f.since } : {}) })
            break
          // Bolin's briefs (DECISIONS 76): newest first; empty with no chief
          case 'briefs':
            send(ws, { type: 'briefs', list: chief && briefs ? briefs.list().slice(0, BRIEF_PAGE).map(listed) : [] })
            break
          // one in full, when opened (the list carries no text)
          case 'brief':
            send(ws, { type: 'brief', id: f.id, brief: chief && briefs ? briefs.get(f.id) : null })
            break
          // opened on one phone: opened on every phone, and kept so
          case 'briefOpened': {
            const b = chief && briefs ? briefs.open(f.id) : null
            if (b) toPhones({ type: 'briefOpened', id: b.id })
            break
          }
          case 'search':
            // the chief's chat is left out: he has his own page, never a session to open (review, 2026-12-12)
            send(ws, { type: 'search', q: f.q, ...(f.session ? { session: f.session } : {}),
              results: ((await control.search?.(f.q, { session: f.session ?? null })) ?? []).filter(r => !chief || r?.session !== chief) })
            break
        }
      } catch (e) {
        send(ws, { type: 'error', error: e.message })
      }
    })
  }

  /** `withReceipts`: the bridge confirms each delivery; until it does, the words stay in the outbox (item 2). */
  function attachBridge(ws, name, { withReceipts = false, started = 0, access = 'local' } = {}) {
    if (!known(name)) { send(ws, { type: 'error', error: `unknown session ${name}` }); return ws.close() }
    const isChief = !!chief && name === chief
    // The chief's name only on his own sign-in (src/auth.mjs bridgeAccess 'chief'): a bridge from this machine with the
    // phones' token naming him is refused before it touches his (review, 2026-12-13: it could send briefs as him and
    // knock his real bridge off with "replaced"). And his sign-in names only him.
    if (isChief !== (access === 'chief')) {
      log(`bridge for ${name}: refused (${isChief ? "the chief's name without his sign-in" : "the chief's sign-in for another name"})`)
      return ws.close(CHIEF_ONLY, "the chief's name opens only with the chief's own sign-in")
    }
    // One bridge per session: the newer process's (its start time; unknown counts as new) is kept, whatever order they
    // connect in; the other is told it was replaced, so it does not reconnect and take it back (test drive, review).
    const held = bridges.get(name)
    if (held?.readyState === 1 && started && bridgeStarted.get(held) > started) {
      log(`bridge for ${name}: an older process than the one connected; replaced`)
      return ws.close(REPLACED, 'replaced')
    }
    held?.close(REPLACED, 'replaced')
    bridges.set(name, ws)
    ws.alive = true
    ws.on('pong', () => { ws.alive = true })
    madeAt.delete(name)
    bridgeStarted.set(ws, started)
    if (withReceipts) receipts.add(ws)
    log(`bridge up: ${name}`)
    ws.on('close', () => {
      if (bridges.get(name) !== ws) return
      bridges.delete(name)
      // No bridge, no turn the hub can see end: "thinking" would stay forever (item 3); unless Claude Code says it is
      // still busy (its MCP server restarting mid-turn): then it stays, and the watchdog ends it if the session is gone.
      if (stateOf(name) === 'thinking' && statusOf(name) !== 'busy') setState(name, 'idle'); else publishSessions()
      log(`bridge down: ${name}`)
    })
    ws.on('message', raw => {
      let j
      try { j = JSON.parse(String(raw)) } catch { return }
      // `again`: the bridge had already put it in (before a reconnect): no new turn starts (review 1)
      if (j.type === 'delivered' && typeof j.id === 'string') {
        const d = outbox.of(name).find(x => x.id === j.id)
        const fresh = stateOf(name) !== 'thinking'
        if (outbox.done(name, j.id) && !j.again && !isChief) {
          setState(name, 'thinking')
          // a session's line starting a turn of its own (not joining his running turn): not his, never spoken
          if (fresh && fromSession(d?.kind)) sessionTurn.add(name)
        }
        // his own words went in (mid-way through such a turn too): what follows answers him, and is spoken
        if (d && !fromSession(d.kind)) sessionTurn.delete(name)
        pump(name)                               // the next waiting words, in order
      }
      if (j.type === 'reply') {
        const replyId = typeof j.replyId === 'string' && j.replyId ? j.replyId : null
        try {
          const m = reply(name, j.args || {}, replyId ? replyId.slice(0, 80) : null)
          send(ws, { type: 'replied', call: j.call, replyId, seq: m.seq, phones: phones.size })
        } catch (e) {
          send(ws, { type: 'replied', call: j.call, replyId, error: e.message })
        }
      }
      // tell_bolin, from this session's bridge: {type:'tell', call, text} → {type:'told', call, queued | error}
      if (j.type === 'tell') {
        try { send(ws, { type: 'told', call: j.call, queued: tell(name, j.text).queued }) }
        catch (e) { send(ws, { type: 'told', call: j.call, error: e.message }) }
      }
      // ask_session, from the chief's bridge only: {type:'ask', call, session, question} → {type:'asked', call, queued | error}
      if (j.type === 'ask') {
        try { send(ws, { type: 'asked', call: j.call, queued: ask(name, j.session, j.question).queued }) }
        catch (e) { send(ws, { type: 'asked', call: j.call, error: e.message }) }
      }
      // propose_to_session, the chief's bridge only: {type:'propose', call, session, message, why} → {type:'proposed', call, id | error}
      if (j.type === 'propose') {
        try { send(ws, { type: 'proposed', call: j.call, id: propose(name, j.session, j.message, j.why).id }) }
        catch (e) { send(ws, { type: 'proposed', call: j.call, error: e.message }) }
      }
      // nudge_session, the chief's bridge only: {type:'nudge', call, session, request} → {type:'nudged', call, queued | error}
      if (j.type === 'nudge') {
        try { send(ws, { type: 'nudged', call: j.call, queued: nudge(name, j.session, j.request).queued }) }
        catch (e) { send(ws, { type: 'nudged', call: j.call, error: e.message }) }
      }
      // note_day, the chief's bridge only: {type:'note', call, text, kind} → {type:'noted', call, id | error}
      if (j.type === 'note') {
        try { send(ws, { type: 'noted', call: j.call, id: noteDay(name, j.text, j.kind).id }) }
        catch (e) { send(ws, { type: 'noted', call: j.call, error: e.message }) }
      }
      // brief, the chief's bridge only: {type:'brief', call, replyId, kind, spoken, text} → {type:'briefed', call, id, seq, phones | error}
      if (j.type === 'brief') {
        const src = typeof j.replyId === 'string' && j.replyId ? j.replyId.slice(0, 80) : null
        try {
          const r = brief(name, { kind: j.kind, spoken: j.spoken, text: j.text }, src)
          send(ws, { type: 'briefed', call: j.call, id: r.brief.id, seq: r.message?.seq ?? null, phones: phones.size })
        } catch (e) { send(ws, { type: 'briefed', call: j.call, error: e.message }) }
      }
      // usage, the chief's bridge only (2026-12-13): {type:'usage?', call} → {type:'usageNow', call, usage | error}; the
      // phones' usage frame (src/usage.mjs: labels, never emails or tokens), read-only
      if (j.type === 'usage?') {
        if (!chief || name !== chief) send(ws, { type: 'usageNow', call: j.call, error: 'Only the chief may read Claude usage here.' })
        else Promise.resolve(usage ? usage.ask() : { type: 'usage', available: false })
          .then(u => send(ws, { type: 'usageNow', call: j.call, usage: u }))
          .catch(e => send(ws, { type: 'usageNow', call: j.call, error: String(e?.message || e) }))
      }
      // sessions_now, the chief's bridge only: {type:'sessions?', call} → {type:'sessionsNow', call, sessions | error}
      if (j.type === 'sessions?') {
        try { send(ws, { type: 'sessionsNow', call: j.call, sessions: sessionsNow(name) }) }
        catch (e) { send(ws, { type: 'sessionsNow', call: j.call, error: e.message }) }
      }
    })
    // Back mid-turn (a hub restart, the bridge reconnecting): Claude Code says busy, so the phone shows it (item 1).
    if (!isChief && busyButIdle(name)) { log(`${name}: Claude Code is busy; a turn is on`); setState(name, 'thinking', { found: true }) }
    publishSessions()
    // Words kept for it (a hub restart, the bridge away) and no prompt on record: the pane is looked at first, so a
    // dialog open in it holds them, never takes them as keys (round 4, 2026-12-11; DECISIONS 56).
    // (the chief's pane is on his machine: nothing to look at here)
    if (!isChief && control.pane && outbox.has(name) && !frontOf(name)) {
      looking.set(name, (looking.get(name) ?? 0) + 1)
      lookAtPane(name).catch(() => {}).finally(() => {
        const n = looking.get(name) - 1
        if (n > 0) looking.set(name, n); else looking.delete(name)
        if (bridges.get(name) === ws) sendKept(ws, name, withReceipts)
      })
    } else sendKept(ws, name, withReceipts)
  }

  /**
   * Whatever waited, or was sent and never confirmed, goes (again) now: in order, with receipts the first only (the
   * rest follow each receipt); the bridge ignores an id it already put in.
   */
  function sendKept(ws, name, withReceipts) {
    const waiting = outbox.of(name)
    if (withReceipts) { for (const d of waiting) outbox.update(name, d.id, { tries: 0, sent: 0 }); pump(name) }   // its own tries
    // An older bridge: sent is delivered, so a turn starts. With receipts, "thinking" waits for a new receipt. Behind
    // a prompt, nothing goes yet (release sends it when the prompt clears).
    else if (!frontOf(name)) {
      for (const d of waiting) send(ws, { type: 'deliver', ...payload(d) })
      outbox.clear(name); if (waiting.length) setState(name, 'thinking')
    }
  }

  return {
    attachPhone, attachBridge, say, reply, tell, ask, nudge, propose, noteDay, brief, putMind, putFeed, removeFeed, putAssets, removeAssets, assetVerdict, answerProposal, sessionsNow, pingPhones, pingBridges, checkStuck, stateOf, forgetSession, endTurn,
    get active() { return registry.active }, notice, known,
    /** Read a followed transcript now, as a reply or the Stop hook does first (tests: no waiting on the timer). */
    catchUp: name => { if (follows.has(name)) readFollowed(name) }, publishChat, publishUsage: frame => toPhones(frame), setState, setActivity, switchTo, publishSessions, answerPrompt,
    get state() { return stateOf(registry.active) },
    get clients() { return phones.size },
    get lastAnswered() { return lastAnswered },
    get inCall() { return inCall.size > 0 },
    get chief() { return chief },
    /** The chief's project feeds, for the owner's GET (src/http.mjs); null without a chief. */
    get feeds() { return chief ? feeds : null },
    get phoneKeys() { return phoneKeys },
    /** Assets review (request 36), for the routes (src/http.mjs); null without a chief. */
    get assets() { return chief ? assets : null },
    /** The chief's status for the Mind view, for the owner's GET (src/http.mjs); null without a chief. */
    get mind() { return chief ? mind : null },
  }
}
