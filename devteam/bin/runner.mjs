#!/usr/bin/env node
// The runner on this machine (job 2i): a systemd user service (DECISIONS 44; devteam/systemd/goblinworks-runner.service).
// Settings, from the environment (the service reads the repository's git-ignored .env):
//   GOBLIN_RUNNER_HUB       the hub's address, e.g. http://<hub>:8790
//   GOBLIN_RUNNER_TOKEN     this machine's runner token (node devteam/bin/hub.mjs token issue <name> --runner <machine>)
//   GOBLIN_RUNNER_PROJECTS  the projects it builds and their folders here: name=/path[,name=/path]
//   GOBLIN_RUNNER_MACHINE   this machine's name, as in its token (default: the host name)
//   GOBLIN_RUNNER_STATE     its folder (DECISIONS 43; default ~/.local/state/goblinworks-runner)
//   GOBLIN_RUNNER_MAX       sessions at once (default 1)
// A pass every minute. A loop that has not come round in 45 minutes has hung: the runner exits and systemd starts it
// again. SIGTERM stops it gently: nothing new starts, and the running sessions are left — the next runner adopts them.
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdirSync, readFileSync, readdirSync, readlinkSync, statSync, statfsSync, openSync, readSync, closeSync, fstatSync } from 'node:fs'
import { hostname, homedir } from 'node:os'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRunner } from '../src/runner.mjs'
import { runnerSettings, worktreeFor, startSession, gitIdentity, unsavedIn } from '../src/launch.mjs'
import { runnerStalled, hubAddressOk } from '../src/runnerRules.mjs'
import { prBodyFile } from '../src/session.mjs'
import { readReady } from '../src/readyList.mjs'
import { fetchOrigin } from '../src/board.mjs'
import { stopTree, startOf } from '../src/procTree.mjs'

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
const stateDir = resolve((env.GOBLIN_RUNNER_STATE || join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'goblinworks-runner')).replace(/^~(?=\/|$)/, homedir()))
const max = Number.parseInt(env.GOBLIN_RUNNER_MAX ?? '1', 10)
if (!Number.isSafeInteger(max) || max < 1 || max > 8) quit('GOBLIN_RUNNER_MAX: 1 to 8.')
mkdirSync(stateDir, { recursive: true, mode: 0o700 })
const REPORT = join(dirname(fileURLToPath(import.meta.url)), 'report.mjs')

// ── the hub, as this machine's runner ──
async function call(method, path, body) {
  const r = await fetch(`${hubUrl.replace(/\/+$/, '')}${path}`, { method, headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body), signal: AbortSignal.timeout(30_000) })
  const json = await r.json().catch(() => ({}))
  if (r.status === 401 || r.status === 403) throw new Error(`the hub refused this runner (${r.status}: ${json.error ?? ''}) — is its token withdrawn, or for another machine or project?`)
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
  tidy: async (p, o) => ok(await call('POST', `${P(p)}/runner/tidy`, { usagePaused: o.usagePaused })),
}

// ── this machine ──
const run = (cwd, cmd, args, timeout = 60_000) => { const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] }); return r.status === 0 ? r.stdout.trim() : null }
const TICKS = 100
/**
 * origin fetched at most every five minutes, in the background (a timeout, never blocking the loop): the runner's
 * settings and the ready list are read from origin's main. Unreachable: said once, and the last-fetched main is used.
 */
const FETCH_EVERY = 5 * 60_000
const fetchSoon = (dir) => { fetchOrigin(dir, { every: FETCH_EVERY, log: say }).catch((e) => say(`${dir}: fetching origin: ${e.message}`)) }
const bootMs = (() => { try { return Number(/^btime (\d+)$/m.exec(readFileSync('/proc/stat', 'utf8'))[1]) * 1000 } catch { return null } })()

/** Per worktree, whether any process works in it (a worktree in use is never cleared). Sessions themselves are the runner's records. */
function liveSessions(root) {
  const out = new Map()
  let pids = []
  try { pids = readdirSync('/proc').filter((x) => /^\d+$/.test(x)) } catch { return [] }
  for (const pid of pids) {
    let cwd
    try { cwd = readlinkSync(`/proc/${pid}/cwd`) } catch { continue }
    if (!cwd.startsWith(`${root}/`)) continue
    const m = /^([a-z0-9-]+)\/request-(\d+)(?:\/|$)/.exec(cwd.slice(root.length + 1))
    if (!m) continue
    let stat; try { stat = readFileSync(`/proc/${pid}/stat`, 'utf8') } catch { continue }
    const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ') // fields from the 3rd: state, ppid, pgrp, …, starttime is the 22nd
    const pgrp = Number(f[2]), start = Number(f[19])
    const key = `${m[1]}/${m[2]}`
    if (out.has(key) && out.get(key).pid === pgrp) continue
    const ageMin = bootMs ? (Date.now() - (bootMs + (start / TICKS) * 1000)) / 60_000 : 0
    if (!out.has(key) || pgrp === Number(pid)) out.set(key, { project: m[1], n: Number(m[2]), pid: pgrp, ageMin })
  }
  return [...out.values()]
}

function folders(root) {
  const live = liveSessions(root)
  const out = []
  for (const p of projects) {
    let names = []; try { names = readdirSync(join(root, p.name)).filter((x) => /^request-\d+$/.test(x)) } catch { continue }
    for (const name of names) {
      const dir = join(root, p.name, name)
      const settled = unsavedIn(dir, { pushed: true }) === '' // git-ignored files count too (review 1), but not what is made again
      const bytes = Number((run(dir, 'du', ['-sb', '.'], 120_000) ?? '0').split(/\s/)[0]) || 0
      out.push({ name: `${p.name}/${name}`, project: p.name, dir, running: live.some((s) => s.project === p.name && `request-${s.n}` === name), settled, bytes, at: statSync(dir).mtimeMs })
    }
  }
  return out
}

