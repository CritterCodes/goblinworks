// Job 1e: one heavy job per machine at a time (generalised from the dev team's original). A turn is a file naming its
// holder; it is never taken from a holder still running, a wait past its limit never goes ahead, a "first" claim goes
// ahead of others waiting, and a job inside the turn passes through only when the variable names the holder.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn, spawnSync } from 'node:child_process'
import { mkdtempSync, readFileSync, writeFileSync, existsSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { takeTurn, processStart, TURN_ENV, FIRST_ENV, REFUSED_EXIT } from '../src/heavyTurn.mjs'

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'heavy-turn.mjs')
const TOP = realpathSync(mkdtempSync(join(tmpdir(), 'turn-')))
after(() => rmSync(TOP, { recursive: true, force: true }))
let n = 0
const file = () => join(TOP, `t${n++}`, 'heavy.json')
const quiet = { everyMs: 20, say: () => {} }
const sleep = ms => new Promise(r => setTimeout(r, ms))
// a live process that is not us, to hold a turn
const other = () => { const c = spawn('sleep', ['30'], { stdio: 'ignore' }); after(() => c.kill()); return c }
const held = (f, pid, extra = {}) => { spawnSync('mkdir', ['-p', dirname(f)]); writeFileSync(f, JSON.stringify({ pid, what: 'other job', at: Date.now(), boot: null, start: processStart(pid), ...extra })) }

test('the second waits until the first gives the turn back', async () => {
  const f = file()
  const give1 = await takeTurn('first', { file: f, env: {}, ...quiet }); assert.ok(give1)
  let got = false
  const second = takeTurn('second', { file: f, env: {}, waitMs: 5000, ...quiet }).then(g => { got = true; return g })
  await sleep(150); assert.equal(got, false)
  give1(); const give2 = await second; assert.ok(give2); give2()
  assert.ok(!existsSync(f))
})

test('a turn left by a process that is gone, from before a restart, or by a pid used again is taken over', async () => {
  const dead = spawnSync('true').pid
  const cases = [['gone', { pid: dead }, null], ['restart', { boot: 'old-boot' }, 'new-boot']]
  if (processStart(process.pid)) cases.push(['pid reused', { start: '1' }, null])          // where start times can be read
  for (const [name, extra, boot] of cases) {
    const f = file(), live = other()
    held(f, extra.pid ?? live.pid, extra)
    const g = await takeTurn(name, { file: f, env: {}, waitMs: 2000, boot, ...quiet }); assert.ok(g, name); g()
  }
})

test('past its wait it never goes ahead: said, and null', async () => {
  const f = file(), live = other(); held(f, live.pid)
  const said = []
  const g = await takeTurn('mine', { file: f, env: {}, waitMs: 200, everyMs: 20, say: l => said.push(l) })
  assert.equal(g, null); assert.match(said.join('\n'), /not run/); assert.match(said.join('\n'), /other job/)
  assert.equal(JSON.parse(readFileSync(f, 'utf8')).pid, live.pid)
})

test('a live holder, however old its turn, is never taken over', async () => {
  const f = file(), live = other(); held(f, live.pid, { at: Date.now() - 30 * 24 * 3600_000 })
  assert.equal(await takeTurn('mine', { file: f, env: {}, waitMs: 150, ...quiet }), null)
})

test('inside the turn: only a variable naming the running holder passes through', async () => {
  const f = file(), live = other(); held(f, live.pid)
  assert.ok(await takeTurn('step', { file: f, env: { [TURN_ENV]: String(live.pid) }, waitMs: 100, ...quiet }))
  assert.equal(await takeTurn('stray', { file: f, env: { [TURN_ENV]: '12345' }, waitMs: 100, ...quiet }), null)
})

test('"first" goes ahead: while it waits, a free turn is not taken by others; a first claim left behind holds no one up', async () => {
  const f = file(), live = other(); held(f, live.pid)
  const firstP = takeTurn('queue check', { file: f, env: { [FIRST_ENV]: '1' }, waitMs: 5000, ...quiet })
  await sleep(100)
  const builderP = takeTurn('builder', { file: f, env: {}, waitMs: 5000, ...quiet })
  await sleep(100); rmSync(f)                                                         // the holder finishes
  const gFirst = await firstP; assert.ok(gFirst)
  let builderGot = false; builderP.then(() => { builderGot = true })
  await sleep(150); assert.equal(builderGot, false)
  gFirst(); const gB = await builderP; assert.ok(gB); gB()
  const f2 = file(); held(`${f2}.first`, spawnSync('true').pid)
  const g = await takeTurn('builder', { file: f2, env: {}, waitMs: 1000, ...quiet }); assert.ok(g); g()
})

