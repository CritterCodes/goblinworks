import { test } from 'node:test'
import assert from 'node:assert/strict'
import { usageLimitLine, usageResetFrom, usageWait, sessionMayStart, runnerStalled, STALL_MIN, sessionsOnRestart, ADOPT_MAX_MIN, workingOrphans, sessionOverdue, SILENT_MIN, hubAddressOk, kindOf, modelFor, fallbackModelFor } from '../src/runnerRules.mjs'

test('A5: a request\'s kind — its own when it names one, a ready-list row\'s, else a build', () => {
  assert.equal(kindOf({ n: 1 }), 'build')
  assert.equal(kindOf({ n: 1, openKey: 'ready:R5' }), 'ready')
  assert.equal(kindOf({ n: 1, kind: 'records', openKey: 'ready:R5' }), 'records')
  assert.equal(kindOf({ n: 1, kind: 'Not A Kind' }), 'build')
})

test('DECISIONS 99: a filed kind is the request\'s kind; none filed is still a build', () => {
  for (const k of ['build', 'check', 'text', 'ready']) assert.equal(kindOf({ n: 3, kind: k }), k)
  assert.equal(kindOf({ n: 3, kind: null }), 'build')
  assert.equal(kindOf({ n: 3, kind: null, openKey: 'ready:R5' }), 'ready')
})

test('DECISIONS 99: a model the request names wins over its kind\'s, and is said to come from the request', () => {
  const s = { model: 'opus', models: { build: 'opus', check: 'sonnet', ready: 'sonnet', text: 'haiku' } }
  assert.deepEqual(modelFor(s, 'text'), { model: 'haiku', from: 'runner.json models.text' })
  assert.deepEqual(modelFor(s, 'check'), { model: 'sonnet', from: 'runner.json models.check' })
  assert.deepEqual(modelFor(s, 'text', { n: 1, model: 'claude-fable-5-2' }), { model: 'claude-fable-5-2', from: 'the request' })
  assert.deepEqual(modelFor({ model: null }, 'build', { model: 'claude-fable-5-2' }), { model: 'claude-fable-5-2', from: 'the request' })
  assert.deepEqual(modelFor(s, 'text', { model: null }), { model: 'haiku', from: 'runner.json models.text' })
  assert.deepEqual(modelFor(s, 'text', { model: 'not a model' }), { model: 'haiku', from: 'runner.json models.text' }) // never a stored name that is not one
})

test('A5: the model for a kind — the project\'s for that kind, else its default, else Claude Code\'s own — and where it came from', () => {
  const s = { model: 'opus', models: { ready: 'sonnet' } }
  assert.deepEqual(modelFor(s, 'ready'), { model: 'sonnet', from: 'runner.json models.ready' })
  assert.deepEqual(modelFor(s, 'build'), { model: 'opus', from: 'runner.json model' })
  assert.deepEqual(modelFor({ model: null, models: {} }, 'build'), { model: null, from: 'Claude Code\'s default' })
  assert.deepEqual(modelFor({ model: null }, 'build'), { model: null, from: 'Claude Code\'s default' })
})

test('A5: a fallback model only for a session that failed before any output — never after, never twice, never for usage', () => {
  const failed = { code: 1, output: false, words: 'API Error: model not found', model: 'opus', fallback: 'sonnet', fellBack: false, stopped: false }
  assert.equal(fallbackModelFor(failed), 'sonnet')
  assert.equal(fallbackModelFor({ ...failed, output: true }), null) // it had started working: its work is not thrown away
  assert.equal(fallbackModelFor({ ...failed, code: 0 }), null)
  assert.equal(fallbackModelFor({ ...failed, code: null }), null) // how it ended is not known
  assert.equal(fallbackModelFor({ ...failed, fellBack: true }), null) // once
  assert.equal(fallbackModelFor({ ...failed, fallback: null }), null)
  assert.equal(fallbackModelFor({ ...failed, fallback: 'opus' }), null) // the same model again is no fallback
  assert.equal(fallbackModelFor({ ...failed, stopped: true }), null) // the runner stopped it
  assert.equal(fallbackModelFor({ ...failed, words: "You've hit your 5-hour limit · resets 3pm (America/Chicago)" }), null) // usage: paused, not switched
  assert.equal(fallbackModelFor({ ...failed, model: null }), 'sonnet') // Claude Code's default failed: the named fallback
})

