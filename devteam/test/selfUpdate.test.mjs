// A9 (job 2j): the runner's self-update. It runs from a pinned copy of main (<state>/code/<sha>, `current` pointing at
// it); when its own code changes on main it holds new work, waits for its sessions to end (said once past 20 minutes),
// installs a new copy, switches and restarts; three crashes on start switch back; local edits in its copy are kept on a
// branch and said. Real git in throwaway folders; the install's `npm ci` and self-test stood in.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn, spawnSync } from 'node:child_process'
import { cpSync, existsSync, mkdirSync, mkdtempSync, readFileSync, readlinkSync, realpathSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  runnerCodeChanged, drainTooLong, DRAIN_SAY_MIN, CRASHES_TO_SWITCH_BACK, keptBranch, codeDirOf, pinnedOf, readCopies,
  installCopy, switchCurrent, keepLocalEdits, afterRunnerExit, markHealthy, createSelfUpdater, npmInstall, installedAlready,
} from '../src/selfUpdate.mjs'

const TOP = realpathSync(mkdtempSync(join(tmpdir(), 'gw-selfupdate-')))
after(() => rmSync(TOP, { recursive: true, force: true }))
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
process.env.GIT_CONFIG_GLOBAL = '/dev/null'; process.env.GIT_CONFIG_NOSYSTEM = '1'
const git = (d, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d, env: ENV, encoding: 'utf8' }).trim()
const DEVTEAM = join(dirname(fileURLToPath(import.meta.url)), '..')
const REPO = join(DEVTEAM, '..')
let k = 0

/** An origin with main, a person's checkout cloned from it, and a state folder whose first copy is installed. */
async function world() {
  const d = join(TOP, `w${k++}`)
  const origin = join(d, 'origin'), checkout = join(d, 'checkout'), state = join(d, 'state')
  mkdirSync(join(origin, 'devteam', 'src'), { recursive: true })
  git(origin, 'init', '-q', '-b', 'main')
  writeFileSync(join(origin, 'devteam', 'src', 'runner.mjs'), 'export const v = 1\n')
  writeFileSync(join(origin, 'README.md'), 'one\n')
  writeFileSync(join(origin, '.gitignore'), 'node_modules/\n')
  git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'one')
  execFileSync('git', ['clone', '-q', origin, checkout], { env: ENV })
  const codeDir = codeDirOf(state)
  const installs = []
  const install = async (dir) => { installs.push(dir) }
  const selfTest = async () => {}
  const first = git(checkout, 'rev-parse', 'origin/main')
  const dir = await installCopy({ from: checkout, codeDir, sha: first, install, selfTest })
  switchCurrent(codeDir, first)
  const told = [], logs = []
  const clock = { t: Date.parse('2026-12-13T10:00:00Z') }
  const updater = (o = {}) => createSelfUpdater({
    runnerRoot: realpathSync(join(codeDir, 'current')), codeDir, machine: 'bench', fetchEveryMs: 0,
    install, selfTest, now: () => clock.t, log: (m) => logs.push(m),
    tell: async (speak, text) => { told.push({ speak, text }); return 200 }, ...o,
  })
  const push = (file, text) => { mkdirSync(dirname(join(origin, file)), { recursive: true }); writeFileSync(join(origin, file), text); git(origin, 'add', '-A'); git(origin, 'commit', '-qm', `change ${file}`); return git(origin, 'rev-parse', 'HEAD') }
  return { origin, checkout, state, codeDir, dir, first, installs, told, logs, clock, updater, push }
}

test('runner code is devteam\'s bin and src, its package files and the harness\'s src; docs and tests are not', () => {
  assert.equal(runnerCodeChanged(['devteam/src/runner.mjs']), true)
  assert.equal(runnerCodeChanged(['devteam/bin/runner.mjs']), true)
  assert.equal(runnerCodeChanged(['devteam/package-lock.json']), true)
  assert.equal(runnerCodeChanged(['devteam/package.json']), true)
  assert.equal(runnerCodeChanged(['harness/src/state.mjs']), true)
  assert.equal(runnerCodeChanged(['voice/server/src/usage.mjs']), true) // DECISIONS 88: the usage reader it shares with the hub
  assert.equal(runnerCodeChanged(['docs/READY.md', 'devteam/README.md', 'devteam/test/runner.test.mjs', 'voice/server/src/x.mjs']), false)
  assert.equal(runnerCodeChanged([]), false)
})

