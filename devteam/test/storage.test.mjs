// S1f (DECISIONS 47–48): the storage contract every adapter keeps. The same tests run on each adapter: memory and files
// always; MongoDB when GOBLIN_MONGO_TEST_URI names a database to test in (each run uses its own collections and drops them).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { openStorage, StorageError, mutate } from '../src/storage/index.mjs'

const TOP = mkdtempSync(join(tmpdir(), 'gw-storage-'))
after(() => rmSync(TOP, { recursive: true, force: true }))
let n = 0
const KINDS = [
  ['memory', () => ({ kind: 'memory' })],
  ['files', () => ({ kind: 'files', dir: join(TOP, `f${n++}`) })],
]
// a database to test in: GOBLIN_MONGO_TEST_URI, or GOBLIN_MONGO_URI read from the .env file GOBLIN_TEST_ENV_FILE names (read
// in code, never through a shell)
const mongoUri = process.env.GOBLIN_MONGO_TEST_URI || (process.env.GOBLIN_TEST_ENV_FILE
  ? readFileSync(process.env.GOBLIN_TEST_ENV_FILE, 'utf8').split('\n').find((l) => l.startsWith('GOBLIN_MONGO_URI='))?.slice('GOBLIN_MONGO_URI='.length).trim() : null)
if (mongoUri) process.env.GOBLIN_MONGO_TEST_URI = mongoUri
if (process.env.GOBLIN_MONGO_TEST_URI) KINDS.push(['mongo', () => ({ kind: 'mongo', uri: process.env.GOBLIN_MONGO_TEST_URI, prefix: `test_${randomBytes(4).toString('hex')}_` })])

