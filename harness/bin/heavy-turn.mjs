#!/usr/bin/env node
// Runs a command in a turn: one heavy job per machine at a time (src/heavyTurn.mjs).
//   node bin/heavy-turn.mjs [--turn <name>] [--wait <90m|30s|2h|seconds>] [--first] [--what <label>] -- <command> [args…]
// Exits with the command's code (a signal: 128 + its number); 75 when the wait ran out and it did not run (try again
// later — a command's own 75 looks the same); 70 when the turn's files cannot be used; 2 for a bad call; 126/127 when
// the command cannot be run or is not found. A turn named other than "heavy" is its own ("light" for checks that may run
// beside a heavy job). --first goes ahead of others waiting (the merge queue's check). A command it runs that asks for
// the same turn passes through. --what labels the job for others waiting (default: the command's name only, so no
// arguments — secrets — are written down).
//
// Without a terminal the command runs in its own process group, and the turn is held until everything in that group
// has ended (a build's workers, a script's background part); signals go to the whole group. At a terminal it stays in
// the terminal's group (it may read the terminal; Ctrl-C reaches it once, from the terminal), and only it and the
// wrapper are watched.
//
// Limits: a job that leaves something running in its group (a server) holds the turn until that ends. Killing the
// wrapper's own process group with SIGKILL does not reach a job in its own group: send SIGTERM to the wrapper first
// (it passes it on). A group is known by its number only: a number used again for another group holds the turn too.
import { spawn } from 'node:child_process'
import { constants } from 'node:os'
import { basename } from 'node:path'
import { takeTurn, turnFile, setChild, groupAlive, REFUSED_EXIT } from '../src/heavyTurn.mjs'

const usage = why => { console.error(`heavy-turn: ${why}\nusage: heavy-turn.mjs [--turn <name>] [--wait <90m|30s|2h|seconds>] [--first] [--what <label>] -- <command> [args…]`); process.exit(2) }
const argv = process.argv.slice(2), dash = argv.indexOf('--')
if (dash < 0 || dash === argv.length - 1) usage('no command given after --')
const opts = argv.slice(0, dash), cmd = argv.slice(dash + 1)
let name = 'heavy', waitMs, first = false, what = basename(cmd[0])
const value = k => { const v = opts[k]; if (v === undefined || v.startsWith('--')) usage(`${opts[k - 1]} needs a value`); return v }
for (let k = 0; k < opts.length; k++) {
  const o = opts[k]
  if (o === '--turn') name = value(++k)
  else if (o === '--what') what = value(++k)
  else if (o === '--first') first = true
  else if (o === '--wait') {
    const m = /^(\d+(?:\.\d+)?)(s|m|h)?$/.exec(value(++k))
    if (!m) usage(`--wait takes a time such as 90m, 30s, 2h (a bare number is seconds): ${opts[k]}`)
    waitMs = Number(m[1]) * { s: 1000, m: 60_000, h: 3_600_000 }[m[2] ?? 's']
  } else usage(`unknown option ${o}`)
}
let file
try { file = turnFile(name) } catch (e) { usage(e.message) }
const env = { ...process.env }
let give
try { give = await takeTurn(what, { file, waitMs, first, env }) } catch (e) { console.error(`heavy-turn: ${e.message}`); process.exit(70) }
if (!give) process.exit(REFUSED_EXIT)

// a job inside a turn already held stays in its holder's group (watched there)
const tty = !!process.stdin.isTTY || !!give.passThrough
const child = spawn(cmd[0], cmd.slice(1), { stdio: 'inherit', env, detached: !tty })
child.on('error', e => { console.error(`heavy-turn: cannot run ${cmd[0]} (${e.code === 'ENOENT' ? 'not found' : e.message})`); give(); process.exit(e.code === 'ENOENT' ? 127 : 126) })
if (child.pid) { try { setChild(file, { child: child.pid, pgid: tty ? null : child.pid }) } catch (e) { console.error(`heavy-turn: ${e.message}`) } }
const send = sig => { try { if (tty) child.kill(sig); else process.kill(-child.pid, sig) } catch { /* gone */ } }
// at a terminal, Ctrl-C reaches the job from the terminal itself: sent again, it would count twice
for (const sig of tty ? ['SIGTERM', 'SIGHUP'] : ['SIGINT', 'SIGTERM', 'SIGHUP']) process.on(sig, () => send(sig))
if (tty) process.on('SIGINT', () => {})                             // wait for the job to finish its own Ctrl-C, and pass on its code
child.on('exit', async (code, signal) => {
  if (!tty && groupAlive(child.pid)) {
    console.error(`heavy-turn: ${what} ended; waiting for what it started in the background before giving the turn back`)
    while (groupAlive(child.pid)) await new Promise(r => setTimeout(r, 200))
  }
  give()
  process.exit(signal ? 128 + (constants.signals[signal] ?? 1) : code)       // a signal: 128 + its number, as a shell says it
})