test('a drain is said past 20 minutes, not before', () => {
  assert.equal(DRAIN_SAY_MIN, 20)
  assert.equal(drainTooLong(null, 10 ** 12), false)
  assert.equal(drainTooLong(0, 20 * 60_000), false)
  assert.equal(drainTooLong(0, 20 * 60_000 + 1), true)
})

test('the first copy: a git worktree of main at its commit, `current` pointing at it, installed and self-tested', async () => {
  const w = await world()
  assert.equal(realpathSync(join(w.codeDir, 'current')), realpathSync(w.dir))
  assert.equal(w.dir, join(w.codeDir, w.first))
  assert.equal(git(w.dir, 'rev-parse', 'HEAD'), w.first)
  assert.deepEqual(w.installs, [w.dir])
  assert.equal(readlinkSync(join(w.codeDir, 'current')), w.first) // relative: the folder can move
  assert.equal(pinnedOf(w.dir, w.codeDir), w.first)
  assert.equal(pinnedOf(w.checkout, w.codeDir), null) // a person's checkout is not a pinned copy
  assert.equal(readCopies(w.codeDir).current, w.first)
})

test('the copy in use is never made again under the runner (an install of the commit `current` names is refused, its folder kept)', async () => {
  const w = await world()
  writeFileSync(join(w.dir, 'marker'), 'still here')
  await assert.rejects(installCopy({ from: w.checkout, codeDir: w.codeDir, sha: w.first, install: async () => {}, selfTest: async () => {} }), /the copy in use/)
  assert.equal(readFileSync(join(w.dir, 'marker'), 'utf8'), 'still here')
  assert.equal(realpathSync(join(w.codeDir, 'current')), realpathSync(w.dir))
})

test('runner code changed on main: new work held while sessions run, then a new copy installed, switched to, and a restart', async () => {
  const w = await world()
  const u = w.updater()
  assert.equal((await u.tick({ idle: true })).did, 'current')
  assert.equal(u.holding, null)
  const next = w.push('devteam/src/runner.mjs', 'export const v = 2\n')
  const busy = await u.tick({ idle: false })
  assert.equal(busy.did, 'holding')
  assert.match(u.holding, /own code changed/)
  assert.equal(w.installs.length, 1) // nothing installed while a session runs
  assert.equal(realpathSync(join(w.codeDir, 'current')), realpathSync(w.dir))
  const r = await u.tick({ idle: true })
  assert.deepEqual(r, { did: 'restart', sha: next })
  const nd = join(w.codeDir, next)
  assert.equal(realpathSync(join(w.codeDir, 'current')), realpathSync(nd))
  assert.equal(readFileSync(join(nd, 'devteam', 'src', 'runner.mjs'), 'utf8'), 'export const v = 2\n')
  assert.deepEqual(w.installs, [w.dir, nd])
  const c = readCopies(w.codeDir)
  assert.equal(c.current, next); assert.equal(c.previous, w.first)
  assert.ok(existsSync(w.dir)) // the previous copy kept: the way back
})

test('a change elsewhere on main is not an update: nothing held, nothing installed', async () => {
  const w = await world()
  const u = w.updater()
  w.push('docs/NOTES.md', 'notes\n')
  w.push('devteam/README.md', 'readme\n')
  assert.equal((await u.tick({ idle: false })).did, 'current')
  assert.equal(u.holding, null)
  assert.equal((await u.tick({ idle: true })).did, 'current')
  assert.equal(w.installs.length, 1)
})