for (const [kind, settings] of KINDS) {
  const open = async () => { const s = await openStorage(settings()); return s }

  test(`${kind}: insert and get; a second insert of the same id is a duplicate; documents come back as copies`, async (t) => {
    const s = await open(); t.after(() => s.close({ drop: true }))
    const c = s.collection('things')
    const d = await c.insert({ id: 'a1', name: 'first', tags: ['x'], nested: { k: 1 } })
    assert.equal(d.v, 1); assert.equal(d.id, 'a1')
    assert.deepEqual(await c.get('a1'), { id: 'a1', v: 1, name: 'first', tags: ['x'], nested: { k: 1 } })
    await assert.rejects(c.insert({ id: 'a1', name: 'again' }), (e) => e instanceof StorageError && e.code === 'duplicate')
    assert.equal(await c.get('nope'), null)
    const got = await c.get('a1'); got.name = 'changed in memory'
    assert.equal((await c.get('a1')).name, 'first')
  })

  test(`${kind}: update is compare-and-set on the version; a stale version changes nothing`, async (t) => {
    const s = await open(); t.after(() => s.close({ drop: true }))
    const c = s.collection('things')
    await c.insert({ id: 'a', n: 1 })
    const u = await c.update('a', 1, { id: 'a', n: 2 })
    assert.equal(u.v, 2); assert.equal(u.n, 2)
    assert.equal(await c.update('a', 1, { id: 'a', n: 99 }), null)
    assert.equal((await c.get('a')).n, 2)
    assert.equal(await c.update('missing', 1, { id: 'missing' }), null)
    await assert.rejects(c.update('a', 2, { id: 'b', n: 3 }), (e) => e.code === 'invalid')   // the id never changes
  })

  test(`${kind}: find by equality and lists of values, sorted, limited`, async (t) => {
    const s = await open(); t.after(() => s.close({ drop: true }))
    const c = s.collection('reqs')
    for (const [id, state, at] of [['r1', 'filed', 3], ['r2', 'working', 1], ['r3', 'filed', 2], ['r4', 'shipped', 4]]) await c.insert({ id, state, at, project: 'demo' })
    await c.insert({ id: 'x1', state: 'filed', at: 0, project: 'other' })
    assert.deepEqual((await c.find({ where: { project: 'demo', state: 'filed' }, sort: [['at', 1]] })).map((d) => d.id), ['r3', 'r1'])
    assert.deepEqual((await c.find({ where: { project: 'demo', state: { in: ['filed', 'working'] } }, sort: [['at', -1]], limit: 2 })).map((d) => d.id), ['r1', 'r3'])
    assert.equal((await c.find({})).length, 5)
    assert.deepEqual(await c.find({ where: { state: 'gone' } }), [])
    await assert.rejects(c.find({ where: { 'nested.k': 1 } }), (e) => e.code === 'invalid')
  })

  test(`${kind}: remove on the version`, async (t) => {
    const s = await open(); t.after(() => s.close({ drop: true }))
    const c = s.collection('things')
    await c.insert({ id: 'a' })
    assert.equal(await c.remove('a', 2), false)
    assert.equal(await c.remove('a', 1), true)
    assert.equal(await c.get('a'), null)
  })

  test(`${kind} (DECISIONS 82): find by a range — gt, gte, lt, lte on numbers and on ISO times; a bad range refused`, async (t) => {
    const s = await open(); t.after(() => s.close({ drop: true }))
    const c = s.collection('events')
    for (let n = 1; n <= 6; n++) await c.insert({ id: `ev_${n}`, n, at: `2026-12-1${n}T00:00:00.000Z`, type: n % 2 ? 'odd' : 'even' })
    const ids = async (q) => (await c.find({ sort: [['n', 1]], ...q })).map((d) => d.n)
    assert.deepEqual(await ids({ where: { n: { gt: 4 } } }), [5, 6])
    assert.deepEqual(await ids({ where: { n: { gte: 4 } } }), [4, 5, 6])
    assert.deepEqual(await ids({ where: { n: { lt: 3 } } }), [1, 2])
    assert.deepEqual(await ids({ where: { n: { gt: 1, lte: 3 } } }), [2, 3])
    assert.deepEqual(await ids({ where: { at: { gte: '2026-12-15T00:00:00.000Z' } } }), [5, 6])
    assert.deepEqual(await ids({ where: { n: { gt: 1 }, type: 'odd' }, limit: 1 }), [3])
    assert.deepEqual(await ids({ where: { n: { gt: '2' } } }), []) // a string never ranges over numbers
    assert.deepEqual(await ids({ where: { missing: { lt: 5 } } }), []) // a missing field is in no range
    for (const bad of [{ gt: 1, in: [1] }, { gt: null }, { gt: [1] }, { above: 1 }, {}]) await assert.rejects(c.find({ where: { n: bad } }), (e) => e.code === 'invalid', JSON.stringify(bad))
  })

  test(`${kind} (event review 1): removeMany takes every match in one go, answers how many; an empty where is refused`, async (t) => {
    const s = await open(); t.after(() => s.close({ drop: true }))
    for (const opts of [{}, { appendOnly: true }]) {
      const c = s.collection(opts.appendOnly ? 'log_things' : 'things', opts)
      for (let n = 1; n <= 30; n++) await c.insert({ id: `x_${n}`, n, kind: n % 3 ? 'keep' : 'old' })
      assert.equal(await c.removeMany({ n: { lte: 10 } }), 10)
      assert.equal(await c.removeMany({ kind: 'old' }), 7) // 12, 15 … 30
      assert.equal(await c.removeMany({ n: { gt: 1000 } }), 0)
      assert.deepEqual((await c.find({ sort: [['n', 1]] })).map((d) => d.n), [11, 13, 14, 16, 17, 19, 20, 22, 23, 25, 26, 28, 29])
      await assert.rejects(c.removeMany({}), (e) => e.code === 'invalid')
      await assert.rejects(c.removeMany({ n: { above: 1 } }), (e) => e.code === 'invalid')
      // an append-only collection keeps the rest of the contract
      const u = await c.update('x_11', 1, { id: 'x_11', n: 11, kind: 'changed' })
      assert.equal(u.v, 2); assert.equal(await c.update('x_11', 1, { id: 'x_11', n: 11 }), null)
      assert.equal(await c.remove('x_13', 1), true)
      await assert.rejects(c.insert({ id: 'x_14', n: 0 }), (e) => e.code === 'duplicate')
      assert.equal((await c.get('x_11')).kind, 'changed')
    }
  })

  test(`${kind}: counters count up once each, even when asked at once`, async (t) => {
    const s = await open(); t.after(() => s.close({ drop: true }))
    const got = await Promise.all(Array.from({ length: 20 }, () => s.next('requests:demo')))
    assert.deepEqual(got.sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1))
    assert.equal(await s.next('requests:other'), 1)
  })

  test(`${kind}: mutate retries a lost race; twenty changes at once all land`, async (t) => {
    const s = await open(); t.after(() => s.close({ drop: true }))
    const c = s.collection('counts')
    await c.insert({ id: 'k', n: 0, seen: [] })
    await Promise.all(Array.from({ length: 20 }, (_, i) => mutate(c, 'k', (d) => ({ ...d, n: d.n + 1, seen: [...d.seen, i] }))))
    const d = await c.get('k')
    assert.equal(d.n, 20); assert.equal(d.seen.length, 20)
    assert.equal(await mutate(c, 'none', (d) => d), null)
    await assert.rejects(mutate(c, 'k', () => { throw new StorageError('invalid', 'no') }), (e) => e.code === 'invalid')
    assert.equal((await c.get('k')).n, 20)                                      // a change that threw wrote nothing
  })

  test(`${kind}: names and documents are checked`, async (t) => {
    const s = await open(); t.after(() => s.close({ drop: true }))
    assert.throws(() => s.collection('bad name!'), (e) => e.code === 'invalid')
    const c = s.collection('things')
    await assert.rejects(c.insert({ name: 'no id' }), (e) => e.code === 'invalid')
    await assert.rejects(c.insert({ id: 'a', v: 5 }), (e) => e.code === 'invalid')
    await assert.rejects(c.insert({ id: 'a', $bad: 1 }), (e) => e.code === 'invalid')
    await assert.rejects(c.insert({ id: 'a', when: new Date() }), (e) => e.code === 'invalid')   // plain JSON only, the same in every database
  })
}

