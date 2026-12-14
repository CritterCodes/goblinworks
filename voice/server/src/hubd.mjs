#!/usr/bin/env node
// Goblinworks voice — the hub. A user service: holds the phone connection, the messages, the app updates, and the
// list of voice sessions, and keeps each session running (tmux + Claude Code + Remote Control + its bridge).
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync, renameSync, readFileSync, readdirSync, statSync } from 'node:fs'
import { randomUUID } from 'node:crypto'
import { loadEnvFile, loadConfig } from './config.mjs'
import { MessageStore } from './store.mjs'
import { Registry, sessionStateDir, validName, workdirOf } from './sessions.mjs'
import { gitRoot, addWorktree, removeWorktree, worktreeNote } from './worktree.mjs'
import { makeProject, importRepo, sessionNameFor } from './newproject.mjs'
import { projectInfo } from './projectinfo.mjs'
import { createHub } from './hub.mjs'
import { startPiece } from './piece.mjs'
import { startHttp } from './http.mjs'
import { cachedProjects, listConversations } from './projects.mjs'
import { Outbox, SeenIds, SavedPrompts } from './outbox.mjs'
import { historyPage, transcriptPath } from './history.mjs'
import { ChatLog } from './chat.mjs'
import { chatAdapterFromEnv } from './chat-mongo.mjs'
import { liveSession, linkChecker } from './rclink.mjs'
import { UsageMonitor, usageCommand } from './usage.mjs'
import { CrashStore } from './crashes.mjs'
import { startWatch } from './watch.mjs'
import { ChiefDay } from './chief-day.mjs'
import { ChiefBriefs } from './chief-briefs.mjs'
import { ChiefMind } from './chief-mind.mjs'
import { ChiefFeeds } from './chief-feeds.mjs'
import { AssetsReview } from './assets-review.mjs'
import { PhoneKeys, PHONE_KEY_HEADER } from './phone-keys.mjs'
import { homedir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
// GOBLIN_VOICE_LAUNCHER: another launcher (the tests' stand-in, which starts nothing)
const LAUNCHER = process.env.GOBLIN_VOICE_LAUNCHER || resolve(HERE, '../bin/voice-session.sh')
const log = msg => process.stderr.write(`[goblin-voice hub] ${msg}\n`)

loadEnvFile()
const config = loadConfig()
const store = new MessageStore({ file: join(config.stateDir, 'messages.json') })
const registry = new Registry(join(config.stateDir, 'sessions.json'))
migrateSingleSession()
// The chief (Bolin, DECISIONS 64): his session runs on his own machine; only his bridge may connect from there.
const chiefName = config.chief?.session ?? null
if (chiefName) log(`chief: ${chiefName}, his bridge allowed from ${config.chief.from.length} address(es)`)
/** Names a new session may not take: the sessions', and the chief's. */
const taken = () => chiefName ? [...registry.names, chiefName] : registry.names

/** v1 had one session, with its state at the top of the state folder: make it the session "goblinworks". */
function migrateSingleSession() {
  const old = join(config.stateDir, 'session-id')
  if (!existsSync(old) || registry.sessions.length) return
  const dir = (existsSync(join(config.stateDir, 'project-dir')) && readFileSync(join(config.stateDir, 'project-dir'), 'utf8').trim()) ||
    (process.env.GOBLIN_VOICE_PROJECT_DIR || resolve(HERE, '../../..')).replace(/^~/, process.env.HOME)
  const name = dir.split('/').pop().toLowerCase().replace(/[^a-z0-9-]/g, '-').slice(0, 24) || 'main'
  registry.add({ name, dir })
  const sd = sessionStateDir(config.stateDir, name)
  mkdirSync(sd, { recursive: true })
  for (const f of ['session-id', 'fork-from']) if (existsSync(join(config.stateDir, f))) renameSync(join(config.stateDir, f), join(sd, f))
  log(`moved the single v1 session into the session list as "${name}"`)
}

const launcher = (cmd, s, { quiet = false } = {}) => new Promise(done => execFile(LAUNCHER, [cmd, s.name], {
  env: { ...process.env, GOBLIN_VOICE_SESSION_NAME: s.name, GOBLIN_VOICE_PROJECT_DIR: workdirOf(s), GOBLIN_VOICE_ORIGIN_DIR: s.dir, GOBLIN_VOICE_SESSION_STATE: sessionStateDir(config.stateDir, s.name) },
  timeout: 30000,
}, (err, out, errOut) => {
  if (err) log(`${cmd} ${s.name}: ${errOut || err.message}`)
  else if (!(quiet && /already running/.test(out))) log(`${cmd} ${s.name}: ${out.trim()}`)
  done()
}))

const sessionId = s => { try { return readFileSync(join(sessionStateDir(config.stateDir, s.name), 'session-id'), 'utf8').trim() } catch { return null } }
const forkFrom = s => { try { return readFileSync(join(sessionStateDir(config.stateDir, s.name), 'fork-from'), 'utf8').trim() } catch { return null } }

/**
 * The session's Remote Control link: Claude Code keeps each running session's record in ~/.claude/sessions/<pid>.json,
 * with its Remote Control session id. (Its transcript has it too, but only after the first message.)
 */
function rcUrl(s) {
  const id = sessionId(s)
  if (!id) return null
  for (const f of safeList(join(homedir(), '.claude', 'sessions'))) {
    if (!f.endsWith('.json')) continue
    try {
      const d = JSON.parse(readFileSync(join(homedir(), '.claude', 'sessions', f), 'utf8'))
      if (d.sessionId === id && d.bridgeSessionId) return `https://claude.ai/code/${d.bridgeSessionId}`
    } catch {}
  }
  return null
}
const safeList = d => { try { return readdirSync(d) } catch { return [] } }

const uploadsDir = join(config.stateDir, 'uploads')
const projectsRoot = (process.env.GOBLIN_VOICE_PROJECTS_ROOT || homedir()).replace(/^~/, homedir())
/** A picture saved by the hub → the address the phone fetches it from; anything else is not served. */
const imageUrl = p => {
  const m = p.startsWith(uploadsDir + '/') && p.slice(uploadsDir.length + 1).match(/^([a-z0-9-]{1,24})\/([\w.-]{1,80})$/)
  return m ? `/upload/${m[1]}/${m[2]}` : null
}

/** A key pressed in a session's own tmux pane ("=": that exact session, see bin/voice-session.sh); whether it went in. */
function pressKey(name, key) {
  const tmux = process.env.GOBLIN_VOICE_TMUX || (existsSync(join(homedir(), '.local', 'bin', 'tmux')) ? join(homedir(), '.local', 'bin', 'tmux') : 'tmux')
  return new Promise(done => execFile(tmux, ['send-keys', '-t', `=gv-${name}:`, key], { timeout: 5000 }, err => {
    if (err) log(`${key} into ${name}: ${err.message}`)
    done(!err)
  }))
}

/** The session's transcript; a session brought in reads its original's until its own copy is written. */
function conversationFile(name) {
  const s = registry.get(name)
  if (!s) return null
  const own = sessionId(s) && transcriptPath(workdirOf(s), sessionId(s))
  return own && existsSync(own) ? own : (forkFrom(s) || s.from) ? transcriptPath(s.dir, forkFrom(s) || s.from) : own
}

// The chat history (DECISIONS 56, src/chat.mjs): files in the state folder, or the database when GOBLIN_MONGO_URI is set.
let hub = null
const chat = new ChatLog({
  adapter: await chatAdapterFromEnv(process.env, join(config.stateDir, 'chat'), log),
  transcriptOf: conversationFile, imageUrl, log, sessions: () => chiefName ? [...registry.names, chiefName] : registry.names,
  onChange: (session, items) => hub?.publishChat(session, items),
})

/** A page of the session's chat list; if the list fails, the transcript read directly, as before. */
async function history(name, { before = null, beforeSeq = null, fromSeq = null, limit = 60 } = {}) {
  if (!registry.get(name) && name !== chiefName) return []
  try { return await chat.page(name, { before, beforeSeq, fromSeq, limit }) }
  catch (e) { log(`chat ${name}: ${e.message}; read from the transcript`); return historyPage(conversationFile(name), { before, limit, imageUrl }) }
}

// Claude usage per account for the dashboard (src/usage.mjs, 2026-12-11): optional, on when Claude Swap is here or
// GOBLIN_USAGE_CMD names a command; its readings beside outbox.json.
const usage = new UsageMonitor({
  cmd: usageCommand(process.env.GOBLIN_USAGE_CMD === undefined && process.env.GOBLIN_CSWAP ? { ...process.env, GOBLIN_USAGE_CMD: `${process.env.GOBLIN_CSWAP} list --json` } : process.env),
  file: join(config.stateDir, 'usage.json'), log, onChange: f => hub?.publishUsage(f),
})

// The project list, read off the event loop and kept 30 s (item 4, 2026-12-11).
const projects = cachedProjects()

// The app's crash reports (src/crashes.mjs): kept in the state folder, listed at GET /crashes.
const crashes = new CrashStore({ dir: join(config.stateDir, 'crashes') })
// The phones' own keys (DECISIONS 80): hashes only, 0600, written by bin/pair.mjs and the app's one-tap upgrade.
const phoneKeys = new PhoneKeys({ file: join(config.stateDir, 'phone-keys.json') })
if (phoneKeys.broken) log(`phone keys: ${phoneKeys.broken}; until it is fixed no phone can Approve or Merge`)
else log(`phone keys: ${phoneKeys.count} held`)
hub = createHub({
  phoneKeys,
  store, registry, log, rcUrl, chat, usage, crashes, chief: chiefName,
  // files a session sends with its reply (2026-12-14): kept beside the owner's, served at /upload/<session>/<file>
  uploadsDir, imageUrl,
  // words on their way to a session, kept on disk until its bridge confirms them (items 2 and 10, 2026-12-11)
  outbox: new Outbox({ file: join(config.stateDir, 'outbox.json') }),
  // prompts open in each session, kept on disk so a restart keeps their buttons and the words held behind them (round 4)
  savedPrompts: new SavedPrompts({ file: join(config.stateDir, 'prompts.json') }),
  // the chief's proposals waiting for the owner's OK (DECISIONS 66), kept across a restart
  savedProposals: new SavedPrompts({ file: join(config.stateDir, 'proposals.json') }),
  // Bolin's day (DECISIONS 74): what passes through the hub for him, and his note_day; 7 days, on disk
  day: chiefName ? new ChiefDay({ file: join(config.stateDir, 'chief-day.json'), log }) : null,
  // Bolin's briefs (DECISIONS 76): what he sends with his brief tool, in full; 30 days, on disk beside his day
  briefs: chiefName ? new ChiefBriefs({ file: join(config.stateDir, 'chief-briefs.json'), log }) : null,
  // his status for the Mind view (DECISIONS 95): the latest his machine PUT at /chief/mind, on disk beside his day
  mind: chiefName ? new ChiefMind({ file: join(config.stateDir, 'chief-mind.json'), log }) : null,
  // his project feeds (DECISIONS 87): the latest of each he PUT at /chief/feeds/<name>, on disk beside his briefs
  feeds: chiefName ? new ChiefFeeds({ file: join(config.stateDir, 'chief-feeds.json'), log }) : null,
  // assets review (request 36): the sets he PUT at /chief/assets/<set>, their pictures and the owner's verdicts
  assets: chiefName ? new AssetsReview({ dir: join(config.stateDir, 'assets'), log }) : null,
  // say ids already handled, kept on disk: a phone re-sending one after a restart does not run it again (2026-12-11)
  seen: new SeenIds({ file: join(config.stateDir, 'said-ids.json') }),
  // Claude Code's own word on whether the session is mid-turn, for the "thinking" watchdog (item 3)
  liveStatus: name => { const s = registry.get(name); return s ? liveSession(sessionId(s))?.status ?? null : null },
  // in a call, the session's transcript is followed so each text block is spoken as Claude writes it (2026-12-11)
  transcriptOf: name => { const s = registry.get(name); return s && sessionId(s) ? transcriptPath(workdirOf(s), sessionId(s)) : null },
  control: {
    async create({ name, dir, from }) {
      if (!validName(name)) throw new Error('A session name is 1–24 lowercase letters, digits or dashes')
      if (registry.get(name)) throw new Error(`There is already a session called ${name}`)
      if (name === chiefName) throw new Error(`${name} is the chief's name; pick another`)
      // Its own working copy when the project is in git (DECISIONS 25), so sessions never edit the same files.
      const repo = process.env.GOBLIN_VOICE_WORKTREES !== 'false' && dir && existsSync(dir) ? gitRoot(dir) : null
      const worktree = repo ? await addWorktree(repo, name, join(config.stateDir, 'worktrees')) : null
      let s
      try { s = registry.add({ name, dir, from, worktree: worktree && { ...worktree, repo } }) }
      catch (e) { if (worktree) removeWorktree(repo, worktree); throw e }
      const sd = sessionStateDir(config.stateDir, name)
      mkdirSync(sd, { recursive: true })
      if (worktree) writeFileSync(join(sd, 'system-note'), worktreeNote(worktree, repo) + '\n')
      if (from) {
        // Bring an old conversation in: the session continues a copy of it (the original stays as it was).
        writeFileSync(join(sd, 'fork-from'), `${from}\n`)
        writeFileSync(join(sd, 'session-id'), `${randomUUID()}\n`)
      }
      await launcher('start', s)
      return s
    },
    async remove(name) {
      const s = registry.get(name)
      if (!s) throw new Error(`no session ${name}`)
      await launcher('stop', s)
      registry.remove(name)
      hub.forgetSession(name)          // its waiting words go with it (review 1, 2026-12-11)
      chat.archive(name).catch(e => log(`chat ${name}: ${e.message}`))   // its list put aside, kept
      if (s.worktree) {
        const r = removeWorktree(s.worktree.repo, s.worktree)
        log(r.removed ? `removed ${name}'s worktree` : `kept ${name}'s worktree: ${r.reason}`)
      }
    },
    // New and imported projects live in GOBLIN_VOICE_PROJECTS_ROOT (default: the home folder).
    async newProject({ name, github }) {
      const p = await makeProject({ name, github, root: projectsRoot })
      log(`new project ${p.dir}${p.github ? ` (${p.github})` : ''}`)
      return { ...p, session: sessionNameFor(name, taken()) }
    },
    async importRepo({ url }) {
      const p = await importRepo({ url, root: projectsRoot })
      log(`imported ${p.github} into ${p.dir}`)
      return { ...p, session: sessionNameFor(p.dir.split('/').pop(), taken()) }
    },
    projects: () => projects(),
    conversations: dir => listConversations(dir),
    // Only folders the hub knows (a session's or a listed project's): never any path the phone names.
    async project(dir) {
      const known = registry.sessions.some(s => s.dir === dir) || (await projects()).some(p => p.dir === dir)
      if (!known) throw new Error('That folder is not one of your projects')
      return projectInfo(dir)
    },
    history,
    search: (q, o) => chat.search(q, o),
    // The app's stop button: Escape in the session's own pane ("=": this exact tmux session, see voice-session.sh).
    interrupt: name => pressKey(name, 'Escape'),
    // Permission prompts (src/approvals.mjs): what the session's pane shows now, and the keys that answer one.
    // null when tmux could not be asked (a failed look is not "no dialog")
    pane: name => run(TMUX, ['capture-pane', '-p', '-t', `=gv-${name}:`], 5000),
    keys: async (name, keys) => { for (const k of keys) if (!await pressKey(name, k)) return false; return true },
  },
})

// The dev team's request API, when that piece is here (DECISIONS 40): its own tokens (devteam/bin/hub.mjs), the owner's
// being this hub's. Requests, answers and tokens are kept in the hub's storage (S1f), shared safely by any number of hubs;
// the files from before it (each project's requests.json, tokens.json) are imported once, when first opened.
async function requestsApi() {
  let api, tokens, files
  try {
    api = await import('../../../devteam/src/api.mjs')
    tokens = await import('../../../devteam/src/tokens.mjs')
    files = await import('../../../devteam/src/hubFiles.mjs')
  } catch (e) { if (e.code === 'ERR_MODULE_NOT_FOUND') return null; throw e }
  const { RequestStore, importRequests } = await import('../../../devteam/src/store.mjs')
  const { AnswerStore } = await import('../../../devteam/src/answers.mjs')
  const { readBoard } = await import('../../../devteam/src/board.mjs')
  const { openStorage, storageFromEnv } = await import('../../../devteam/src/storage/index.mjs')
  const { EventLog, eventSettingsFromEnv } = await import('../../../devteam/src/events.mjs')
  const { Ship, ShipHolds } = await import('../../../devteam/src/ship.mjs')
  const f = files.hubFiles()
  const importHoldMs = tokens.importHoldFromEnv(process.env) // a bad setting turns the request API off (said), voice stays
  const refreshMs = tokens.refreshLifetimeFromEnv(process.env) // R8 review 1: how long an app's sign-in lasts (the same)
  const graceMs = tokens.refreshGraceFromEnv(process.env) // R8 reviews 2-3: a refresh token just rotated out, taken a few more times (the same)
  const eventBounds = eventSettingsFromEnv(process.env) // GOBLIN_EVENTS_DAYS, GOBLIN_EVENTS_MAX: likewise
  // the hub's storage (DECISIONS 47-48): GOBLIN_STORE / GOBLIN_MONGO_URI in its .env, else files beside the hub's own.
  // Opened when first needed, and again after a failure: a database that is down leaves the rest of the hub working.
  let opening = null
  const storage = () => (opening ??= openStorage(storageFromEnv(process.env, join(f.dir, 'store')))
    .catch(e => { opening = null; log(`storage: ${e.message}`); throw e }))
  // the old token file, imported before the book is first read (again after a failure: tried at the next call)
  let tokensIn = null
  const bookStorage = () => (tokensIn ??= storage()
    .then(async s => {
      const r = await tokens.importTokens({ storage: s, file: f.tokens, importHoldMs })
      if (r?.imported !== undefined) log(`moved ${r.imported} token(s) from ${f.tokens} into the storage`)
      if (r?.skipped) log(`tokens: ${r.skipped}`)
      return s
    })
    .catch(e => { tokensIn = null; throw e }))
  // each project's store, its old requests file imported first (once; again after a failure)
  const open = new Map(), answers = new Map()
  const storeOf = p => {
    if (!open.has(p)) {
      open.set(p, (async () => {
        const r = await importRequests({ storage, project: p, file: f.requests(p) })
        if (r?.imported !== undefined) log(`moved ${r.imported} request(s) of ${p} from ${f.requests(p)} into the storage`)
        if (r?.skipped) log(`requests of ${p}: ${r.skipped}`)
        return new RequestStore({ storage, project: p })
      })().catch(e => { open.delete(p); throw e }))
    }
    return open.get(p)
  }
  return api.createRequestsApi({
    book: new tokens.TokenBook({ storage: bookStorage, refreshMs, graceMs }),
    secret: tokens.hubSecret(f.secret),
    // GET /projects (the MCP's list_projects, S1c; the app's Questions page, S1d): which projects there are, and which
    // keep a board here (added with a folder; the folder itself is never sent)
    listProjects: () => files.readProjects(f.projects),
    owner: { token: config.token, name: process.env.GOBLIN_OWNER_NAME || 'The owner' },
    storeFor: p => (files.readProjects(f.projects).some(x => x.name === p) ? storeOf(p) : null),
    // the questions board (S1b): a project added with its folder on this machine; its register read from that
    // folder's main, its answers kept beside its requests
    boardFor: p => {
      const project = files.readProjects(f.projects).find(x => x.name === p)
      if (!project?.dir) return null
      if (!answers.has(p)) answers.set(p, new AnswerStore({ storage, project: p }))
      return { read: (o) => readBoard(project.dir, { fresh: 2000, ...o }), answers: answers.get(p) } // o: { waitFetchMs } (a row check)
    },
    // a runner's notice (POST /projects/<p>/runner/notice): what a person must fix on its machine, said to the owner's phone
    notice: n => hub.notice(n),
    // the event history (DECISIONS 82): what the request API sees and the runners tell it, in the same storage
    // a history file that is broken is told to the owner once (event review 2), beside the hub's log line per event
    events: new EventLog({ storage, ...eventBounds, log: m => log(`events: ${m}`), tell: n => hub.notice({ ...n, from: 'hub' }) }),
    // Ship (DECISIONS 80): each project's open pull requests through this machine's own gh sign-in; the holds' who and
    // why beside the dev team's files (0600). Merge and Close take the phone's own key (src/phone-keys.mjs).
    // A broken holds file turns off Ship only, said on each call (the security review, 2026-12-13).
    ship: new Ship({ holds: (h => { if (h.broken) log(h.broken); return h })(new ShipHolds({ file: join(f.dir, 'ship-holds.json') })) }),
    phoneKey: req => !!phoneKeys.check(req.headers[PHONE_KEY_HEADER]),
    log,
  })
}

// The project watcher (Bolin v0, src/watch.mjs, DECISIONS 62): optional, on when its config file exists; its alerts are
// the hub's own notices, as /notify.
const watch = startWatch({ env: process.env, stateDir: config.stateDir, notify: n => hub.notice(n), log })

await startHttp({
  hub, store, token: config.token, chief: config.chief, hosts: config.hosts, port: config.port, appDir: config.appDir, uploadsDir, log,
  // the dev team's piece failing to start leaves the voice hub running without it, said in the log
  requestsApi: await startPiece(requestsApi, log),
  sessions: () => ({ active: registry.active, sessions: registry.sessions }), usage, crashes, watch,
})
watch?.start()
usage.start()
if (usage.enabled) log(`usage: from ${usage.cmd.join(' ')}`)
// Keep every session running: start them now, and every minute start any that stopped ("start" is a no-op for a
// running one).
// A session here under the chief's name (made before he was set) is never started: his runs on his machine, and two
// bridges for one name would replace each other. Said in the log once (review, 2026-12-12).
let saidChiefClash = false
const keepRunning = async () => {
  for (const s of [...registry.sessions]) {
    if (s.name === chiefName) {
      if (!saidChiefClash) { saidChiefClash = true; log(`session ${s.name} has the chief's name: not started here (remove it, or rename the chief)`) }
      continue
    }
    await launcher('start', s, { quiet: true })
  }
}
await keepRunning()
setInterval(keepRunning, 60_000)
// Phones that stopped answering (off Tailscale, asleep) are dropped every 20 s (item 11); a "thinking" Claude Code
// says is over is ended (item 3, the watchdog: idle for 15 s).
setInterval(() => { hub.pingPhones(); hub.pingBridges() }, 20_000)
setInterval(() => hub.checkStuck(), 5_000)
// Every session's transcript, followed into its chat list every 2 s (a stat, and the new bytes only); the first look at
// a session reads the end of its transcript in.
let following = false
const followChats = async () => {
  if (following) return
  following = true
  try { await chat.followAll(registry.names) } finally { following = false }
}
followChats()
setInterval(followChats, 2_000)

// Remote Control links: reconnect any an account switch dropped (src/rclink.mjs, incident 2026-12-10).
const run = (bin, args, timeout = 30000) => new Promise(done => execFile(bin, args, { timeout, encoding: 'utf8' }, (err, out) => done(err ? null : out)))
const TMUX = process.env.GOBLIN_VOICE_TMUX || (existsSync(join(homedir(), '.local', 'bin', 'tmux')) ? join(homedir(), '.local', 'bin', 'tmux') : 'tmux')
const checkLinks = linkChecker({
  home: process.env.GOBLIN_VOICE_HOME_ACCOUNT || '',
  sessions: () => registry.sessions.map(s => ({ name: s.name, id: sessionId(s), transcript: sessionId(s) && transcriptPath(workdirOf(s), sessionId(s)) })),
  live: liveSession,
  // the same `list --json` the usage card reads every minute: one run serves both (2026-12-11), unless the usage card
  // reads another command (GOBLIN_USAGE_CMD)
  accounts: async () => {
    // near-fresh (5 s): which account is active must be now's, not a minute old (review, 2026-12-11)
    if (usage.enabled && process.env.GOBLIN_USAGE_CMD === undefined) return usage.listing(5_000)
    const out = await run(process.env.GOBLIN_CSWAP || 'cswap', ['list', '--json']); try { return out && JSON.parse(out) } catch { return null }
  },
  pane: async target => (await run(TMUX, ['capture-pane', '-p', '-t', target], 5000)) ?? '',
  type: async (target, text) => {
    if (await run(TMUX, ['send-keys', '-t', target, '-l', '--', text], 5000) === null) return false
    await new Promise(r => setTimeout(r, 400))
    return await run(TMUX, ['send-keys', '-t', target, 'Enter'], 5000) !== null
  },
  notice: n => hub.notice(n),
  // bin/home-account.mjs marks the seconds a session start borrows the home account (every link drops then too)
  // "restored" settles for 2 minutes; anything else is a switch in progress, until done (10 minutes: a stale mark)
  switching: () => {
    try {
      const f = join(config.stateDir, 'home-switch'), age = Date.now() - statSync(f).mtimeMs
      return readFileSync(f, 'utf8').trim() === 'restored' ? age < 120_000 : age < 600_000
    } catch { return false }
  },
  log,
})
setInterval(() => checkLinks().catch(e => log(`remote control check failed: ${e.message}`)), 60_000)
// Stopping (systemd's SIGTERM, Ctrl-C): what waits is written first, at most ~3 s (2026-12-11; systemd waits 90 s
// by default, see systemd/goblinworks-voice.service). The message store writes at most once a second (round 3); the
// chat list's writes run in the background (a note posted just before a restart was lost). A second signal: out now.
let stopping = false
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, async () => {
  if (stopping) process.exit(0)
  stopping = true
  usage.stop()
  watch?.stop()
  try { store.flush() } catch (e) { log(`messages: ${e.message}`) }
  try { if (!await chat.close({ capMs: 3000 })) log('stopping: some chat writes were not finished in 3 s') }
  catch (e) { log(`stopping: ${e.message}`) }
  process.exit(0)
})
process.on('exit', () => { try { store.flush() } catch {} })
log(`ready: ${registry.sessions.length} session(s), active ${registry.active}`)
