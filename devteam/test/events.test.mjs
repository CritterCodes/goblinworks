// DECISIONS 82 (2026-12-13): one event history on the hub — append-only, timestamped, typed, bounded, in the hub's
// storage (every storage kind: test/kinds.mjs). Never a token, secret, prompt or transcript in an event; text capped.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { EventLog, cleanData, eventSettingsFromEnv, EVENT_TYPES } from '../src/events.mjs'
import { StorageError } from '../src/storage/index.mjs'
import { storageKinds } from './kinds.mjs'

const DIR = mkdtempSync(join(tmpdir(), 'gw-events-'))
after(() => rmSync(DIR, { recursive: true, force: true }))

const clock = (start = Date.parse('2026-12-13T10:00:00.000Z')) => { let t = start; const now = () => new Date(t); now.add = (ms) => { t += ms }; return now }

for (const [kind, openKind] of storageKinds(DIR)) {
  test(`${kind}: events are kept with a rising id, the time and their type; read back in order`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    const now = clock()
    const log = new EventLog({ storage, now })
    const a = await log.record('request.filed', { project: 'demo', data: { n: 1, by: 'Sam' } })
    now.add(1000)
    const b = await log.record('runner.up', { data: { machine: 'bench', commit: 'abc1234' } })
    assert.deepEqual(a, { id: 1, at: '2026-12-13T10:00:00.000Z', type: 'request.filed', project: 'demo', data: { n: 1, by: 'Sam' } })
    assert.deepEqual(b, { id: 2, at: '2026-12-13T10:00:01.000Z', type: 'runner.up', data: { machine: 'bench', commit: 'abc1234' } })
    const all = await log.read({})
    assert.deepEqual(all.events.map((e) => e.id), [1, 2])
    assert.equal(all.last, 2)
  })

  test(`${kind}: twenty recorded at once get twenty different ids, kept in the order given`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    const log = new EventLog({ storage })
    const got = await Promise.all(Array.from({ length: 20 }, (_, i) => log.record('notice', { data: { speak: `n${i}` } })))
    assert.deepEqual(got.map((e) => e.id), Array.from({ length: 20 }, (_, i) => i + 1))
    assert.deepEqual((await log.read({ limit: 100 })).events.map((e) => e.data.speak), Array.from({ length: 20 }, (_, i) => `n${i}`))
  })

  test(`${kind}: read since an id or a time, by type and project, limited; the newest when no since`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    const now = clock()
    const log = new EventLog({ storage, now })
    const rows = [['request.filed', 'demo'], ['request.claimed', 'demo'], ['runner.up', null], ['request.filed', 'other'], ['pr.merged', 'demo'], ['some.newThing', 'demo']]
    for (const [type, project] of rows) { await log.record(type, { project, data: {} }); now.add(60_000) }
    const ids = (r) => r.events.map((e) => e.id)
    assert.deepEqual(ids(await log.read({ since: '2' })), [3, 4, 5, 6])
    assert.deepEqual(ids(await log.read({ since: '2026-12-13T10:02:00Z' })), [3, 4, 5, 6]) // at or after a time
    assert.deepEqual(ids(await log.read({ type: 'request.filed' })), [1, 4])
    assert.deepEqual(ids(await log.read({ type: 'request.filed,pr.merged' })), [1, 4, 5])
    assert.deepEqual(ids(await log.read({ project: 'demo' })), [1, 2, 5, 6])
    assert.deepEqual(ids(await log.read({ projects: ['other'] })), [4]) // a reader kept to its projects sees no machine-wide event
    const first = await log.read({ since: '0', limit: 2 })
    assert.deepEqual(ids(first), [1, 2]); assert.equal(first.more, true); assert.equal(first.last, 2)
    const newest = await log.read({ limit: 2 })
    assert.deepEqual(ids(newest), [5, 6]) // no since: the latest, oldest first
    const caughtUp = await log.read({ since: '6' })
    assert.deepEqual(caughtUp, { events: [], last: 6, more: false }) // a follower keeps its place
    assert.equal((await log.read({ since: '6' })).events.length, 0)
    for (const bad of [{ since: 'yesterday' }, { since: '-1' }, { limit: '0' }, { limit: 'x' }, { type: 'Bad Type' }, { project: '../x' }]) await assert.rejects(log.read(bad), (e) => e.code === 'invalid', JSON.stringify(bad))
    assert.equal((await log.read({ limit: '5000' })).events.length, 6) // capped, not refused
  })

  test(`${kind}: bounded — the oldest past the size cap, and anything older than the days kept, are let go`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    const now = clock()
    const log = new EventLog({ storage, now, maxEvents: 10, maxDays: 90, pruneEvery: 5 })
    for (let i = 0; i < 25; i++) await log.record('notice', { data: { i } })
    await log.settled() // a prune runs beside the appends (review 1)
    const kept = (await log.read({ since: '0', limit: 1000 })).events.map((e) => e.id)
    assert.ok(kept.length <= 15 && kept.length >= 10, `kept ${kept.length}`)
    assert.equal(kept.at(-1), 25); assert.ok(kept[0] > 10)
    now.add(91 * 24 * 3600_000)
    for (let i = 0; i < 5; i++) await log.record('notice', { data: { late: i } })
    await log.settled()
    const left = (await log.read({ since: '0', limit: 1000 })).events
    assert.deepEqual(left.map((e) => e.data.late), [0, 1, 2, 3, 4]) // the 91-day-old ones gone
  })

  test(`${kind}: a storage that is down: record says it in the log and gives null, never throws`, async (t) => {
    const said = []
    const log = new EventLog({ storage: () => Promise.reject(new StorageError('down', 'The database cannot be reached.')), log: (m) => said.push(m) })
    assert.equal(await log.record('runner.up', { data: { machine: 'bench' } }), null)
    assert.match(said.join('\n'), /not kept/)
    await assert.rejects(log.read({}), (e) => e.code === 'down')
  })
}