test('files: private files, written whole; a broken file is said, never read as empty; one hub at a time', async () => {
  const dir = join(TOP, `f${n++}`)
  const s = await openStorage({ kind: 'files', dir })
  await s.collection('things').insert({ id: 'a' })
  assert.equal(statSync(join(dir, 'things.json')).mode & 0o077, 0)
  await assert.rejects(openStorage({ kind: 'files', dir }), (e) => e.code === 'locked')
  await s.close()
  writeFileSync(join(dir, 'things.json'), '{"broken')
  const t = await openStorage({ kind: 'files', dir })
  await assert.rejects(t.collection('things').get('a'), (e) => e.code === 'broken')
  await t.close()
})

test('settings: an unknown kind, or mongo without its address, is refused with the reason', async () => {
  await assert.rejects(openStorage({ kind: 'oracle' }), /kind: memory, files or mongo/)
  await assert.rejects(openStorage({ kind: 'mongo' }), /needs its address/)
  await assert.rejects(openStorage({ kind: 'files' }), /needs a folder/)
})

for (const [kind, settings] of KINDS) {
  test(`${kind} (review 2): null matches a missing field; mixed types sort as MongoDB does; NUL keys and odd counter names refused`, async (t) => {
    const s = await openStorage(settings()); t.after(() => s.close({ drop: true }))
    const c = s.collection('mixed')
    await c.insert({ id: 'has_null', f: null, k: null }); await c.insert({ id: 'missing_f', k: 1 })
    assert.deepEqual((await c.find({ where: { f: null }, sort: [['id', 1]] })).map((d) => d.id), ['has_null', 'missing_f'])
    for (const [id, k] of [['s', 'b'], ['t', 'c'], ['n', 1], ['n2', 2], ['b', true]]) await c.insert({ id: `x_${id}`, k })
    assert.deepEqual((await c.find({ where: { id: { in: ['x_s', 'x_t', 'x_n', 'x_n2', 'x_b'] } }, sort: [['k', 1]] })).map((d) => d.id), ['x_n', 'x_n2', 'x_s', 'x_t', 'x_b'])
    await assert.rejects(c.insert({ id: 'z', ['a\u0000b']: 1 }), (e) => e.code === 'invalid')
    await assert.rejects(s.next('answers:a/b'), (e) => e.code === 'invalid')
  })
}

test('files (review 3): writes at once while the disk refuses them leave nothing behind', async () => {
  if (process.getuid?.() === 0) return
  const { chmodSync } = await import('node:fs')
  const dir = join(TOP, `f${n++}`)
  const s = await openStorage({ kind: 'files', dir }); const c = s.collection('things')
  await c.insert({ id: 'seed' })
  chmodSync(dir, 0o500)
  try { await Promise.allSettled([c.insert({ id: 'A' }), c.insert({ id: 'B' })]) } finally { chmodSync(dir, 0o700) }
  await c.insert({ id: 'C' })
  assert.deepEqual((await c.find({ sort: [['id', 1]] })).map((d) => d.id), ['C', 'seed'])
  await s.close()
})

test('review 4: a storage that cannot even open says so as a StorageError', async () => {
  const file = join(TOP, `plainfile${n++}`); writeFileSync(file, 'x')
  await assert.rejects(openStorage({ kind: 'files', dir: join(file, 'store') }), (e) => e instanceof StorageError && e.code === 'broken')
  await assert.rejects(openStorage({ kind: 'mongo', uri: 'not-a-mongo-address' }), (e) => e instanceof StorageError && e.code === 'down')
})

