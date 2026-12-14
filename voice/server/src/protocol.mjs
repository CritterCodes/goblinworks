import { parseCrash } from './crashes.mjs'
// The wire protocol between the phone and this server (JSON text frames on /ws). Version 1.
//
// phone → server   {type:"hello", since:<seq>, log?}  what I last saw (in message log `log`); send me what I missed
//                  {type:"say", id:<string>, text, typed?}  something the owner said (or typed: typed:true is
//                                                       never read as a voice command, so "back" reaches Claude);
//                                                       spoken "Bolin, …" / "hey Bolin …" / "tell Bolin …" at its
//                                                       start goes to the chief (DECISIONS 66, src/commands.mjs)
//                  {type:"interrupt", session?}         stop that session's turn (Escape; default: the active one)
//                  {type:"call", on}                    a call (conversation mode) started / ended on this phone: in a
//                                                       call his words reach the session with call="1", and each text
//                                                       block Claude writes is spoken as it lands (src/follow.mjs)
//                  {type:"barge", session?, on?}        in a call he started talking over Claude: the old turn's
//                                                       writing is not spoken from now until his words reach it;
//                                                       on:false, it was nothing (no words came)
//                  {type:"answer", session, id, choice}  a prompt's button (DECISIONS 56, never voice): choice "approve",
//                                                       "deny", or an option's number; keys go to the session's pane
//                                                       only while it shows that prompt (src/approvals.mjs)
//                  {type:"switch", session} {type:"jump"} {type:"back"}       change the active session
//                  {type:"create", name, dir, from?}  {type:"remove", session}  manage sessions
//                  {type:"projects"} {type:"conversations", dir}            find old conversations to bring back
//                  {type:"history", session, before?, limit?}            the session's real conversation; `before`
//                                                       (an item's ts) asks for the page of older items
//                                                       2026-12-11, the hub's chat list (src/chat.mjs): beforeSeq (an
//                                                       item's seq) asks for the page before it, fromSeq for every item
//                                                       from that one on (a search hit's place)
//                  {type:"search", q, session?}                           items holding all of q's words, newest first
//                  {type:"project", dir}                                  the project's dashboard facts
//                  {type:"newProject", name, github}  {type:"importRepo", url}     start or bring in a project
//                  {type:"chiefDay", since?}                              Bolin's day (DECISIONS 74): his entries from
//                                                       `since` (ms; the phone's midnight for "Today"), newest first
//                  {type:"briefs"}                                        Bolin's briefs (DECISIONS 76), newest first
//                  {type:"brief", id}                                     one brief in full (its text), when opened
//                  {type:"briefOpened", id}                               the owner opened one here: opened on every phone
//                  {type:"usage?", zone?}                                Claude usage now (src/usage.mjs; a fresh read
//                                                       at most once a minute); zone: the phone's time zone, for "today"
// server → phone   {type:"log", id}                     first after hello: the message log's id. A phone whose hello named
//                                                       another log gets all of this one (since 0) and counts again
//                  {type:"ready", lastSeq, state, log}  after hello (missed messages come first)
//                  {type:"message", seq, from, text, speak?, replyTo?, unprompted, ts, id?, src?}
//                                                       from: "you" | "claude" | "notice"; id: the owner's message id;
//                                                       src: where Claude's answer is in the transcript (a row uuid or the
//                                                       reply's tool-use id), so the phone can match it with the history;
//                                                       live: a block spoken as Claude wrote it (a call; more may follow);
//                                                       said: its words were heard already as Claude wrote them (shown only)
//                  {type:"status", state}               "idle" | "thinking"
//                  {type:"error", error, id?}           id: a say the hub could not take (not acked; the phone keeps it)
//                  {type:"sessions", active, previous, lastAnswered, list:[{name, dir, state, connected, rcUrl,
//                                                       activity, prompt}]}  prompt: a permission or question waiting,
//                                                       {id, kind:"approval", tool, detail} | {id, kind:"question", tool,
//                                                       question, options:[label]} (no options: open the chat), or null
//                  {type:"chief", name, connected, lastActivity, state, activity, activityAt}   the chief (Bolin,
//                                                       DECISIONS 64), when the hub has one: never in the sessions list;
//                                                       sent after hello and with every sessions list. lastActivity: when
//                                                       he last answered (ms) or null. His live line (DECISIONS 74), from
//                                                       his hooks on his machine: state "thinking" | "idle" (null: not
//                                                       reported since the hub started), activity: his current step (as
//                                                       a session's, or null), activityAt: when either last changed (ms).
//                  {type:"chiefDay", entries:[{id, at, kind, text, session?}], since?, added?}   Bolin's day
//                                                       (DECISIONS 74, kept 7 days): the answer to chiefDay (newest first;
//                                                       empty with no chief), and each new entry as it is written
//                                                       (added:true). kind: tell | ask | nudge | proposal |
//                                                       outcome | reply | brief (written by the hub) | looked | quiet | built |
//                                                       other (his note_day). text: one line to show, more after a newline.
//                                                       The phone talks to him with say, session: his name (never a
//                                                       voice command); his answers are messages with session: his name.
//                                                       No chief: {type:"chief", name:null} after hello (forget him).
//                                                       Search results leave his chat out
//                  {type:"briefs", list:[{id, at, kind, spoken, opened}], added?}   Bolin's briefs (DECISIONS 76,
//                                                       kept 30 days): the answer to briefs (newest first, at most 60;
//                                                       empty with no chief), and each new one as he sends it (added:true).
//                                                       kind: morning | evening | other; spoken: what the glasses said. No
//                                                       text: {type:"brief", id, brief:{…, text} | null} answers a brief
//                                                       frame (text: the full brief, markdown). Each is also a message
//                                                       from him (as his reply, spoken), carrying brief:<id>, and a
//                                                       "brief" entry in his day
//                  {type:"briefOpened", id}             one was opened on a phone: show it opened (every phone)
//                  {type:"chiefMind", mind}             the chief's status for the Mind view (DECISIONS 95, src/chief-mind.mjs),
//                                                       after hello and on each PUT /chief/mind: null (none yet, or no
//                                                       chief) or {state, since, step, codexJobs:[{started, what}],
//                                                       idleMinutes, inProgress, at, receivedAt, recent:[{at, step}],
//                                                       stale}; times in ms. Plain text only, never HTML
//                  {type:"chiefFeeds", feeds:[{name, title, updatedAt, receivedAt, data}]}   the chief's project feeds
//                                                       (DECISIONS 87), all of them, after hello (an empty list too, and
//                                                       with no chief). updatedAt: the feed's own updatedAt (ms), else
//                                                       when the hub got it; receivedAt: when the hub got it (ms); data:
//                                                       his JSON as plain data (src/chief-feeds.mjs: week, products, bet,
//                                                       team …; unknown fields kept). Never HTML
//                  {type:"chiefFeed", feed}             one he PUT (replaces the one of its name)
//                  {type:"chiefFeed", name, removed:true}   the owner deleted it
//                  {type:"assetSets", sets:[{set, title, generated, receivedAt, counts:{draft, critic_passed,
//                                                       owner_approved, changes_requested}}]}   assets review (request
//                                                       36, src/assets-review.mjs): after hello (an empty list too) and
//                                                       on every set sent or verdict given; the app reads the manifest
//                                                       and pictures over HTTP (GET /chief/assets/<set>)
//                  {type:"proposals", list:[{id, kind:"proposal", from, session, text, why, at, expiresAt}]}
//                                                       the chief's proposals waiting for the owner's OK (DECISIONS 66),
//                                                       after hello (an empty list too) and on every change; shown with
//                                                       the prompts, answered with the same answer frame:
//                                                       {type:"answer", session:<its session>, id, choice:"approve"|"deny"}.
//                                                       A new one is also announced: {type:"announce", said:"Bolin asks
//                                                       your OK for demo.", kind:"proposal", session, prompt:<the item>}
//                  {type:"nudge", id, from, session, request}   the chief sent a session a small request
//                                                       (nudge_session, DECISIONS 66): shown as a quiet notification
//                                                       ("Bolin asked demo: …"), never spoken
//                  {type:"announce", said, kind?, session?, replaySeq?}   the hub's own short spoken answers
//                  {type:"projects", list} {type:"conversations", dir, list}
//                  {type:"history", session, items:[{role, text, ts, via?, kind?}], before?, more}
//                                                       from the chat list (2026-12-11): store:true, beforeSeq?, fromSeq?,
//                                                       items [{key, seq, role: you|claude|tools|note, text, ts, id?, ids?,
//                                                       tools?:[{name, detail?}]}] (tools: one folded line per turn)
//                  {type:"chat", session, items}         items added or changed in a session's list, as they happen
//                  {type:"search", q, results:[{session, ...item}]}
//                  {type:"project", dir, git, branch, changes, commits:[{sha, subject, ts}], github}
//                  {type:"projectReady", dir, session, github}       a project made or brought in, its session started
//                  {type:"usage", available, at?, zone?, day?, autoSwitch?:{threshold, weeklyThreshold},
//                    accounts?:[{number, label, plan, active, status, stale, fiveHour, sevenDay, scoped, today,
//                    week:[{day, pct}], fetchedAt, ageSeconds, loginExpiresAt, disabled?, threshold?}]}
//                                                       Claude usage per account (src/usage.mjs), on hello and on change
//                                                       when the hub has a source; available:false answers usage? without
// Every message carries `session` (null for a script's notice). v1 phones ignore what they don't know.
// Every `say` with an id is answered {type:"ack", id} (words and commands); one whose id the hub already handled is
// not run, stored or delivered again. The app re-sends what was not acked, with `session` (where it was spoken).
// Announce kinds (2026-12-11): "switched", "conversation", "queued" (not running, or mid-turn), "compacting",
// "approval" / "question" (with `prompt`: said once, in quiet mode a tick only).
// Bridge ↔ hub (/bridge, this machine): {type:"deliver", id, text, files?, call?} → {type:"delivered", id} (header
// x-goblin-receipts: 1); {type:"reply", call, replyId, args} → {type:"replied", call, replyId, seq, phones | error};
// ask_session (the chief's bridge only): {type:"ask", call, session, question} → {type:"asked", call, queued | error};
// it reaches the session as {type:"deliver", id, text:"[Bolin asks] …", kind:"ask", from:<chief>}, answered by tell_bolin.
// tell_bolin: {type:"tell", call, text} → {type:"told", call, queued | error} (queued: the chief is away; kept for him);
// it reaches him as {type:"deliver", id, text, kind:"tell", from} (not the owner: src/delivery.mjs marks it so). The
// hub pings every bridge every 20 s and drops one that missed a pong; a remote bridge drops a hub silent for 65 s.
// propose_to_session (the chief's bridge only; DECISIONS 66): {type:"propose", call, session, message, why} →
// {type:"proposed", call, id | error}; nothing reaches the session until a phone answers "approve"; then it gets
// {type:"deliver", id, text:"[The owner approved, via Bolin] …", kind:"approved", from:<chief>} (the owner's word: on the
// channel source "phone"), and the chief a line {kind:"outcome", from:<session>}: "[approved] <session>: …"; on "deny"
// "[declined] …"; unanswered after 24 h, "[expired] …". Kept on disk (proposals.json); at most 20 wait; the message at
// most 1200 characters, the why 300. Approved for a session that is away: kept 24 h, then "[undelivered] …".
// nudge_session (the chief's bridge only; DECISIONS 66): {type:"nudge", call, session, request} → {type:"nudged", call,
// queued | error}; it reaches the session as {type:"deliver", id, text:"[Bolin requests] …", kind:"nudge", from:<chief>}
// (a session's line: its turn is never spoken), answered by tell_bolin; phones get {type:"nudge"} (above).
// sessions_now (the chief's bridge only; DECISIONS 66): {type:"sessions?", call} → {type:"sessionsNow", call, sessions:
// [{name, dir, running, active, state:"thinking"|"idle"|"waiting", activity, now, lastAnswer, lastAnswerAt,
// waiting:{prompt, proposals:[{id, text}]}}] | error}: what the phones' Projects tab shows, never the chief himself.
// note_day (the chief's bridge only; DECISIONS 74): {type:"note", call, text, kind} → {type:"noted", call, id | error};
// kind looked | quiet | built | other; phones get it as a chiefDay entry.
// brief (the chief's bridge only; DECISIONS 76): {type:"brief", call, replyId, kind, spoken, text} → {type:"briefed",
// call, id, seq, phones | error}; kind morning | evening | other; the same replyId again is kept once. Phones get it as
// his reply (a message, spoken) and a briefs frame (added:true).
// usage (the chief's bridge only; 2026-12-13): {type:"usage?", call} → {type:"usageNow", call, usage | error}; usage is
// the phones' usage frame (src/usage.mjs; available:false with no source).
// The chief's hooks (DECISIONS 74) post POST /state from his machine with his token, naming his session only
// (src/auth.mjs chiefHttpAccess); every other HTTP route refuses his token.
// The chief's bridge may come from another machine (src/auth.mjs bridgeAccess); every other bridge, this machine only.