test('a drain past 20 minutes is said once, to the owner; not before', async () => {
  const w = await world()
  const u = w.updater()
  w.push('harness/src/x.mjs', 'x\n')
  await u.tick({ idle: false })
  w.clock.t += 19 * 60_000
  await u.tick({ idle: false })
  assert.equal(w.told.length, 0)
  w.clock.t += 2 * 60_000
  await u.tick({ idle: false })
  w.clock.t += 30 * 60_000
  await u.tick({ idle: false })
  assert.equal(w.told.length, 1)
  assert.match(w.told[0].speak, /waited over 20 minutes/)
})

test('a notice the hub did not take is tried again at the next tick', async () => {
  const w = await world()
  let answer = 503
  const u = w.updater({ tell: async (speak, text) => { w.told.push({ speak, text, answer }); return answer } })
  w.push('devteam/src/runner.mjs', 'v2\n')
  await u.tick({ idle: false })
  w.clock.t += 21 * 60_000
  await u.tick({ idle: false })
  assert.equal(w.told.length, 1)
  answer = 200
  await u.tick({ idle: false })
  assert.equal(w.told.length, 2)
  await u.tick({ idle: false })
  assert.equal(w.told.length, 2) // told once taken
})

test('a failed install is said; building goes on on the old code; that commit is not tried again, a later one is', async () => {
  const w = await world()
  let fail = true
  const u = w.updater({ install: async (dir) => { w.installs.push(dir); if (fail) throw new Error('npm ci failed: E404') } })
  const bad = w.push('devteam/src/runner.mjs', 'v2\n')
  const r = await u.tick({ idle: true })
  assert.equal(r.did, 'failed')
  assert.equal(u.holding, null) // never held for good on an update that cannot happen
  assert.equal(realpathSync(join(w.codeDir, 'current')), realpathSync(w.dir))
  assert.equal(w.told.length, 1); assert.match(w.told[0].text, /npm ci failed: E404/); assert.match(w.told[0].text, new RegExp(bad.slice(0, 8)))
  assert.equal(readCopies(w.codeDir).failed.sha, bad)
  assert.ok(!existsSync(join(w.codeDir, bad))) // the half-made copy cleared
  assert.ok(!git(w.checkout, 'worktree', 'list').includes(bad))
  const n = w.installs.length
  assert.equal((await u.tick({ idle: true })).did, 'skipped')
  assert.equal(w.installs.length, n) // not again for the same commit
  assert.equal(w.told.length, 1)
  fail = false
  const good = w.push('devteam/src/runner.mjs', 'v3\n')
  assert.deepEqual(await u.tick({ idle: true }), { did: 'restart', sha: good })
})

test('review SHOULD 3: a failed commit stays skipped while later commits on main leave the runner\'s code as it was', async () => {
  const w = await world()
  let fail = true
  const u = w.updater({ install: async (dir) => { w.installs.push(dir); if (fail) throw new Error('npm ci failed') } })
  w.push('devteam/src/runner.mjs', 'v2\n')
  assert.equal((await u.tick({ idle: true })).did, 'failed')
  fail = false
  const n = w.installs.length
  w.push('docs/NOTES.md', 'later\n') // main moves on; the runner's code is still the failed commit's
  assert.equal((await u.tick({ idle: true })).did, 'skipped')
  assert.equal(w.installs.length, n)
  assert.equal(u.holding, null)
  const good = w.push('devteam/src/runner.mjs', 'v3\n')
  assert.deepEqual(await u.tick({ idle: true }), { did: 'restart', sha: good })
})

test('review: an install finished after a stop began never switches `current` (the restarted runner would run behind it)', async () => {
  const w = await world()
  let stopping = false
  const u = w.updater({ stopping: () => stopping, install: async (dir) => { w.installs.push(dir); stopping = true } })
  const next = w.push('devteam/src/runner.mjs', 'v2\n')
  const r = await u.tick({ idle: true })
  assert.equal(r.did, 'stopped')
  assert.equal(realpathSync(join(w.codeDir, 'current')), realpathSync(w.dir))
  assert.ok(!existsSync(join(w.codeDir, next)))
  assert.equal(readCopies(w.codeDir).failed, null) // not a failure: tried again by the next runner
})