test('files (event review 1): an append-only collection is a JSON-lines file, added to one line at a time, never rewritten for an insert', async () => {
  const dir = join(TOP, `log${n++}`)
  const s = await openStorage({ kind: 'files', dir })
  const c = s.collection('events', { appendOnly: true })
  for (let i = 1; i <= 3; i++) await c.insert({ id: `ev_${i}`, n: i })
  const file = join(dir, 'events.jsonl')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const ino = statSync(file).ino
  await c.insert({ id: 'ev_4', n: 4 })
  assert.equal(statSync(file).ino, ino) // appended to, not written over
  assert.deepEqual(readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l).n), [1, 2, 3, 4])
  assert.equal(await c.removeMany({ n: { lte: 2 } }), 2)
  assert.deepEqual(readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l).n), [3, 4])
  await s.close()
  // a last line cut short (killed mid-write: never answered) is let go, and the next one starts on its own line
  writeFileSync(file, readFileSync(file, 'utf8') + '{"id":"ev_5","n')
  const s2 = await openStorage({ kind: 'files', dir })
  const c2 = s2.collection('events', { appendOnly: true })
  assert.deepEqual((await c2.find({ sort: [['n', 1]] })).map((d) => d.n), [3, 4])
  await c2.insert({ id: 'ev_6', n: 6 })
  assert.deepEqual(readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l).n), [3, 4, 6])
  await s2.close()
  // a broken line in the middle is broken, never read past
  writeFileSync(file, '{"id":"ev_3","n":3,"v":1}\n{"broken\n{"id":"ev_4","n":4,"v":1}\n')
  const s3 = await openStorage({ kind: 'files', dir })
  await assert.rejects(s3.collection('events', { appendOnly: true }).find({}), (e) => e.code === 'broken')
  await s3.close({ drop: true })
})

// The files adapter's lock (fileLock.mjs): its takeover tests, from the request store's file before S1f.
// Each process holds what it took until every one has answered (its standard input closed), so two "opened" means two
// holders at once — never one that started late, after the first had let go (a timing the test once assumed, 2026-12-10).
test('fileLock: two processes taking over a dead holder\'s lock at once: one takes it, the other is refused', async () => {
  const { spawn, spawnSync } = await import('node:child_process')
  const dir = mkdtempSync(join(TOP, 'lock-')), lock = join(dir, '.lock')
  const dead = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid
  const url = new URL('../src/fileLock.mjs', import.meta.url).href
  const script = `import { takeLock, releaseLock, lockHolder } from ${JSON.stringify(url)}; let held = false; try { takeLock(${JSON.stringify(lock)}, ${JSON.stringify(dir)}); held = true; console.log(lockHolder(${JSON.stringify(lock)}) === process.pid ? 'opened' : 'opened-but-not-holder') } catch (e) { console.log(e.code) } process.stdin.resume(); process.stdin.on('end', () => { if (held) releaseLock(${JSON.stringify(lock)}); process.exit(0) })`
  for (let round = 0; round < 25; round++) {
    writeFileSync(lock, String(dead))
    const kids = Array.from({ length: 6 }, () => spawn(process.execPath, ['--input-type=module', '-e', script], { stdio: ['pipe', 'pipe', 'inherit'] }))
    // each one's answer (its first line), while all still hold what they took
    const outs = await Promise.all(kids.map((k) => new Promise((res) => { let o = ''; k.stdout.on('data', (d) => { o += d; if (o.includes('\n')) res(o.trim()) }); k.on('close', () => res(o.trim())) })))
    const closed = kids.map((k) => new Promise((res) => (k.exitCode !== null ? res() : k.on('close', res))))
    for (const k of kids) k.stdin.end()
    await Promise.all(closed)
    assert.equal(outs.filter((o) => o === 'opened').length, 1, `round ${round}: ${outs.join(',')}`)
    assert.ok(outs.every((o) => o === 'opened' || o === 'locked'), outs.join(','))
  }
})

