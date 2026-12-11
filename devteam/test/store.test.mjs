// Job 2b: the request store.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync, chmodSync, mkdirSync, statSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { RequestStore, RequestError, MAX_WORDS, MAX_UPDATES } from '../src/store.mjs'

const TOP = mkdtempSync(join(tmpdir(), 'gw-store-'))
after(() => { try { chmodSync(join(TOP, 'ro'), 0o700) } catch {} ; rmSync(TOP, { recursive: true, force: true }) })
let k = 0
const clock = (start = Date.UTC(2026, 11, 10, 12)) => { const c = { t: start, now: () => new Date(c.t), hours(h) { c.t += h * 3_600_000 } }; return c }
const open = (o = {}) => { const file = o.file ?? join(TOP, `p${++k}`, 'requests.json'); const c = o.clock ?? clock(); return { s: new RequestStore({ file, now: c.now }), file, c } }
const code = (fn, c) => assert.throws(fn, (e) => e instanceof RequestError && e.code === c, `expected ${c}`)

test('a request is filed numbered, kept across a reopen, and listed newest first', () => {
  const { s, file } = open()
  const a = s.file({ words: '  Bigger buttons  ', byName: 'The owner', via: 'voice' })
  const b = s.file({ words: 'Dark mode', byName: 'The owner' })
  assert.equal(a.n, 1); assert.equal(b.n, 2); assert.equal(a.words, 'Bigger buttons'); assert.equal(a.state, 'filed')
  assert.match(a.id, /^req_[0-9a-f]{12}$/)
  s.close()
  const again = new RequestStore({ file })
  assert.deepEqual(again.list().map((r) => r.n), [2, 1])
  assert.equal(again.get(1).id, a.id)
  assert.equal(again.get(a.id).n, 1)
  assert.equal(again.file({ words: 'x', byName: 'y' }).n, 3)
  again.close()
})

test('what it is given is checked: words required and cut, bad values refused', () => {
  const { s } = open()
  code(() => s.file({ words: '   ', byName: 'a' }), 'invalid')
  code(() => s.file({ words: 42, byName: 'a' }), 'invalid')
  code(() => s.file({ words: 'x' }), 'invalid')
  assert.equal(s.file({ words: 'w'.repeat(MAX_WORDS + 50), byName: 'a' }).words.length, MAX_WORDS)
  code(() => s.get(99), 'missing')
  code(() => s.get('req_nope'), 'missing')
  s.close()
})

test('a claim is only from filed: of two claims one wins and the other is a conflict', () => {
  const { s } = open()
  const r = s.file({ words: 'x', byName: 'a' })
  const won = s.claim(r.id, { machine: 'box-a' })
  assert.equal(won.state, 'working')
  assert.match(won.updates.at(-1).words, /^Picked up by the runner on box-a;/)
  code(() => s.claim(r.id, { machine: 'box-b' }), 'conflict')
  code(() => s.claim(r.id, { machine: 'bad host; rm -rf' }), 'invalid')
  s.close()
})

test('reports move only forward; ready carries a commit; a stop says whom it is for', () => {
  const { s, c } = open()
  const r = s.file({ words: 'x', byName: 'a' })
  code(() => s.report(r.id, { state: 'ready', words: 'done', commit: 'abc1234' }), 'conflict') // not picked up
  s.claim(r.id, { machine: 'box' })
  code(() => s.report(r.id, { state: 'nonsense', words: 'x' }), 'invalid')
  code(() => s.report(r.id, { state: 'ready', words: 'done' }), 'invalid')
  code(() => s.report(r.id, { state: 'ready', words: 'done', commit: 'not a sha' }), 'invalid')
  code(() => s.report(r.id, { state: 'blocked', words: 'x', stop: { for: 'someone' } }), 'invalid')
  code(() => s.report(r.id, { state: 'working', words: ' ' }), 'invalid')
  c.hours(1)
  const b = s.report(r.id, { state: 'blocked', words: 'Waiting on another job.', stop: { for: 'waiting', onRequest: 7 } })
  assert.deepEqual({ ...b.stop, at: undefined }, { for: 'waiting', why: 'waiting', onRequest: 7, onPull: null, retried: 0, at: undefined })
  const q = s.report(r.id, { state: 'blocked', words: 'Which tab?' })
  assert.equal(q.stop.for, 'owner')
  const done = s.report(r.id, { state: 'ready', words: 'Opened pull request #3.', commit: 'ABC1234def' })
  assert.equal(done.commit, 'ABC1234def'); assert.equal(done.state, 'ready')
  code(() => s.report(r.id, { state: 'shipping', words: 'x' }), 'conflict') // the owner's word, not a report
  code(() => s.report(r.id, { state: 'working', words: 'x', onlyFrom: ['working'] }), 'conflict')
  s.close()
})