test('a usage limit is read only from a short last line', () => {
  for (const l of ["You're out of usage credits", "You've hit your 5-hour limit · resets 3pm (America/Chicago)", 'Claude AI usage limit reached|1765400000', 'API Error: 429 rate limit', 'Credit balance is too low'])
    assert.equal(usageLimitLine(`work\n${l}\n\n`), l, l)
  assert.equal(usageLimitLine("You've hit your limit\nDone: opened the pull request."), null) // finished after it
  assert.equal(usageLimitLine(`I added a usage limit check ${'x'.repeat(200)}`), null) // too long to be the death line
  assert.equal(usageLimitLine(''), null); assert.equal(usageLimitLine(undefined), null)
})

test('when a limit resets', () => {
  const now = new Date('2026-12-10T18:00:00Z') // noon in Chicago
  assert.equal(usageResetFrom('resets 3pm (America/Chicago)', now).toISOString(), '2026-12-10T21:00:00.000Z')
  assert.equal(usageResetFrom('resets 9am (America/Chicago)', now).toISOString(), '2026-12-11T15:00:00.000Z') // tomorrow
  assert.equal(usageResetFrom('resets 12:30pm', now, 'UTC').toISOString(), '2026-12-11T12:30:00.000Z')
  assert.equal(usageResetFrom('resets Mon 9am (UTC)', now).toISOString(), '2026-12-14T09:00:00.000Z') // 2026-12-10 is a Thursday
  assert.equal(usageResetFrom('resets Dec 9, 1am (UTC)', now).toISOString(), '2026-12-09T01:00:00.000Z') // just past: kept, the wait is the least
  assert.equal(usageResetFrom('resets Dec 12, 1am (UTC)', now).toISOString(), '2026-12-12T01:00:00.000Z')
  assert.equal(usageResetFrom('usage limit reached|1765400000', now).getTime(), 1765400000 * 1000)
  assert.equal(usageResetFrom('resets 13pm', now), null); assert.equal(usageResetFrom('no time said', now), null)
  assert.equal(usageResetFrom('resets 3pm (Not/AZone)', now, 'UTC').toISOString(), '2026-12-11T15:00:00.000Z') // unknown zone: the default; 15:00 UTC is past, so tomorrow
})

test('how long the runner waits: a minute after the reset, bounded', () => {
  const now = new Date('2026-12-10T18:00:00Z')
  assert.equal(usageWait(now, 'resets 3pm (America/Chicago)').until.toISOString(), '2026-12-10T21:01:00.000Z')
  assert.equal(usageWait(now, 'limit reached').until.getTime(), now.getTime() + 30 * 60_000)
  assert.equal(usageWait(now, 'usage limit reached|1765389700').until.getTime(), now.getTime() + 3 * 60_000) // already past: the least
  assert.equal(usageWait(now, 'usage limit reached|1999999999').until.getTime(), now.getTime() + 8 * 86_400_000) // never for ever
  assert.match(usageWait(now, 'x').words, /waits until 2026-12-10 18:30 UTC/)
})

test('no session starts in a pause; an unreadable pause is none', () => {
  assert.equal(sessionMayStart(100, 200), false); assert.equal(sessionMayStart(200, 200), true)
  assert.equal(sessionMayStart(100, NaN), true); assert.equal(sessionMayStart(100, undefined), true)
})

test('a stalled loop, unless a long step beats', () => {
  const m = 60_000
  assert.equal(runnerStalled(0, (STALL_MIN + 1) * m), true)
  assert.equal(runnerStalled(0, (STALL_MIN + 1) * m, 10 * m), false)
  assert.equal(runnerStalled(0, STALL_MIN * m), false)
})

test('a restart: young sessions adopted, old or unknown ones stopped, gone ones handed back', () => {
  const working = [{ id: 'a', n: 1, host: 'me' }, { id: 'b', n: 2, host: 'me' }, { id: 'c', n: 3, host: 'me' }, { id: 'd', n: 4, host: 'other' }, { id: 'e', n: 5, host: 'me' }, { id: 'f', n: 6, host: 'other' }]
  const live = [{ n: 1, pid: 11, ageMin: 30 }, { n: 2, pid: 12, ageMin: ADOPT_MAX_MIN + 1 }, { n: 9, pid: 19, ageMin: 5 }, { n: 5, pid: 15, ageMin: 1 }]
  const r = sessionsOnRestart(working, live, [1, 2, 3, 6, 9], new Set(['e']), 'me')
  assert.deepEqual(r.adopt.map((x) => x.n), [1])
  assert.deepEqual(r.stop.map((x) => [x.n, x.id]).sort(), [[2, 'b'], [9, null]])
  assert.deepEqual(r.ended.map((x) => x.n), [3]) // 6: a stale folder here, picked up elsewhere; 4: another machine's
  assert.deepEqual(sessionsOnRestart([{ id: 'x', n: 7 }], [], [7]).ended.map((x) => x.n), [7]) // who picked it up unknown: the folder says
})