test('fileLock: a takeover whose maker died leaves a marker; the next takeover claims the next number and clears them all', async () => {
  const { spawnSync } = await import('node:child_process')
  const { readdirSync } = await import('node:fs')
  const { takeLock, releaseLock } = await import('../src/fileLock.mjs')
  const dir = mkdtempSync(join(TOP, 'lock-')), lock = join(dir, '.lock')
  const dead = spawnSync(process.execPath, ['-e', 'process.exit(0)']).pid
  writeFileSync(lock, String(dead))
  const ino = statSync(lock).ino
  writeFileSync(`${lock}.takeover.${ino}.0`, String(dead))
  takeLock(lock, dir)
  assert.equal(readFileSync(lock, 'utf8'), String(process.pid))
  assert.deepEqual(readdirSync(dir).filter((f) => f.includes('takeover')), [])
  releaseLock(lock)
})

test('files (event review 2): temp files a crash left beside an append-only file are removed when it is first read', async () => {
  const { existsSync, mkdirSync } = await import('node:fs')
  const dir = join(TOP, `log${n++}`)
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'events.jsonl'), '{"id":"ev_1","n":1,"v":1}\n')
  const left = [join(dir, 'events.jsonl.4242.k3j2h1.tmp'), join(dir, 'events.jsonl.17.a.tmp')]
  for (const f of left) writeFileSync(f, 'half a rewrite')
  const other = [join(dir, 'other.jsonl.4242.k3j2h1.tmp'), join(dir, 'events.jsonl.keep')] // not this collection's temp files
  for (const f of other) writeFileSync(f, 'x')
  const s = await openStorage({ kind: 'files', dir })
  assert.deepEqual((await s.collection('events', { appendOnly: true }).find({})).map((d) => d.n), [1])
  for (const f of left) assert.equal(existsSync(f), false, f)
  for (const f of other) assert.equal(existsSync(f), true, f)
  await s.close({ drop: true })
})

// ── event history review 3 (2026-12-13) ──
test('files (event review 3): only a line that cannot be read is unreadable; a failed append is a write error, not a broken file', async (t) => {
  if (process.getuid?.() === 0) return t.skip('root writes through a read-only file')
  const { chmodSync } = await import('node:fs')
  const dir = join(TOP, `log${n++}`)
  const s = await openStorage({ kind: 'files', dir })
  const c = s.collection('events', { appendOnly: true })
  await c.insert({ id: 'ev_1', n: 1 })
  const file = join(dir, 'events.jsonl')
  chmodSync(file, 0o400)
  try {
    await assert.rejects(c.insert({ id: 'ev_2', n: 2 }), (e) => e instanceof StorageError && e.code === 'broken' && !e.unreadable)
  } finally { chmodSync(file, 0o600) }
  await s.close()
  writeFileSync(file, '{"id":"ev_1","n":1,"v":1}\n{"broken\n{"id":"ev_3","n":3,"v":1}\n')
  const s2 = await openStorage({ kind: 'files', dir })
  await assert.rejects(s2.collection('events', { appendOnly: true }).find({}), (e) => e.code === 'broken' && e.unreadable === true && /line 2/.test(e.message))
  await s2.close({ drop: true })
})

test('files (event review 3): a broken file is not read again on every ask — only once it has changed (its mtime)', async () => {
  const { utimesSync } = await import('node:fs')
  const dir = join(TOP, `log${n++}`)
  const { mkdirSync } = await import('node:fs')
  mkdirSync(dir, { recursive: true })
  const file = join(dir, 'events.jsonl')
  writeFileSync(file, '{"id":"ev_1","n":1,"v":1}\n{"broken\n{"id":"ev_3","n":3,"v":1}\n')
  const old = new Date(Math.floor(statSync(file).mtimeMs / 1000) * 1000) // a whole second, so it can be put back exactly
  utimesSync(file, old, old)
  const s = await openStorage({ kind: 'files', dir })
  const c = s.collection('events', { appendOnly: true })
  await assert.rejects(c.find({}), (e) => e.unreadable === true)
  // mended in place, its mtime put back: the remembered failure is given again, the file not read
  writeFileSync(file, '{"id":"ev_1","n":1,"v":1}\n{"id":"ev_3","n":3,"v":1}\n')
  utimesSync(file, old, old)
  await assert.rejects(c.find({}), (e) => e.unreadable === true && /line 2/.test(e.message))
  await assert.rejects(c.insert({ id: 'ev_4', n: 4 }), (e) => e.unreadable === true)
  // its mtime moves on (a person saved it): read again, and whole
  const later = new Date(old.getTime() + 5000)
  utimesSync(file, later, later)
  assert.deepEqual((await c.find({ sort: [['n', 1]] })).map((d) => d.n), [1, 3])
  await s.close({ drop: true })
})
