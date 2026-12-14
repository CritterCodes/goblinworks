// DECISIONS 88: a job's cost as what the subscription pays — the setting, the arithmetic, overlap splitting, resets.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseSubscriptions, dollarsPerWeekPoint, readingOf, jobUsage, pruneUsage, usageWords, readListing, usageFailure, USAGE_READ_MS } from '../src/jobUsage.mjs'

const T = (s) => Date.parse(`2026-12-13T${s}:00Z`)
const W5 = '2026-12-13T15:00:00Z', W7 = '2026-12-18T09:00:00Z'
/** A reading as readingOf makes them (made-up accounts only). */
const R = (at, five, week, { key = 'Account 1', r5 = W5, r7 = W7, ...more } = {}) =>
  ({ at: T(at), key, label: key, ...more, fiveHour: { pct: five, resetsAt: r5 }, week: { pct: week, resetsAt: r7 } })
const SUB = parseSubscriptions('3x40')

test('the setting: "3x40" and "1x200" read; unset or empty is no setting; bad values refused with a clear message', () => {
  assert.deepEqual(parseSubscriptions('3x40'), { accounts: 3, monthlyUsd: 40 })
  assert.deepEqual(parseSubscriptions('1x200'), { accounts: 1, monthlyUsd: 200 })
  assert.deepEqual(parseSubscriptions(' 2 x 17.5 '), { accounts: 2, monthlyUsd: 17.5 })
  assert.equal(parseSubscriptions(undefined), null)
  assert.equal(parseSubscriptions(''), null)
  assert.equal(parseSubscriptions('  '), null)
  for (const bad of ['40', '3x', 'x40', '0x40', '3x0', '3x-40', '-1x40', 'threex40', '3x40x2', '1.5x40', '3*40', '3x$40', '3x1e9'])
    assert.throws(() => parseSubscriptions(bad), (e) => /GOBLIN_SUBSCRIPTIONS/.test(e.message) && /"3x40"/.test(e.message) && e.message.includes(`"${bad}"`), bad)
})

test('the arithmetic: a weekly point costs monthly × 12 ÷ 52 ÷ 100 (about $0.09 at $40)', () => {
  assert.equal(dollarsPerWeekPoint(40), 40 * 12 / 52 / 100)
  assert.equal(Math.round(dollarsPerWeekPoint(40) * 1000) / 1000, 0.092)
  const u = jobUsage('a', { readings: [R('10:00', 10, 20), R('11:00', 22, 30)], spans: { a: { from: T('10:00'), to: T('11:00') } }, subscriptions: SUB })
  assert.deepEqual(u, { account: 'Account 1', fiveHourPts: 12, weekPts: 10, dollars: 0.92 })
  const big = jobUsage('a', { readings: [R('10:00', 10, 20), R('11:00', 22, 30)], spans: { a: { from: T('10:00'), to: T('11:00') } }, subscriptions: parseSubscriptions('1x200') })
  assert.equal(big.dollars, 4.62) // 10 × 200 × 12 / 52 / 100
})

test('no setting: no dollars, only usage points', () => {
  const u = jobUsage('a', { readings: [R('10:00', 10, 20), R('11:00', 22, 30)], spans: { a: { from: T('10:00'), to: T('11:00') } }, subscriptions: null })
  assert.deepEqual(u, { account: 'Account 1', fiveHourPts: 12, weekPts: 10, dollars: null })
  assert.equal(usageWords(u), '10 weekly points, 12 5-hour points')
  assert.equal(usageWords({ ...u, dollars: 0.92 }), '10 weekly points ($0.92), 12 5-hour points')
})

test('overlap: the change while two sessions ran is split evenly between them', () => {
  // a 10:00–12:00, b 11:00–13:00; readings at every start and end
  const readings = [R('10:00', 0, 10), R('11:00', 4, 12), R('12:00', 10, 18), R('13:00', 12, 19)]
  const spans = { a: { from: T('10:00'), to: T('12:00') }, b: { from: T('11:00'), to: T('13:00') } }
  const a = jobUsage('a', { readings, spans, subscriptions: null }), b = jobUsage('b', { readings, spans, subscriptions: null })
  assert.equal(a.weekPts, 2 + 3); assert.equal(b.weekPts, 3 + 1)   // 10→12 alone, 12→18 halved, 18→19 alone
  assert.equal(a.fiveHourPts, 4 + 3); assert.equal(b.fiveHourPts, 3 + 2)
  assert.equal(a.weekPts + b.weekPts, 19 - 10) // nothing lost, nothing counted twice
})

test('overlap: three at once, and a reading missing at another session\'s start (split by time)', () => {
  const spans = { a: { from: T('10:00'), to: T('11:00') }, b: { from: T('10:00'), to: T('11:00') }, c: { from: T('10:00'), to: T('11:00') } }
  const readings = [R('10:00', 0, 0), R('11:00', 0, 3)]
  for (const id of ['a', 'b', 'c']) assert.equal(jobUsage(id, { readings, spans, subscriptions: null }).weekPts, 1)
  // b's start was not read: from 10:00 to 12:00 a ran alone for half the time and shared it for the other half
  const s2 = { a: { from: T('10:00'), to: T('12:00') }, b: { from: T('11:00'), to: T('13:00') } }
  const r2 = [R('10:00', 0, 0), { at: T('11:00'), failed: true }, R('12:00', 0, 8), R('13:00', 0, 10)]
  assert.equal(jobUsage('a', { readings: r2, spans: s2, subscriptions: null }).weekPts, 6) // 8 × (1 + ½)/2
})

