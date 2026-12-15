// Job 2a: the request rules. Cases ported from the system this generalises, with what each records.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import {
  STATES, STATE_WORD, reportProblem, stopGivenFrom, stopWhen, stopFor, stopsToTidy, waitsToLook, stopBadge, movesOnWithPull,
  closesWithoutPull, NO_PULL_SETTLE_MS, branchOf, cutAtWord, requestTitle, statusText, requestText, pickedUpOn,
  leftPullPlan, leftPullNote, requestsPulled,
} from '../src/requests.mjs'

const at = (h) => new Date(Date.UTC(2026, 10, 22, h))
const req = (o = {}) => ({ id: 'req_1', n: 3, byName: 'The owner', words: 'Search on the home page', state: 'filed', updates: [], commit: null, createdAt: at(10), ...o })

test('a request moves only the way the work goes; shipping is the owner\'s word, never the runner\'s', () => {
  for (const [a, b] of [['filed', 'working'], ['working', 'ready'], ['working', 'blocked'], ['blocked', 'working'], ['shipping', 'shipped'],
    ['ready', 'shipped'], ['ready', 'blocked'], ['blocked', 'ready'], ['ready', 'ready']]) assert.equal(reportProblem(a, b), null, `${a} → ${b}`)
  assert.match(reportProblem('shipping', 'ready'), /cannot be reported/)
  assert.match(reportProblem('ready', 'shipping'), /ship it/)
  assert.match(reportProblem('filed', 'ready'), /picked up/)
  assert.match(reportProblem('withdrawn', 'working'), /withdrawn/)
  assert.match(reportProblem('shipped', 'working'), /shipped/)
  assert.match(reportProblem('working', 'nonsense'), /not a state/)
  assert.match(reportProblem('nonsense', 'working'), /not a state/)
  for (const s of STATES) assert.equal(typeof STATE_WORD[s], 'string')
})

test('the status is said plainly: each open request, where it stands and its latest word; one in full, updates in order', () => {
  const list = statusText([req({ state: 'working', updates: [{ at: at(11), state: 'working', words: 'Writing the test first.' }] }),
    req({ id: 'req_2', n: 4, state: 'ready', commit: 'abc1234def', words: 'Bigger buttons' })])
  assert.match(list, /Request 3 — “Search on the home page” — being built: Writing the test first\./)
  assert.match(list, /Request 4 — “Bigger buttons” — ready to ship \(abc1234d\)/)
  assert.match(statusText([]), /No build requests/)
  const one = requestText(req({ state: 'blocked', updates: [{ at: at(11), state: 'working', words: 'Picked up.' }, { at: at(12), state: 'blocked', words: 'Which tab?' }] }))
  assert.match(one, /Request 3, asked by The owner on 2026-11-22/)
  assert.ok(one.indexOf('Picked up.') < one.indexOf('Which tab?'))
  assert.match(requestText(req()), /not picked it up yet/)
})

test('a request\'s branch: work/<date>-request-<n>', () => {
  assert.equal(branchOf(3, new Date(Date.UTC(2026, 10, 23, 15))), 'work/2026-11-23-request-3')
  assert.throws(() => branchOf(0, new Date()), /request number/)
  assert.throws(() => branchOf(1.5, new Date()), /request number/)
})

