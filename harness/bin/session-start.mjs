#!/usr/bin/env node
// The session-start hook (Claude Code SessionStart): prints what a new session is told (src/sessionStart.mjs) as the
// hook's additionalContext. It never blocks or fails a start. Everything shares one deadline
// (GOBLIN_SESSION_BUDGET_MS, default 5 s; the user's first prompt waits for this hook): at the deadline it says
// what it has, stops any status command still running, and exits 0.
import { summary, stopChildren } from '../src/sessionStart.mjs'

const budget = Number(process.env.GOBLIN_SESSION_BUDGET_MS) > 0 ? Number(process.env.GOBLIN_SESSION_BUDGET_MS) : 5000
const deadline = Date.now() + budget
const lines = []
let said = false
function say(extra) {
  if (said) return
  said = true
  stopChildren()
  let text = [...lines, ...(extra ? [extra] : [])].join('\n')
  if (text.length > 9500) text = `${text.slice(0, 9500)}\n… (cut)`
  process.stdout.write(JSON.stringify({ hookSpecificOutput: { hookEventName: 'SessionStart', additionalContext: text } }) + '\n', () => process.exit(0))
  setTimeout(() => process.exit(0), 1000).unref()
}
const trouble = e => say(`Goblinworks harness: the session summary stopped early (${e?.message ?? e}).`)
process.on('uncaughtException', trouble)
process.on('unhandledRejection', trouble)
setTimeout(() => say(lines.length ? '(The summary ran out of time here; the rest was skipped.)' : 'Goblinworks harness: the session summary took too long and was skipped.'), budget + 200)

let text = ''
process.stdin.setEncoding('utf8')
process.stdin.on('data', c => { text += c })
process.stdin.on('end', async () => {
  let input
  try { input = JSON.parse(text) } catch { return say('Goblinworks harness: the hook input could not be read; no summary.') }
  const cwd = typeof input?.cwd === 'string' && input.cwd ? input.cwd : process.cwd()
  await summary(cwd, lines, deadline)
  say()
})