test('orphans between restarts: only this machine\'s, unwatched, no session, silent long enough — a pull request is afterSession\'s to read', () => {
  const now = new Date('2026-12-10T18:00:00Z'), old = '2026-12-10T15:00:00Z', fresh = '2026-12-10T17:30:00Z'
  const w = [
    { id: 'a', n: 1, host: 'me', since: old, openPull: false },
    { id: 'b', n: 2, host: 'me', since: fresh, openPull: false },
    { id: 'c', n: 3, host: 'me', since: old, openPull: true },
    { id: 'd', n: 4, host: 'me', since: old }, // an older hub that does not say
    { id: 'e', n: 5, host: 'other', since: old, openPull: false },
    { id: 'f', n: 6, host: 'me', since: old, openPull: false },
    { id: 'g', n: 7, host: 'me', since: old, openPull: false },
    { id: 'h', n: 8, host: 'me', since: 'bad', openPull: false },
  ]
  // review 1: an orphan with a pull request is handed to afterSession too (it marks it ready), never skipped for ever
  assert.deepEqual(workingOrphans(w, { host: 'me', live: [6], watched: new Set(['g']), now }).map((x) => x.n), [1, 3, 4])
})

test('review 1: a hung session is ended — past eight hours, or silent (no report, no log) two hours', () => {
  const now = new Date('2026-12-10T18:00:00Z').getTime(), h = 3_600_000
  assert.equal(sessionOverdue({ startedAt: now - h, lastWordAt: now - 10 * 60_000, logAt: 0 }, now), null)
  assert.match(sessionOverdue({ startedAt: now - 9 * h, lastWordAt: now, logAt: now }, now), /eight hours/)
  assert.match(sessionOverdue({ startedAt: now - 3 * h, lastWordAt: now - 2.5 * h, logAt: now - 3 * h }, now), /two hours/)
  assert.equal(sessionOverdue({ startedAt: now - 3 * h, lastWordAt: now - 2.5 * h, logAt: now - 60_000 }, now), null) // its log still moves
  assert.equal(sessionOverdue({ startedAt: now - 30 * 60_000, lastWordAt: NaN, logAt: NaN }, now), null) // young: silence counts from its start
  assert.equal(SILENT_MIN, 120)
})

test('review 1: clock changes, the year, wordings, two sessions for one request', () => {
  const at = (line, now, zone) => usageResetFrom(line, new Date(now), zone)?.toISOString() ?? null
  // spring forward: Sunday is 23 hours long and is not skipped
  assert.equal(at('resets 3:30am (Europe/Berlin)', '2027-03-27T22:00:00Z'), '2027-03-28T01:30:00.000Z')
  assert.equal(at('resets Sun 2:30am (Europe/Berlin)', '2027-03-25T22:00:00Z'), '2027-03-28T01:30:00.000Z') // in the gap: 3:30 CEST
  assert.equal(at('resets 3:30am (America/Chicago)', '2027-03-14T05:30:00Z'), '2027-03-14T08:30:00.000Z')
  // a repeated hour: the later
  assert.equal(at('resets 1:30am (America/Chicago)', '2027-11-07T05:00:00Z'), '2027-11-07T07:30:00.000Z')
  assert.equal(at('resets 2:30am (Europe/Berlin)', '2027-10-30T22:00:00Z'), '2027-10-31T01:30:00.000Z')
  // a date just past stays in its year
  assert.equal(at('resets Dec 31, 11pm (UTC)', '2027-01-01T00:30:00Z'), '2026-12-31T23:00:00.000Z')
  assert.equal(usageWait(new Date('2027-01-01T00:30:00Z'), 'resets Dec 31, 11pm (UTC)').until.toISOString(), '2027-01-01T00:33:00.000Z')
  assert.equal(at('resets Jan 1, 1am (UTC)', '2026-12-31T20:00:00Z'), '2027-01-01T01:00:00.000Z')
  assert.equal(at('resets Feb 30, 1am (UTC)', '2026-12-31T20:00:00Z'), null)
  // far from UTC
  assert.equal(at('resets 9am (Asia/Kathmandu)', '2026-12-10T00:00:00Z'), '2026-12-10T03:15:00.000Z')
  // wordings
  for (const no of ['Fixed the usage limit check.', 'Done: hit the API limit in tests, retried.', 'Merged PR #429 with rate shaping'])
    assert.equal(usageLimitLine(no), null, no)
  for (const yes of ['API Error: 429 Too Many Requests', 'Error: Request rejected (429)', `API Error: 429 {"type":"error","error":{"type":"rate_limit_error","message":"${'x'.repeat(120)}"}}`, '5-hour limit reached ∙ resets 3pm'])
    assert.equal(usageLimitLine(yes), yes, yes)
  // two sessions for one request: the youngest adopted, the other stopped
  const r = sessionsOnRestart([{ id: 'a', n: 1, host: 'me' }], [{ n: 1, pid: 1, ageMin: 50 }, { n: 1, pid: 2, ageMin: 5 }], [1], undefined, 'me')
  assert.deepEqual(r.adopt.map((x) => x.pid), [2]); assert.deepEqual(r.stop.map((x) => [x.pid, x.again]), [[1, true]]); assert.deepEqual(r.ended, [])
  assert.deepEqual(workingOrphans([{ id: 'a', n: 1, host: 'me', since: '2026-01-01T00:00:00Z', openPull: false }], { host: 'me', now: new Date('2026-12-10T00:00:00Z') }).length, 1)
})