test('types: the starting set; an unknown well-formed type passes through; a malformed one is refused', async () => {
  for (const t of ['session.start', 'session.end', 'request.filed', 'request.claimed', 'request.ready', 'request.shipping', 'request.shipped', 'request.stopped', 'request.handedBack',
    'pr.opened', 'pr.held', 'pr.unheld', 'pr.merged', 'pr.closed', 'runner.up', 'runner.down', 'runner.updated', 'runner.rolledBack', 'runner.watchdog', 'notice', 'memory.alert']) assert.ok(EVENT_TYPES.includes(t), t)
  const storage = await (await import('../src/storage/index.mjs')).openStorage({ kind: 'memory' })
  const said = []
  const log = new EventLog({ storage, log: (m) => said.push(m) })
  assert.equal((await log.record('village.lightsOn', { data: { x: 1 } })).type, 'village.lightsOn')
  for (const bad of ['', 'Has Space', 'x'.repeat(80), '.dot', 'a..b', 42]) assert.equal(await log.record(bad, {}), null, String(bad))
  assert.equal((await log.read({})).events.length, 1)
})

test('never a token, secret, prompt or transcript; text capped; plain JSON only', () => {
  const out = cleanData({
    n: 3, machine: 'bench', costUsd: 1.25, tokens: { input: 10, output: 20 },
    token: 'gw_0123456789ab_' + 'a'.repeat(32), sessionToken: 'gws_abc', apiKey: 'k', password: 'p', clientSecret: 's', prompt: 'build it', transcript: 'all of it', authorization: 'Bearer x', cookie: 'c',
    words: `ran with Bearer abcdefghijklmnop and gw_0123456789ab_${'b'.repeat(32)} and gws_${'c'.repeat(40)} and sk-ant-${'d'.repeat(30)} and ghp_${'e'.repeat(36)} and mongodb://user:pass@host/db and token=xyz123`,
    long: 'x'.repeat(5000), deep: { a: { b: { c: { d: { e: 1 } } } } }, list: Array.from({ length: 200 }, (_, i) => i), fn: () => 1, nan: NaN, when: new Date(0),
  })
  assert.equal(out.n, 3); assert.equal(out.machine, 'bench'); assert.equal(out.costUsd, 1.25); assert.deepEqual(out.tokens, { input: 10, output: 20 })
  for (const k of ['token', 'sessionToken', 'apiKey', 'password', 'clientSecret', 'prompt', 'transcript', 'authorization', 'cookie', 'fn', 'nan', 'when']) assert.equal(k in out, false, k)
  const s = JSON.stringify(out)
  for (const leak of ['abcdefghijklmnop', 'b'.repeat(32), 'c'.repeat(40), 'd'.repeat(30), 'e'.repeat(36), 'user:pass', 'xyz123']) assert.equal(s.includes(leak), false, leak)
  assert.ok(out.long.length <= 500)
  assert.ok(out.list.length <= 50)
  assert.ok(s.length <= 4096)
  assert.deepEqual(cleanData('not an object'), {})
  assert.deepEqual(cleanData(null), {})
})