test('a new copy that fails its self-test is a failed install', async () => {
  const w = await world()
  const u = w.updater({ selfTest: async () => { throw new Error('runner.mjs --self-test: SyntaxError') } })
  w.push('devteam/src/runner.mjs', 'v2\n')
  const r = await u.tick({ idle: true })
  assert.equal(r.did, 'failed')
  assert.match(w.told[0].text, /SyntaxError/)
  assert.equal(realpathSync(join(w.codeDir, 'current')), realpathSync(w.dir))
})

test('local edits in the runner\'s copy are kept on a branch and said; the new copy has none of them', async () => {
  const w = await world()
  writeFileSync(join(w.dir, 'devteam', 'src', 'runner.mjs'), 'export const v = "patched by hand"\n')
  writeFileSync(join(w.dir, 'devteam', 'src', 'new.mjs'), 'new\n')
  mkdirSync(join(w.dir, 'node_modules'), { recursive: true }); writeFileSync(join(w.dir, 'node_modules', 'x.js'), 'ignored') // git-ignored: not an edit
  const u = w.updater()
  const next = w.push('devteam/src/runner.mjs', 'export const v = 2\n')
  assert.deepEqual(await u.tick({ idle: true }), { did: 'restart', sha: next })
  const branches = git(w.checkout, 'branch', '--list', 'kept/*', '--format=%(refname:short)').split('\n').filter(Boolean)
  assert.equal(branches.length, 1)
  assert.match(branches[0], /^kept\/runner-bench-2026121310\d\d$/)
  assert.equal(git(w.checkout, 'show', `${branches[0]}:devteam/src/runner.mjs`), 'export const v = "patched by hand"')
  assert.equal(git(w.checkout, 'show', `${branches[0]}:devteam/src/new.mjs`), 'new')
  assert.equal(git(w.checkout, 'rev-parse', `${branches[0]}^`), w.first)
  assert.throws(() => git(w.checkout, 'show', `${branches[0]}:node_modules/x.js`))
  assert.equal(readFileSync(join(w.codeDir, next, 'devteam', 'src', 'runner.mjs'), 'utf8'), 'export const v = 2\n')
  assert.ok(!existsSync(join(w.codeDir, next, 'devteam', 'src', 'new.mjs')))
  const said = w.told.find((x) => /kept/.test(x.text))
  assert.ok(said, 'said to the owner'); assert.match(said.text, new RegExp(branches[0].replace('/', '\\/'))); assert.match(said.text, /devteam\/src\/runner\.mjs/)
})

test('commits made in the runner\'s copy are kept on the branch too', async () => {
  const w = await world()
  writeFileSync(join(w.dir, 'README.md'), 'mine\n'); git(w.dir, 'commit', '-qam', 'a local commit')
  const mine = git(w.dir, 'rev-parse', 'HEAD')
  const kept = await keepLocalEdits({ dir: w.dir, pinned: w.first, machine: 'Bench Goblin', at: new Date('2026-12-13T10:05:00Z') })
  assert.equal(kept.branch, 'kept/runner-bench-goblin-202612131005')
  assert.equal(git(w.checkout, 'rev-parse', kept.branch), mine)
  assert.deepEqual(kept.files, ['README.md'])
  assert.equal(await keepLocalEdits({ dir: join(w.codeDir, w.first), pinned: mine, machine: 'bench' }), null) // nothing of its own
})

test('kept branch names: the machine made safe, the minute', () => {
  assert.equal(keptBranch('Bench.Goblin', new Date('2026-12-13T09:07:00Z')), 'kept/runner-bench-goblin-202612130907')
})

test('not running from a pinned copy (a person\'s checkout): the self-update is off, said once', async () => {
  const w = await world()
  const u = w.updater({ runnerRoot: w.checkout })
  w.push('devteam/src/runner.mjs', 'v2\n')
  assert.equal((await u.tick({ idle: true })).did, 'off')
  assert.equal((await u.tick({ idle: true })).did, 'off')
  assert.equal(w.logs.filter((m) => /not a pinned copy/.test(m)).length, 1)
  assert.equal(u.holding, null)
})