test('the owner\'s ship it moves ready to shipping; withdrawing works until it ships', () => {
  const { s } = open()
  const r = s.file({ words: 'x', byName: 'a' })
  code(() => s.shipIt(r.id, { by: 'The owner' }), 'conflict')
  s.claim(r.id, { machine: 'box' })
  s.report(r.id, { state: 'ready', words: 'done', commit: 'abc1234' })
  const sh = s.shipIt(r.id, { by: 'The owner' })
  assert.equal(sh.state, 'shipping'); assert.equal(sh.shipBy, 'The owner')
  assert.deepEqual(s.queue().map((x) => x.n), [1])
  s.report(r.id, { state: 'shipped', words: 'merged', commit: 'abc1234' })
  code(() => s.withdraw(r.id, { by: 'The owner' }), 'conflict')
  const w = s.file({ words: 'y', byName: 'a' })
  const out = s.withdraw(w.id, { by: 'The owner', words: 'Not needed.' })
  assert.equal(out.state, 'withdrawn'); assert.match(out.updates.at(-1).words, /Withdrawn by The owner\. Not needed\./)
  assert.deepEqual(s.list().map((x) => x.n), [1]) // the shipped one; the withdrawn one is off the list
  s.close()
})

test('the runner\'s own stops are tidied; a session that ends early twice is set aside; the owner\'s are left', () => {
  const { s, c } = open()
  const mk = (stop, words = 'x') => { const r = s.file({ words: 'job', byName: 'a' }); s.claim(r.id, { machine: 'box' }); return s.report(r.id, { state: 'blocked', words, stop }) }
  const ended = mk({ for: 'runner', why: 'ended' })
  const his = mk({ for: 'owner' }, 'Which one?')
  const wait = mk({ for: 'waiting', onRequest: 99 })
  const plan = s.tidy({ merged: { requests: [99], pulls: [] } })
  assert.deepEqual(plan.map((a) => [a.n, a.do]), [[ended.n, 'refile'], [wait.n, 'refile']])
  assert.equal(s.get(ended.n).state, 'filed')
  assert.equal(s.get(his.n).state, 'blocked')
  // claimed again and ended early again: counted, then set aside
  s.claim(ended.n, { machine: 'box' })
  assert.equal(s.report(ended.n, { state: 'blocked', words: 'ended', stop: { for: 'runner', why: 'ended' } }).stop.retried, 1)
  assert.deepEqual(s.tidy().map((a) => [a.n, a.do]), [[ended.n, 'setAside']])
  assert.equal(s.get(ended.n).state, 'withdrawn')
  c.hours(24 * 8)
  assert.deepEqual(s.tidy(), []) // the owner's question stays however long
  s.close()
})

test('refile moves only a runner\'s stop or a ready one; the owner\'s question is never moved', () => {
  const { s } = open()
  const r = s.file({ words: 'x', byName: 'a' }); s.claim(r.id, { machine: 'box' })
  s.report(r.id, { state: 'blocked', words: 'Which tab?' })
  code(() => s.refile(r.id, { words: 'again' }), 'conflict')
  s.report(r.id, { state: 'blocked', words: 'red check', stop: { for: 'runner', why: 'red', onPull: 4 } })
  assert.equal(s.refile(r.id, { words: 'Built again fresh.' }).state, 'filed')
  code(() => s.refile(r.id, { words: 'again' }), 'conflict')
  s.close()
})

test('a request that finished with no pull request is closed — at its session\'s end, or once it has settled', () => {
  const { s, c } = open()
  const r = s.file({ words: 'x', byName: 'a' }); s.claim(r.id, { machine: 'box' })
  s.report(r.id, { state: 'ready', words: 'Already built; nothing to change.', commit: 'abc1234' })
  const none = { ids: [], ns: [] }
  assert.deepEqual(s.closeFinished({ pulled: none }), []) // not settled
  assert.deepEqual(s.closeFinished({ pulled: none, only: r.id }), [1])
  assert.equal(s.get(1).state, 'shipped')
  const r2 = s.file({ words: 'y', byName: 'a' }); s.claim(r2.id, { machine: 'box' })
  s.report(r2.id, { state: 'ready', words: 'done', commit: 'abc1234' })
  c.hours(3)
  assert.deepEqual(s.closeFinished({ pulled: { ids: [r2.id], ns: [] } }), [])
  assert.deepEqual(s.closeFinished({ pulled: none }), [2])
  s.close()
})