test('settings: GOBLIN_EVENTS_DAYS and GOBLIN_EVENTS_MAX, else 90 days and 20000; a bad one throws', () => {
  assert.deepEqual(eventSettingsFromEnv({}), { maxDays: 90, maxEvents: 20000 })
  assert.deepEqual(eventSettingsFromEnv({ GOBLIN_EVENTS_DAYS: '30', GOBLIN_EVENTS_MAX: '5000' }), { maxDays: 30, maxEvents: 5000 })
  assert.throws(() => eventSettingsFromEnv({ GOBLIN_EVENTS_DAYS: '0' }))
  assert.throws(() => eventSettingsFromEnv({ GOBLIN_EVENTS_MAX: 'lots' }))
})

// ── event history review 1 (2026-12-13) ──
const DAYS = 24 * 3600_000
const within = (p, ms) => Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error(`not within ${ms} ms`)), ms))])

test('review 1: on the files storage events go to their own JSON-lines file; a prune of 20 000 never holds the event loop more than ~50 ms', async (t) => {
  const dir = join(DIR, 'timing')
  const { openStorage } = await import('../src/storage/index.mjs')
  const { mkdirSync, writeFileSync, existsSync } = await import('node:fs')
  mkdirSync(dir, { recursive: true })
  const at = Date.parse('2026-12-13T10:00:00.000Z')
  const lines = Array.from({ length: 20_000 }, (_, i) => JSON.stringify({ id: `ev_${i + 1}`, n: i + 1, at: new Date(at + i * 1000).toISOString(), type: 'notice', project: 'demo', data: { machine: 'bench', speak: `event ${i + 1} with some words to make it the size of a real one` }, v: 1 }))
  writeFileSync(join(dir, 'events.jsonl'), lines.join('\n') + '\n')
  writeFileSync(join(dir, 'counters.json'), JSON.stringify({ docs: [{ id: 'events', n: 20_000, v: 20_000 }] }))
  const storage = await openStorage({ kind: 'files', dir }); t.after(() => storage.close({ drop: true }))
  const log = new EventLog({ storage, now: () => new Date(at + 20_001 * 1000), maxEvents: 100, pruneEvery: 50 })
  assert.equal((await log.read({ limit: 1 })).last, 20_000) // loaded once, before the clock starts
  let worst = 0, last = performance.now(), running = true
  const tick = () => { const now = performance.now(); worst = Math.max(worst, now - last); last = now; if (running) setImmediate(tick) }
  setImmediate(tick)
  const kept = await log.record('notice', { data: { speak: 'during the prune' } }) // 20 001: not a prune's turn
  assert.equal(kept.id, 20_001)
  await log.prune()
  running = false
  assert.ok(worst < 50, `the event loop was held ${worst.toFixed(1)} ms`)
  const left = await log.read({ since: '0', limit: 1000 })
  assert.equal(left.events.length, 100); assert.equal(left.events[0].id, 19_902)
  assert.equal(existsSync(join(dir, 'events.json')), false) // never the whole-file JSON
})