test('three crashes on start switch back to the previous copy, say so, and that commit is not installed again', async () => {
  const w = await world()
  const next = w.push('devteam/src/runner.mjs', 'v2\n')
  assert.equal((await w.updater().tick({ idle: true })).did, 'restart')
  assert.equal(CRASHES_TO_SWITCH_BACK, 3)
  for (let i = 1; i <= 2; i++) {
    const r = afterRunnerExit({ codeDir: w.codeDir, sha: next, code: 1, signal: null, healthy: false, stopped: false })
    assert.equal(r.switchedBack, null)
    assert.equal(readCopies(w.codeDir).crashes[next], i)
  }
  const r = afterRunnerExit({ codeDir: w.codeDir, sha: next, code: 1, signal: null, healthy: false, stopped: false })
  assert.equal(r.switchedBack, w.first)
  assert.match(r.words, /crashed on start 3 times/)
  assert.equal(realpathSync(join(w.codeDir, 'current')), realpathSync(w.dir))
  const c = readCopies(w.codeDir)
  assert.equal(c.current, w.first); assert.equal(c.bad.sha, next); assert.equal(c.previous, null)
  // the runner on the previous copy tells the owner (the launcher has no hub), and does not install that commit again
  const recorded = [] // DECISIONS 82: the switch back is in the hub's event history too, once
  const u = w.updater({ event: async (type, data) => { recorded.push({ type, data }); return 201 } })
  assert.equal((await u.tick({ idle: true })).did, 'skipped')
  assert.ok(w.told.some((x) => /switched back/.test(x.speak)))
  assert.deepEqual(recorded, [{ type: 'runner.rolledBack', data: { commit: w.first, from: next } }])
  await u.tick({ idle: true })
  assert.equal(recorded.length, 1)
  assert.deepEqual(readCopies(w.codeDir).toTell, [])
  assert.equal(u.holding, null)
})

test('a healthy start clears the crash count; a stop and a clean exit are never crashes', async () => {
  const w = await world()
  afterRunnerExit({ codeDir: w.codeDir, sha: w.first, code: 1, signal: null, healthy: false, stopped: false })
  afterRunnerExit({ codeDir: w.codeDir, sha: w.first, code: 1, signal: null, healthy: false, stopped: false })
  markHealthy(w.codeDir, w.first)
  assert.equal(readCopies(w.codeDir).crashes[w.first] ?? 0, 0)
  afterRunnerExit({ codeDir: w.codeDir, sha: w.first, code: 0, signal: null, healthy: false, stopped: false })
  afterRunnerExit({ codeDir: w.codeDir, sha: w.first, code: 1, signal: null, healthy: false, stopped: true })
  afterRunnerExit({ codeDir: w.codeDir, sha: w.first, code: 70, signal: null, healthy: true, stopped: false })
  assert.equal(readCopies(w.codeDir).crashes[w.first] ?? 0, 0)
  // no previous copy: counted, nothing to switch to
  for (let i = 0; i < 3; i++) afterRunnerExit({ codeDir: w.codeDir, sha: w.first, code: 2, signal: null, healthy: false, stopped: false })
  assert.equal(readCopies(w.codeDir).current, w.first)
})