test('a request keeps its last updates only', () => {
  const { s } = open()
  const r = s.file({ words: 'x', byName: 'a' }); s.claim(r.id, { machine: 'box' })
  for (let i = 0; i < MAX_UPDATES + 5; i++) s.report(r.id, { state: 'working', words: `step ${i}` })
  const u = s.get(r.id).updates
  assert.equal(u.length, MAX_UPDATES); assert.equal(u.at(-1).words, `step ${MAX_UPDATES + 4}`)
  s.close()
})

test('one hub per project: a second store on the same file is refused while the first runs; a dead holder\'s lock is taken', () => {
  const { s, file } = open()
  code(() => new RequestStore({ file }), 'locked') // same process
  const other = spawnSync(process.execPath, ['--input-type=module', '-e',
    `import { RequestStore } from ${JSON.stringify(new URL('../src/store.mjs', import.meta.url).href)}; try { new RequestStore({ file: ${JSON.stringify(file)} }); console.log('opened') } catch (e) { console.log(e.code) }`], { encoding: 'utf8' })
  assert.equal(other.stdout.trim(), 'locked')
  s.close()
  assert.equal(existsSync(`${file}.lock`), false)
  // a holder that died without closing
  const dead = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid
  writeFileSync(`${file}.lock`, String(dead))
  const again = new RequestStore({ file })
  assert.equal(readFileSync(`${file}.lock`, 'utf8'), String(process.pid))
  again.close()
})

test('a broken or foreign file is said, never read as empty; the lock is let go', () => {
  const file = join(TOP, 'broken', 'requests.json')
  mkdirSync(join(TOP, 'broken'))
  writeFileSync(file, '{"version":1,"next":')
  code(() => new RequestStore({ file }), 'broken')
  writeFileSync(file, '{"version":2}')
  code(() => new RequestStore({ file }), 'broken')
  assert.equal(existsSync(`${file}.lock`), false)
})

test('a write that fails changes nothing in memory', () => {
  const dir = join(TOP, 'ro'); mkdirSync(dir)
  const { s, file } = open({ file: join(dir, 'requests.json') })
  const r = s.file({ words: 'x', byName: 'a' })
  chmodSync(dir, 0o500)
  try {
    assert.throws(() => s.file({ words: 'y', byName: 'a' }))
    assert.throws(() => s.claim(r.id, { machine: 'box' }))
    assert.equal(s.get(r.id).state, 'filed')
    assert.equal(s.list().length, 1)
  } finally { chmodSync(dir, 0o700) }
  assert.equal(s.file({ words: 'y', byName: 'a' }).n, 2)
  s.close()
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).requests.length, 2)
})

// Review 1 of job 2b.
test('once ship it is said a request is not withdrawn; the merge queue may say ready ones shipped', () => {
  const { s } = open()
  const r = s.file({ words: 'x', byName: 'a' }); s.claim(r.id, { machine: 'box' })
  s.report(r.id, { state: 'ready', words: 'done', commit: 'abc1234' })
  s.shipIt(r.id, { by: 'o' })
  code(() => s.withdraw(r.id, { by: 'o' }), 'conflict')
  const q = s.file({ words: 'y', byName: 'a' }); s.claim(q.id, { machine: 'box' })
  s.report(q.id, { state: 'ready', words: 'done', commit: 'abc1234' })
  assert.equal(s.report(q.id, { state: 'shipped', words: 'merged', commit: 'abc1234' }).state, 'shipped')
  s.close()
})

