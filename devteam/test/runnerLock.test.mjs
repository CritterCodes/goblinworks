// A3: one runner per machine. Its turn is the harness's heavy-turn code (a file naming the holder, taken by a link,
// taken over only from a holder that is gone) with a beat: a second runner waits for as long as it takes; a holder
// still running but silent past the limit (hung, not even handling SIGTERM) is stopped, then its turn taken.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const WORKER = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'runnerLockWorker.mjs')
const TOP = mkdtempSync(join(tmpdir(), 'gw-runnerlock-'))
after(() => rmSync(TOP, { recursive: true, force: true }))
let n = 0
const file = () => join(TOP, `t${n++}`, 'runner.json')
const sleep = (ms) => new Promise((r) => setTimeout(r, ms))
const kids = []
after(() => { for (const c of kids) try { c.kill('SIGKILL') } catch { /* gone */ } })

function start(f, mode = 'hold', env = {}, log) {
  const c = spawn(process.execPath, [WORKER, f, mode, ...(log ? [log] : [])], { stdio: ['ignore', 'pipe', 'pipe'], env: { ...process.env, ...env } })
  kids.push(c)
  c.got = false; c.err = ''
  c.stdout.on('data', (d) => { if (String(d).includes('got')) c.got = true })
  c.stderr.on('data', (d) => { c.err += d })
  c.ended = new Promise((r) => c.on('exit', (code, sig) => r({ code, sig })))
  return c
}
async function got(c, ms = 5000) {
  for (const t0 = Date.now(); Date.now() - t0 < ms; await sleep(20)) if (c.got) return
  throw new Error(`no turn in ${ms} ms: ${c.err}`)
}

test('A3: two runners on one machine — the second waits, saying so, until the first is gone', async () => {
  const f = file()
  const a = start(f); await got(a)
  const b = start(f)
  await sleep(500)
  assert.equal(b.got, false)
  assert.match(b.err, /waiting.*one runner per machine/)
  a.kill('SIGKILL'); await a.ended
  await got(b)
  assert.equal(JSON.parse(readFileSync(f, 'utf8')).pid, b.pid)
  b.kill(); await b.ended
})

test('A3: a holder that beats is never stopped, however long it holds', async () => {
  const f = file()
  const a = start(f); await got(a)
  const b = start(f, 'hold', { SILENT_MS: '400' })
  await sleep(1200)
  assert.equal(b.got, false); assert.equal(a.exitCode, null)
  a.kill(); b.kill(); await a.ended; await b.ended
})

test('A3: a holder gone silent (hung, no beat) is stopped — SIGTERM, then SIGKILL — and its turn taken', async () => {
  const f = file()
  const a = start(f, 'silent'); await got(a)
  const b = start(f, 'hold', { SILENT_MS: '400' })
  await got(b, 8000)
  assert.deepEqual(await a.ended, { code: null, sig: 'SIGKILL' }) // its SIGTERM was never handled
  assert.match(b.err, /silent/)
  b.kill(); await b.ended
})

test('review: the runner\'s turn lives in its own state folder — two runners sharing one can never both hold it', async () => {
  const { runnerTurnFile } = await import('../src/runnerLock.mjs')
  assert.equal(runnerTurnFile('/var/state/gw-runner'), '/var/state/gw-runner/runner-turn.json')
  const bin = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'runner.mjs'), 'utf8')
  assert.match(bin, /takeRunnerTurn\(\{ file: runnerTurnFile\(stateDir\)/)
})

test('A3: under stress — five runners taking and giving the turn back — never two at once', async () => {
  const f = file(), log = join(TOP, 'stress.log')
  writeFileSync(log, '')
  const cs = Array.from({ length: 5 }, () => start(f, 'cycle', {}, log))
  const ends = await Promise.all(cs.map((c) => c.ended))
  assert.ok(ends.every((e) => e.code === 0), JSON.stringify(ends))
  const lines = readFileSync(log, 'utf8').trim().split('\n')
  assert.equal(lines.length, 50)
  for (let i = 0; i < lines.length; i += 2) {
    const [inn, out] = [lines[i].split(' '), lines[i + 1].split(' ')]
    assert.equal(inn[0], 'in'); assert.equal(out[0], 'out'); assert.equal(inn[1], out[1]) // each in followed by its own out
  }
})