test('the command: runs the job in the turn, passes its exit code, and refuses with 75 when the wait runs out', () => {
  const f = file(), env = { ...process.env, GOBLIN_HEAVY_TURN_FILE: f }
  const r = spawnSync(process.execPath, [BIN, '--', 'sh', '-c', 'echo "in=$GOBLIN_HEAVY_TURN"; exit 3'], { encoding: 'utf8', env })
  assert.equal(r.status, 3); assert.match(r.stdout, /in=\d+/); assert.ok(!existsSync(f))
  // a job inside it that asks for the turn again passes through
  const nested = spawnSync(process.execPath, [BIN, '--', process.execPath, BIN, '--', 'echo', 'nested-ok'], { encoding: 'utf8', env, timeout: 10000 })
  assert.equal(nested.status, 0, nested.stderr); assert.match(nested.stdout, /nested-ok/)
  const live = other(); held(f, live.pid)
  const no = spawnSync(process.execPath, [BIN, '--wait', '1s', '--', 'touch', join(TOP, 'ran')], { encoding: 'utf8', env })
  assert.equal(no.status, REFUSED_EXIT); assert.ok(!existsSync(join(TOP, 'ran'))); assert.match(no.stderr, /not run/)
})

test('the command: named turns are separate; the wrapper killed hard while its job runs does not free the turn', async () => {
  const dir = join(TOP, 'named'), env = { ...process.env, GOBLIN_HEAVY_TURN_DIR: dir }
  const w = spawn(process.execPath, [BIN, '--turn', 'gate', '--', 'sleep', '30'], { env, stdio: 'ignore' })
  after(() => { try { w.kill('SIGKILL') } catch {} })
  for (let i = 0; i < 100 && !existsSync(join(dir, 'gate.json')); i++) await sleep(20)
  await sleep(200)
  const child = JSON.parse(readFileSync(join(dir, 'gate.json'), 'utf8')).child; assert.ok(child); after(() => { try { process.kill(child) } catch {} })
  assert.equal(spawnSync(process.execPath, [BIN, '--turn', 'light', '--wait', '1s', '--', 'true'], { env }).status, 0)   // another turn: free
  w.kill('SIGKILL'); await sleep(100)
  assert.equal(spawnSync(process.execPath, [BIN, '--turn', 'gate', '--wait', '1s', '--', 'true'], { env }).status, REFUSED_EXIT)   // its job still runs
  process.kill(child); await sleep(100)
  assert.equal(spawnSync(process.execPath, [BIN, '--turn', 'gate', '--wait', '2s', '--', 'true'], { env }).status, 0)
})

test('never two holders, no crashes: twenty workers, one killed hard every 25 ms, for four seconds', async () => {
  const f = file(), inside = join(TOP, 'inside'), overlaps = join(TOP, 'overlaps'); writeFileSync(overlaps, '')
  const W = join(dirname(fileURLToPath(import.meta.url)), 'fixtures', 'turnWorker.mjs')
  const crashes = []
  const start = () => { const w = spawn(process.execPath, [W, f, inside, overlaps], { stdio: ['ignore', 'ignore', 'pipe'] }); let err = ''; w.stderr.on('data', d => { err += d }); w.on('exit', (code) => { if (code !== null && code !== 0) crashes.push(err.slice(0, 300)) }); return w }
  const ws = Array.from({ length: 20 }, start)
  after(() => ws.forEach(w => { try { w.kill('SIGKILL') } catch {} }))
  const end = Date.now() + 4000
  while (Date.now() < end) {
    await sleep(25)                                                        // many takeovers
    const k = Math.floor(Math.random() * ws.length); ws[k].kill('SIGKILL'); ws[k] = start()
  }
  ws.forEach(w => w.kill('SIGKILL'))
  await sleep(200)
  assert.equal(readFileSync(overlaps, 'utf8'), '', 'two workers held the turn at once')
  assert.deepEqual(crashes, [], 'a worker crashed')
})