test('a file with a bad entry, a stale next number or a second copy is said to be broken', () => {
  const good = () => { const { s, file } = open(); s.file({ words: 'x', byName: 'a' }); s.file({ words: 'y', byName: 'a' }); s.close(); return { file, v: JSON.parse(readFileSync(file, 'utf8')) } }
  const cases = [
    (v) => { v.requests.push(null) },
    (v) => { v.requests[1].updates = null },
    (v) => { v.requests[0].state = '__proto__' },
    (v) => { v.requests[0].updatedAt = 'yesterday' },
    (v) => { v.next = 1 },
    (v) => { v.requests[1].n = 1 },
    (v) => { v.requests[1].id = v.requests[0].id },
    (v) => { v.requests[0].stop = { for: 'nobody' } },
  ]
  for (const [i, change] of cases.entries()) {
    const { file, v } = good()
    change(v)
    writeFileSync(file, JSON.stringify(v))
    assert.throws(() => new RequestStore({ file }), (e) => e.code === 'broken', `case ${i}`)
    assert.equal(existsSync(`${file}.lock`), false)
  }
})

test('what the API passes is checked: onlyFrom a list of states, refs of the right kind', () => {
  const { s } = open()
  const r = s.file({ words: 'x', byName: 'a' }); s.claim(r.id, { machine: 'box' })
  for (const onlyFrom of [5, 'workingX', 'working', [], ['nope']]) code(() => s.report(r.id, { state: 'working', words: 'x', onlyFrom }), 'invalid')
  code(() => s.report(r.id, { state: 'working', words: 'x', commit: 123 }), 'invalid')
  code(() => s.report(r.id, { state: '__proto__', words: 'x' }), 'invalid')
  code(() => s.get({ n: 1 }), 'missing')
  code(() => s.get(1.5), 'missing')
  code(() => s.claim(r.id), 'invalid')
  assert.equal(s.report(r.id, { state: 'working', words: 'x', onlyFrom: ['working'] }).state, 'working')
  assert.equal(s.file({ words: 'z', byName: 'a', via: '' }).via, null)
  assert.equal(s.file({ words: `${'a'.repeat(MAX_WORDS - 1)}😀`, byName: 'a' }).words.length, MAX_WORDS - 1) // never half a character
  s.close()
})

test('a change that fails part-way leaves everything as it was', () => {
  const c = clock()
  const { s, file } = open({ clock: c })
  const mk = () => { const r = s.file({ words: 'job', byName: 'a' }); s.claim(r.id, { machine: 'box' }); return s.report(r.id, { state: 'blocked', words: 'x', stop: { for: 'runner', why: 'ended' } }) }
  const a = mk(); const b = mk()
  const onDisk = readFileSync(file, 'utf8')
  let calls = 0
  const real = c.now
  s.now = () => { if (++calls > 2) throw new Error('clock broke'); return real() } // the second request's move fails
  assert.throws(() => s.tidy(), /clock broke/)
  s.now = real
  assert.equal(s.get(a.id).state, 'blocked'); assert.equal(s.get(b.id).state, 'blocked')
  assert.equal(readFileSync(file, 'utf8'), onDisk)
  assert.equal(s.tidy().length, 2)
  s.close()
})

test('a closed store answers nothing', () => {
  const { s } = open()
  s.file({ words: 'x', byName: 'a' })
  s.close()
  code(() => s.list(), 'closed'); code(() => s.get(1), 'closed'); code(() => s.queue(), 'closed')
})

test('a stopped request whose pull request is open moves on to ready — not the owner\'s question', () => {
  const { s } = open()
  const r = s.file({ words: 'x', byName: 'a' }); s.claim(r.id, { machine: 'box' })
  s.report(r.id, { state: 'blocked', words: 'Which one?' })
  assert.equal(s.moveOnWithPull(r.id, { pull: 4, commit: 'abc1234' }), null)
  s.report(r.id, { state: 'blocked', words: 'ended', stop: { for: 'runner', why: 'ended' } })
  const m = s.moveOnWithPull(r.id, { pull: 4, commit: 'abc1234' })
  assert.equal(m.state, 'ready'); assert.equal(m.commit, 'abc1234')
  code(() => s.moveOnWithPull(r.id, { pull: 0, commit: 'abc1234' }), 'invalid')
  s.close()
})