test('the launcher: a runner that crashes on start three times is switched back, the good one marked healthy', () => {
  const state = join(TOP, `launch${k++}`), codeDir = codeDirOf(state)
  const good = 'a'.repeat(40), bad = 'b'.repeat(40)
  const copy = (sha, runner) => {
    const d = join(codeDir, sha)
    for (const f of ['devteam/bin/runner-start.mjs', 'devteam/src/selfUpdate.mjs', 'devteam/src/groups.mjs', 'devteam/src/procTree.mjs', 'harness/src/state.mjs']) { mkdirSync(dirname(join(d, f)), { recursive: true }); cpSync(join(REPO, f), join(d, f)) }
    writeFileSync(join(d, 'devteam', 'bin', 'runner.mjs'), runner)
  }
  copy(good, "process.send?.({ runner: 'healthy' }); process.disconnect?.(); setTimeout(() => process.exit(0), 50)\n")
  copy(bad, 'process.exit(3)\n')
  switchCurrent(codeDir, good); switchCurrent(codeDir, bad) // previous: good
  assert.equal(readCopies(codeDir).previous, good)
  const launch = () => spawnSync(process.execPath, [join(codeDir, 'current', 'devteam', 'bin', 'runner-start.mjs')], { env: { PATH: process.env.PATH, HOME: state, GOBLIN_RUNNER_STATE: state }, encoding: 'utf8', timeout: 20_000 })
  for (let i = 0; i < 3; i++) assert.equal(launch().status, 3)
  assert.equal(realpathSync(join(codeDir, 'current')), realpathSync(join(codeDir, good)))
  const r = launch()
  assert.equal(r.status, 0, r.stderr)
  const c = readCopies(codeDir)
  assert.equal(c.current, good); assert.equal(c.bad.sha, bad); assert.equal(c.crashes[good] ?? 0, 0)
  assert.equal(c.toTell.length, 1)
})

/** A fake pinned copy for the launcher: the real launcher and self-update, a stand-in runner. */
function fakeCopy(codeDir, sha, runner) {
  const d = join(codeDir, sha)
  for (const f of ['devteam/bin/runner-start.mjs', 'devteam/src/selfUpdate.mjs', 'devteam/src/groups.mjs', 'devteam/src/procTree.mjs', 'harness/src/state.mjs']) { mkdirSync(dirname(join(d, f)), { recursive: true }); cpSync(join(REPO, f), join(d, f)) }
  writeFileSync(join(d, 'devteam', 'bin', 'runner.mjs'), runner)
  return d
}
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const until = async (f, ms = 10_000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)) } }

test('review MUST 1: under systemd\'s watchdog the runner is told the watchdog is its own (WATCHDOG_PID names the launcher)', () => {
  const state = join(TOP, `wd${k++}`), codeDir = codeDirOf(state), sha = 'c'.repeat(40)
  const out = join(state, 'seen.json')
  fakeCopy(codeDir, sha, `import { writeFileSync } from 'node:fs'\nimport { watchdogEveryMs } from '${join(DEVTEAM, 'src', 'watchdog.mjs')}'\nwriteFileSync(${JSON.stringify(out)}, JSON.stringify({ every: watchdogEveryMs() }))\nprocess.exit(0)\n`)
  switchCurrent(codeDir, sha)
  const r = spawnSync(process.execPath, [join(codeDir, 'current', 'devteam', 'bin', 'runner-start.mjs')], { env: { PATH: process.env.PATH, HOME: state, GOBLIN_RUNNER_STATE: state, NOTIFY_SOCKET: join(state, 'notify'), WATCHDOG_USEC: '600000000', WATCHDOG_PID: '1' }, encoding: 'utf8', timeout: 20_000 })
  assert.equal(r.status, 0, r.stderr)
  assert.equal(JSON.parse(readFileSync(out, 'utf8')).every, 200_000) // the runner sends keepalives (NotifyAccess=all lets them through)
})

test('review MUST 2: the watchdog\'s SIGABRT to the launcher kills the hung runner and its process group, and the launcher exits non-zero', async () => {
  const state = join(TOP, `abrt${k++}`), codeDir = codeDirOf(state), sha = 'd'.repeat(40)
  const pids = join(state, 'pids.json')
  fakeCopy(codeDir, sha, `import { spawn } from 'node:child_process'\nimport { writeFileSync } from 'node:fs'\nconst c = spawn('sleep', ['100'], { stdio: 'ignore' })\nprocess.on('SIGTERM', () => {})\nprocess.send?.({ runner: 'healthy' })\nwriteFileSync(${JSON.stringify(pids)}, JSON.stringify([process.pid, c.pid]))\nsetInterval(() => {}, 1000)\n`)
  switchCurrent(codeDir, sha)
  const l = spawn(process.execPath, [join(codeDir, 'current', 'devteam', 'bin', 'runner-start.mjs')], { env: { PATH: process.env.PATH, HOME: state, GOBLIN_RUNNER_STATE: state }, stdio: 'ignore' })
  const exited = new Promise((r) => l.on('exit', (code, signal) => r({ code, signal })))
  await until(() => existsSync(pids))
  const [runnerPid, sleepPid] = JSON.parse(readFileSync(pids, 'utf8'))
  try {
    l.kill('SIGABRT')
    const e = await exited
    assert.equal(e.signal, null); assert.notEqual(e.code, 0)
    await until(() => !alive(runnerPid) && !alive(sleepPid))
  } finally { for (const p of [runnerPid, sleepPid]) { try { process.kill(p, 'SIGKILL') } catch { /* gone */ } } }
})

