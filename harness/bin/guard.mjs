#!/usr/bin/env node
// The sessions' guard, a Claude Code PreToolUse hook on Bash. Reads the hook's input on stdin; exit 0 lets the command
// run, exit 2 refuses it with the reason on stderr (Claude reads it). An allowed command that the guard changed
// something for (files left out of a commit) gets one JSON object on stdout: a note for Claude and one for the user.
//
// Claude Code lets a command run when a hook fails any other way, so everything that goes wrong here refuses: input it
// cannot read, a broken settings file, a crash anywhere, a check over its time limit (GOBLIN_GUARD_BUDGET_MS, default
// 5 s). What this program cannot catch itself (node missing, too old to start, the hook's own timeout) is covered by
// installing the hook with "onFailure": "block" and a timeout longer than the budget (the installer does both).
const budget = Number(process.env.GOBLIN_GUARD_BUDGET_MS) > 0 ? Number(process.env.GOBLIN_GUARD_BUDGET_MS) : 5000
let finished = false
function done(code, message, stdout) {
  if (finished) return
  finished = true
  const writes = []                                                    // exit only once both are written (pipes on some systems are async)
  if (stdout) writes.push(new Promise(r => process.stdout.write(stdout, r)))
  if (message) writes.push(new Promise(r => process.stderr.write(message.endsWith('\n') ? message : message + '\n', r)))
  Promise.all(writes).then(() => process.exit(code))
  setTimeout(() => process.exit(code), 1000).unref()                    // a write never calls back: go anyway
}
// Programs the check asked this thread to run (src/hookWorker.mjs runDetached), each in a process group of its own: killed
// whole at their time limit, when they end (what they left behind), and when this program exits for any reason it sees.
const groups = new Set()
const killGroup = pid => { if (pid) try { process.kill(-pid, 'SIGKILL') } catch { /* gone */ } }
process.on('exit', () => { for (const g of groups) killGroup(g) })
// stopped by a signal it can catch (Claude Code's own timeout, a ^C, a closed terminal): what it started goes, and the
// command is refused; only SIGKILL ends it without this (R7 review 4)
for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) process.on(sig, () => {
  for (const g of groups) killGroup(g)
  done(2, `guard: stopped (${sig}) before it could check the command; refusing to be safe.`)
})
const { spawn } = await import('node:child_process')
function runFor(m) {
  const head = new Int32Array(m.sab, 0, 3), body = new Uint8Array(m.sab, 12)
  let over = false, size = 0, timer = null, child = null
  const finish = status => {
    if (over) return
    over = true; clearTimeout(timer)
    if (child?.pid) { killGroup(child.pid); groups.delete(child.pid) }
    Atomics.store(head, 2, size); Atomics.store(head, 1, status); Atomics.store(head, 0, 1); Atomics.notify(head, 0)
  }
  try { child = spawn(m.file, m.args, { cwd: m.cwd, env: m.env, detached: true, stdio: ['ignore', 'pipe', 'ignore'] }) } catch { return finish(-3) }
  if (child.pid) groups.add(child.pid)
  timer = setTimeout(() => finish(-2), Math.max(1, m.ms))
  child.stdout.on('data', d => { const n = Math.min(d.length, body.length - size); body.set(d.subarray(0, n), size); size += n })
  child.on('error', e => finish(e.code === 'ENOENT' ? -1 : -3))
  child.on('close', code => finish(code ?? -3))
}
const failed = e => done(2, `guard: the check failed (${e?.message ?? e}); refusing to be safe.`)
process.on('uncaughtException', failed)
process.on('unhandledRejection', failed)
setTimeout(() => done(2, `guard: the check took too long (over ${budget} ms): the command was too large to check in time, or git was slow; refusing to be safe. Split the command, or try again.`), budget)

const { Worker } = await import('node:worker_threads')
let text = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', c => { text += c; if (text.length > 5_000_000) done(2, 'guard: the hook input is too big to check; refusing to be safe.') })
process.stdin.on('error', e => done(2, `guard: cannot read the hook input (${e.message}); refusing to be safe.`))
process.stdin.on('end', () => {
  let input
  try { input = JSON.parse(text) } catch { return done(2, 'guard: the hook input is not JSON; refusing to be safe.') }
  if (process.env.GOBLIN_GUARD_TEST_MAIN_THROW) throw new Error('test: a crash outside the worker')
  let worker
  try { worker = new Worker(new URL('../src/hookWorker.mjs', import.meta.url), { workerData: input }) } catch (e) { return failed(e) }
  worker.on('message', r => {
    if (r?.type === 'run') return runFor(r)
    if (r?.code !== 0) return done(2, r?.message || 'guard: refused.')
    const said = r.context || r.notice
      ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: r.context ?? r.notice }, systemMessage: r.notice ?? r.context }) + '\n'
      : ''
    done(0, null, said)
  })
  worker.once('error', failed)
  worker.once('exit', c => done(2, `guard: the check stopped without an answer (exit ${c}); refusing to be safe.`))
})