test('review 1: a prune runs beside the appends, never inside one — a stuck prune holds up no event', async () => {
  const { openStorage } = await import('../src/storage/index.mjs')
  const inner = await openStorage({ kind: 'memory' })
  let pruneAsked = 0
  const storage = { ...inner, next: inner.next, collection: (name, o) => { const c = inner.collection(name, o); return { ...c, removeMany: () => { pruneAsked++; return new Promise(() => {}) } } } }
  const log = new EventLog({ storage, maxEvents: 2, pruneEvery: 3 })
  for (let i = 0; i < 10; i++) assert.ok(await within(log.record('notice', { data: { i } }), 1000), `event ${i}`)
  assert.ok(pruneAsked >= 1) // it was asked for, and is still going
})

test('review 1: the age prune counts from the newest event, so a clock that jumps ahead lets nothing go', async () => {
  const storage = await (await import('../src/storage/index.mjs')).openStorage({ kind: 'memory' })
  const now = clock()
  const log = new EventLog({ storage, now, maxEvents: 1000, maxDays: 90 })
  for (let i = 0; i < 10; i++) { await log.record('notice', { data: { i } }); now.add(DAYS) }
  now.add(365 * DAYS) // the clock jumps a year
  await log.prune()
  assert.equal((await log.read({ since: '0' })).events.length, 10)
  // ninety days after the newest event, the older ones go by age
  now.add(-365 * DAYS + 85 * DAYS)
  await log.record('notice', { data: { i: 'later' } })
  await log.prune()
  assert.deepEqual((await log.read({ since: '0' })).events.map((e) => e.data.i), [5, 6, 7, 8, 9, 'later'])
})

test('review 1: since as a time is a real ISO time with its zone — 2026-02-30, 25 o\'clock and zone-less times refused', async () => {
  const storage = await (await import('../src/storage/index.mjs')).openStorage({ kind: 'memory' })
  const log = new EventLog({ storage, now: clock() })
  await log.record('notice', { data: {} })
  for (const ok of ['2026-12-13T10:00:00Z', '2026-12-13T10:00Z', '2026-12-13T09:59:59.5Z', '2026-12-13T12:00:00+02:00', '2026-12-13T05:00:00-05:00']) assert.equal((await log.read({ since: ok })).events.length, 1, ok)
  for (const bad of ['2026-02-30T10:00:00Z', '2026-12-13T25:00:00Z', '2026-12-13T10:60:00Z', '2026-12-13T10:00:00', '2026-12-13', '2026-12-13T10:00:00+25:00', '2026-13-01T00:00:00Z']) await assert.rejects(log.read({ since: bad }), (e) => e.code === 'invalid', bad)
})

test('review 1: cleanData drops pw, pwd, auth, credentials; hides AWS keys and JWTs; says a __proto__ key', async () => {
  const jwt = 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiIxMjM0NTY3ODkwIn0.dozjgNryP4J3jVmNHl0w5N_XgL0n3I9PlFUP0THsR8U'
  const said = []
  const out = cleanData(JSON.parse(`{"n":1,"pw":"a","pwd":"b","auth":"c","Authorization":"d","credentials":"e","credentialId":"f","author":"Sam","__proto__":{"polluted":true},"words":"key AKIAIOSFODNN7EXAMPLE and ${jwt} and pwd=hunter2 auth: s3cret"}`), { said: (m) => said.push(m) })
  for (const k of ['pw', 'pwd', 'auth', 'Authorization', 'credentials', 'credentialId']) assert.equal(k in out, false, k)
  assert.equal(out.author, 'Sam'); assert.equal(out.n, 1)
  assert.equal(Object.getPrototypeOf(out), Object.prototype); assert.equal(out.polluted, undefined); assert.equal({}.polluted, undefined)
  for (const leak of ['AKIAIOSFODNN7EXAMPLE', jwt.split('.')[1], 'hunter2', 's3cret']) assert.equal(out.words.includes(leak), false, leak)
  assert.match(said.join('\n'), /__proto__/)
  // and the hub's log says it when an event carries one
  const storage = await (await import('../src/storage/index.mjs')).openStorage({ kind: 'memory' })
  const logged = []
  const log = new EventLog({ storage, log: (m) => logged.push(m) })
  await log.record('pr.merged', { project: 'demo', data: JSON.parse('{"number":3,"__proto__":{"x":1}}') })
  assert.match(logged.join('\n'), /__proto__/)
})

