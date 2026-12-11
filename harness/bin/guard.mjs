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
const failed = e => done(2, `guard: the check failed (${e?.message ?? e}); refusing to be safe.`)
process.on('uncaughtException', failed)
process.on('unhandledRejection', failed)
setTimeout(() => done(2, `guard: the check took too long (over ${budget} ms); refusing to be safe. Try a simpler command.`), budget)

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
  worker.once('message', r => {
    if (r?.code !== 0) return done(2, r?.message || 'guard: refused.')
    const said = r.context || r.notice
      ? JSON.stringify({ hookSpecificOutput: { hookEventName: 'PreToolUse', additionalContext: r.context ?? r.notice }, systemMessage: r.notice ?? r.context }) + '\n'
      : ''
    done(0, null, said)
  })
  worker.once('error', failed)
  worker.once('exit', c => done(2, `guard: the check stopped without an answer (exit ${c}); refusing to be safe.`))
})
