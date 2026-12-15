// Job 2b: the request store — on the hub's storage since S1f (DECISIONS 47–48). Every test runs on each storage kind
// (test/kinds.mjs): memory and files always, MongoDB only when a test database is named.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, rmSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawn } from 'node:child_process'
import { RequestStore, RequestError, MAX_WORDS, MAX_UPDATES, importRequests } from '../src/store.mjs'
import { openStorage, StorageError } from '../src/storage/index.mjs'
import { storageKinds } from './kinds.mjs'

const TOP = mkdtempSync(join(tmpdir(), 'gw-store-'))
after(() => rmSync(TOP, { recursive: true, force: true }))
const clock = (start = Date.UTC(2026, 11, 10, 12)) => { const c = { t: start, now: () => new Date(c.t), hours(h) { c.t += h * 3_600_000 } }; return c }
const code = (p, c) => assert.rejects(p, (e) => e instanceof RequestError && e.code === c, `expected ${c}`)

for (const [kind, openKind] of storageKinds(TOP)) {
  // a store on a fresh storage, closed after the test
  const open = async (t, o = {}) => {
    const storage = o.storage ?? await openKind()
    if (!o.storage) t.after(() => storage.close({ drop: true }))
    const c = o.clock ?? clock()
    return { s: new RequestStore({ storage, project: o.project ?? 'demo', now: c.now }), storage, c }
  }

  test(`${kind}: DECISIONS 99: a request may name its kind and its model; a bad one is refused, none stays a build`, async (t) => {
    const { s } = await open(t)
    const plain = await s.file({ words: 'Bigger buttons', byName: 'The owner' })
    assert.equal(plain.kind, undefined); assert.equal(plain.model, undefined) // none named: the runner's default (a build)
    const check = await s.file({ words: 'Check the sign-in', byName: 'The owner', kind: 'check' })
    assert.equal(check.kind, 'check'); assert.equal((await s.get(check.n)).kind, 'check')
    const fable = await s.file({ words: 'Fix the typo', byName: 'The owner', kind: 'text', model: 'claude-fable-5-2' })
    assert.equal(fable.kind, 'text'); assert.equal(fable.model, 'claude-fable-5-2')
    assert.equal((await s.file({ words: 'x', byName: 'y', kind: null, model: null })).kind, undefined)
    for (const bad of [{ kind: 'records' }, { kind: 'Build' }, { kind: 3 }, { kind: '' }, { model: 'a b' }, { model: '' }, { model: 7 }, { model: 'x'.repeat(201) }])
      await code(s.file({ words: 'x', byName: 'y', ...bad }), 'invalid')
    assert.equal((await s.list()).length, 4) // nothing refused was filed
  })

  test(`${kind}: a request is filed numbered, seen by a second store on the same storage, and listed newest first`, async (t) => {
    const { s, storage } = await open(t)
    const a = await s.file({ words: '  Bigger buttons  ', byName: 'The owner', via: 'voice' })
    const b = await s.file({ words: 'Dark mode', byName: 'The owner' })
    assert.equal(a.n, 1); assert.equal(b.n, 2); assert.equal(a.words, 'Bigger buttons'); assert.equal(a.state, 'filed')
    assert.match(a.id, /^req_[0-9a-f]{12}$/)
    assert.equal(a.v, undefined); assert.equal(a.project, undefined) // the storage's own fields are not the caller's
    const again = new RequestStore({ storage, project: 'demo' })
    assert.deepEqual((await again.list()).map((r) => r.n), [2, 1])
    assert.equal((await again.get(1)).id, a.id)
    assert.equal((await again.get(a.id)).n, 1)
    assert.equal((await again.file({ words: 'x', byName: 'y' })).n, 3)
  })

  test(`${kind}: projects are kept apart: their own numbers, another's request is not there`, async (t) => {
    const { s, storage } = await open(t)
    const other = new RequestStore({ storage, project: 'other' })
    const a = await s.file({ words: 'x', byName: 'a' })
    assert.equal((await other.file({ words: 'y', byName: 'b' })).n, 1)
    await code(other.get(a.id), 'missing')
    await code(other.claim(a.id, { machine: 'box' }), 'missing')
    assert.deepEqual((await other.list()).map((r) => r.words), ['y'])
    assert.deepEqual((await s.queue()).map((r) => r.words), ['x'])
  })

  test(`${kind}: what it is given is checked: words required and cut, bad values refused`, async (t) => {
    const { s } = await open(t)
    await code(s.file({ words: '   ', byName: 'a' }), 'invalid')
    await code(s.file({ words: 42, byName: 'a' }), 'invalid')
    await code(s.file({ words: 'x' }), 'invalid')
    assert.equal((await s.file({ words: 'w'.repeat(MAX_WORDS + 50), byName: 'a' })).words.length, MAX_WORDS)
    await code(s.get(99), 'missing')
    await code(s.get('req_nope'), 'missing')
  })

  test(`${kind}: a claim is only from filed: of two claims one wins and the other is a conflict`, async (t) => {
    const { s } = await open(t)
    const r = await s.file({ words: 'x', byName: 'a' })
    const won = await s.claim(r.id, { machine: 'box-a' })
    assert.equal(won.state, 'working')
    assert.match(won.updates.at(-1).words, /^Picked up by the runner on box-a;/)
    await code(s.claim(r.id, { machine: 'box-b' }), 'conflict')
    await code(s.claim(r.id, { machine: 'bad host; rm -rf' }), 'invalid')
  })

  test(`${kind}: two stores (two hubs) on one storage claiming the same request at once: one claimed, one conflict`, async (t) => {
    const { s, storage } = await open(t)
    const hubB = new RequestStore({ storage, project: 'demo' })
    for (let i = 0; i < 10; i++) {
      const r = await s.file({ words: `job ${i}`, byName: 'a' })
      const out = await Promise.allSettled([s.claim(r.id, { machine: 'box-a' }), hubB.claim(r.n, { machine: 'box-b' })])
      assert.deepEqual(out.map((o) => o.status).sort(), ['fulfilled', 'rejected'], `round ${i}`)
      const lost = out.find((o) => o.status === 'rejected').reason
      assert.ok(lost instanceof RequestError && lost.code === 'conflict', String(lost))
      const now = await s.get(r.id)
      assert.equal(now.claims, 1); assert.equal(now.updates.length, 1)
    }
  })

  test(`${kind}: two hubs filing at once never share a number`, async (t) => {
    const { s, storage } = await open(t)
    const hubB = new RequestStore({ storage, project: 'demo' })
    const filed = await Promise.all(Array.from({ length: 20 }, (_, i) => (i % 2 ? s : hubB).file({ words: `job ${i}`, byName: 'a' })))
    assert.deepEqual(filed.map((r) => r.n).sort((a, b) => a - b), Array.from({ length: 20 }, (_, i) => i + 1))
  })

  test(`${kind}: reports move only forward; ready carries a commit; a stop says whom it is for`, async (t) => {
    const { s, c } = await open(t)
    const r = await s.file({ words: 'x', byName: 'a' })
    await code(s.report(r.id, { state: 'ready', words: 'done', commit: 'abc1234' }), 'conflict') // not picked up
    await s.claim(r.id, { machine: 'box' })
    await code(s.report(r.id, { state: 'nonsense', words: 'x' }), 'invalid')
    await code(s.report(r.id, { state: 'ready', words: 'done' }), 'invalid')
    await code(s.report(r.id, { state: 'ready', words: 'done', commit: 'not a sha' }), 'invalid')
    await code(s.report(r.id, { state: 'blocked', words: 'x', stop: { for: 'someone' } }), 'invalid')
    await code(s.report(r.id, { state: 'working', words: ' ' }), 'invalid')
    c.hours(1)
    const b = await s.report(r.id, { state: 'blocked', words: 'Waiting on another job.', stop: { for: 'waiting', onRequest: 7 } })
    assert.deepEqual({ ...b.stop, at: undefined }, { for: 'waiting', why: 'waiting', onRequest: 7, onPull: null, retried: 0, at: undefined })
    const q = await s.report(r.id, { state: 'blocked', words: 'Which tab?' })
    assert.equal(q.stop.for, 'owner')
    const done = await s.report(r.id, { state: 'ready', words: 'Opened pull request #3.', commit: 'ABC1234def' })
    assert.equal(done.commit, 'ABC1234def'); assert.equal(done.state, 'ready')
    await code(s.report(r.id, { state: 'shipping', words: 'x' }), 'conflict') // the owner's word, not a report
    await code(s.report(r.id, { state: 'working', words: 'x', onlyFrom: ['working'] }), 'conflict')
  })

  test(`${kind}: the owner's ship it moves ready to shipping; withdrawing works until it ships`, async (t) => {
    const { s } = await open(t)
    const r = await s.file({ words: 'x', byName: 'a' })
    await code(s.shipIt(r.id, { by: 'The owner' }), 'conflict')
    await s.claim(r.id, { machine: 'box' })
    await s.report(r.id, { state: 'ready', words: 'done', commit: 'abc1234' })
    const sh = await s.shipIt(r.id, { by: 'The owner' })
    assert.equal(sh.state, 'shipping'); assert.equal(sh.shipBy, 'The owner')
    assert.deepEqual((await s.queue()).map((x) => x.n), [1])
    await s.report(r.id, { state: 'shipped', words: 'merged', commit: 'abc1234' })
    await code(s.withdraw(r.id, { by: 'The owner' }), 'conflict')
    const w = await s.file({ words: 'y', byName: 'a' })
    const out = await s.withdraw(w.id, { by: 'The owner', words: 'Not needed.' })
    assert.equal(out.state, 'withdrawn'); assert.match(out.updates.at(-1).words, /Withdrawn by The owner\. Not needed\./)
    assert.deepEqual((await s.list()).map((x) => x.n), [1]) // the shipped one; the withdrawn one is off the list
  })

  test(`${kind}: the list keeps the last three shipped only`, async (t) => {
    const { s } = await open(t)
    for (let i = 0; i < 5; i++) {
      const r = await s.file({ words: `x${i}`, byName: 'a' }); await s.claim(r.id, { machine: 'box' })
      await s.report(r.id, { state: 'ready', words: 'done', commit: 'abc1234' }); await s.report(r.id, { state: 'shipped', words: 'merged', commit: 'abc1234' })
    }
    await s.file({ words: 'open', byName: 'a' })
    assert.deepEqual((await s.list()).map((x) => x.n), [6, 5, 4, 3])
  })

  test(`${kind}: the runner's own stops are tidied; a session that ends early twice is set aside; the owner's are left`, async (t) => {
    const { s, c } = await open(t)
    const mk = async (stop, words = 'x') => { const r = await s.file({ words: 'job', byName: 'a' }); await s.claim(r.id, { machine: 'box' }); return s.report(r.id, { state: 'blocked', words, stop }) }
    const ended = await mk({ for: 'runner', why: 'ended' })
    const his = await mk({ for: 'owner' }, 'Which one?')
    const wait = await mk({ for: 'waiting', onRequest: 99 })
    const plan = await s.tidy({ merged: { requests: [99], pulls: [] } })
    assert.deepEqual(plan.map((a) => [a.n, a.do]), [[ended.n, 'refile'], [wait.n, 'refile']])
    assert.equal((await s.get(ended.n)).state, 'filed')
    assert.equal((await s.get(his.n)).state, 'blocked')
    // claimed again and ended early again: counted, then set aside
    await s.claim(ended.n, { machine: 'box' })
    assert.equal((await s.report(ended.n, { state: 'blocked', words: 'ended', stop: { for: 'runner', why: 'ended' } })).stop.retried, 1)
    assert.deepEqual((await s.tidy()).map((a) => [a.n, a.do]), [[ended.n, 'setAside']])
    assert.equal((await s.get(ended.n)).state, 'withdrawn')
    c.hours(24 * 8)
    assert.deepEqual(await s.tidy(), []) // the owner's question stays however long
  })

  test(`${kind}: request 41: a request waiting on another is refiled by the hub's own read once that one shipped or was withdrawn — keeping its number, so its place`, async (t) => {
    const { s } = await open(t)
    const mk = async (words) => { const r = await s.file({ words, byName: 'a' }); await s.claim(r.id, { machine: 'box' }); return r }
    const first = await mk('the base'); const other = await mk('dropped')
    const wait = await mk('needs the base'); await s.report(wait.id, { state: 'blocked', words: 'Needs request 1 first.', stop: { for: 'waiting', onRequest: first.n } })
    const wait2 = await mk('needs the dropped one'); await s.report(wait2.id, { state: 'blocked', words: 'Needs request 2.', stop: { for: 'waiting', onRequest: other.n } })
    const later = await s.file({ words: 'filed after', byName: 'a' })
    assert.deepEqual(await s.tidy(), []) // neither has landed
    await s.report(first.id, { state: 'ready', words: 'done', commit: 'abc1234' }); await s.report(first.id, { state: 'shipped', words: 'merged', commit: 'abc1234' })
    await s.withdraw(other.id, { by: 'The owner' })
    const done = await s.tidy()
    assert.deepEqual(done.map((a) => [a.n, a.do]), [[wait.n, 'refile'], [wait2.n, 'refile']])
    assert.match((await s.get(wait.n)).updates.at(-1).words, /Request 1 has merged/)
    assert.match((await s.get(wait2.n)).updates.at(-1).words, /Request 2 was withdrawn/)
    assert.deepEqual((await s.queue()).map((x) => x.n), [wait.n, wait2.n, later.n]) // ahead of what was filed after it
  })

  test(`${kind}: two hubs tidying at once move each request once`, async (t) => {
    const { s, storage } = await open(t)
    const hubB = new RequestStore({ storage, project: 'demo' })
    for (let i = 0; i < 6; i++) { const r = await s.file({ words: 'job', byName: 'a' }); await s.claim(r.id, { machine: 'box' }); await s.report(r.id, { state: 'blocked', words: 'x', stop: { for: 'runner', why: 'ended' } }) }
    const [a, b] = await Promise.all([s.tidy(), hubB.tidy()])
    assert.deepEqual([...a, ...b].map((x) => x.n).sort((x, y) => x - y), [1, 2, 3, 4, 5, 6])
    for (let n = 1; n <= 6; n++) { const r = await s.get(n); assert.equal(r.state, 'filed'); assert.equal(r.updates.filter((u) => u.state === 'filed').length, 1) }
  })

  test(`${kind}: a sweep re-checks its rule inside the compare-and-set: a request another hub moved is skipped`, async (t) => {
    const { s, storage } = await open(t)
    const r = await s.file({ words: 'job', byName: 'a' }); await s.claim(r.id, { machine: 'box' })
    await s.report(r.id, { state: 'blocked', words: 'x', stop: { for: 'runner', why: 'ended' } })
    // the other hub's runner answers between this one's plan and its write: the request is working again
    let once = true
    const spy = {
      next: (x) => storage.next(x),
      collection: (name) => {
        const c = storage.collection(name)
        return name !== 'requests' ? c : { ...c, find: async (q) => {
          const out = await c.find(q)
          if (once && q?.where?.state?.in?.includes?.('blocked')) { once = false; await new RequestStore({ storage, project: 'demo' }).report(r.id, { state: 'working', words: 'back at it' }) }
          return out
        } }
      },
    }
    assert.deepEqual(await new RequestStore({ storage: spy, project: 'demo' }).tidy(), [])
    assert.equal(once, false)
    assert.equal((await s.get(r.id)).state, 'working')
  })

  test(`${kind}: refile moves only a runner's stop or a ready one; the owner's question is never moved`, async (t) => {
    const { s } = await open(t)
    const r = await s.file({ words: 'x', byName: 'a' }); await s.claim(r.id, { machine: 'box' })
    await s.report(r.id, { state: 'blocked', words: 'Which tab?' })
    await code(s.refile(r.id, { words: 'again' }), 'conflict')
    await s.report(r.id, { state: 'blocked', words: 'red check', stop: { for: 'runner', why: 'red', onPull: 4 } })
    assert.equal((await s.refile(r.id, { words: 'Built again fresh.' })).state, 'filed')
    await code(s.refile(r.id, { words: 'again' }), 'conflict')
  })

  test(`${kind}: a request that finished with no pull request is closed — at its session's end, or once it has settled`, async (t) => {
    const { s, c } = await open(t)
    const r = await s.file({ words: 'x', byName: 'a' }); await s.claim(r.id, { machine: 'box' })
    await s.report(r.id, { state: 'ready', words: 'Already built; nothing to change.', commit: 'abc1234' })
    const none = { ids: [], ns: [] }
    assert.deepEqual(await s.closeFinished({ pulled: none }), []) // not settled
    assert.deepEqual(await s.closeFinished({ pulled: none, only: r.id }), [1])
    assert.equal((await s.get(1)).state, 'shipped')
    const r2 = await s.file({ words: 'y', byName: 'a' }); await s.claim(r2.id, { machine: 'box' })
    await s.report(r2.id, { state: 'ready', words: 'done', commit: 'abc1234' })
    c.hours(3)
    assert.deepEqual(await s.closeFinished({ pulled: { ids: [r2.id], ns: [] } }), [])
    assert.deepEqual(await s.closeFinished({ pulled: none }), [2])
  })

  test(`${kind}: a request keeps its last updates only`, async (t) => {
    const { s } = await open(t)
    const r = await s.file({ words: 'x', byName: 'a' }); await s.claim(r.id, { machine: 'box' })
    for (let i = 0; i < MAX_UPDATES + 5; i++) await s.report(r.id, { state: 'working', words: `step ${i}` })
    const u = (await s.get(r.id)).updates
    assert.equal(u.length, MAX_UPDATES); assert.equal(u.at(-1).words, `step ${MAX_UPDATES + 4}`)
  })

  test(`${kind}: a stored request this version cannot read is said to be broken, never read in part`, async (t) => {
    const { s, storage } = await open(t)
    const a = await s.file({ words: 'x', byName: 'a' })
    const c = storage.collection('requests')
    const doc = await c.get(a.id)
    const { v, ...body } = doc
    for (const [i, change] of [(d) => { d.updates = null }, (d) => { d.state = '__proto__' }, (d) => { d.updatedAt = 'yesterday' }, (d) => { d.stop = { for: 'nobody' } }].entries()) {
      const cur = await c.get(a.id)
      const bad = structuredClone(body); change(bad)
      assert.ok(await c.update(a.id, cur.v, bad), `case ${i}`)
      await code(s.get(a.id), 'broken'); await code(s.claim(a.id, { machine: 'box' }), 'broken')
      if (bad.state === 'filed') { await code(s.list(), 'broken'); await code(s.queue(), 'broken') } // a state no version knows is in no list: found by its id or number
      const now = await c.get(a.id)
      assert.deepEqual({ ...now, v: undefined }, { ...bad, v: undefined }) // nothing written over it
      await c.update(a.id, now.v, body)
    }
    assert.equal((await s.get(a.id)).state, 'filed')
  })

  test(`${kind}: once ship it is said a request is not withdrawn; the merge queue may say ready ones shipped`, async (t) => {
    const { s } = await open(t)
    const r = await s.file({ words: 'x', byName: 'a' }); await s.claim(r.id, { machine: 'box' })
    await s.report(r.id, { state: 'ready', words: 'done', commit: 'abc1234' })
    await s.shipIt(r.id, { by: 'o' })
    await code(s.withdraw(r.id, { by: 'o' }), 'conflict')
    const q = await s.file({ words: 'y', byName: 'a' }); await s.claim(q.id, { machine: 'box' })
    await s.report(q.id, { state: 'ready', words: 'done', commit: 'abc1234' })
    assert.equal((await s.report(q.id, { state: 'shipped', words: 'merged', commit: 'abc1234' })).state, 'shipped')
  })

  test(`${kind}: what the API passes is checked: onlyFrom a list of states, refs of the right kind`, async (t) => {
    const { s } = await open(t)
    const r = await s.file({ words: 'x', byName: 'a' }); await s.claim(r.id, { machine: 'box' })
    for (const onlyFrom of [5, 'workingX', 'working', [], ['nope']]) await code(s.report(r.id, { state: 'working', words: 'x', onlyFrom }), 'invalid')
    await code(s.report(r.id, { state: 'working', words: 'x', commit: 123 }), 'invalid')
    await code(s.report(r.id, { state: '__proto__', words: 'x' }), 'invalid')
    await code(s.get({ n: 1 }), 'missing')
    await code(s.get(1.5), 'missing')
    await code(s.claim(r.id), 'invalid')
    assert.equal((await s.report(r.id, { state: 'working', words: 'x', onlyFrom: ['working'] })).state, 'working')
    assert.equal((await s.file({ words: 'z', byName: 'a', via: '' })).via, null)
    assert.equal((await s.file({ words: `${'a'.repeat(MAX_WORDS - 1)}😀`, byName: 'a' })).words.length, MAX_WORDS - 1) // never half a character
  })

  test(`${kind}: a change that throws part-way writes nothing to that request`, async (t) => {
    const c = clock()
    const { s } = await open(t, { clock: c })
    const mk = async () => { const r = await s.file({ words: 'job', byName: 'a' }); await s.claim(r.id, { machine: 'box' }); return s.report(r.id, { state: 'blocked', words: 'x', stop: { for: 'runner', why: 'ended' } }) }
    const a = await mk(); const b = await mk()
    const before = await s.get(b.id)
    let calls = 0
    const real = c.now
    s.now = () => { if (++calls > 2) throw new Error('clock broke'); return real() } // the second request's move fails
    await assert.rejects(s.tidy(), /clock broke/)
    s.now = real
    assert.equal((await s.get(a.id)).state, 'filed') // its own compare-and-set, done before
    assert.deepEqual(await s.get(b.id), before)
    assert.deepEqual((await s.tidy()).map((x) => x.n), [b.n])
  })

  test(`${kind}: a stopped request whose pull request is open moves on to ready — not the owner's question`, async (t) => {
    const { s } = await open(t)
    const r = await s.file({ words: 'x', byName: 'a' }); await s.claim(r.id, { machine: 'box' })
    await s.report(r.id, { state: 'blocked', words: 'Which one?' })
    assert.equal(await s.moveOnWithPull(r.id, { pull: 4, commit: 'abc1234' }), null)
    await s.report(r.id, { state: 'blocked', words: 'ended', stop: { for: 'runner', why: 'ended' } })
    const m = await s.moveOnWithPull(r.id, { pull: 4, commit: 'abc1234' })
    assert.equal(m.state, 'ready'); assert.equal(m.commit, 'abc1234')
    await code(s.moveOnWithPull(r.id, { pull: 0, commit: 'abc1234' }), 'invalid')
  })

  test(`${kind}: review 2 nits: a date without milliseconds is read; an empty why is no why`, async (t) => {
    const { s, storage } = await open(t)
    const r = await s.file({ words: 'x', byName: 'a' })
    const c = storage.collection('requests'); const d = await c.get(r.id)
    const { v, ...body } = d
    await c.update(r.id, v, { ...body, createdAt: '2026-12-10T12:00:00Z' })
    assert.match((await s.withdraw(r.id, { by: 'o', words: '' })).updates.at(-1).words, /^Withdrawn by o\.$/)
  })

  // ---- the one-time import of the old requests file ----
  const oldFile = (requests, next = requests.length + 1) => {
    const dir = mkdtempSync(join(TOP, 'old-'))
    const file = join(dir, 'requests.json')
    writeFileSync(file, JSON.stringify({ version: 1, next, requests }))
    return file
  }
  const oldRequest = (n, state = 'filed', id = `req_${String(n).padStart(12, '0')}`) => ({ id, n, byName: 'a', words: `old ${n}`, via: null, state, updates: [], commit: null, stop: null, shipBy: null, shipAt: null, withdrawnBy: null, createdAt: '2026-12-09T10:00:00.000Z', updatedAt: '2026-12-09T10:00:00.000Z' })

  test(`${kind}: the old requests file is imported once: ids and numbers kept, the counter past them, the file renamed`, async (t) => {
    const { s, storage } = await open(t)
    const file = oldFile([oldRequest(1), oldRequest(2, 'withdrawn'), oldRequest(4)], 6)
    assert.deepEqual(await importRequests({ storage, project: 'demo', file }), { imported: 3 })
    assert.equal(existsSync(file), false); assert.ok(existsSync(`${file}.imported`))
    assert.equal((await s.get(4)).id, 'req_000000000004')
    assert.equal((await s.get('req_000000000001')).words, 'old 1')
    assert.equal((await s.file({ words: 'new', byName: 'a' })).n, 6) // past the file's next
    assert.equal(await importRequests({ storage, project: 'demo', file }), null) // once: the file is gone
    // a stray copy put back copies nothing over requests filed since
    writeFileSync(file, readFileSync(`${file}.imported`))
    assert.deepEqual(await importRequests({ storage, project: 'demo', file }), { imported: 0 })
    assert.equal((await s.get(6)).words, 'new')
    // a storage with a history of its own in the file's numbers: the file is left for a person
    const other = oldFile([oldRequest(1, 'filed', 'req_0000000000ff')])
    const mine = await new RequestStore({ storage, project: 'mine' }).file({ words: 'its own', byName: 'a' })
    assert.equal(mine.n, 1)
    assert.match((await importRequests({ storage, project: 'mine', file: other })).skipped, /other request/)
    assert.ok(existsSync(other))
  })

  test(`${kind}: an import cut off midway runs again without copying twice`, async (t) => {
    const { s, storage } = await open(t)
    const file = oldFile([oldRequest(1), oldRequest(2)])
    await storage.collection('requests').insert({ ...oldRequest(1), project: 'demo' }) // the first one copied, then the hub stopped
    assert.deepEqual(await importRequests({ storage, project: 'demo', file }), { imported: 1 })
    assert.deepEqual((await s.list()).map((r) => r.n), [2, 1])
    assert.equal((await s.file({ words: 'new', byName: 'a' })).n, 3)
  })

  test(`${kind}: an old file that cannot be read whole is broken, and stays; one an older hub holds is locked`, async (t) => {
    const { storage } = await open(t)
    const file = oldFile([oldRequest(1)])
    writeFileSync(file, '{"version":1,"next":')
    await code(importRequests({ storage, project: 'demo', file }), 'broken')
    for (const bad of [{ version: 2 }, { version: 1, next: 1, requests: [oldRequest(1)] }, { version: 1, next: 3, requests: [oldRequest(1), oldRequest(1, 'filed', 'req_00000000000a')] }]) {
      writeFileSync(file, JSON.stringify(bad))
      await code(importRequests({ storage, project: 'demo', file }), 'broken')
    }
    assert.ok(existsSync(file))
    assert.deepEqual(await storage.collection('requests').find({}), [])
    writeFileSync(file, JSON.stringify({ version: 1, next: 2, requests: [oldRequest(1)] }))
    const older = spawn(process.execPath, ['-e', 'setTimeout(() => {}, 20000)'])
    t.after(() => older.kill())
    writeFileSync(`${file}.lock`, String(older.pid))
    await code(importRequests({ storage, project: 'demo', file }), 'locked')
    older.kill(); await new Promise((r) => older.on('exit', r))
    assert.deepEqual(await importRequests({ storage, project: 'demo', file }), { imported: 1 })
    assert.equal(existsSync(`${file}.lock`), false) // a dead hub's lock is cleared with it
  })
  test(`${kind}: review 1 (S1f): a request filed on another hub while this one imports never takes an imported number`, async (t) => {
    const { storage: real } = await open(t)
    for (const at of ['first counter call', 'after the counter']) {
      const project = at === 'first counter call' ? 'demo' : 'demo-two'
      const B = new RequestStore({ storage: real, project })
      const file = oldFile([oldRequest(1), oldRequest(2)])
      let fired = false
      const fire = async () => { if (!fired) { fired = true; await B.file({ words: `filed on hub B: ${at}`, byName: 'Sam' }) } }
      // A's view of the shared database: B's filing lands as A starts moving the counter, or just after it
      const viewA = {
        next: async (n) => { if (at === 'first counter call') await fire(); return real.next(n) },
        collection: (n) => { const c = real.collection(n); return { ...c, insert: async (d) => { if (at === 'after the counter') await fire(); return c.insert(d) } } },
      }
      await importRequests({ storage: viewA, project, file })
      const all = await real.collection('requests').find({ where: { project } })
      assert.equal(new Set(all.map((d) => d.n)).size, all.length, `${at}: ${all.map((d) => `${d.n}:${d.words}`).join(' | ')}`)
      assert.equal(fired, true)
    }
  })
  test(`${kind}: review 2 (S1f): a request numbered before the import but stored after it never shares a number`, async (t) => {
    const { storage: real } = await open(t)
    for (const where of ['requests', 'request_numbers']) { // B's slow write: the request, or its number too
      const project = `p-${where.length}`
      let release; const gate = new Promise((r) => { release = r })
      const viewB = { next: (n) => real.next(n), collection: (n) => { const c = real.collection(n); return n === where ? { ...c, insert: async (d) => { await gate; return c.insert(d) } } : c } }
      const B = new RequestStore({ storage: viewB, project })
      const file = oldFile([oldRequest(1), oldRequest(2)])
      const filing = B.file({ words: 'filed on hub B', byName: 'Sam' })
      await new Promise((r) => setImmediate(r)) // B has its number
      const imp = importRequests({ storage: real, project, file })
      if (where === 'requests') await imp
      release()
      await Promise.all([filing, imp])
      const all = await real.collection('requests').find({ where: { project } })
      assert.equal(new Set(all.map((d) => d.n)).size, all.length, `${where}: ${all.map((d) => `${d.n}:${d.words}`).join(' | ')}`)
      assert.ok(all.some((d) => d.words === 'filed on hub B'))
    }
  })

  test(`${kind}: review 2 (S1f): a number already held makes filing take the next`, async (t) => {
    const { s, storage } = await open(t)
    await storage.collection('request_numbers').insert({ id: 'reqn:demo:1', request: 'req_00000000ffff' })
    assert.equal((await s.file({ words: 'x', byName: 'a' })).n, 2)
  })

  test(`${kind}: review 2 (S1f): a skipped import is kept as a note the owner sees with the requests, gone once one succeeds`, async (t) => {
    const { s, storage } = await open(t)
    await s.file({ words: 'its own', byName: 'a' })
    const file = oldFile([oldRequest(1, 'filed', 'req_0000000000ff')])
    assert.ok((await importRequests({ storage, project: 'demo', file })).skipped)
    const note = await s.importNote()
    assert.match(note, /not imported/); assert.doesNotMatch(note, /\//) // no path
    assert.equal(await new RequestStore({ storage, project: 'other' }).importNote(), null)
    writeFileSync(file, JSON.stringify({ version: 1, next: 1, requests: [] }))
    assert.deepEqual(await importRequests({ storage, project: 'demo', file }), { imported: 0 })
    assert.equal(await s.importNote(), null)
  })

  // ---- S1e, ready-list rows (ported onto the storage when the branches were combined, 2026-12-10) ----
  const row = (id, hex = '0123456789ab', o = {}) => ({ words: `Job ${id}`, byName: `the ready list (${id})`, key: `ready:${id}:${hex}`, openKey: `ready:${id}`, ...o })

  test(`${kind}: S1e: a ready-list row is filed once — its key once ever, its row one open request at a time — and kept for a second hub`, async (t) => {
    const { s, storage } = await open(t)
    const a = await s.file(row('R5'))
    assert.equal(a.key, 'ready:R5:0123456789ab'); assert.equal(a.openKey, 'ready:R5')
    await code(s.file(row('R5')), 'conflict')
    await code(s.file(row('R5', 'ffffffffffff')), 'conflict') // still open
    await assert.rejects(s.file(row('R5')), /request 1/)
    assert.equal((await s.list()).length, 1)
    await s.withdraw(1, { by: 'The owner' })
    await code(s.file(row('R5')), 'conflict') // that key, never again
    assert.equal((await s.file(row('R5', 'ffffffffffff'))).n, 2) // the row changed: filed afresh
    const plain = await s.file({ words: 'a person\'s', byName: 'Sam' })
    assert.equal(plain.key, null); assert.equal(plain.openKey, null)
    await code(s.file({ words: 'x', byName: 'y', key: 'bad key with spaces' }), 'invalid')
    const again = new RequestStore({ storage, project: 'demo' }) // another hub on the same storage
    await code(again.file(row('R5', 'ffffffffffff')), 'conflict')
    assert.equal((await again.byKey('ready:R5:0123456789ab')).state, 'withdrawn')
    assert.equal(await again.byKey('ready:R5:000000000000'), null)
    // another project's row of the same name is its own
    assert.equal((await new RequestStore({ storage, project: 'other' }).file(row('R5'))).n, 1)
  })

  test(`${kind}: S1e on the storage: two hubs filing one row at once — one files, the other is a conflict; the same for an edited row`, async (t) => {
    const { s, storage } = await open(t)
    const hubs = [s, new RequestStore({ storage, project: 'demo' }), new RequestStore({ storage, project: 'demo' })]
    for (let i = 0; i < 8; i++) {
      const out = await Promise.allSettled(hubs.map((h, j) => h.file(row(`R${i}`, `${j}`.repeat(12)))))
      assert.equal(out.filter((o) => o.status === 'fulfilled').length, 1, `round ${i}`)
      for (const o of out.filter((x) => x.status === 'rejected')) assert.ok(o.reason instanceof RequestError && o.reason.code === 'conflict', String(o.reason))
    }
    // the same words at once: one
    const same = await Promise.allSettled(hubs.map((h) => h.file(row('R9'))))
    assert.equal(same.filter((o) => o.status === 'fulfilled').length, 1)
    // an edited row replaced by two hubs at once: one replacement, the old one withdrawn once
    const old = (await s.list()).find((r) => r.openKey === 'ready:R9')
    const rep = await Promise.allSettled(hubs.map((h, j) => h.fileReplacing(old.n, row('R9', `e${j}`.repeat(6)), 'edited', { expectKey: old.key })))
    assert.equal(rep.filter((o) => o.status === 'fulfilled').length, 1, JSON.stringify(rep.map((o) => o.reason?.message)))
    const open9 = (await s.list()).filter((r) => r.openKey === 'ready:R9' && r.state !== 'withdrawn')
    assert.equal(open9.length, 1)
    assert.equal((await s.get(old.n)).updates.filter((u) => u.state === 'withdrawn').length, 1)
  })

  test(`${kind}: S1e on the storage: a filing cut off midway holds its row only for the grace; a late write after a takeover is withdrawn`, async (t) => {
    const c = clock(); const { s, storage } = await open(t, { clock: c })
    // a hub reserved R1's row and died before writing its request
    const { createHash } = await import('node:crypto')
    const rid = (kind, key) => `${kind}:${createHash('sha256').update(`demo\n${key}`).digest('hex').slice(0, 40)}`
    await storage.collection('reqopen').insert({ id: rid('reqopen', 'ready:R1'), project: 'demo', key: 'ready:R1', request: 'req_00000000dead', at: c.now().toISOString(), stored: false })
    await code(s.file(row('R1')), 'conflict')
    assert.deepEqual(await s.list(), []) // nothing half-filed: its key reservation given back
    c.hours(0.1) // past the grace
    const r = await s.file(row('R1'))
    assert.equal(r.state, 'filed')
    assert.equal((await storage.collection('reqopen').get(rid('reqopen', 'ready:R1'))).request, r.id)
    assert.equal((await storage.collection('reqopen').get(rid('reqopen', 'ready:R1'))).stored, true)
    assert.equal((await storage.collection('reqkey').get(rid('reqkey', 'ready:R1:0123456789ab'))).stored, true)
    // a slow hub's write lands after another hub took its row over (its grace ran out meanwhile): its copy is withdrawn
    const other = await s.file({ words: 'the other hub\'s', byName: 'x' })
    const reqs = storage.collection('requests'), insert = reqs.insert.bind(reqs)
    reqs.insert = async (doc) => {
      reqs.insert = insert
      const open2 = storage.collection('reqopen'), d = await open2.get(rid('reqopen', 'ready:R2'))
      const { v, ...body } = d
      await open2.update(d.id, v, { ...body, request: other.id, stored: true })
      return insert(doc)
    }
    await assert.rejects(s.file(row('R2')), (e) => e instanceof RequestError && e.code === 'conflict' && /Another hub/.test(e.message))
    const late = await s.byKey('ready:R2:0123456789ab')
    assert.equal(late.state, 'withdrawn'); assert.match(late.updates.at(-1).words, /same time/)
  })

  test(`${kind}: S1e on the storage: a replacement whose new request cannot be written puts the old one back as it was`, async (t) => {
    const { s, storage } = await open(t)
    const old = await s.file(row('R3'))
    await s.claim(old.n, { machine: 'bench' })
    // the counter fails once the withdrawal is written: the new request is never written
    const next = storage.next.bind(storage)
    let cut = true
    storage.next = async (name) => { if (cut) { cut = false; throw new StorageError('down', 'gone') } return next(name) }
    await code(s.fileReplacing(old.n, row('R3', 'ffffffffffff'), 'edited', { working: true }), 'broken')
    storage.next = next
    const back = await s.get(old.n)
    assert.equal(back.state, 'working'); assert.equal(back.claim.machine, 'bench'); assert.equal(back.updates.at(-1).state, 'working')
    // the row and the new words are free again: the replacement goes through on the next try
    const n = await s.fileReplacing(old.n, row('R3', 'ffffffffffff'), 'edited', { working: true })
    assert.equal(n.openKey, 'ready:R3'); assert.equal((await s.get(old.n)).state, 'withdrawn')
    // a replacement checks the words it was decided on: one that moved meanwhile is never withdrawn
    await code(s.fileReplacing(n.n, row('R3', 'eeeeeeeeeeee'), 'edited', { expectKey: 'ready:R3:000000000000' }), 'conflict')
    assert.equal((await s.get(n.n)).state, 'filed')
    // and the caller's own check, inside the compare-and-set
    await assert.rejects(s.fileReplacing(n.n, row('R3', 'eeeeeeeeeeee'), 'edited', { check: () => { throw new Error('not yours') } }), /not yours/)
    assert.equal((await s.get(n.n)).state, 'filed')
    assert.equal(await s.byKey('ready:R3:eeeeeeeeeeee'), null)
    assert.equal((await s.file(row('R4'))).state, 'filed') // nothing else held
  })

  test(`${kind}: S1e review 1: a row on an open question is filed already stopped for the owner — no runner can claim it; sent back once it closes`, async (t) => {
    const { s } = await open(t)
    const r = await s.file(row('R3', undefined, { waiting: 'Row R3 names Q5, open in the register.', waitsOn: ['Q5'] }))
    assert.equal(r.state, 'blocked'); assert.equal(r.stop.for, 'owner'); assert.equal(r.stop.why, 'waiting')
    assert.match(r.updates.at(-1).words, /names Q5/)
    await code(s.claim(1, { machine: 'bench' }), 'conflict')
    await code(s.refile(1, { words: 'again' }), 'conflict') // the owner's: not the runner's to move
    assert.equal((await s.refile(1, { words: 'Q5 is closed', questionClosed: true })).state, 'filed')
    const q = await s.file({ words: 'other', byName: 'Sam' })
    await s.claim(q.n, { machine: 'bench' }); await s.report(q.n, { state: 'blocked', words: 'Which colour?', stop: { for: 'owner' } })
    await code(s.refile(q.n, { words: 'x', questionClosed: true }), 'conflict') // a session's own question is never moved by that door
    await code(s.file({ words: 'x', byName: 'y', waiting: 42 }), 'invalid')
  })

  test(`${kind}: S1e review 2: the mark a closed question sends back is the hub's own (waitsOn) — a report's stop can never pass for it`, async (t) => {
    const { s, storage } = await open(t)
    const r = await s.file(row('R3', undefined, { waiting: 'Row R3 names Q5.', waitsOn: ['Q5'] }))
    assert.deepEqual(r.waitsOn, ['Q5'])
    await code(s.file({ words: 'x', byName: 'y', waiting: 'w', waitsOn: ['not a question'] }), 'invalid')
    await code(s.file({ words: 'x', byName: 'y', waitsOn: ['Q1'] }), 'invalid') // the mark goes with a stop
    const t4 = await s.file(row('R4'))
    await s.claim(t4.n, { machine: 'bench' })
    await s.report(t4.n, { state: 'blocked', words: 'Which colour? I wait.', stop: { for: 'owner', why: 'waiting' }, waitsOn: ['Q9'] })
    assert.equal((await s.get(t4.n)).waitsOn ?? null, null) // a report cannot set it
    await code(s.refile(t4.n, { words: 'x', questionClosed: true }), 'conflict')
    assert.equal((await s.refile(r.n, { words: 'Q5 closed', questionClosed: true })).waitsOn, null) // refiled, the mark is cleared
    const u = await s.file(row('R6'))
    await s.claim(u.n, { machine: 'bench' })
    const w = await s.waitOn(u.n, { waitsOn: ['Q2'], words: 'Row R6 names Q2.' })
    assert.equal(w.state, 'blocked'); assert.deepEqual(w.waitsOn, ['Q2']); assert.equal(w.claim, null); assert.deepEqual([w.stop.for, w.stop.why], ['owner', 'waiting'])
    assert.deepEqual((await new RequestStore({ storage, project: 'demo' }).get(u.n)).waitsOn, ['Q2']) // stored
  })

  test(`${kind}: S1e review 2: an edited row's new words are filed and the old request withdrawn together — or neither`, async (t) => {
    const { s } = await open(t)
    const old = await s.file(row('R3'))
    await code(s.fileReplacing(old.n, row('R3', 'ffffffffffff', { words: '   ' }), 'edited'), 'invalid')
    assert.equal((await s.get(old.n)).state, 'filed') // not withdrawn
    await code(s.fileReplacing(old.n, row('R3', undefined, { words: 'x', byName: 'y' }), 'edited'), 'conflict') // those words were filed
    assert.equal((await s.get(old.n)).state, 'filed')
    const n = await s.fileReplacing(old.n, row('R3', 'ffffffffffff', { words: 'Job R3, edited' }), 'Its row R3 was edited on main.')
    assert.equal(n.n, 2); assert.equal((await s.get(old.n)).state, 'withdrawn'); assert.match((await s.get(old.n)).updates.at(-1).words, /edited on main/)
  })

  test(`${kind}: S1e review 3 (pA): the hub's mark lives only on its own waiting stop — any other move drops it, so a session's question is never sent back`, async (t) => {
    const c = clock(); const { s } = await open(t, { clock: c })
    const r = await s.file(row('R3', undefined, { waiting: 'Row R3 names Q5.', waitsOn: ['Q5'] }))
    await s.report(r.n, { state: 'blocked', words: 'try again later', stop: { for: 'runner', why: 'later' } })
    assert.equal((await s.get(r.n)).waitsOn, null)
    c.hours(0.2); await s.tidy()
    assert.equal((await s.get(r.n)).state, 'filed'); assert.equal((await s.get(r.n)).waitsOn, null)
    await s.claim(r.n, { machine: 'm1' })
    await s.report(r.n, { state: 'blocked', words: 'Which colour should it be? I need the owner.', stop: { for: 'owner', why: 'asked' } })
    await code(s.refile(r.n, { words: 'Q5 closed on main', questionClosed: true }), 'conflict')
    const r2 = await s.file(row('R4', undefined, { waiting: 'Row R4 names Q6.', waitsOn: ['Q6'] }))
    await s.report(r2.n, { state: 'working', words: 'owner nudged it' })
    assert.equal((await s.get(r2.n)).waitsOn, null)
    const r3 = await s.file(row('R5', undefined, { waiting: 'Row R5 names Q6.', waitsOn: ['Q6'] }))
    assert.deepEqual((await s.waitOn(r3.n, { waitsOn: ['Q7'], words: 'Row R5 names Q7.' })).waitsOn, ['Q7'])
    await code(s.waitOn(r.n, { waitsOn: ['Q7'], words: 'x' }), 'conflict') // a session's own stop is not the hub's to re-mark
  })

  test(`${kind}: S1e review 4: a request that reaches ready ends its run of "later" stops`, async (t) => {
    const c = clock(); const { s } = await open(t, { clock: c })
    const r = await s.file({ words: 'Job', byName: 'x' })
    await s.claim(r.n, { machine: 'm' }); await s.report(r.n, { state: 'blocked', words: 'later', stop: { for: 'runner', why: 'later' }, onlyFrom: ['working'] })
    assert.ok((await s.get(r.n)).stop.since)
    c.hours(0.2); await s.refile(r.n, { words: 'again' }); await s.claim(r.n, { machine: 'm' })
    await s.report(r.n, { state: 'ready', words: 'done', commit: 'a'.repeat(40) })
    assert.equal((await s.get(r.n)).stop?.since, undefined)
  })

  test(`${kind}: S1e review 5: a request whose session has started is marked so; an edit on main is noted on it once, never withdrawn`, async (t) => {
    const { s } = await open(t)
    const r = await s.file(row('R3'))
    await code(s.started(r.n), 'conflict') // only a claimed one starts
    await s.claim(r.n, { machine: 'm' })
    assert.ok((await s.started(r.n)).startedAt)
    await s.report(r.n, { state: 'blocked', words: 'Which colour?', stop: { for: 'owner', why: 'asked' } })
    const noted = await s.noteEdited(r.n, { key: 'ready:R3:ffffffffffff', words: 'Its row R3 was edited on main since this session ran.' })
    assert.equal(noted.state, 'blocked'); assert.equal(noted.editedOnMain, 'ready:R3:ffffffffffff'); assert.deepEqual(noted.stop.why, 'asked')
    assert.match(noted.updates.at(-1).words, /edited on main/)
    await code(s.noteEdited(r.n, { key: 'ready:R3:ffffffffffff', words: 'again' }), 'conflict') // once for those words
    await code(s.fileReplacing(r.n, row('R3', 'ffffffffffff', { words: 'new', byName: 'x' }), 'edited'), 'conflict') // a session ran: never replaced
    assert.equal(await s.byKey('ready:R3:ffffffffffff'), null) // and nothing of it reserved
    await s.report(r.n, { state: 'working', words: 'the owner answered' })
    assert.ok((await s.get(r.n)).startedAt) // kept: its branch may be out there
    // review 7: cleared only from the mark the caller began with
    assert.equal(await s.clearEdited(r.n, { words: 'back', mark: 'ready:R3:000000000000' }), null)
    assert.equal((await s.get(r.n)).editedOnMain, 'ready:R3:ffffffffffff')
    assert.equal((await s.clearEdited(r.n, { words: 'back', mark: 'ready:R3:ffffffffffff' })).editedOnMain, null)
    await code(s.clearEdited(r.n, { words: 'back' }), 'conflict') // no mark on record
  })

  test(`${kind}: S1e on the storage: a stored request with a bad row field is broken; the import keeps the fields and reserves the rows`, async (t) => {
    const { s, storage } = await open(t)
    const r = await s.file(row('R1'))
    const c = storage.collection('requests'); const { v, ...body } = await c.get(r.id)
    await c.update(r.id, v, { ...body, waitsOn: ['not a question'] })
    await code(s.get(r.id), 'broken')
    // import: a file from an S1e hub of before, with its rows
    const other = new RequestStore({ storage, project: 'imp' })
    const file = oldFile([
      { ...oldRequest(1, 'withdrawn'), key: 'ready:R2:0123456789ab', openKey: 'ready:R2', waitsOn: null, startedAt: null, editedOnMain: null },
      { ...oldRequest(2, 'blocked'), key: 'ready:R2:ffffffffffff', openKey: 'ready:R2', stop: { for: 'owner', why: 'waiting', words: 'w', at: '2026-12-09T10:00:00.000Z' }, waitsOn: ['Q5'], startedAt: '2026-12-09T10:00:00.000Z', editedOnMain: 'ready:R2:eeeeeeeeeeee' },
    ])
    assert.deepEqual(await importRequests({ storage, project: 'imp', file }), { imported: 2 })
    const two = await other.get(2)
    assert.deepEqual([two.key, two.openKey, two.waitsOn, two.startedAt, two.editedOnMain], ['ready:R2:ffffffffffff', 'ready:R2', ['Q5'], '2026-12-09T10:00:00.000Z', 'ready:R2:eeeeeeeeeeee'])
    await code(other.file(row('R2', '0123456789ab')), 'conflict') // its words, filed once ever
    await code(other.file(row('R2', 'dddddddddddd')), 'conflict') // its row, held by request 2
    // a file whose row another request holds in the storage is left for a person
    const held = oldFile([{ ...oldRequest(1, 'filed', 'req_0000000000aa'), key: 'ready:R7:0123456789ab', openKey: 'ready:R7' }])
    for (let i = 0; i < 3; i++) await storage.next('requests:held') // its own request numbered past the file's
    const mine = await new RequestStore({ storage, project: 'held' }).file(row('R7', 'ffffffffffff'))
    assert.equal(mine.n, 4)
    const out = await importRequests({ storage, project: 'held', file: held })
    assert.match(out.skipped ?? '', /ready-list row .* request 4/)
    assert.ok(existsSync(held))
    assert.equal(await new RequestStore({ storage, project: 'held' }).byKey('ready:R7:0123456789ab'), null) // its key given back
  })
}

test('files: requests are kept across a reopen of the folder', async () => {
  const dir = join(TOP, 'reopen')
  const one = await openStorage({ kind: 'files', dir })
  const a = await new RequestStore({ storage: one, project: 'demo' }).file({ words: 'x', byName: 'a' })
  await one.close()
  const two = await openStorage({ kind: 'files', dir })
  const s = new RequestStore({ storage: two, project: 'demo' })
  assert.equal((await s.get(1)).id, a.id)
  assert.equal((await s.file({ words: 'y', byName: 'a' })).n, 2)
  await two.close()
  assert.equal(JSON.parse(readFileSync(join(dir, 'requests.json'), 'utf8')).docs.length, 2)
})

test('a storage that cannot be reached is broken (503), never a 500', async () => {
  const down = () => Promise.reject(new StorageError('down', 'no database'))
  await code(new RequestStore({ storage: down, project: 'demo' }).list(), 'broken')
  await code(new RequestStore({ storage: down, project: 'demo' }).file({ words: 'x', byName: 'a' }), 'broken')
  const failing = { collection: () => ({ find: async () => { throw new StorageError('down', 'no database') } }), next: async () => { throw new StorageError('down', 'no database') } }
  await code(new RequestStore({ storage: failing, project: 'demo' }).queue(), 'broken')
})

test('review 1 (S1f): the memory storage is for tests only: the settings refuse it unless asked', async () => {
  const { storageFromEnv } = await import('../src/storage/index.mjs')
  assert.throws(() => storageFromEnv({ GOBLIN_STORE: 'memory' }, '/x'), (e) => e instanceof StorageError && e.code === 'invalid' && /tests/.test(e.message))
  assert.deepEqual(storageFromEnv({ GOBLIN_STORE: 'memory' }, '/x', { allowMemory: true }), { kind: 'memory' })
  assert.deepEqual(storageFromEnv({}, '/x'), { kind: 'files', dir: '/x' })
})