test('review 1: a storage that never answers: the events waiting are capped, and the rest said and let go', async () => {
  const said = []
  const log = new EventLog({ storage: () => new Promise(() => {}), log: (m) => said.push(m), maxWaiting: 10 })
  for (let i = 0; i < 10; i++) log.record('notice', { data: { i } })
  assert.equal(await within(log.record('notice', { data: { i: 11 } }), 500), null)
  assert.match(said.join('\n'), /waiting/)
})

// ── event history review 2 (2026-12-13) ──
test('review 2: GOBLIN_EVENTS_MAX on the files storage goes up to 50 000; past that it needs MongoDB', () => {
  assert.deepEqual(eventSettingsFromEnv({ GOBLIN_EVENTS_MAX: '50000' }), { maxDays: 90, maxEvents: 50000 })
  assert.throws(() => eventSettingsFromEnv({ GOBLIN_EVENTS_MAX: '50001' }), /MongoDB/)
  assert.throws(() => eventSettingsFromEnv({ GOBLIN_STORE: 'files', GOBLIN_EVENTS_MAX: '200000' }), /MongoDB/)
  assert.deepEqual(eventSettingsFromEnv({ GOBLIN_MONGO_URI: 'mongodb://db.invalid/x', GOBLIN_EVENTS_MAX: '200000' }).maxEvents, 200000)
  assert.deepEqual(eventSettingsFromEnv({ GOBLIN_STORE: 'mongo', GOBLIN_EVENTS_MAX: '10000000' }).maxEvents, 10_000_000)
  assert.throws(() => eventSettingsFromEnv({ GOBLIN_STORE: 'mongo', GOBLIN_EVENTS_MAX: '10000001' }))
})

test('review 2: a storage that stalls: the events let go are said once for the stall, with how many', async () => {
  const said = []
  let free
  const gate = new Promise((r) => { free = r })
  const storage = await (await import('../src/storage/index.mjs')).openStorage({ kind: 'memory' })
  const log = new EventLog({ storage: () => gate.then(() => storage), log: (m) => said.push(m), maxWaiting: 5 })
  for (let i = 0; i < 25; i++) log.record('notice', { data: { i } })
  assert.equal(said.length, 1, said.join('\n')) // one line when it starts letting go, not twenty
  assert.match(said[0], /let go/)
  free()
  await log.settled()
  await new Promise((r) => setImmediate(r))
  assert.equal(said.length, 2, said.join('\n'))
  assert.match(said[1], /\b20\b/) // and once more when it is over, with the count
  // a second stall is said again
  said.length = 0
  const stuck = new EventLog({ storage: () => new Promise(() => {}), log: (m) => said.push(m), maxWaiting: 2 })
  for (let i = 0; i < 10; i++) stuck.record('notice', { data: { i } })
  assert.equal(said.length, 1)
})