test('a corrupt turn file is taken over; a folder there is an error said in one line (70), not a crash', async () => {
  const f = file(); spawnSync('mkdir', ['-p', dirname(f)]); writeFileSync(f, '{ half')
  const g = await takeTurn('mine', { file: f, env: {}, waitMs: 2000, ...quiet }); assert.ok(g); g()
  const d = join(TOP, 'dirturn'), env = { ...process.env, GOBLIN_HEAVY_TURN_DIR: d }; spawnSync('mkdir', ['-p', join(d, 'heavy.json')])
  const r = spawnSync(process.execPath, [BIN, '--wait', '1s', '--', 'true'], { encoding: 'utf8', env })
  assert.equal(r.status, 70); assert.doesNotMatch(r.stderr, /at .*\.mjs:\d+/)
})

test('the command: the turn is held while anything the job started still runs', async () => {
  const dir = join(TOP, 'grand'), env = { ...process.env, GOBLIN_HEAVY_TURN_DIR: dir }
  const mark = join(TOP, 'grand-done')
  const w = spawn(process.execPath, [BIN, '--', 'sh', '-c', `(sleep 2; touch ${mark}) & exit 0`], { env, stdio: 'ignore' })
  after(() => { try { w.kill('SIGKILL') } catch {} })
  await sleep(500)
  assert.equal(spawnSync(process.execPath, [BIN, '--wait', '1s', '--', 'true'], { env }).status, REFUSED_EXIT)   // the background part runs
  await new Promise(r => w.on('exit', r)); assert.ok(existsSync(mark))
  assert.equal(spawnSync(process.execPath, [BIN, '--wait', '1s', '--', 'true'], { env }).status, 0)
})

test('the command: exit codes for signals, a missing or unrunnable command, missing option values', () => {
  const env = { ...process.env, GOBLIN_HEAVY_TURN_DIR: join(TOP, 'codes') }
  const run = (...a) => spawnSync(process.execPath, [BIN, ...a], { encoding: 'utf8', env })
  assert.equal(run('--', 'sh', '-c', 'kill -HUP $$').status, 129)   // not SEGV: that leaves a core dump on every run
  assert.equal(run('--', 'sh', '-c', 'kill -TERM $$').status, 143)
  assert.equal(run('--', 'no-such-command-xyz').status, 127)
  const nx = join(TOP, 'not-exec.sh'); writeFileSync(nx, 'echo hi'); assert.equal(run('--', nx).status, 126)
  for (const bad of [['--turn', '--', 'true'], ['--what', '--', 'true'], ['--wait', '--', 'true'], ['--turn', 'Bad Name', '--', 'true']])
    assert.equal(run(...bad).status, 2, bad.join(' '))
})

// Meaningful on macOS (ps prints local time; it is read in UTC); on Linux the start time comes from /proc either way.
test('start times read the same in any time zone', () => {
  const a = spawnSync(process.execPath, ['--input-type=module', '-e', `import { processStart } from '${join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'heavyTurn.mjs')}'; console.log(processStart(1))`], { encoding: 'utf8', env: { ...process.env, TZ: 'Asia/Tokyo' } }).stdout
  const b = spawnSync(process.execPath, ['--input-type=module', '-e', `import { processStart } from '${join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'heavyTurn.mjs')}'; console.log(processStart(1))`], { encoding: 'utf8', env: { ...process.env, TZ: 'America/Chicago' } }).stdout
  assert.equal(a, b)
})

test('at a terminal, Ctrl-C lets the job finish and passes on its code', async () => {
  const env = { ...process.env, GOBLIN_HEAVY_TURN_DIR: join(TOP, 'tty') }
  const job = `trap 'sleep 0.5; exit 5' INT; sleep 10 & wait`
  const r = spawn('script', ['-qec', `${process.execPath} ${BIN} -- sh -c "${job}"; echo "code=$?"`, '/dev/null'], { env, stdio: ['pipe', 'pipe', 'pipe'] })
  let out = ''; r.stdout.on('data', d => { out += d })
  after(() => { try { r.kill('SIGKILL') } catch {} })
  await sleep(800); r.stdin.write('\x03')
  await new Promise(res => r.on('exit', res))
  assert.match(out, /code=5/)
})
