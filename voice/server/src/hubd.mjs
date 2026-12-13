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
import { listProjects, listConversations } from './projects.mjs'
import { historyFrom, readTail, transcriptPath } from './history.mjs'
import { liveSession, linkChecker } from './rclink.mjs'
import { homedir } from 'node:os'

const HERE = dirname(fileURLToPath(import.meta.url))
const LAUNCHER = resolve(HERE, '../bin/voice-session.sh')
const log = msg => process.stderr.write(`[goblin-voice hub] ${msg}\n`)

loadEnvFile()
const config = loadConfig()
const store = new MessageStore({ file: join(config.stateDir, 'messages.json') })
const registry = new Registry(join(config.stateDir, 'sessions.json'))
migrateSingleSession()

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

/** The session's real conversation; a session brought in shows its original's until its own copy is written. */
function history(name) {
  const s = registry.get(name)
  if (!s) return []
  const own = sessionId(s) && transcriptPath(workdirOf(s), sessionId(s))
  const file = own && existsSync(own) ? own : (forkFrom(s) || s.from) ? transcriptPath(s.dir, forkFrom(s) || s.from) : own
  return file ? historyFrom(readTail(file), 60, imageUrl) : []
}

const hub = createHub({
  store, registry, log, rcUrl,
  control: {
    async create({ name, dir, from }) {
      if (!validName(name)) throw new Error('A session name is 1–24 lowercase letters, digits or dashes')
      if (registry.get(name)) throw new Error(`There is already a session called ${name}`)
      // Its own working copy when the project is in git (DECISIONS 25), so sessions never edit the same files.
      const repo = process.env.GOBLIN_VOICE_WORKTREES !== 'false' && dir && existsSync(dir) ? gitRoot(dir) : null
      const worktree = repo ? addWorktree(repo, name, join(config.stateDir, 'worktrees')) : null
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
      if (s.worktree) {
        const r = removeWorktree(s.worktree.repo, s.worktree)
        log(r.removed ? `removed ${name}'s worktree` : `kept ${name}'s worktree: ${r.reason}`)
      }
    },
    // New and imported projects live in GOBLIN_VOICE_PROJECTS_ROOT (default: the home folder).
    async newProject({ name, github }) {
      const p = await makeProject({ name, github, root: projectsRoot })
      log(`new project ${p.dir}${p.github ? ` (${p.github})` : ''}`)
      return { ...p, session: sessionNameFor(name, registry.names) }
    },
    async importRepo({ url }) {
      const p = await importRepo({ url, root: projectsRoot })
      log(`imported ${p.github} into ${p.dir}`)
      return { ...p, session: sessionNameFor(p.dir.split('/').pop(), registry.names) }
    },
    projects: () => listProjects(),
    conversations: dir => listConversations(dir),
    // Only folders the hub knows (a session's or a listed project's): never any path the phone names.
    async project(dir) {
      const known = registry.sessions.some(s => s.dir === dir) || listProjects().some(p => p.dir === dir)
      if (!known) throw new Error('That folder is not one of your projects')
      return projectInfo(dir)
    },
    history,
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
  const f = files.hubFiles()
  const importHoldMs = tokens.importHoldFromEnv(process.env) // a bad setting turns the request API off (said), voice stays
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
    book: new tokens.TokenBook({ storage: bookStorage }),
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
    log,
  })
}

await startHttp({
  hub, store, token: config.token, hosts: config.hosts, port: config.port, appDir: config.appDir, uploadsDir, log,
  // the dev team's piece failing to start leaves the voice hub running without it, said in the log
  requestsApi: await startPiece(requestsApi, log),
  sessions: () => ({ active: registry.active, sessions: registry.sessions }),
})
// Keep every session running: start them now, and every minute start any that stopped ("start" is a no-op for a
// running one).
const keepRunning = async () => { for (const s of [...registry.sessions]) await launcher('start', s, { quiet: true }) }
await keepRunning()
setInterval(keepRunning, 60_000)

// Remote Control links: reconnect any an account switch dropped (src/rclink.mjs, incident 2026-12-10).
const run = (bin, args, timeout = 30000) => new Promise(done => execFile(bin, args, { timeout, encoding: 'utf8' }, (err, out) => done(err ? null : out)))
const TMUX = process.env.GOBLIN_VOICE_TMUX || (existsSync(join(homedir(), '.local', 'bin', 'tmux')) ? join(homedir(), '.local', 'bin', 'tmux') : 'tmux')
const checkLinks = linkChecker({
  home: process.env.GOBLIN_VOICE_HOME_ACCOUNT || '',
  sessions: () => registry.sessions.map(s => ({ name: s.name, id: sessionId(s), transcript: sessionId(s) && transcriptPath(workdirOf(s), sessionId(s)) })),
  live: liveSession,
  accounts: async () => { const out = await run(process.env.GOBLIN_CSWAP || 'cswap', ['list', '--json']); try { return out && JSON.parse(out) } catch { return null } },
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
log(`ready: ${registry.sessions.length} session(s), active ${registry.active}`)