test('review 2: a broken events file is told to the owner, once, with where to look; the hub log keeps saying each event', async (t) => {
  const { openStorage } = await import('../src/storage/index.mjs')
  const { writeFileSync, mkdirSync } = await import('node:fs')
  const dir = join(DIR, 'broken-told')
  mkdirSync(dir, { recursive: true })
  writeFileSync(join(dir, 'events.jsonl'), '{"id":"ev_1","n":1,"v":1}\n{"broken\n{"id":"ev_3","n":3,"v":1}\n')
  const storage = await openStorage({ kind: 'files', dir }); t.after(() => storage.close({ drop: true }))
  const told = [], said = []
  const log = new EventLog({ storage, log: (m) => said.push(m), tell: (n) => told.push(n) })
  assert.equal(await log.record('notice', { data: {} }), null)
  assert.equal(await log.record('notice', { data: {} }), null)
  await assert.rejects(log.read({}), (e) => e.code === 'broken')
  assert.equal(told.length, 1, JSON.stringify(told))
  assert.match(told[0].speak, /event history/i)
  assert.match(told[0].text, /events\.jsonl line 2/)
  assert.match(told[0].text, /devteam\/README\.md/)
  assert.equal(said.filter((m) => /not kept/.test(m)).length, 2)
})

// ── event history review 3 (2026-12-13) ──
// a storage whose events collection fails, or holds each insert until let through, as the test says
const rigged = async ({ insert }) => {
  const { openStorage } = await import('../src/storage/index.mjs')
  const real = await openStorage({ kind: 'memory' })
  return {
    next: (name) => real.next(name),
    collection: (name, o) => {
      const c = real.collection(name, o)
      return { get: (...a) => c.get(...a), find: (...a) => c.find(...a), update: (...a) => c.update(...a), remove: (...a) => c.remove(...a), removeMany: (...a) => c.removeMany(...a), insert: async (d) => { await insert(d); return c.insert(d) } }
    },
  }
}

test('review 3: a failed append is said and counted, never told as a broken history; a broken file later is still told', async () => {
  let fails = 'write'
  const storage = await rigged({
    insert: async () => {
      if (fails === 'write') throw Object.assign(new StorageError('broken', '/store/events.jsonl could not be added to (ENOSPC); nothing was kept.'), { file: '/store/events.jsonl' })
      if (fails === 'line') throw Object.assign(new StorageError('broken', '/store/events.jsonl line 7 cannot be read whole; look at it.'), { file: '/store/events.jsonl', unreadable: true })
    },
  })
  const told = [], said = []
  const log = new EventLog({ storage, log: (m) => said.push(m), tell: (x) => told.push(x) })
  assert.equal(await log.record('notice', { data: {} }), null)
  assert.equal(await log.record('notice', { data: {} }), null)
  assert.deepEqual(told, [])
  assert.equal(log.lost, 2) // counted like a drop
  assert.equal(said.filter((m) => /not kept.*ENOSPC/.test(m)).length, 2, said.join('\n'))
  fails = null
  assert.equal((await log.record('notice', { data: {} })).type, 'notice')
  fails = 'line'
  assert.equal(await log.record('notice', { data: {} }), null)
  assert.equal(await log.record('notice', { data: {} }), null)
  assert.equal(told.length, 1, JSON.stringify(told))
  assert.match(told[0].text, /line 7/)
})

test('review 3: a slow storage (not a stopped one) is said once for the stall, not once per event let through', async () => {
  const gates = []
  const storage = await rigged({ insert: () => new Promise((r) => gates.push(r)) })
  const said = []
  const log = new EventLog({ storage, log: (m) => said.push(m), maxWaiting: 10 })
  const turn = async () => { for (let i = 0; i < 5; i++) await new Promise((r) => setImmediate(r)) }
  for (let i = 0; i < 10; i++) log.record('notice', { data: { i } })
  await turn()
  // the storage keeps one event ahead of the cap: one let through, two more asked (one waits, one is let go), over and over
  for (let round = 0; round < 20; round++) {
    gates.shift()()
    await turn()
    log.record('notice', {}); log.record('notice', {})
    await turn()
  }
  assert.equal(said.length, 1, said.join('\n'))
  // it catches up: said once more, with the count, when the waiting is down to about half
  while (gates.length) { gates.shift()(); await turn() }
  await log.settled()
  assert.equal(said.length, 2, said.join('\n'))
  assert.match(said[1], /answering again: 2\d events/)
})
