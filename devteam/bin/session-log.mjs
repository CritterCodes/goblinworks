#!/usr/bin/env node
// A build session's log, as a person reads it (A4): each streamed event said in a few words (src/stream.mjs progressLine).
//   node devteam/bin/session-log.mjs <log file> [--follow]
// The runner's logs are in <state>/logs/<project>/request-<n>-<time>.log (DECISIONS 43); its own log names each one as
// the session starts. --follow keeps reading as the session writes, until stopped (Ctrl-C).
import { closeSync, openSync, readSync, statSync } from 'node:fs'
import { progressLine } from '../src/stream.mjs'

const args = process.argv.slice(2)
const follow = args.includes('--follow') || args.includes('-f')
const file = args.find((a) => !a.startsWith('-'))
if (!file) { process.stderr.write('usage: session-log.mjs <log file> [--follow]\n'); process.exit(2) }

let at = 0, rest = ''
function readMore() {
  let size
  try { size = statSync(file).size } catch (e) { process.stderr.write(`${file}: ${e.code ?? e.message}\n`); process.exit(1) }
  if (size < at) at = 0 // written over: from the start
  if (size === at) return
  const fd = openSync(file, 'r')
  try {
    const b = Buffer.alloc(size - at); readSync(fd, b, 0, b.length, at); at = size
    const lines = (rest + b.toString('utf8')).split('\n')
    rest = lines.pop() ?? ''
    for (const l of lines) { const said = progressLine(l); if (said) process.stdout.write(`${said}\n`) }
  } finally { closeSync(fd) }
}
readMore()
if (!follow) { if (rest) { const said = progressLine(rest); if (said) process.stdout.write(`${said}\n`) } process.exit(0) }
setInterval(readMore, 1000)