test('re-review: the watchdog\'s SIGABRT also kills the groups the runner recorded (setups, fetches)', async () => {
  const state = join(TOP, `abrt${k++}`), codeDir = codeDirOf(state), sha = 'e'.repeat(40)
  const pids = join(state, 'pids.json')
  fakeCopy(codeDir, sha, `import { spawn } from 'node:child_process'\nimport { writeFileSync } from 'node:fs'\nimport { setGroupsDir, recordGroup } from '../src/groups.mjs'\nsetGroupsDir(${JSON.stringify(join(state, 'groups'))})\nconst s = spawn('sh', ['-c', 'sleep 301 & sleep 301'], { stdio: 'ignore', detached: true })\nrecordGroup(s.pid, 'setup')\nprocess.on('SIGTERM', () => {})\nprocess.send?.({ runner: 'healthy' })\nwriteFileSync(${JSON.stringify(pids)}, JSON.stringify([process.pid, s.pid]))\nsetInterval(() => {}, 1000)\n`)
  switchCurrent(codeDir, sha)
  const l = spawn(process.execPath, [join(codeDir, 'current', 'devteam', 'bin', 'runner-start.mjs')], { env: { PATH: process.env.PATH, HOME: state, GOBLIN_RUNNER_STATE: state }, stdio: 'ignore' })
  const exited = new Promise((r) => l.on('exit', (code, signal) => r({ code, signal })))
  await until(() => existsSync(pids))
  const [runnerPid, setupPid] = JSON.parse(readFileSync(pids, 'utf8'))
  try {
    l.kill('SIGABRT')
    const e = await exited
    assert.notEqual(e.code, 0)
    await until(() => !alive(runnerPid) && !alive(setupPid))
  } finally { for (const p of [runnerPid]) { try { process.kill(p, 'SIGKILL') } catch { /* gone */ } } try { process.kill(-setupPid, 'SIGKILL') } catch { /* gone */ } }
})

test('re-review: a failed commit that no longer exists (main rewritten) does not stop the update: main\'s code is tried', async () => {
  const w = await world()
  const c = readCopies(w.codeDir)
  writeFileSync(join(w.codeDir, 'copies.json'), JSON.stringify({ ...c, failed: { sha: 'f'.repeat(40), why: 'npm ci failed', at: w.clock.t, retried: true } }))
  const next = w.push('devteam/src/runner.mjs', 'v2\n')
  assert.deepEqual(await w.updater().tick({ idle: true }), { did: 'restart', sha: next })
})

test('re-review: three crashes of the copy the link named switch back even when copies.json names another current', async () => {
  const w = await world()
  const next = w.push('devteam/src/runner.mjs', 'v2\n')
  assert.equal((await w.updater().tick({ idle: true })).did, 'restart')
  const c = readCopies(w.codeDir)
  writeFileSync(join(w.codeDir, 'copies.json'), JSON.stringify({ ...c, current: null }))
  let r
  for (let i = 0; i < 3; i++) r = afterRunnerExit({ codeDir: w.codeDir, sha: next, code: 1, signal: null, healthy: false, stopped: false })
  assert.equal(r.switchedBack, w.first)
  assert.equal(realpathSync(join(w.codeDir, 'current')), realpathSync(w.dir))
})