test('two hubs taking over a dead holder\'s lock at once: one opens, the other is refused', async () => {
  const { s, file } = open()
  s.close()
  const dead = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid
  const url = new URL('../src/store.mjs', import.meta.url).href
  const script = `import { RequestStore } from ${JSON.stringify(url)}; let st; try { st = new RequestStore({ file: ${JSON.stringify(file)} }); console.log('opened') } catch (e) { console.log(e.code) }; setTimeout(() => st?.close(), 800)`
  const { spawn } = await import('node:child_process')
  for (let round = 0; round < 25; round++) {
    writeFileSync(`${file}.lock`, String(dead))
    const kids = Array.from({ length: 6 }, () => spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['ignore', 'pipe', 'inherit'] }))
    const outs = await Promise.all(kids.map((k) => new Promise((res) => { let o = ''; k.stdout.on('data', (d) => { o += d }); k.on('close', () => res(o.trim())) })))
    assert.equal(outs.filter((o) => o === 'opened').length, 1, `round ${round}: ${outs.join(',')}`)
    assert.ok(outs.every((o) => o === 'opened' || o === 'locked'), outs.join(','))
  }
})

test('review 2 nits: a date without milliseconds is read; an empty why is no why', () => {
  const { s, file } = open()
  const r = s.file({ words: 'x', byName: 'a' }); s.close()
  const v = JSON.parse(readFileSync(file, 'utf8')); v.requests[0].createdAt = '2026-12-10T12:00:00Z'; writeFileSync(file, JSON.stringify(v))
  const again = new RequestStore({ file })
  assert.match(again.withdraw(r.id, { by: 'o', words: '' }).updates.at(-1).words, /^Withdrawn by o\.$/)
  again.close()
})

test('a takeover whose maker died leaves a marker; the next takeover claims the next number and clears them all', () => {
  const { s, file } = open()
  s.close()
  const dead = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid
  writeFileSync(`${file}.lock`, String(dead))
  const ino = statSync(`${file}.lock`).ino
  writeFileSync(`${file}.lock.takeover.${ino}.0`, String(dead))
  const again = new RequestStore({ file })
  assert.equal(readFileSync(`${file}.lock`, 'utf8'), String(process.pid))
  assert.deepEqual(readdirSync(join(file, '..')).filter((f) => f.includes('takeover')), [])
  again.close()
})

test('S1e: a ready-list row is filed once — its key once ever, its row one open request at a time — and kept across a reopen', () => {
  const { s, file } = open()
  const a = s.file({ words: 'Job R5', byName: 'the ready list', key: 'ready:R5:0123456789ab', openKey: 'ready:R5' })
  assert.equal(a.key, 'ready:R5:0123456789ab'); assert.equal(a.openKey, 'ready:R5')
  code(() => s.file({ words: 'Job R5 again', byName: 'the ready list', key: 'ready:R5:0123456789ab', openKey: 'ready:R5' }), 'conflict')
  code(() => s.file({ words: 'Job R5, its row edited', byName: 'the ready list', key: 'ready:R5:ffffffffffff', openKey: 'ready:R5' }), 'conflict') // still open
  assert.match((() => { try { s.file({ words: 'x', byName: 'y', key: 'ready:R5:0123456789ab', openKey: 'ready:R5' }) } catch (e) { return e.message } })(), /request 1/)
  assert.equal(s.list().length, 1)
  s.withdraw(1, { by: 'The owner' })
  code(() => s.file({ words: 'Job R5 again', byName: 'the ready list', key: 'ready:R5:0123456789ab', openKey: 'ready:R5' }), 'conflict') // that key, never again
  assert.equal(s.file({ words: 'Job R5, edited', byName: 'the ready list', key: 'ready:R5:ffffffffffff', openKey: 'ready:R5' }).n, 2) // the row changed: filed afresh
  const plain = s.file({ words: 'a person\'s', byName: 'Sam' })
  assert.equal(plain.key, null); assert.equal(plain.openKey, null)
  code(() => s.file({ words: 'x', byName: 'y', key: 'bad key with spaces' }), 'invalid')
  s.close()
  const again = new RequestStore({ file })
  code(() => again.file({ words: 'Job R5, edited', byName: 'the ready list', key: 'ready:R5:ffffffffffff', openKey: 'ready:R5' }), 'conflict')
  again.close()
})