import { forEar, REST_ON_PHONE } from './ear.mjs'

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
      const log = typeof j.log === 'string' && /^[\w-]{1,80}$/.test(j.log) ? j.log : null
      return { type: 'hello', since, log }
    }
    case 'say': {
      const text = typeof j.text === 'string' ? j.text.trim() : ''
      if (!text) return { error: 'empty text' }
      if (text.length > MAX_TEXT) return { error: 'text too long' }
      const id = typeof j.id === 'string' && /^[\w.:-]{1,64}$/.test(j.id) ? j.id : null
      // session: the one it was spoken to (a re-send names it)
      const session = typeof j.session === 'string' && /^[a-z0-9-]{1,24}$/.test(j.session) ? j.session : null
      return { type: 'say', id, text, ...(j.typed === true ? { typed: true } : {}), ...(session ? { session } : {}) }
    }
    case 'call':
      return { type: 'call', on: j.on === true }
    case 'barge':
      return { type: 'barge', session: typeof j.session === 'string' && j.session ? j.session : null, on: j.on !== false }
    case 'answer': {
      // a prompt's button: "approve", "deny", or an option's number (from 1)
      const ok = typeof j.session === 'string' && /^[a-z0-9-]{1,24}$/.test(j.session) && typeof j.id === 'string' && /^[\w-]{1,40}$/.test(j.id)
      const choice = j.choice === 'approve' || j.choice === 'deny' ? j.choice : Number.isInteger(j.choice) && j.choice >= 1 && j.choice <= 9 ? j.choice : null
      return ok && choice != null ? { type: 'answer', session: j.session, id: j.id, choice } : { error: 'answer needs session, id and choice' }
    }
    case 'interrupt':
      return { type: 'interrupt', session: typeof j.session === 'string' && j.session ? j.session : null }
    case 'history': {
      if (typeof j.session !== 'string' || !j.session) return { error: 'no session' }
      const f = { type: 'history', session: j.session }
      if (typeof j.before === 'string' && j.before) f.before = j.before
      if (Number.isInteger(j.limit) && j.limit > 0) f.limit = Math.min(j.limit, 200)
      // the chat list's own numbers (2026-12-11): the page before item `beforeSeq`, or everything from `fromSeq` on
      if (Number.isInteger(j.beforeSeq) && j.beforeSeq > 0) f.beforeSeq = j.beforeSeq
      if (Number.isInteger(j.fromSeq) && j.fromSeq > 0) f.fromSeq = j.fromSeq
      return f
    }
    case 'search': {
      const q = typeof j.q === 'string' ? j.q.trim().slice(0, 200) : ''
      if (!q) return { error: 'empty search' }
      return { type: 'search', q, ...(typeof j.session === 'string' && /^[a-z0-9-]{1,24}$/.test(j.session) ? { session: j.session } : {}) }
    }
    case 'switch':
    case 'remove':
      return typeof j.session === 'string' && j.session ? { type: j.type, session: j.session } : { error: 'no session' }
    case 'jump':
    case 'back':
    case 'projects':
    case 'unpair':
      return { type: j.type }
    // the one-tap upgrade to a phone key of its own (DECISIONS 80): `label` names the phone in the hub's list
    case 'phoneKey?':
      return { type: 'phoneKey?', label: typeof j.label === 'string' ? j.label.slice(0, 80) : 'phone' }
    case 'chiefDay': {
      // Bolin's day (DECISIONS 74): since: ms, the phone's local midnight for "Today"
      const since = Number.isSafeInteger(j.since) && j.since >= 0 ? j.since : null
      return since == null ? { type: 'chiefDay' } : { type: 'chiefDay', since }
    }
    // Bolin's briefs (DECISIONS 76): the list, and one opened on this phone
    case 'briefs':
      return { type: 'briefs' }
    case 'brief':
      return typeof j.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(j.id) ? { type: 'brief', id: j.id } : { error: 'brief needs an id' }
    case 'briefOpened':
      return typeof j.id === 'string' && /^[A-Za-z0-9_-]{1,40}$/.test(j.id) ? { type: 'briefOpened', id: j.id } : { error: 'briefOpened needs an id' }
    case 'usage?':
      // zone: the phone's IANA time zone, where "today" starts (2026-12-11)
      return typeof j.zone === 'string' && /^[A-Za-z0-9_+\-/]{1,64}$/.test(j.zone) ? { type: j.type, zone: j.zone } : { type: j.type }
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
    case 'crash': {
      // the app's crash report, sent on its next connect (src/crashes.mjs)
      const c = parseCrash(j)
      return c ? { type: 'crash', ...c } : { error: 'crash needs id and trace' }
    }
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

/**
 * Arguments of the `reply` tool → a stored message. `speak` is shaped for the ear (src/ear.mjs, 2026-12-11). Without
 * one (the Stop hook's final message, a block spoken as Claude wrote it, a reply with text only) it is the text's first
 * sentences, then "The rest is on your phone." when there is more; `live` (a call's block) allows a little more.
 */
export function normalizeReply(args = {}, { live = false } = {}) {
  const text = typeof args.text === 'string' ? args.text.trim() : ''
  const given = typeof args.speak === 'string' ? args.speak.trim() : ''
  if (!text && !given) throw new Error('reply needs text or speak')
  let speak = given ? forEar(given) : forEar(text, live ? { cap: true, sentences: 3, max: 360 } : { cap: true })
  if (speak.length > MAX_SPEAK) speak = forEar(speak, { cap: true, sentences: 3, max: MAX_SPEAK - REST_ON_PHONE.length - 1 })
  // nothing sayable (only code, a row of emoji): still a few words, so the answer is heard
  if (!speak) speak = 'The answer is on your phone.'
  const replyTo = typeof args.in_reply_to === 'string' && args.in_reply_to ? args.in_reply_to : null
  return { from: 'claude', text: text || given, speak, replyTo, unprompted: !replyTo }
}