function tail(file, bytes = 8192) {
  if (!file) return ''
  try { const fd = openSync(file, 'r'); try { const size = fstatSync(fd).size; const b = Buffer.alloc(Math.min(bytes, size)); readSync(fd, b, 0, b.length, size - b.length); return b.toString('utf8') } finally { closeSync(fd) } } catch { return '' }
}
const latestLog = (project, n) => { const d = join(stateDir, 'logs', project); try { const f = readdirSync(d).filter((x) => x.startsWith(`request-${n}-`)).sort().at(-1); return f ? join(d, f) : null } catch { return null } }

const sys = {
  freeBytes: (root) => { mkdirSync(root, { recursive: true }); const s = statfsSync(root); return s.bavail * s.bsize },
  folders,
  removeFolder: (project, f) => {
    const repo = projects.find((p) => p.name === project).dir
    if (unsavedIn(f.dir, { pushed: true }) !== '' || liveSessions(root).some((s) => s.project === project && `${project}/request-${s.n}` === f.name)) return // looked again: never unsaved work, never one in use
    execFileSync('git', ['worktree', 'remove', '--force', f.dir], { cwd: repo, timeout: 120_000, stdio: 'ignore' })
    say(`cleared ${f.name} for disk`)
  },
  trees: (root) => projects.flatMap((p) => { try { return readdirSync(join(root, p.name)).map((x) => /^request-(\d+)$/.exec(x)).filter(Boolean).map((m) => ({ project: p.name, n: Number(m[1]) })) } catch { return [] } }),
  runnerSettings: (dir) => { fetchSoon(dir); return runnerSettings(dir) }, // from origin's main: fetched now and then
  worktreeFor,
  identity: (dir, settings) => gitIdentity(dir, settings),
  procStart: startOf,
  logAt: (file) => { try { return file ? statSync(file).mtimeMs : 0 } catch { return 0 } },
  readyList: async (dir) => readReady(dir, { fetchEvery: FETCH_EVERY, log: say }), // the fetch shared with fetchSoon's
  startSession: (o) => { mkdirSync(dirname(o.log), { recursive: true }); mkdirSync(join(stateDir, 'bodies'), { recursive: true }); return startSession(o) },
  // the session and every process under it, each process group, each only while still the same process (src/procTree.mjs)
  stop: (pid, start) => { stopTree(pid, start).then((r) => { if (!r.stopped) say(`process ${pid} was already gone (or is another process now): nothing stopped`) }, (e) => say(`stopping ${pid}: ${e.message}`)) },
  sessionDeps: (project, job, log) => {
    const repo = projects.find((p) => p.name === project).dir
    return {
      tail: async () => tail(log ?? latestLog(project, job.n)),
      pushedSha: async () => (run(repo, 'git', ['ls-remote', 'origin', `refs/heads/${job.branch}`]) ?? '').split(/\s/)[0] || null,
      pullCount: async () => { const out = run(repo, 'gh', ['pr', 'list', '--head', job.branch, '--state', 'all', '--json', 'number']); try { return out === null ? null : JSON.parse(out).length } catch { return null } },
      newestPull: async () => { const out = run(repo, 'gh', ['pr', 'list', '--head', job.branch, '--state', 'all', '--limit', '1', '--json', 'number,state']); try { const [p] = JSON.parse(out); return p && Number.isSafeInteger(p.number) ? { number: p.number, state: String(p.state).toUpperCase() } : null } catch { return null } },
      savedBody: async () => { try { return readFileSync(join(stateDir, 'bodies', project, prBodyFile(job.n)), 'utf8') } catch { return null } },
      openPull: async ({ branch, base, title, body }) => {
        const url = execFileSync('gh', ['pr', 'create', '--head', branch, '--base', base, '--title', title, '--body', body], { cwd: repo, encoding: 'utf8', timeout: 60_000 }).trim().split('\n').at(-1)
        return { number: Number(/\/pull\/(\d+)/.exec(url)?.[1]), url }
      },
    }
  },
}

// ── the loop ──
const runner = createRunner({ machine, projects, stateDir, hubUrl, reportCommand: `node ${REPORT}`, maxSessions: max, hub, sys, log: say })
let loopAt = Date.now(), stopping = false
setInterval(() => { if (runnerStalled(loopAt, Date.now())) { say('the loop has not come round in 45 minutes: exiting, for systemd to start the runner again'); process.exit(70) } }, 60_000)
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { say('stopping: nothing new starts; running sessions are left for the next runner'); stopping = true; process.exit(0) })

say(`ready on ${machine}: ${projects.map((p) => p.name).join(', ')}; state in ${stateDir}`)
try { const a = await runner.adopt(); if (a.adopted.length + a.stopped.length + a.ended.length) say(`at start: adopted ${a.adopted.join(', ') || 'none'}, stopped ${a.stopped.join(', ') || 'none'}, handed back ${a.ended.join(', ') || 'none'}`) } catch (e) { say(`at start: ${e.message}`) }
while (!stopping) {
  try { const r = await runner.pass(); if (r.did === 'started') say(`started request ${r.n} in ${r.project}`) } catch (e) { say(`a pass failed: ${e.message}`) }
  loopAt = Date.now()
  await new Promise((r) => setTimeout(r, 60_000))
}
