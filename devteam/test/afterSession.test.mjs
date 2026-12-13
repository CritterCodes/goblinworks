// Job 2g: what the runner does when a build session ends.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { afterSession, outcomeWords } from '../src/afterSession.mjs'
import { RequestStore } from '../src/store.mjs'
import { storageKinds } from './kinds.mjs'

const JOB = { id: 'req_0123456789ab', n: 7, branch: 'work/2026-12-10-request-7', base: 'main', words: 'Add a dark mode to the settings page' }
const NOW = new Date('2026-12-10T18:00:00Z')
function deps(o = {}) {
  const sent = [], paused = [], opened = []
  return {
    sent, paused, opened,
    hub: { report: async (id, body) => { sent.push({ id, body }); return { status: o.status ?? 200, ...(o.error ? { error: o.error } : {}) } } },
    tail: async () => o.tail ?? 'working…\nDone.',
    pushedSha: async () => o.sha ?? null,
    pullCount: async () => ('pulls' in o ? o.pulls : 0), // null: the count failed (never read as 0)
    newestPull: async () => o.newest ?? null,
    savedBody: async () => o.body ?? null,
    openPull: async (x) => { opened.push(x); return { number: 42, url: 'https://example.invalid/pull/42' } },
    pause: async (until) => { paused.push(until) },
    now: () => NOW,
  }
}

test('usage ran out: every session paused until it resets, the request stopped for usage', async () => {
  const d = deps({ tail: "work\nYou've hit your 5-hour limit · resets 3pm (America/Chicago)" })
  const r = await afterSession(JOB, 1, d)
  assert.equal(r.did, 'usage'); assert.equal(d.paused[0].toISOString(), '2026-12-10T21:01:00.000Z')
  assert.deepEqual(d.sent[0].body.stop, { for: 'runner', why: 'usage' }); assert.deepEqual(d.sent[0].body.onlyFrom, ['working'])
})