test('a reset mid-job is said, never a wrong number; the other window still counts', () => {
  const spans = { a: { from: T('10:00'), to: T('16:00') } }
  // the 5-hour window reset at 15:00 (a new window ends later); the week did not
  const u = jobUsage('a', { readings: [R('10:00', 80, 20), R('16:00', 5, 26, { r5: '2026-12-13T20:00:00Z' })], spans, subscriptions: SUB })
  assert.equal(u.fiveHourPts, null); assert.equal(u.weekPts, 6); assert.equal(u.dollars, 0.55)
  assert.equal(u.note, '5-hour: unknown: the window reset')
  // the weekly window reset: no weekly points, no dollars
  const L5 = '2026-12-13T19:00:00Z'
  const w = jobUsage('a', { readings: [R('10:00', 10, 95, { r5: L5 }), R('16:00', 20, 2, { r5: L5, r7: '2026-12-25T09:00:00Z' })], spans, subscriptions: SUB })
  assert.equal(w.weekPts, null); assert.equal(w.dollars, null); assert.equal(w.fiveHourPts, 10)
  assert.equal(w.note, 'weekly: unknown: the window reset')
  // a reset time already past at the next reading is a reset too, even with no new time named
  const p = jobUsage('a', { readings: [R('10:00', 30, 20), R('16:00', 35, 21, { r5: null })], spans, subscriptions: null })
  assert.equal(p.fiveHourPts, null)
})

test('an account switch during the job is said, never a wrong number', () => {
  const spans = { a: { from: T('10:00'), to: T('11:00') } }
  const u = jobUsage('a', { readings: [R('10:00', 10, 20), R('11:00', 2, 3, { key: 'Account 2' })], spans, subscriptions: SUB })
  assert.deepEqual(u, { account: 'Account 1 → Account 2', fiveHourPts: null, weekPts: null, dollars: null, note: 'unknown: the account switched during the job' })
})

test('usage not read at the start or the end is said', () => {
  const spans = { a: { from: T('10:00'), to: T('11:00') } }
  assert.equal(jobUsage('a', { readings: [{ at: T('10:00'), failed: true }, R('11:00', 2, 3)], spans, subscriptions: SUB }).note, 'unknown: usage was not read at the job\'s start')
  assert.equal(jobUsage('a', { readings: [R('10:00', 2, 3), { at: T('11:00'), failed: true }], spans, subscriptions: SUB }).note, 'unknown: usage was not read at the job\'s end')
  assert.equal(jobUsage('zz', { readings: [], spans, subscriptions: SUB }), null)
})

test('readingOf: the active account of `claude-swap list --json`, named "Account <number>" (label and key), never its email or alias', () => {
  const listing = { accounts: [
    { number: 1, email: 'pat@example.com', active: false, usage: { fiveHour: { pct: 1, resetsAt: W5 }, sevenDay: { pct: 2, resetsAt: W7 } } },
    { number: 2, email: 'sam.lee@example.net', alias: 'sam', organizationUuid: 'org-1', active: true, usageFetchedAt: '2026-12-13T09:59:00Z', usage: { fiveHour: { pct: 42, resetsAt: W5 }, sevenDay: { pct: 30, resetsAt: W7 } } },
  ] }
  const r = readingOf(listing, T('10:00'))
  assert.deepEqual(r, { at: T('10:00'), key: 'Account 2', label: 'Account 2', fetchedAt: T('09:59'), fiveHour: { pct: 42, resetsAt: W5 }, week: { pct: 30, resetsAt: W7 } })
  assert.ok(!JSON.stringify(r).includes('@') && !JSON.stringify(r).includes('sam'), 'nothing of the address or alias kept')
  assert.deepEqual(readingOf({ accounts: [] }, T('10:00')), { at: T('10:00'), failed: true })
  assert.deepEqual(readingOf(null, T('10:00')), { at: T('10:00'), failed: true })
  // no number to name it by: not read (never named by its email instead)
  const unnamed = { accounts: [{ email: 'pat@example.com', active: true, usage: listing.accounts[1].usage }] }
  assert.deepEqual(readingOf(unnamed, T('10:00')), { at: T('10:00'), failed: true })
})