test('re-review: installed already is what the link names, not only copies.json', async () => {
  const w = await world()
  assert.equal(installedAlready(w.codeDir, w.first), true)
  const c = readCopies(w.codeDir)
  writeFileSync(join(w.codeDir, 'copies.json'), JSON.stringify({ ...c, current: 'a'.repeat(40) }))
  assert.equal(installedAlready(w.codeDir, w.first), true)
  assert.equal(installedAlready(w.codeDir, 'a'.repeat(40)), false)
  assert.equal(installedAlready(join(TOP, 'nowhere'), w.first), false)
})

test('re-review: a failed install is tried once more after 6 hours with the same code, then held until the code changes', async () => {
  const w = await world()
  const u = w.updater({ install: async (dir) => { w.installs.push(dir); throw new Error('ENOSPC') } })
  const bad = w.push('devteam/src/runner.mjs', 'v2\n')
  assert.equal((await u.tick({ idle: true })).did, 'failed')
  const n = w.installs.length
  w.clock.t += 5 * 3_600_000
  assert.equal((await u.tick({ idle: true })).did, 'skipped')
  assert.equal(w.installs.length, n)
  w.clock.t += 61 * 60_000
  assert.equal((await u.tick({ idle: true })).did, 'failed') // tried again: the disk may have been full
  assert.equal(w.installs.length, n + 1)
  assert.equal(readCopies(w.codeDir).failed.sha, bad)
  w.clock.t += 24 * 3_600_000
  assert.equal((await u.tick({ idle: true })).did, 'skipped') // only once
  assert.equal(w.installs.length, n + 1)
})

test('review: npm ci runs without install scripts and without the runner\'s secrets', async () => {
  const dir = join(TOP, `npm${k++}`)
  mkdirSync(join(dir, 'devteam'), { recursive: true }); writeFileSync(join(dir, 'devteam', 'package-lock.json'), '{}')
  const calls = []
  const old = { ...process.env }
  Object.assign(process.env, { GOBLIN_RUNNER_TOKEN: 'gw_secret', GH_TOKEN: 'ghp_x', GOBLIN_RUNNER_HUB: 'http://h:1' })
  try { await npmInstall(dir, { runner: async (cwd, cmd, args, timeout, env) => { calls.push({ cwd, cmd, args, env }); return { code: 0, out: '', err: '' } } }) } finally { for (const x of ['GOBLIN_RUNNER_TOKEN', 'GH_TOKEN', 'GOBLIN_RUNNER_HUB']) if (old[x] === undefined) delete process.env[x]; else process.env[x] = old[x] }
  assert.equal(calls.length, 1)
  assert.ok(calls[0].args.includes('--ignore-scripts'))
  assert.ok(calls[0].env && calls[0].env.PATH)
  for (const x of ['GOBLIN_RUNNER_TOKEN', 'GH_TOKEN', 'GOBLIN_RUNNER_HUB']) assert.equal(calls[0].env[x], undefined, x)
})

test('the launcher and the runner load whole (--self-test), with no settings at all', () => {
  const r = spawnSync(process.execPath, [join(DEVTEAM, 'bin', 'runner.mjs'), '--self-test'], { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 20_000 })
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /ok/)
  const l = spawnSync(process.execPath, [join(DEVTEAM, 'bin', 'runner-start.mjs'), '--self-test'], { env: { PATH: process.env.PATH }, encoding: 'utf8', timeout: 20_000 })
  assert.equal(l.status, 0, l.stderr); assert.match(l.stdout, /ok/)
})

test('the systemd unit runs the launcher from the pinned copy, never the working checkout', () => {
  const unit = readFileSync(join(DEVTEAM, 'systemd', 'goblinworks-runner.service'), 'utf8')
  const exec = unit.split('\n').find((l) => l.startsWith('ExecStart='))
  assert.match(exec, /%h\/\.local\/state\/goblinworks-runner\/code\/current\/devteam\/bin\/runner-start\.mjs/)
  assert.doesNotMatch(exec, /%h\/goblinworks\/devteam/)
})
