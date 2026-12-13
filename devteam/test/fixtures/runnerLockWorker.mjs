// A stand-in runner for runnerLock.test.mjs: takes the runner's turn on `file`, says "got", and then —
//   (default) holds it, beating, until killed (SIGTERM ends it gently);
//   silent:   hangs without beating, its loop blocked, so not even SIGTERM is handled;
//   cycle:    takes and gives it back five times, writing "in"/"out" lines to `log`.
import { appendFileSync } from 'node:fs'
import { takeRunnerTurn } from '../../src/runnerLock.mjs'

const [file, mode = 'hold', log] = process.argv.slice(2)
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const o = { file, say: (l) => process.stderr.write(`${l}\n`), everyMs: 20, beatEveryMs: mode === 'silent' ? 1e9 : 50, silentMs: Number(process.env.SILENT_MS || 50 * 60_000), graceMs: 200 }
process.on('SIGTERM', () => process.exit(0))

if (mode === 'cycle') {
  for (let i = 0; i < 5; i++) {
    const give = await takeRunnerTurn(o)
    appendFileSync(log, `in ${process.pid}\n`); await sleep(15); appendFileSync(log, `out ${process.pid}\n`)
    give()
  }
  process.exit(0)
}
await takeRunnerTurn(o)
process.stdout.write('got\n')
if (mode === 'silent') { const end = Date.now() + 60_000; while (Date.now() < end) { /* hung */ } }
else setInterval(() => {}, 1000)
