#!/usr/bin/env node
// The runner on this machine (job 2i): a systemd user service (DECISIONS 44; devteam/systemd/goblinworks-runner.service).
// Settings, from the environment (the service reads the repository's git-ignored .env):
//   GOBLIN_RUNNER_HUB       the hub's address, e.g. http://<hub>:8790
//   GOBLIN_RUNNER_TOKEN     this machine's runner token (node devteam/bin/hub.mjs token issue <name> --runner <machine>)
//   GOBLIN_RUNNER_PROJECTS  the projects it builds and their folders here: name=/path[,name=/path]
//   GOBLIN_RUNNER_MACHINE   this machine's name, as in its token (default: the host name)
//   GOBLIN_RUNNER_STATE     its folder (DECISIONS 43; default ~/.local/state/goblinworks-runner)
//   GOBLIN_RUNNER_MAX       sessions at once (default 1)
//   GOBLIN_SUBSCRIPTIONS    Claude accounts × monthly price, e.g. 3x40: each job's usage in dollars (DECISIONS 88); unset: points only
// One runner per machine (A3, src/runnerLock.mjs): it takes the machine's runner turn first; a second runner waits.
// A pass every minute. A loop that has not come round in 45 minutes has hung: the runner exits and systemd starts it
// again. Stopped once (SIGTERM or SIGINT), it drains: nothing more is claimed, the pass under way finishes, and it exits
// with its sessions running — the next runner adopts them. Stopped twice, it hands back: its sessions are stopped and
// their requests told, then it exits. A third stop exits at once.
// A9: it runs from a pinned copy of main, started by bin/runner-start.mjs (its launcher, which counts crashes on start);
// between passes its self-update (src/selfUpdate.mjs) looks at main: its own code changed there, nothing new starts,
// and once its sessions end it installs the new code in a new copy, switches to it and exits for systemd to start it
// again. `--self-test`: every module it imports loaded whole, "ok", and nothing else (the install checks a new copy so).
import { existsSync, mkdirSync, readdirSync, statSync, statfsSync } from 'node:fs'
import { hostname, homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRunner } from '../src/runner.mjs'
import { runnerSettings, repositoryOf, worktreeFor, startSession, gitIdentity, unsavedInAsync, endMarker, copyEnvFiles, runSetup, stopSetups } from '../src/launch.mjs'
import { runnerStalled, hubAddressOk } from '../src/runnerRules.mjs'
import { bootMsOf, liveSessions, logAt, bytesOfAsync, execAsync, sessionDeps, logText, githubToken, pullsNaming, pullHead, pullState, pullsOfRequest } from '../src/machine.mjs'
import { parseSubscriptions, readListing } from '../src/jobUsage.mjs'
import { usageCommand } from '../../voice/server/src/usage.mjs'
import { readStream } from '../src/stream.mjs'
import { readReady } from '../src/readyList.mjs'
import { fetchOrigin } from '../src/board.mjs'
import { stopTree, startOf } from '../src/procTree.mjs'
import { takeRunnerTurn, runnerTurnFile } from '../src/runnerLock.mjs'
import { watchdogEveryMs, keepAlive } from '../src/watchdog.mjs'
import { createSelfUpdater, stateDirOf, codeDirOf } from '../src/selfUpdate.mjs'
import { setGroupsDir, killRecordedGroups, groupsDirOf } from '../src/groups.mjs'

if (process.argv.includes('--self-test')) { process.stdout.write('ok\n'); process.exit(0) } // the imports above loaded