test('A4: a streamed log (stream-json) — the usage end is read from its words, not its JSON', async () => {
  const words = "You've hit your 5-hour limit · resets 3pm (America/Chicago)"
  const tail = [
    JSON.stringify({ type: 'assistant', message: { id: 'm1', model: '<synthetic>', content: [{ type: 'text', text: words }] } }),
    JSON.stringify({ type: 'result', subtype: 'success', is_error: true, num_turns: 1, result: words, usage: { input_tokens: 0, output_tokens: 0 } }),
  ].join('\n')
  const d = deps({ tail })
  assert.equal((await afterSession(JOB, 1, d)).did, 'usage')
  assert.match(d.sent[0].body.words, /usage ran out \("You've hit your 5-hour limit/)
})

test('pushed without a pull request: opened from the saved body, the request ready', async () => {
  const d = deps({ sha: 'abc1234', pulls: 0, body: `Adds a dark mode.\n\nRequest: ${JOB.id}\n` })
  const r = await afterSession(JOB, 0, d)
  assert.deepEqual(r, { did: 'opened', pull: 42 })
  assert.equal(d.opened[0].branch, JOB.branch); assert.equal(d.opened[0].base, 'main'); assert.match(d.opened[0].title, /dark mode/)
  assert.equal(d.sent[0].body.state, 'ready'); assert.equal(d.sent[0].body.commit, 'abc1234')
})

test('pushed, but no usable body or the count failed: a person opens it; never a second pull request', async () => {
  for (const [o, why] of [[{ body: null }, /no saved body/], [{ body: 'Request: req_ffffffffffff' }, /names another/], [{ pulls: null }, /could not be counted/]]) {
    const d = deps({ sha: 'abc1234', body: `Request: ${JOB.id}`, ...o })
    const r = await afterSession(JOB, 0, d)
    assert.equal(r.did, 'cannot'); assert.equal(d.opened.length, 0); assert.equal(d.sent[0].body.stop.for, 'owner')
    assert.match(r.why, why) // each case by its own path (review 1: the count-failed case once passed as "no body")
  }
})

test('review 1: a session that opened its own pull request but never reported is ready, not rebuilt', async () => {
  const has = deps({ sha: 'abc1234', pulls: 1, newest: { number: 9, state: 'OPEN' } })
  const r = await afterSession(JOB, 0, has)
  assert.deepEqual(r, { did: 'ready', pull: 9 }); assert.equal(has.opened.length, 0)
  assert.equal(has.sent[0].body.state, 'ready'); assert.equal(has.sent[0].body.commit, 'abc1234'); assert.match(has.sent[0].body.words, /#9/)
  const merged = deps({ sha: 'abc1234', pulls: 1, newest: { number: 9, state: 'MERGED' } })
  assert.equal((await afterSession(JOB, 0, merged)).did, 'ready')
  const closed = deps({ sha: 'abc1234', pulls: 1, newest: { number: 9, state: 'CLOSED' } }) // closed unmerged: a person's call
  assert.equal((await afterSession(JOB, 0, closed)).did, 'closedPull'); assert.equal(closed.sent[0].body.stop.for, 'owner')
  const unknown = deps({ sha: 'abc1234', pulls: 1, newest: null }) // cannot see which: never rebuilt over it
  assert.equal((await afterSession(JOB, 0, unknown)).did, 'cannot'); assert.equal(unknown.sent[0].body.stop.for, 'owner')
})

test('review 1: a session the runner stopped says why when it is handed back', async () => {
  const d = deps()
  assert.equal((await afterSession(JOB, null, d, { stopped: 'it ran past eight hours' })).did, 'handedBack')
  assert.match(d.sent[0].body.words, /The runner stopped its build session: it ran past eight hours/)
})

test('ended without a word: handed back for one more try; one that reported is left as it said', async () => {
  const d = deps()
  assert.equal((await afterSession(JOB, 137, d)).did, 'handedBack')
  assert.deepEqual(d.sent[0].body.stop, { for: 'runner', why: 'ended' }); assert.match(d.sent[0].body.words, /exit code 137/)
  const said = deps({ status: 409 })
  assert.equal((await afterSession(JOB, 0, said)).did, 'left')
  const adopted = deps()
  await afterSession(JOB, null, adopted); assert.doesNotMatch(adopted.sent[0].body.words, /exit code/)
})

// on the hub's storage since the branches were combined (2026-12-10): every storage kind the stores' tests use
for (const [kind, openKind] of storageKinds(mkdtempSync(join(tmpdir(), 'as7-')))) {
  test(`${kind}: S1e review 7 (pP): a session that stopped for the owner (or a job) and then ended with its pull request open stays stopped — never made ready`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    const s = new RequestStore({ storage, project: 'demo' })
    for (const stop of [{ for: 'owner', why: 'asked' }, { for: 'waiting', why: 'waiting', onRequest: 7 }]) {
      for (const body of [null, 'Adds the picker.']) { // its own pull request open; or pushed, opened from its saved body
        const r = await s.file({ words: 'Add the colour picker', byName: 'Pat' })
        await s.claim(r.n, { machine: 'm1' }); await s.report(r.n, { state: 'working', words: 'Picked up' })
        await s.report(r.n, { state: 'blocked', words: 'PR #12 is open, but which colour is the default? I need the owner.', stop })
        const d = deps(body ? { sha: 'a'.repeat(40), pulls: 0, body } : { sha: 'a'.repeat(40), pulls: 1, newest: { number: 12, state: 'OPEN' } })
        d.hub.report = async (id, b) => { d.sent.push({ id, body: b }); try { await s.report(id, b); return { status: 200 } } catch (e) { return { status: e.code === 'conflict' ? 409 : 400 } } }
        await afterSession({ ...JOB, id: r.id, n: r.n }, 0, d)
        assert.ok(d.sent.every((x) => !x.body.onlyFrom || x.body.onlyFrom.length === 1 && x.body.onlyFrom[0] === 'working'))
        const x = await s.get(r.n)
        assert.equal(x.state, 'blocked'); assert.deepEqual([x.stop.for, x.stop.why], [stop.for, stop.why])
      }
    }
  })
}

test('A7 review: usage ran out after the session opened its pull request — ready on it (the pause kept), never rebuilt into a second one', async () => {
  const usage = "work\nYou've hit your 5-hour limit · resets 3pm (America/Chicago)"
  const d = deps({ tail: usage, sha: 'abc1234', pulls: 1, newest: { number: 12, state: 'OPEN' } })
  const r = await afterSession(JOB, 1, d)
  assert.equal(r.did, 'ready'); assert.equal(r.pull, 12)
  assert.equal(d.paused.length, 1) // every session still waits for usage
  assert.equal(d.sent.length, 1); assert.equal(d.sent[0].body.state, 'ready')
  // pushed with a saved body naming it: opened, as any other end
  const o = deps({ tail: usage, sha: 'abc1234', pulls: 0, body: `Builds it.\n\nRequest: ${JOB.id}\n` })
  assert.equal((await afterSession(JOB, 1, o)).did, 'opened'); assert.equal(o.paused.length, 1)
  // pushed, no pull request and no body: the usage stop as before (tried again when usage is back)
  const u = deps({ tail: usage, sha: 'abc1234', pulls: 0 })
  assert.equal((await afterSession(JOB, 1, u)).did, 'usage'); assert.deepEqual(u.sent[0].body.stop, { for: 'runner', why: 'usage' })
})

test('A10: a session that had reported itself reads so in the runner\'s log — "already reported", with where the hub says it is', async () => {
  const said = deps({ status: 409, error: 'It is no longer being built: it is ready to ship.' })
  const r = await afterSession(JOB, 0, said)
  assert.equal(r.did, 'left')
  assert.equal(outcomeWords(r), 'already reported ready to ship by its session')
  assert.equal(outcomeWords({ did: 'left' }), 'already reported by its session')
  assert.equal(outcomeWords({ did: 'handedBack' }), 'handedBack')
})