test('S1e review 1: a row on an open question is filed already stopped for the owner — no runner can claim it; sent back once it closes', () => {
  const { s } = open()
  const r = s.file({ words: 'Job R3', byName: 'the ready list (R3)', key: 'ready:R3:0123456789ab', openKey: 'ready:R3', waiting: 'Row R3 names Q5, open in the register.', waitsOn: ['Q5'] })
  assert.equal(r.state, 'blocked'); assert.equal(r.stop.for, 'owner'); assert.equal(r.stop.why, 'waiting')
  assert.match(r.updates.at(-1).words, /names Q5/)
  code(() => s.claim(1, { machine: 'bench' }), 'conflict')
  code(() => s.refile(1, { words: 'again' }), 'conflict') // the owner's: not the runner's to move
  assert.equal(s.refile(1, { words: 'Q5 is closed', questionClosed: true }).state, 'filed')
  // a session's own question is never moved by that door
  const q = s.file({ words: 'other', byName: 'Sam' })
  s.claim(q.n, { machine: 'bench' }); s.report(q.n, { state: 'blocked', words: 'Which colour?', stop: { for: 'owner' } })
  code(() => s.refile(q.n, { words: 'x', questionClosed: true }), 'conflict')
  code(() => s.file({ words: 'x', byName: 'y', waiting: 42 }), 'invalid')
  s.close()
})

test('S1e review 2: the mark a closed question sends back is the hub\'s own (waitsOn) — a report\'s stop can never pass for it', () => {
  const { s, file } = open()
  const r = s.file({ words: 'Job R3', byName: 'the ready list (R3)', key: 'ready:R3:0123456789ab', openKey: 'ready:R3', waiting: 'Row R3 names Q5.', waitsOn: ['Q5'] })
  assert.deepEqual(r.waitsOn, ['Q5'])
  code(() => s.file({ words: 'x', byName: 'y', waiting: 'w', waitsOn: ['not a question'] }), 'invalid')
  code(() => s.file({ words: 'x', byName: 'y', waitsOn: ['Q1'] }), 'invalid') // the mark goes with a stop
  // a ready-row request a session stopped with the same for/why: not the hub's mark, never sent back by that door
  const t = s.file({ words: 'Job R4', byName: 'the ready list (R4)', key: 'ready:R4:0123456789ab', openKey: 'ready:R4' })
  s.claim(t.n, { machine: 'bench' })
  s.report(t.n, { state: 'blocked', words: 'Which colour? I wait.', stop: { for: 'owner', why: 'waiting' }, waitsOn: ['Q9'] })
  assert.equal(s.get(t.n).waitsOn ?? null, null) // a report cannot set it
  code(() => s.refile(t.n, { words: 'x', questionClosed: true }), 'conflict')
  // refiled, the mark is cleared
  assert.equal(s.refile(r.n, { words: 'Q5 closed', questionClosed: true }).waitsOn, null)
  // the hub stops a claimed one on a question it finds on main (row-check): working → blocked, marked
  const u = s.file({ words: 'Job R6', byName: 'the ready list (R6)', key: 'ready:R6:0123456789ab', openKey: 'ready:R6' })
  s.claim(u.n, { machine: 'bench' })
  const w = s.waitOn(u.n, { waitsOn: ['Q2'], words: 'Row R6 names Q2.' })
  assert.equal(w.state, 'blocked'); assert.deepEqual(w.waitsOn, ['Q2']); assert.equal(w.claim, null); assert.deepEqual([w.stop.for, w.stop.why], ['owner', 'waiting'])
  s.close()
  const again = new RequestStore({ file })
  assert.deepEqual(again.get(u.n).waitsOn, ['Q2'])
  again.close()
})

test('S1e review 2: an edited row\'s new words are filed and the old request withdrawn together — or neither', () => {
  const { s } = open()
  const old = s.file({ words: 'Job R3', byName: 'the ready list (R3)', key: 'ready:R3:0123456789ab', openKey: 'ready:R3' })
  code(() => s.fileReplacing(old.n, { words: '   ', byName: 'the ready list (R3)', key: 'ready:R3:ffffffffffff', openKey: 'ready:R3' }, 'edited'), 'invalid')
  assert.equal(s.get(old.n).state, 'filed') // not withdrawn
  code(() => s.fileReplacing(old.n, { words: 'x', byName: 'y', key: 'ready:R3:0123456789ab', openKey: 'ready:R3' }, 'edited'), 'conflict') // those words were filed
  assert.equal(s.get(old.n).state, 'filed')
  const n = s.fileReplacing(old.n, { words: 'Job R3, edited', byName: 'the ready list (R3)', key: 'ready:R3:ffffffffffff', openKey: 'ready:R3' }, 'Its row R3 was edited on main.')
  assert.equal(n.n, 2); assert.equal(s.get(old.n).state, 'withdrawn'); assert.match(s.get(old.n).updates.at(-1).words, /edited on main/)
  s.close()
})

