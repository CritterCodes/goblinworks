#!/usr/bin/env node
// The runner's launcher (A9): what systemd starts (devteam/systemd/goblinworks-runner.service), from the pinned copy
// `current` names (<state>/code/current; src/selfUpdate.mjs). It starts bin/runner.mjs beside it as its child, passes
// it each stop (SIGTERM, SIGINT), and counts its crashes on start: an exit before its first pass that is neither clean
// nor after a stop. The third in a row switches `current` back to the previous copy and leaves the owner a word (the
// runner on that copy tells it through the hub); it exits as its runner did, for systemd to start it again.
//   node devteam/bin/runner-start.mjs --install    from a checkout: the first pinned copy, of main (fetched), made and
//                                                  pointed at; run once per machine, before enabling the service
//   node devteam/bin/runner-start.mjs --self-test  the launcher and the runner load whole ("ok"); no settings needed
import { spawn, spawnSync } from 'node:child_process'
import { realpathSync } from 'node:fs'
import { constants, hostname } from 'node:os'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { stateDirOf, codeDirOf, pinnedOf, afterRunnerExit, markHealthy, installCopy, switchCurrent, readCopies, installedAlready, run } from '../src/selfUpdate.mjs'
import { killRecordedGroups, groupsDirOf } from '../src/groups.mjs'

const say = (m) => process.stderr.write(`[goblinworks runner] ${m}\n`)
const HERE = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..', '..'))
const RUNNER = join(HERE, 'devteam', 'bin', 'runner.mjs')
const args = process.argv.slice(2)
const env = process.env
const stateDir = stateDirOf(env)
const codeDir = codeDirOf(stateDir)
const machine = env.GOBLIN_RUNNER_MACHINE || hostname().split('.')[0]

if (args[0] === '--self-test') {
  const r = spawnSync(process.execPath, [RUNNER, '--self-test'], { encoding: 'utf8', timeout: 60_000 })
  if (r.status !== 0 || !/\bok\b/.test(r.stdout ?? '')) {
    process.stderr.write(`runner.mjs --self-test: ${String(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n').slice(0, 6).join(' / ')}\n`)
    process.exit(1)
  }
  process.stdout.write('ok\n')
  process.exit(0)
}

if (args[0] === '--install') {
  const remotes = await run(HERE, 'git', ['remote'])
  if (remotes.code !== 0) { say(`${HERE} is not a git checkout (${remotes.err})`); process.exit(2) }
  const origin = remotes.out.split('\n').includes('origin')
  if (origin) { const f = await run(HERE, 'git', ['fetch', '-q', 'origin', 'main'], 120_000); if (f.code !== 0) { say(`fetching origin's main failed: ${f.err}`); process.exit(1) } }
  const ref = origin ? 'refs/remotes/origin/main' : 'refs/heads/main'
  const t = await run(HERE, 'git', ['rev-parse', '--verify', '-q', `${ref}^{commit}`])
  if (t.code !== 0) { say(`${ref} cannot be read in ${HERE}`); process.exit(1) }
  try { readCopies(codeDir); if (installedAlready(codeDir, t.out)) { say(`the runner's code at ${t.out.slice(0, 8)} is installed already (${join(codeDir, 'current')}); it updates itself from main`); process.exit(0) } } catch (e) { say(`${e.message}`); process.exit(1) }
  say(`installing the runner's code at ${t.out.slice(0, 8)} (${origin ? 'origin\'s' : 'the local'} main) in ${join(codeDir, t.out)} …`)
  try { await installCopy({ from: HERE, codeDir, sha: t.out }) } catch (e) { say(`the install failed: ${e.message}`); process.exit(1) }
  switchCurrent(codeDir, t.out)
  say(`done: ${join(codeDir, 'current')} → ${t.out}. The service starts ${join(codeDir, 'current', 'devteam', 'bin', 'runner-start.mjs')}; from now on the runner updates itself from main.`)
  process.exit(0)
}

// ── the launch ──
const sha = pinnedOf(HERE, codeDir) // null: run from a checkout, not a pinned copy — nothing counted (the runner says its self-update is off)
// its own process group: a Ctrl-C at a terminal reaches the runner once (passed on here), not twice (twice hands back)
// systemd's watchdog names this launcher (WATCHDOG_PID, the service's main process), but the runner is what keeps it
// alive (src/watchdog.mjs: its keepalives while its loop comes round; NotifyAccess=all lets them through): it is told the
// watchdog is its own. When none come, systemd sends this launcher SIGABRT (below).
const childEnv = { ...env }
delete childEnv.WATCHDOG_PID
const child = spawn(process.execPath, [RUNNER, ...args], { stdio: ['inherit', 'inherit', 'inherit', 'ipc'], detached: true, env: childEnv })
let healthy = false, stops = 0, ended = false
child.on('message', (m) => {
  if (m?.runner !== 'healthy' || healthy) return
  healthy = true
  if (sha) { try { markHealthy(codeDir, sha) } catch (e) { say(`its crash count was not cleared (${e.message})`) } }
})
for (const sig of ['SIGTERM', 'SIGINT']) process.on(sig, () => { stops++; try { child.kill(sig) } catch { /* gone already */ } })
const end = (code, signal) => {
  if (ended) return
  ended = true
  if (sha) {
    try { const r = afterRunnerExit({ codeDir, sha, code, signal, healthy, stopped: stops > 0, machine }); if (r.words) say(r.words) } catch (e) { say(`its crash on start was not counted (${e.message})`) }
  }
  process.exit(Number.isSafeInteger(code) ? code : signal ? 128 + (constants.signals[signal] ?? 0) : 1)
}
// review: the watchdog's kill (SIGABRT, systemd's WatchdogSignal) or a quit: the runner is hung — it and its process
// group are killed at once (its sessions run in groups of their own and are adopted by the next runner), and this exits
// non-zero for systemd to start it again
for (const sig of ['SIGABRT', 'SIGQUIT']) process.on(sig, () => {
  say(`${sig}: the runner is hung (no keepalive for systemd's watchdog): killing it`)
  try { process.kill(-child.pid, 'SIGKILL') } catch { try { child.kill('SIGKILL') } catch { /* gone already */ } }
  // and the groups it started of its own — setups, git fetches (src/groups.mjs): not in its group
  try { const n = killRecordedGroups(groupsDirOf(stateDir)); if (n) say(`killed ${n} setup or fetch group(s) it had started`) } catch (e) { say(`its setups and fetches: ${e.message}`) }
  setTimeout(() => process.exit(134), 5000).unref() // its exit is waited for, but not for ever
})
child.on('error', (e) => { say(`the runner could not be started: ${e.message}`); end(1, null) })
child.on('exit', end)