test('review 2: narrower limit wordings, one hand-back per request', () => {
  for (const no of ['Fixed error handling for 429 responses.', 'Added a limit that resets at midnight.', 'Done; the rate limit resets each minute.', "You've used 90% of your weekly limit · resets Mon 9am"])
    assert.equal(usageLimitLine(no), null, no)
  for (const yes of ["You're out of extra usage · resets 3pm", "You've hit your weekly limit · resets Mon 9am (UTC)", 'Error: 429 rate limited'])
    assert.equal(usageLimitLine(yes), yes, yes)
  assert.equal(usageResetFrom('resets Feb 29, 1am (UTC)', new Date('2026-03-10T00:00:00Z')), null) // 2025–2027: no Feb 29, never Mar 1
  const r = sessionsOnRestart([{ id: 'a', n: 1, host: 'me' }], [{ n: 1, pid: 1, ageMin: 900 }, { n: 1, pid: 2, ageMin: 901 }], [1], undefined, 'me')
  assert.deepEqual(r.stop.map((x) => [x.pid, !!x.again]), [[1, false], [2, true]])
})

test('review 3: warnings, 100%, a date far off', () => {
  assert.equal(usageLimitLine('Approaching usage limit · resets 3pm'), null)
  assert.equal(usageLimitLine("You've used 95% of your session limit · resets 3pm"), null)
  const full = "You've used 100% of your session limit · resets 3pm"
  assert.equal(usageLimitLine(full), full)
  assert.equal(usageLimitLine('Wrote tests: limit reached returns 429.'), null)
  for (const yes of ['5-hour limit reached ∙ resets 3pm', 'Weekly limit reached', 'Claude AI usage limit reached|1765400000']) assert.equal(usageLimitLine(yes), yes, yes)
  assert.equal(usageResetFrom('resets Feb 29, 1am (UTC)', new Date('2027-02-20T00:00:00Z')), null)
  assert.equal(usageResetFrom('resets Jun 10, 1am (UTC)', new Date('2026-12-10T00:00:00Z')), null)
})

test('disk: under 20 GB free, finished worktrees go oldest first until there is room; unsaved work never', async () => {
  const { diskPlan, DISK_MIN_BYTES } = await import('../src/runnerRules.mjs')
  const G = 1024 ** 3
  const fs = [
    { name: 'request-1', running: false, settled: true, bytes: 3 * G, at: 1 },
    { name: 'request-2', running: false, settled: false, bytes: 50 * G, at: 0 }, // unpushed work: kept whatever its size
    { name: 'request-3', running: true, settled: true, bytes: 3 * G, at: 0 },
    { name: 'request-4', running: false, settled: true, bytes: 3 * G, at: 2 },
    { name: 'request-5', running: false, settled: true, bytes: 3 * G, at: 3 },
  ]
  assert.deepEqual(diskPlan(30 * G, fs), { remove: [], start: true, words: '' }) // room: nothing cleared
  assert.deepEqual(diskPlan(15 * G, fs).remove, ['request-1', 'request-4']) // 15 + 3 + 3 = 21
  const short = diskPlan(5 * G, fs)
  assert.deepEqual(short.remove, ['request-1', 'request-4', 'request-5']); assert.equal(short.start, false)
  assert.match(short.words, /about 14 GB free/)
  assert.equal(diskPlan(DISK_MIN_BYTES, []).start, true)
})

test('review 1 nit: the hub\'s address is checked whole — scheme, host and port only', () => {
  for (const ok of ['http://hub:8790', 'https://hub.example.ts.net', 'http://100.64.0.1:8790/']) assert.equal(hubAddressOk(ok), true, ok)
  for (const bad of ['http://user:pw@hub:8790', 'http://a@b', 'ftp://hub', 'http://hub/path', 'http://hub?x=1', 'http://hub#x', 'hub:8790', '', undefined, 'http://hub :1']) assert.equal(hubAddressOk(bad), false, String(bad))
})