const say = (m) => process.stderr.write(`[goblinworks runner] ${m}\n`)
const quit = (m) => { say(m); process.exit(2) }
const env = process.env
const hubUrl = env.GOBLIN_RUNNER_HUB, token = env.GOBLIN_RUNNER_TOKEN
if (!hubAddressOk(hubUrl)) quit('GOBLIN_RUNNER_HUB: the hub\'s http(s) address — scheme, host and port only, no user or password in it.')
if (!token || !/^gw_[0-9a-f]{12}_[\w-]{32}$/.test(token)) quit('GOBLIN_RUNNER_TOKEN: this machine\'s runner token (devteam/bin/hub.mjs token issue … --runner <machine>).')
const projects = String(env.GOBLIN_RUNNER_PROJECTS ?? '').split(',').map((s) => s.trim()).filter(Boolean).map((s) => {
  const m = /^([a-z0-9][a-z0-9-]{0,47})=(.+)$/.exec(s)
  if (!m) quit(`GOBLIN_RUNNER_PROJECTS: name=/path, not "${s}".`)
  const dir = resolve(m[2].replace(/^~(?=\/|$)/, homedir()))
  if (!existsSync(join(dir, '.git'))) quit(`${dir} (project ${m[1]}) is not a git checkout.`)
  return { name: m[1], dir }
})
if (!projects.length) quit('GOBLIN_RUNNER_PROJECTS: at least one project, name=/path.')
const machine = env.GOBLIN_RUNNER_MACHINE || hostname().split('.')[0]
const stateDir = stateDirOf(env)
const max = Number.parseInt(env.GOBLIN_RUNNER_MAX ?? '1', 10)
if (!Number.isSafeInteger(max) || max < 1 || max > 8) quit('GOBLIN_RUNNER_MAX: 1 to 8.')
try { parseSubscriptions(env.GOBLIN_SUBSCRIPTIONS) } catch (e) { quit(e.message) } // DECISIONS 88: refused, never guessed
// DECISIONS 88: Claude Swap's listing, as the hub's dashboard reads it (GOBLIN_USAGE_CMD, else claude-swap or cswap); none: no usage noted
const USAGE_CMD = usageCommand(env)
mkdirSync(stateDir, { recursive: true, mode: 0o700 })
const REPORT = join(dirname(fileURLToPath(import.meta.url)), 'report.mjs')
// A6: the runner's own checkout (this repository): no session or setup ever runs in it
const RUNNER_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..')
/** The env files a project lists (A6): the runner copies them in, so a worktree holding them has nothing of its own to lose. */
const envFilesOf = (dir) => runnerSettings(dir).settings?.envFiles ?? []