test('S1e review 3 (pA): the hub\'s mark lives only on its own waiting stop — any other move drops it, so a session\'s question is never sent back', () => {
  const c = clock(); const { s } = open({ clock: c })
  const r = s.file({ words: 'Job R3', byName: 'the ready list (R3)', key: 'ready:R3:0123456789ab', openKey: 'ready:R3', waiting: 'Row R3 names Q5.', waitsOn: ['Q5'] })
  s.report(r.n, { state: 'blocked', words: 'try again later', stop: { for: 'runner', why: 'later' } })
  assert.equal(s.get(r.n).waitsOn, null)
  c.hours(0.2); s.tidy()
  assert.equal(s.get(r.n).state, 'filed'); assert.equal(s.get(r.n).waitsOn, null)
  s.claim(r.n, { machine: 'm1' })
  s.report(r.n, { state: 'blocked', words: 'Which colour should it be? I need the owner.', stop: { for: 'owner', why: 'asked' } })
  code(() => s.refile(r.n, { words: 'Q5 closed on main', questionClosed: true }), 'conflict')
  const r2 = s.file({ words: 'Job R4', byName: 'the ready list (R4)', key: 'ready:R4:0123456789ab', openKey: 'ready:R4', waiting: 'Row R4 names Q6.', waitsOn: ['Q6'] })
  s.report(r2.n, { state: 'working', words: 'owner nudged it' })
  assert.equal(s.get(r2.n).waitsOn, null)
  // the hub's mark is kept up to date while it waits: Q6 closed, Q7 opened
  const r3 = s.file({ words: 'Job R5', byName: 'the ready list (R5)', key: 'ready:R5:0123456789ab', openKey: 'ready:R5', waiting: 'Row R5 names Q6.', waitsOn: ['Q6'] })
  assert.deepEqual(s.waitOn(r3.n, { waitsOn: ['Q7'], words: 'Row R5 names Q7.' }).waitsOn, ['Q7'])
  code(() => s.waitOn(r.n, { waitsOn: ['Q7'], words: 'x' }), 'conflict') // a session's own stop is not the hub's to re-mark
  s.close()
})

test('S1e review 4: a request that reaches ready ends its run of "later" stops', () => {
  const c = clock(); const { s } = open({ clock: c })
  const r = s.file({ words: 'Job', byName: 'x' })
  s.claim(r.n, { machine: 'm' }); s.report(r.n, { state: 'blocked', words: 'later', stop: { for: 'runner', why: 'later' }, onlyFrom: ['working'] })
  assert.ok(s.get(r.n).stop.since)
  c.hours(0.2); s.refile(r.n, { words: 'again' }); s.claim(r.n, { machine: 'm' })
  s.report(r.n, { state: 'ready', words: 'done', commit: 'a'.repeat(40) })
  assert.equal(s.get(r.n).stop?.since, undefined)
  s.close()
})

test('S1e review 5: a request whose session has started is marked so; an edit on main is noted on it once, never withdrawn', () => {
  const { s } = open()
  const r = s.file({ words: 'Job R3', byName: 'the ready list (R3)', key: 'ready:R3:0123456789ab', openKey: 'ready:R3' })
  s.claim(r.n, { machine: 'm' })
  assert.ok(s.started(r.n).startedAt)
  s.report(r.n, { state: 'blocked', words: 'Which colour?', stop: { for: 'owner', why: 'asked' } })
  const noted = s.noteEdited(r.n, { key: 'ready:R3:ffffffffffff', words: 'Its row R3 was edited on main since this session ran.' })
  assert.equal(noted.state, 'blocked'); assert.equal(noted.editedOnMain, 'ready:R3:ffffffffffff'); assert.deepEqual(noted.stop.why, 'asked')
  assert.match(noted.updates.at(-1).words, /edited on main/)
  code(() => s.noteEdited(r.n, { key: 'ready:R3:ffffffffffff', words: 'again' }), 'conflict') // once for those words
  code(() => s.fileReplacing(r.n, { words: 'new', byName: 'x', key: 'ready:R3:ffffffffffff', openKey: 'ready:R3' }, 'edited'), 'conflict') // a session ran: never replaced
  s.report(r.n, { state: 'working', words: 'the owner answered' })
  assert.ok(s.get(r.n).startedAt) // kept: its branch may be out there
  s.close()
})