test('a title is the first sentence, cut at a word — never the whole request', () => {
  assert.equal(requestTitle('Bigger buttons on the bench page. They are too small on a phone.'), 'Bigger buttons on the bench page')
  const long = 'Change #8 — The settings page, sorted: account details, notifications, devices and sessions each on their own tab, with when each last changed'
  assert.match(requestTitle(long), /^Change #8 — The settings page, sorted: .{10,}…$/)
  assert.ok(requestTitle(long).length <= 81)
  assert.equal(requestTitle('The owner, 2026-12-01: "Do it." Bigger buttons.'), 'Bigger buttons')
  assert.equal(cutAtWord('short', 80), 'short')
  assert.equal(cutAtWord('aaaaaaaaaaaaaaaaaaaaaaaaaaaaaa', 10), 'aaaaaaaaa…') // no space: cut mid-word
})

// Every stop says whom it is for, stored by whoever stops it: what needs the owner is on his list, and nothing else is.
const now = new Date(Date.UTC(2026, 11, 1, 15))
const ago = (h) => new Date(now.getTime() - h * 3_600_000)
const stop = (o) => ({ for: 'runner', why: 'other', onRequest: null, onPull: null, retried: 0, at: ago(1), ...o })
const blocked = (n, s, o = {}) => ({ id: `req_${n}`, n, state: 'blocked', stop: s, updates: [{ at: o.updatedAt ?? ago(1), state: 'blocked', words: o.words ?? 'Stopped.' }], updatedAt: o.updatedAt ?? ago(1) })

test('the stop field says whom it is for, never the wording; a stop stored without one is the runner\'s unless its words ask', () => {
  assert.equal(stopFor(blocked(1, stop({ for: 'owner', why: 'asked' }), { words: 'The check is red.' })), 'owner')
  assert.equal(stopFor(blocked(2, stop({ for: 'runner', why: 'ended' }), { words: 'Which tab?' })), 'runner')
  assert.equal(stopFor(blocked(3, null, { words: 'The build session ended (exit 1) without saying it was done.' })), 'runner')
  assert.equal(stopFor(blocked(4, null, { words: 'Which tab — settings or profile?' })), 'owner')
  assert.equal(stopFor({ ...blocked(5, stop({ for: 'owner' })), state: 'working' }), null)
})

test('whoever stops it says whom for; the same stop again is counted', () => {
  assert.deepEqual(stopGivenFrom({ for: 'waiting', onRequest: 128 }), { for: 'waiting', why: 'waiting', onRequest: 128, onPull: null })
  assert.deepEqual(stopGivenFrom({ for: 'runner', why: 'red', onPull: 7 }), { for: 'runner', why: 'red', onRequest: null, onPull: 7 })
  assert.deepEqual(stopGivenFrom({ for: 'runner', why: 'nonsense', onPull: -1 }), { for: 'runner', why: 'other', onRequest: null, onPull: null })
  assert.equal(stopGivenFrom({ for: 'someone' }), null)
  assert.equal(stopGivenFrom(undefined), null)
  assert.equal(stopGivenFrom('owner'), null)
  assert.deepEqual(stopWhen(null, { for: 'owner' }, 'Which name goes on it?', now), { for: 'owner', why: 'asked', onRequest: null, onPull: null, retried: 0, at: now })
  assert.equal(stopWhen(null, null, 'Which name goes on it?', now).for, 'owner')
  assert.equal(stopWhen(null, null, 'Picked up, but its disk is nearly full.', now).for, 'runner')
  const ended = stopWhen(null, { for: 'runner', why: 'ended' }, 'Ended.', now)
  assert.equal(stopWhen(ended, { for: 'runner', why: 'ended' }, 'Ended again.', now).retried, 1)
  assert.equal(stopWhen(ended, { for: 'runner', why: 'red' }, 'Red.', now).retried, 0)
  const other = stopWhen(null, { for: 'runner', why: 'other' }, 'x', now)
  assert.equal(stopWhen(other, { for: 'runner', why: 'other' }, 'x', now).retried, 0) // only ended and red are counted
})

test('a session that ends without a report is tried once more, then set aside; a red check after its rebuild is set aside', () => {
  const plan = stopsToTidy([
    blocked(1, stop({ why: 'ended' })),
    blocked(2, stop({ why: 'ended', retried: 1 })),
    blocked(3, stop({ why: 'red' })), // the runner's one rebuild is under way
    blocked(4, stop({ why: 'red', retried: 1 })),
    blocked(5, stop({ why: 'conflict' })), // conflicts keep being rebuilt
    blocked(6, stop({ for: 'owner', why: 'asked' }), { updatedAt: ago(24 * 30) }), // the owner's: never touched
  ], { requests: [], pulls: [] }, now)
  assert.deepEqual(plan.map((a) => [a.n, a.do]), [[1, 'refile'], [2, 'setAside'], [4, 'setAside']])
  assert.match(plan.find((a) => a.n === 2).words, /^Set aside/)
})

test('a job waiting on another goes back to be built when that one merges', () => {
  const plan = stopsToTidy([
    blocked(7, stop({ for: 'waiting', why: 'waiting', onRequest: 128 })),
    blocked(8, stop({ for: 'waiting', why: 'waiting', onPull: 269 })),
    blocked(9, stop({ for: 'waiting', why: 'waiting', onRequest: 200 })),
  ], { requests: [128], pulls: [269] }, now)
  assert.deepEqual(plan.map((a) => [a.n, a.do]), [[7, 'refile'], [8, 'refile']])
  assert.match(plan[0].words, /Request 128 has merged/)
  assert.match(plan[1].words, /Pull request #269 has merged/)
})

test('request 41 (2026-12-15): a job waiting on a pull request closed without merging, or a request withdrawn, goes back too — saying so', () => {
  const plan = stopsToTidy([
    blocked(30, stop({ for: 'waiting', why: 'waiting', onPull: 40 })),
    blocked(31, stop({ for: 'waiting', why: 'waiting', onRequest: 12 })),
    blocked(32, stop({ for: 'waiting', why: 'waiting', onPull: 41 })), // still open: stays
  ], { requests: [], pulls: [], closedPulls: [40], closedRequests: [12] }, now)
  assert.deepEqual(plan.map((a) => [a.n, a.do]), [[30, 'refile'], [31, 'refile']])
  assert.match(plan[0].words, /Pull request #40 was closed without merging/)
  assert.match(plan[1].words, /Request 12 was withdrawn/)
})

test('request 41: the waits a runner looks up on GitHub — a pull request, or a request by its id', () => {
  const list = [
    blocked(30, stop({ for: 'waiting', why: 'waiting', onPull: 40 })),
    blocked(31, stop({ for: 'waiting', why: 'waiting', onRequest: 12 })),
    blocked(33, stop({ for: 'waiting', why: 'waiting', onRequest: 99 })), // not on the list: the hub reads it itself
    blocked(34, stop({ for: 'owner', why: 'asked', onPull: 7 })), // the owner's: never looked up
    { ...blocked(35, stop({ for: 'waiting', why: 'waiting', onPull: 8 })), state: 'filed' }, // not stopped
    { ...blocked(12, null), id: 'req_0000000000cc', state: 'ready' },
  ]
  assert.deepEqual(waitsToLook(list), [{ n: 30, pull: 40 }, { n: 31, request: 12, id: 'req_0000000000cc' }])
})

test('a job stopped because usage ran out goes back once usage returns — never while the pause is on', () => {
  const held = [blocked(14, stop({ why: 'usage' })), blocked(15, stop({ why: 'usage' }), { updatedAt: ago(24 * 8) })]
  assert.deepEqual(stopsToTidy(held, { requests: [], pulls: [] }, now, { usagePaused: true }), [])
  const back = stopsToTidy(held, { requests: [], pulls: [] }, now)
  assert.deepEqual(back.map((a) => [a.n, a.do]), [[14, 'refile'], [15, 'refile']])
  assert.match(back[0].words, /usage is back/i)
})

test('a stop not for the owner, untouched a week, is set aside — never left on screen', () => {
  const plan = stopsToTidy([
    blocked(10, stop({ why: 'conflict' }), { updatedAt: ago(24 * 7) }),
    blocked(11, null, { updatedAt: ago(24 * 8), words: 'The check is red on pull request #200.' }),
    blocked(12, null, { updatedAt: ago(24 * 8), words: 'Which tab?' }), // his question: stays
    blocked(13, stop({ for: 'waiting', why: 'waiting', onRequest: 1 }), { updatedAt: ago(24 * 6) }), // under a week
    { ...blocked(16, stop({ why: 'other' }), { updatedAt: ago(24 * 9) }), state: 'working' }, // not stopped
  ], { requests: [], pulls: [] }, now)
  assert.deepEqual(plan.map((a) => [a.n, a.do]), [[10, 'setAside'], [11, 'setAside']])
})

test('S1e review 2: a stop for "later" (the ready list could not be read) is tried again after ten minutes, never counted, set aside after a week', () => {
  const plan = stopsToTidy([
    blocked(20, stop({ why: 'later' }), { updatedAt: ago(0.1) }),     // six minutes: not yet
    blocked(21, stop({ why: 'later' }), { updatedAt: ago(0.25) }),    // fifteen: again
    blocked(22, { ...stop({ why: 'later' }), retried: 9 }, { updatedAt: ago(1) }), // never counted toward setting aside
    blocked(23, stop({ why: 'later' }), { updatedAt: ago(24 * 8) }),
  ], { requests: [], pulls: [] }, now)
  assert.deepEqual(plan.map((a) => [a.n, a.do]), [[21, 'refile'], [22, 'refile'], [23, 'setAside']])
  assert.equal(stopWhen(stop({ why: 'later' }), { for: 'runner', why: 'later' }, 'again', now.toISOString()).retried, 0)
})

test('S1e review 3: "set aside after a week" counts from the first "later" stop of a run of them, not the last', () => {
  const t8 = ago(24 * 8).toISOString()
  const first = stopWhen(null, { for: 'runner', why: 'later' }, 'x', t8)
  assert.equal(first.since, t8)
  const again = stopWhen(first, { for: 'runner', why: 'later' }, 'x', new Date(Date.parse(t8) + 12 * 60_000).toISOString())
  assert.equal(again.since, t8) // the stop before was "later": the same run
  const late = stopWhen({ ...first, at: ago(48).toISOString() }, { for: 'runner', why: 'later' }, 'x', ago(1).toISOString())
  assert.equal(late.since, t8) // review 4: however long between tries, still the same run
  assert.equal(stopWhen(null, { for: 'runner', why: 'other' }, 'x', t8).since, undefined)
  const plan = stopsToTidy([blocked(30, { ...stop({ why: 'later' }), since: t8, at: ago(0.3) }, { updatedAt: ago(0.3) })], { requests: [], pulls: [] }, now)
  assert.deepEqual(plan.map((a) => [a.n, a.do]), [[30, 'setAside']])
})

test('each stop has its badge; the owner\'s says it needs him', () => {
  assert.match(stopBadge(blocked(1, stop({ for: 'owner', why: 'asked' }))), /needs your answer/)
  assert.equal(stopBadge(blocked(1, stop({ for: 'waiting', why: 'waiting', onRequest: 5 }))), 'Waiting on request 5')
  assert.equal(stopBadge(blocked(1, stop({ for: 'waiting', why: 'waiting', onPull: 9 }))), 'Waiting on #9')
  assert.match(stopBadge(blocked(1, stop({ why: 'conflict' }))), /Conflict/)
  assert.match(stopBadge(blocked(1, stop({ why: 'usage' }))), /usage/i)
  assert.match(stopBadge(blocked(1, stop({ why: 'other' }))), /runner handles it/)
})

test('a stopped request whose pull request is open moves on — unless the stop is the owner\'s, a wait, or that pull\'s own red check', () => {
  assert.equal(movesOnWithPull(blocked(1, stop({ why: 'ended' })), 12), true)
  assert.equal(movesOnWithPull(blocked(1, stop({ for: 'owner', why: 'asked' })), 12), false)
  assert.equal(movesOnWithPull(blocked(1, stop({ for: 'waiting', why: 'waiting', onRequest: 4 })), 12), false)
  assert.equal(movesOnWithPull(blocked(1, stop({ why: 'red', onPull: 12 })), 12), false)
  assert.equal(movesOnWithPull(blocked(1, stop({ why: 'red', onPull: 11 })), 12), true) // an older pull's red check
  assert.equal(movesOnWithPull(blocked(1, stop({ why: 'conflict' })), 12), false)
})

test('a request that finished with no pull request closes itself, at its session\'s end or after it settles', () => {
  const ready = (o = {}) => ({ id: 'req_7', n: 7, state: 'ready', updatedAt: ago(3), updates: [{ at: ago(3), state: 'ready', words: 'Nothing to change: it was already built.' }], ...o })
  const none = { ids: [], ns: [] }
  assert.match(closesWithoutPull(ready(), none, now), /^Closed — it finished with nothing to release: Nothing to change/)
  assert.equal(closesWithoutPull(ready({ updatedAt: new Date(now.getTime() - NO_PULL_SETTLE_MS + 1000) }), none, now), null) // settling
  assert.ok(closesWithoutPull(ready({ updatedAt: now }), none, now, { ended: true }))
  assert.equal(closesWithoutPull(ready(), { ids: ['req_7'], ns: [] }, now), null)
  assert.equal(closesWithoutPull(ready(), { ids: [], ns: [7] }, now), null)
  assert.equal(closesWithoutPull(ready({ updates: [{ at: ago(3), state: 'ready', words: 'Opened pull request #44.' }] }), none, now), null)
  assert.equal(closesWithoutPull(ready({ updates: [{ at: ago(3), state: 'ready', words: 'https://github.com/o/r/pull/44' }] }), none, now), null)
  assert.equal(closesWithoutPull(ready({ state: 'working' }), none, now), null)
})

test('the machine that took a request last, from its updates', () => {
  const u = (words) => ({ at: now, state: 'working', words })
  assert.equal(pickedUpOn([u('Picked up by the runner on box-a; a build session is starting.'), u('Usage ran out.'), u('Picked up by the builder on box-b.local; starting.')]), 'box-b.local')
  assert.equal(pickedUpOn([u('Filed.'), u('Picked up by the runner, but its disk is nearly full.')]), null)
})

test('a pushed branch left without a pull request is opened by the runner, from a body that names its request', () => {
  assert.deepEqual(leftPullPlan({ id: 'req_1', pushed: null, pulls: 0, body: null }), { do: 'nothing', why: 'its branch is not pushed' })
  assert.deepEqual(leftPullPlan({ id: 'req_1', pushed: 'abc', pulls: 1, body: 'Request: req_1' }), { do: 'nothing', why: 'it has a pull request' })
  assert.deepEqual(leftPullPlan({ id: 'req_1', pushed: 'abc', pulls: 0, body: null }), { do: 'cannot', why: 'no saved body' })
  assert.deepEqual(leftPullPlan({ id: 'req_1', pushed: 'abc', pulls: 0, body: 'x\nRequest: req_12\n' }), { do: 'cannot', why: 'its saved body names another request' })
  assert.deepEqual(leftPullPlan({ id: 'req_1', pushed: 'abc', pulls: 0, body: 'x\nRequest: req_1\n' }), { do: 'open' })
  assert.deepEqual(leftPullPlan({ id: 'a.b', pushed: 'abc', pulls: 0, body: 'Request: axb' }), { do: 'cannot', why: 'its saved body names another request' }) // the id is not a pattern
  assert.equal(leftPullNote(new Map()), null)
  assert.match(leftPullNote(new Map([[5, 'no saved body']])), /request 5 — its branch is pushed\. Request 5: no saved body\./)
  assert.match(leftPullNote(new Map([[9, 'x'], [2, 'y'], [5, 'z']])), /requests 2, 5 and 9 — their branches are/)
})

// Review 1 of job 2a: what comes from the wire or a file may be missing or wrong — the rules then hold back, never act.
test('a date it cannot read never counts as settled or as a week gone', () => {
  const r = { id: 'req_7', n: 7, state: 'ready', updatedAt: 'x', updates: [] }
  assert.equal(closesWithoutPull(r, { ids: [], ns: [] }, now), null)
  assert.ok(closesWithoutPull(r, { ids: [], ns: [] }, now, { ended: true }))
  assert.deepEqual(stopsToTidy([{ ...blocked(1, stop({ why: 'conflict' })), updatedAt: 'x' }], { requests: [], pulls: [] }, now), [])
  assert.deepEqual(stopsToTidy([blocked(1, stop({ why: 'conflict' }), { updatedAt: ago(24 * 8) })], undefined, now).map((a) => a.do), ['setAside'])
})

test('a pull count that is not known never opens a pull request', () => {
  for (const pulls of [undefined, NaN, '0', -1, 1.5]) assert.equal(leftPullPlan({ id: 'r', pushed: 'a', pulls, body: 'Request: r' }).do, 'cannot', String(pulls))
  assert.equal(leftPullPlan({ id: 'r', pushed: 'a', pulls: 0, body: undefined }).do, 'cannot')
})

test('a stored stop with fields missing is read safely', () => {
  // no retried: its first early end, tried once more
  assert.deepEqual(stopsToTidy([blocked(1, { for: 'runner', why: 'ended' })], { requests: [], pulls: [] }, now).map((a) => a.do), ['refile'])
  // no onRequest: the pull it waits on
  assert.match(stopsToTidy([blocked(1, { for: 'waiting', why: 'waiting', onPull: 5 })], { requests: [], pulls: [5] }, now)[0].words, /^Pull request #5 has merged/)
  // no whom-for: read from its words, never skipped for ever
  assert.equal(stopFor(blocked(1, { why: 'ended' }, { words: 'Which one?' })), 'owner')
  assert.equal(stopFor(blocked(1, { for: 'nobody' }, { words: 'ended' })), 'runner')
  assert.equal(movesOnWithPull(blocked(1, { for: 'runner', why: 'red' }), 3), false) // a red check on no named pull: on this one
  assert.equal(stopWhen({ for: 'runner', why: 'ended', retried: '1' }, { for: 'runner', why: 'ended' }, 'x', now).retried, 1)
  assert.deepEqual(stopWhen(null, { for: 'nobody' }, 'x', now).for, 'runner')
})

test('request and pull numbers sent as text are read', () => {
  assert.deepEqual(stopGivenFrom({ for: 'waiting', onRequest: '128' }), { for: 'waiting', why: 'waiting', onRequest: 128, onPull: null })
  assert.equal(stopGivenFrom({ for: 'waiting', onPull: '#7' }).onPull, 7)
  assert.equal(stopGivenFrom({ for: 'waiting', onPull: '7x' }).onPull, null)
})

test('the machine is read from host names of every shape', () => {
  const u = (words) => [{ at: now, state: 'working', words }]
  for (const [w, host] of [['box-a—starting', 'box-a'], ['100.64.0.1:22 now', '100.64.0.1'], ['box-a(1)', 'box-a'], ['box-a! ', 'box-a'], ['box-a.', 'box-a'], ['box.local; go', 'box.local']]) {
    assert.equal(pickedUpOn(u(`Picked up by the runner on ${w}`)), host, w)
  }
  assert.equal(pickedUpOn(undefined), null)
})

test('one bad row never takes down the status', () => {
  assert.equal(requestTitle(undefined), '')
  assert.doesNotThrow(() => statusText([{ n: 1, state: 'ready', commit: 42 }]))
  assert.match(requestText(req({ createdAt: 'x', updates: [{ at: 'x', state: 'working', words: 'Hi' }, null] })), /unknown day[\s\S]*at an unknown time, being built: Hi/)
  assert.match(reportProblem({ toString: null }, 'working'), /not a state/)
  assert.equal(cutAtWord('hello', 1), '…')
  assert.equal(closesWithoutPull({ id: 'r', n: 1, state: 'ready', updatedAt: ago(5), updates: [{ state: 'ready' }] }, { ids: [], ns: [] }, now), 'Closed — it finished with nothing to release: it said it was done')
})

test('the closing words are the last ready words, even when more followed', () => {
  const r = { id: 'r', n: 1, state: 'ready', updatedAt: ago(5), updates: [{ state: 'ready', words: 'Done: nothing to change.' }, { state: 'working', words: 'Checked again.' }] }
  assert.match(closesWithoutPull(r, { ids: [], ns: [] }, now), /Done: nothing to change\.$/)
})

test('review 2 nits: no undefined in the status, unknown pulls keep it open, an empty id opens nothing', () => {
  assert.doesNotMatch(statusText([req({ state: 'working', updates: [{ at: at(11), state: 'working' }] })]), /undefined/)
  assert.match(statusText(null), /No build requests/)
  assert.equal(closesWithoutPull({ id: 'r', n: 1, state: 'ready', updatedAt: ago(5), updates: [] }, {}, now), null)
  assert.equal(leftPullPlan({ id: '', pushed: 'a', pulls: 0, body: 'Request: ' }).do, 'cannot')
  assert.equal(leftPullPlan({ pushed: 'a', pulls: 0, body: 'Request: ' }).do, 'cannot')
})

test('S1e review 4 (pF): a run of "later" stops is a run by what happened, not by the clock — set aside a week after the first', () => {
  const H = 3_600_000, t0 = Date.parse('2026-12-01T00:00:00Z')
  let s = null, t = t0, aside = null
  for (let i = 0; i < 400 && aside === null; i++) { // each try 70 minutes after the last (another request's session ran between): still one run
    s = stopWhen(s, { for: 'runner', why: 'later' }, 'x', new Date(t).toISOString())
    const plan = stopsToTidy([{ id: 'x', n: 1, state: 'blocked', stop: s, updatedAt: s.at, updates: [] }], { requests: [], pulls: [] }, new Date(t + 15 * 60_000))
    if (plan[0]?.do === 'setAside') aside = (t - t0) / (24 * H)
    t += 70 * 60_000
  }
  assert.ok(aside !== null && aside >= 6.9 && aside <= 7.1, `set aside after ${aside} days`)
  const back = stopWhen(stopWhen(null, { for: 'runner', why: 'later' }, 'x', new Date(t0).toISOString()), { for: 'runner', why: 'later' }, 'x', new Date(t0 - 24 * H).toISOString())
  assert.equal(back.since, new Date(t0).toISOString()) // the clock stepped back: the run's start stays
  const other = stopWhen({ ...back, why: 'other' }, { for: 'runner', why: 'later' }, 'x', new Date(t0 + H).toISOString())
  assert.equal(other.since, new Date(t0 + H).toISOString()) // after a different stop: a new run
  const noSince = stopWhen({ for: 'runner', why: 'later', at: new Date(t0).toISOString() }, { for: 'runner', why: 'later' }, 'x', new Date(t0 + H).toISOString())
  assert.equal(noSince.since, new Date(t0 + H).toISOString()) // a "later" whose run ended (it reached ready): a new run
})

test('S1e review 6: a request whose row was edited on main after its session ran says so in its status — where the owner reads before shipping', () => {
  const r = req({ state: 'ready', commit: 'abc1234def', editedOnMain: 'ready:R5:ffffffffffff', openKey: 'ready:R5' })
  assert.match(statusText([r]), /its row was edited on main since its session ran/)
  assert.match(requestText(r), /Its row was edited on main since its session ran: what is built is the old words\./)
  assert.doesNotMatch(statusText([req({ state: 'ready' })]), /edited on main/)
})

test('A7: the requests pull requests name — by the body\'s Request line, and by the runner\'s branch name', () => {
  const prs = [
    { body: 'Builds it.\n\nRequest: req_0123456789ab\n', branch: 'some-branch', title: 'x' },
    { body: '', branch: 'work/2026-12-10-request-7', title: 'y' },
    { body: '', branch: 'work/2026-12-10-request-8-rebuild', title: 'y' },
    { body: 'mentions Request: req_ffffffffffff in a sentence', branch: 'feature/request-9', title: 'request 9' }, // neither counts
    { body: null, branch: null, title: null },
  ]
  assert.deepEqual(requestsPulled(prs), { ids: ['req_0123456789ab'], ns: [7, 8] })
  assert.deepEqual(requestsPulled([]), { ids: [], ns: [] })
})

test('A7 re-review: a request whose words name "PR #N" is not closed as finished with no pull request', () => {
  const now = new Date('2026-12-10T18:00:00Z')
  const r = { id: 'req_0123456789ab', n: 3, state: 'ready', updatedAt: '2026-12-10T10:00:00Z', updates: [{ state: 'ready', words: 'Done — see PR #41.' }] }
  assert.equal(closesWithoutPull(r, { ids: [], ns: [] }, now), null)
})