// ── the hub, as this machine's runner ──
async function call(method, path, body) {
  const r = await fetch(`${hubUrl.replace(/\/+$/, '')}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000) })
  const json = await r.json().catch(() => ({}))
  if (r.status === 401 || r.status === 403) throw Object.assign(new Error(`the hub refused this runner (${r.status}: ${json.error ?? ''}) — is its token withdrawn, or for another machine or project?`), { status: r.status })
  return { status: r.status, ...json }
}
const P = (p) => `/projects/${encodeURIComponent(p)}`
const ok = (r) => { if (r.status >= 300) throw new Error(`${r.status}: ${r.error ?? 'the hub failed'}`); return r }
const hub = {
  queue: async (p) => ok(await call('GET', `${P(p)}/requests/queue`)).requests,
  list: async (p) => ok(await call('GET', `${P(p)}/requests`)).requests,
  claim: (p, n) => call('POST', `${P(p)}/requests/${n}/claim`, {}),
  report: (p, id, body) => call('POST', `${P(p)}/requests/${id}/report`, body),
  // a ready-list row, named by its id: the hub reads its words from main (api.mjs fileRow)
  fileRow: (p, row) => call('POST', `${P(p)}/requests`, { row }),
  rowCheck: (p, n) => call('POST', `${P(p)}/requests/${n}/row-check`, {}),
  tidy: async (p, o) => ok(await call('POST', `${P(p)}/runner/tidy`, { usagePaused: o.usagePaused, ...(o.merged ? { merged: o.merged } : {}) })), // request 41: what the waits were on, merged or closed
  noteSession: (p, id, body) => call('POST', `${P(p)}/requests/${id}/session`, body), // A4
  notice: (p, body) => call('POST', `${P(p)}/runner/notice`, body), // A6: what a person must fix here, told to the owner
  hold: (p, n, reason) => call('POST', `${P(p)}/ship/${n}/hold`, { reason }), // review 2 of #18: after a fix push; never unheld by the runner
  closeFinished: (p, body) => call('POST', `${P(p)}/runner/close-finished`, body), // A7: finished with no pull request
  event: (p, body) => call('POST', `${P(p)}/runner/event`, body), // DECISIONS 82: its own up, down and updates, for the hub's history
}
/**
 * One of its own events for the hub's history (DECISIONS 82): sent through the first project's address (a runner's
 * event is machine-wide; the hub adds its machine), waited for at most `ms` — an exit never hangs on a hub that is down.
 * Not kept is said in the log, never a reason to stop.
 */
const tellEvent = (type, data = {}, ms = 10_000) => Promise.race([
  hub.event(projects[0].name, { type, data }).then((r) => { if (r.status !== 201 && r.status !== 202) say(`the ${type} event was not kept (the hub answered ${r.status}${r.error ? `: ${r.error}` : ''})`) }),
  new Promise((r) => setTimeout(r, ms).unref()),
]).catch((e) => say(`the ${type} event was not sent (${e.message})`))

// ── this machine (src/machine.mjs) ──
/**
 * origin fetched at most every five minutes, in the background (a timeout, never blocking the loop): the runner's
 * settings and the ready list are read from origin's main. Unreachable: said once, and the last-fetched main is used.
 */
const FETCH_EVERY = 5 * 60_000
const fetchSoon = (dir) => { fetchOrigin(dir, { every: FETCH_EVERY, log: say }).catch((e) => say(`${dir}: fetching origin: ${e.message}`)) }
const bootMs = bootMsOf()
const live = (root) => liveSessions(root, { bootMs, now: Date.now() })

// review: git and du on each worktree run without blocking the loop (one after another they held it past the watchdog),
// the loop given its turn between worktrees
async function folders(root) {
  const running = live(root)
  const out = []
  for (const p of projects) {
    let names = []; try { names = readdirSync(join(root, p.name)).filter((x) => /^request-\d+$/.test(x)) } catch { continue }
    const remade = envFilesOf(p.dir)
    for (const name of names) {
      const dir = join(root, p.name, name)
      const settled = (await unsavedInAsync(dir, { pushed: true, remade })) === '' // git-ignored files count too (review 1), but not what is made again
      let at; try { at = statSync(dir).mtimeMs } catch { continue } // gone meanwhile
      out.push({ name: `${p.name}/${name}`, project: p.name, dir, running: running.some((s) => s.project === p.name && `request-${s.n}` === name), settled, bytes: await bytesOfAsync(dir), at })
      await new Promise((r) => setImmediate(r))
    }
  }
  return out
}

const sys = {
  // at most 5 s, its failures in fixed words (jobUsage.mjs readListing)
  ...(USAGE_CMD ? { usageListing: () => readListing((cmd, args, ms) => execAsync(homedir(), cmd, args, ms), USAGE_CMD) } : {}),
  freeBytes: (root) => { mkdirSync(root, { recursive: true }); const s = statfsSync(root); return s.bavail * s.bsize },
  folders,
  // A7 review: without blocking the loop (git status over node_modules, and the removal, can take minutes)
  removeFolder: async (project, f) => {
    const repo = projects.find((p) => p.name === project).dir
    if ((await unsavedInAsync(f.dir, { pushed: true, remade: envFilesOf(repo) })) !== '' || live(join(stateDir, 'worktrees')).some((s) => s.project === project && `${project}/request-${s.n}` === f.name)) return // looked again: never unsaved work, never one in use
    const r = await execAsync(repo, 'git', ['worktree', 'remove', '--force', f.dir], 120_000)
    if (r.code !== 0) throw new Error(`git worktree remove ${f.name}: ${r.err.split('\n')[0] || `exit ${r.code}`}`)
    say(`cleared ${f.name} for disk`)
  },
  // a project's folder not there: no worktrees; one that cannot be listed is unknown (A2), and the adoption waits
  busy: (root) => live(root), // A7 review: processes working in each worktree, records aside (src/machine.mjs liveSessions)
  trees: (root) => projects.flatMap((p) => { let xs; try { xs = readdirSync(join(root, p.name)) } catch (e) { if (e.code === 'ENOENT') return []; throw new Error(`${join(root, p.name)} cannot be listed (${e.code ?? e.message})`) } return xs.map((x) => /^request-(\d+)$/.exec(x)).filter(Boolean).map((m) => ({ project: p.name, n: Number(m[1]) })) }),
  runnerSettings: (dir) => { fetchSoon(dir); return runnerSettings(dir) }, // from origin's main: fetched now and then
  worktreeFor,
  identity: (dir, settings) => gitIdentity(dir, settings),
  procStart: startOf,
  logAt,
  readyList: async (dir) => readReady(dir, { fetchEvery: FETCH_EVERY, log: say }), // the fetch shared with fetchSoon's
  startSession: (o) => { mkdirSync(dirname(o.log), { recursive: true }); mkdirSync(join(stateDir, 'bodies'), { recursive: true }); return startSession(o) },
  // the session and every process under it, each process group, each only while still the same process (src/procTree.mjs)
  stop: (pid, start) => stopTree(pid, start).then((r) => { if (!r.stopped) say(`process ${pid} was already gone (or is another process now): nothing stopped`) }, (e) => say(`stopping ${pid}: ${e.message}`)),
  readStream: (log) => readStream(logText(log)), // A4: its model and tokens
  endMarker,
  // A7 re-review: settings not read throw (repositoryOf) — gh never aimed at a guessed repository
  sessionDeps: (project, job, log) => { const repo = projects.find((p) => p.name === project).dir; return sessionDeps({ repo, project, job, log, stateDir, repository: repositoryOf(runnerSettings(repo)) }) },
  // A6: the env files the project lists, its setup command, the GitHub sign-in that works (checked at each start)
  copyEnvFiles,
  runSetup: (o) => { mkdirSync(dirname(o.log), { recursive: true }); return runSetup(o) },
  githubToken: () => githubToken({ env }),
  // A7: the requests the project's pull requests name (all of them for the sweep at start; a job's own at its end)
  pullsNaming: async (project, only) => { const repo = projects.find((p) => p.name === project).dir; return pullsNaming({ repo, repository: repositoryOf(runnerSettings(repo)), only }) },
  // DECISIONS 85: the pull request a fix request names — its state, head branch and whether that is a fork's
  // request 41: what a stopped request waits on, read from GitHub
  pullState: async (project, pull) => { const repo = projects.find((p) => p.name === project).dir; return pullState({ repo, repository: repositoryOf(runnerSettings(repo)), pull }) },
  pullsOfRequest: async (project, id) => { const repo = projects.find((p) => p.name === project).dir; return pullsOfRequest({ repo, repository: repositoryOf(runnerSettings(repo)), id }) },
  pullHead: async (project, pull) => { const repo = projects.find((p) => p.name === project).dir; return pullHead({ repo, repository: repositoryOf(runnerSettings(repo)), pull }) },
}

// ── the loop ──
let runner = null, stops = 0, loopAt = Date.now(), restarting = null
process.on('exit', () => { const n = stopSetups(); if (n) say(`stopped ${n} setup command(s) still running`) }) // never left running without the runner
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => {
  stops++
  if (!runner || stops >= 3) { say(stops >= 3 ? 'stopped a third time: exiting now' : 'stopped before it began: exiting'); process.exit(0) }
  if (stops === 1) {
    say('stopping gently: nothing more is claimed; the pass under way finishes, and running sessions are left for the next runner (stop again to hand them back)')
    // A7 review: a setup may run 40 minutes, past systemd's stop timeout: stopped now, its request handed back by the pass
    const n = stopSetups({ refuseNew: true }); if (n) say(`stopped ${n} setup command(s); their requests go back to be built`) // and none starts after
    runner.drain(); return
  }
  say('stopped again: stopping its sessions and handing their requests back')
  runner.handBack().then(async (ns) => { say(`handed back ${ns.join(', ') || 'nothing'}`); await tellEvent('runner.down', { commit, why: 'stopped twice: its sessions handed back' }, 5000); process.exit(0) }, (e) => { say(`handing back: ${e.message}`); process.exit(1) })
})

// A9: its launcher gone (killed, or stopped past its time): stopped once, so it drains and exits; sessions run on
if (process.connected) process.on('disconnect', () => { if (!runner) { say('its launcher is gone: exiting'); process.exit(0) } if (!stops) process.emit('SIGTERM') })

// systemd's watchdog (src/watchdog.mjs): a keepalive while the loop comes round — and while it waits for the runner turn
const watchdogMs = watchdogEveryMs()
if (watchdogMs) { const t = setInterval(() => { keepAlive({ loopAt: runner ? loopAt : null, log: say }) }, watchdogMs); t.unref(); keepAlive({ loopAt: null, log: say }) }
const giveTurn = await takeRunnerTurn({ file: runnerTurnFile(stateDir), say })
// A9 re-review: setups and git fetches run in groups of their own, recorded while they run (src/groups.mjs), so a
// watchdog kill of a hung runner stops them too; any a runner that died left behind are stopped now, with the turn
// held, before a worktree is taken up again
{ const n = killRecordedGroups(groupsDirOf(stateDir)); if (n) say(`stopped ${n} setup or fetch group(s) a runner before this one left running`) }
setGroupsDir(groupsDirOf(stateDir))
// a long step begins (the GitHub sign-in, a worktree's fetch, a setup up to 40 minutes): the loop is alive — the stall
// timer counts from here, and the watchdog hears it now, before a step that may hold the loop (review)
const beat = () => { loopAt = Date.now(); if (watchdogMs) keepAlive({ loopAt, log: say }) }
// A9: the self-update, told to the owner through the hub (the first project's notice, as the state file's words are)
const updater = createSelfUpdater({ runnerRoot: RUNNER_ROOT, codeDir: codeDirOf(stateDir), machine, log: say, stopping: () => stops > 0, tell: async (speak, text) => (await hub.notice(projects[0].name, { speak, text })).status, event: (type, data) => tellEvent(type, data) })
const commit = updater.pinned ?? null // the code it runs: its pinned copy's commit (null: not a pinned copy)
runner = createRunner({ machine, projects, stateDir, hubUrl, reportCommand: `node ${REPORT}`, maxSessions: max, hub, sys, runnerRoot: RUNNER_ROOT, log: say, beat, holdNew: () => updater.holding })
setInterval(async () => { if (runnerStalled(loopAt, Date.now())) { say('the loop has not come round in 45 minutes: exiting, for systemd to start the runner again'); await tellEvent('runner.watchdog', { commit, why: 'its loop had not come round in 45 minutes: it exits for systemd to start it again' }, 5000); process.exit(70) } }, 60_000)

say(`ready on ${machine}: ${projects.map((p) => p.name).join(', ')}; state in ${stateDir}`)
tellEvent('runner.up', { commit, projects: projects.map((p) => p.name) })
runner.noteStart()
try { const a = await runner.adopt(); if (a.adopted.length + a.stopped.length + a.ended.length) say(`at start: adopted ${a.adopted.join(', ') || 'none'}, stopped ${a.stopped.join(', ') || 'none'}, handed back ${a.ended.join(', ') || 'none'}`) } catch (e) { say(`at start: ${e.message} — tried again by each pass; nothing new starts until then`) }
let told = false
await runner.run({ everyMs: 60_000, onPass: async (r) => {
  loopAt = Date.now()
  if (!told && process.send) { told = true; try { process.send({ runner: 'healthy' }) } catch { /* its launcher is gone */ } } // the launcher's count: started whole
  // idle: no session of its own running or recorded, its sessions known, and not being stopped
  const idle = !stops && r !== null && r.did !== 'unknown' && runner.live.size === 0 && Object.keys(runner.mem.sessions).length === 0
  const u = await updater.tick({ idle })
  if (u.did === 'restart' && !stops) { restarting = u.sha; await tellEvent('runner.updated', { commit: u.sha, from: commit }); runner.drain() }
  loopAt = Date.now()
} })
if (stops < 2) { // drained: its sessions run on, recorded for the next runner
  say(restarting ? `restarting on its new code (${restarting.slice(0, 8)}): exiting for its service to start it` : `stopped: ${runner.live.size ? `${runner.live.size} session(s) left running for the next runner to adopt` : 'no session running'}`)
  await tellEvent('runner.down', { commit, why: restarting ? 'restarting on its new code' : 'stopped', sessionsLeft: runner.live.size }, 5000)
  giveTurn()
  process.exit(0)
}