test('review 1 of #23: no fresh reading, only claude-swap\'s last good one: marked stale, with when it was fetched', () => {
  const stale = { accounts: [{ number: 3, active: true, usage: null, lastGoodFetchedAt: '2026-12-13T08:00:00Z', lastGoodUsage: { fiveHour: { pct: 5, resetsAt: W5 }, sevenDay: { pct: 6, resetsAt: W7 } } }] }
  const r = readingOf(stale, T('10:00'))
  assert.equal(r.stale, true); assert.equal(r.fetchedAt, T('08:00')); assert.equal(r.week.pct, 6)
  const noTime = readingOf({ accounts: [{ ...stale.accounts[0], lastGoodFetchedAt: undefined }] }, T('10:00'))
  assert.equal(noTime.stale, true); assert.equal(noTime.fetchedAt, null)
})

test('review 1 of #23: the same old reading at a job\'s start and end is unknown, never 0 points and $0', () => {
  const spans = { a: { from: T('10:00'), to: T('11:00') } }
  const old = { stale: true, fetchedAt: T('08:00') }
  // the end's only reading is the last good one, fetched before the job started
  const u = jobUsage('a', { readings: [R('10:00', 10, 20), R('11:00', 10, 20, old)], spans, subscriptions: SUB })
  assert.deepEqual(u, { account: 'Account 1', fiveHourPts: null, weekPts: null, dollars: null, note: 'unknown: no fresh usage at the job\'s end (Claude Swap\'s last good reading is from before it started)' })
  assert.equal(jobUsage('a', { readings: [R('10:00', 10, 20, old), R('11:00', 10, 20, old)], spans, subscriptions: SUB }).weekPts, null)
  // a stale reading at the start may be from any time before it: unknown too
  assert.equal(jobUsage('a', { readings: [R('10:00', 10, 20, old), R('11:00', 12, 22)], spans, subscriptions: SUB }).note, 'unknown: no fresh usage at the job\'s start (only Claude Swap\'s last good reading, of unknown age)')
  // unknown fetch time at the end: unknown
  assert.equal(jobUsage('a', { readings: [R('10:00', 10, 20), R('11:00', 12, 22, { stale: true, fetchedAt: null })], spans, subscriptions: SUB }).weekPts, null)
  // the last good reading was fetched during the job: it counts (as any reading a few minutes old)
  assert.equal(jobUsage('a', { readings: [R('10:00', 10, 20), R('11:00', 12, 22, { stale: true, fetchedAt: T('10:50') })], spans, subscriptions: SUB }).weekPts, 2)
  // a stale reading between (another session's start) is passed over: the stretch is split by time instead
  const s2 = { a: { from: T('10:00'), to: T('12:00') }, b: { from: T('11:00'), to: T('13:00') } }
  const r2 = [R('10:00', 0, 0), R('11:00', 0, 0, old), R('12:00', 0, 8), R('13:00', 0, 10)]
  assert.equal(jobUsage('a', { readings: r2, spans: s2, subscriptions: null }).weekPts, 6)
})

test('review 1 of #23: reading claude-swap: at most 5 s, and a failure is said in fixed words (nothing of its output, which can carry addresses)', async () => {
  assert.ok(USAGE_READ_MS <= 5000)
  const calls = []
  const exec = (r) => async (cmd, args, timeout) => { calls.push([cmd, args, timeout]); return r }
  assert.deepEqual(await readListing(exec({ code: 0, out: '{"accounts":[]}', err: '' }), ['cswap', 'list', '--json']), { accounts: [] })
  assert.deepEqual(calls[0], ['cswap', ['list', '--json'], USAGE_READ_MS])
  const why = async (r) => { try { await readListing(exec(r), ['cswap', 'list', '--json']) } catch (e) { return usageFailure(e) } return 'no throw' }
  assert.equal(await why({ code: 2, out: '', err: 'pat@example.com: not signed in' }), 'claude-swap exited with status 2')
  assert.equal(await why({ code: null, out: '', err: 'killed' }), 'claude-swap did not answer within 5 s')
  assert.equal(await why({ code: 0, out: '{"email":"pat@example.com",', err: '' }), 'claude-swap\'s answer was not JSON')
  // anything else thrown: fixed words, and never its message
  assert.equal(usageFailure(new Error('pat@example.com')), 'it could not be read')
})

test('pruneUsage: keeps what a running session still needs, drops the rest', () => {
  const u = { readings: [R('09:00', 0, 0), R('10:00', 0, 0), R('11:00', 0, 1), R('12:00', 0, 2)],
    spans: { old: { from: T('09:00'), to: T('10:00') }, live: { from: T('10:30') }, done: { from: T('10:00'), to: T('12:00') } } }
  pruneUsage(u, T('12:00'))
  assert.deepEqual(Object.keys(u.spans).sort(), ['done', 'live']) // done ended after live began: it still shares live's time
  assert.deepEqual(u.readings.map((r) => r.at), [T('10:00'), T('11:00'), T('12:00')]) // from the reading before live's start
  delete u.spans.live; pruneUsage(u, T('12:00'))
  assert.deepEqual(u, { readings: [], spans: {} })
  // a span left open far longer than any session runs is gone
  const v = { readings: [R('10:00', 0, 0)], spans: { lost: { from: T('10:00') - 13 * 3600_000 } } }
  pruneUsage(v, T('10:00'))
  assert.deepEqual(v, { readings: [], spans: {} })
})
