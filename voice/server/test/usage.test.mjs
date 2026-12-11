// Claude usage on the dashboard (2026-12-11): the daily math, the frame, the command, the poller. Made-up accounts only.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, chmodSync, readdirSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { usageCommand, recordSample, weekOf, buildFrame, labelOf, UsageMonitor } from '../src/usage.mjs'
import { closeAfter } from './support.mjs'

const utcDay = ts => new Date(ts).toISOString().slice(0, 10)
const T = s => Date.parse(s)
const RESET1 = '2026-12-14T09:00:00Z', RESET2 = '2026-12-21T09:00:00Z'

/** A made-up `claude-swap list --json`. */
function listing({ at = '2026-12-11T10:00:00Z', weekA = 30, weekB = 5, resetA = RESET1 } = {}) {
  return {
    schemaVersion: 1, activeAccountNumber: 1,
    accounts: [
      { number: 1, email: 'pat@example.com', alias: 'work', organizationName: 'Example Org', active: true, usageStatus: 'ok',
        usage: { fiveHour: { pct: 42, resetsAt: '2026-12-11T12:00:00Z', countdown: '2h' },
          sevenDay: { pct: weekA, resetsAt: resetA, countdown: '3d', expectedPct: 20, aheadOfPace: true, projectedExhaustionAt: '2026-12-13T16:00:00Z', willLastToReset: false },
          scoped: [{ name: 'Opus', pct: 12, resetsAt: resetA, countdown: '3d' }] },
        plan: { label: 'Max 20x' }, usageFetchedAt: at, usageAgeSeconds: 30 },
      { number: 2, email: 'sam.lee@example.net', organizationName: 'Another Org', active: false, usageStatus: 'token_expired', usage: null,
        lastGoodUsage: { fiveHour: { pct: 0, resetsAt: '2026-12-11T15:00:00Z' }, sevenDay: { pct: weekB, resetsAt: '2026-12-16T00:00:00Z' } },
        lastGoodFetchedAt: at, lastGoodAgeSeconds: 600, plan: { label: 'Pro' } },
    ],
  }
}

test('the command: GOBLIN_USAGE_CMD wins (split, no shell), "off" turns it off, else claude-swap when found, else none', () => {
  const none = () => false
  assert.deepEqual(usageCommand({ GOBLIN_USAGE_CMD: '/opt/cs list --json' }, { exists: none }), ['/opt/cs', 'list', '--json'])
  assert.equal(usageCommand({ GOBLIN_USAGE_CMD: 'off' }, { exists: () => true }), null)
  assert.equal(usageCommand({ PATH: '/a:/b' }, { exists: none, home: '/h' }), null)
  assert.deepEqual(usageCommand({ PATH: '/a:/b' }, { exists: p => p === '/b/claude-swap', home: '/h' }), ['/b/claude-swap', 'list', '--json'])
  assert.deepEqual(usageCommand({ PATH: '/a' }, { exists: p => p === '/h/.local/bin/claude-swap', home: '/h' }), ['/h/.local/bin/claude-swap', 'list', '--json'])
})

test('a label is the alias, else the email before the @', () => {
  assert.equal(labelOf({ alias: 'work', email: 'pat@example.com', number: 1 }), 'work')
  assert.equal(labelOf({ email: 'sam.lee@example.net', number: 2 }), 'sam.lee')
  assert.equal(labelOf({ number: 3 }), 'Account 3')
})

test('today is the rise in the weekly pct since midnight; a new reading of the same fetch counts once', () => {
  const s = {}
  recordSample(s, 'a', { pct: 20, resetsAt: RESET1 }, T('2026-12-10T22:00:00Z'), utcDay)   // yesterday: the first look, no rise
  recordSample(s, 'a', { pct: 24, resetsAt: RESET1 }, T('2026-12-10T23:00:00Z'), utcDay)   // +4 yesterday
  recordSample(s, 'a', { pct: 25, resetsAt: RESET1 }, T('2026-12-11T01:00:00Z'), utcDay)   // +1 over midnight: half each day
  recordSample(s, 'a', { pct: 31, resetsAt: RESET1 }, T('2026-12-11T05:00:00Z'), utcDay)   // +6 today
  recordSample(s, 'a', { pct: 31, resetsAt: RESET1 }, T('2026-12-11T05:00:00Z'), utcDay)   // the same reading again
  recordSample(s, 'a', { pct: 30, resetsAt: RESET1 }, T('2026-12-11T06:00:00Z'), utcDay)   // a dip is not negative use
  recordSample(s, 'a', { pct: 33, resetsAt: RESET1 }, T('2026-12-11T07:00:00Z'), utcDay)   // +3 from the dip
  assert.equal(s.a.days['2026-12-10'], 4.5)
  assert.equal(s.a.days['2026-12-11'], 9.5)
})

test('a weekly reset in between: today counts from the reset (the new pct is all new use)', () => {
  const s = {}
  recordSample(s, 'a', { pct: 90, resetsAt: RESET1 }, T('2026-12-14T07:00:00Z'), utcDay)
  recordSample(s, 'a', { pct: 95, resetsAt: RESET1 }, T('2026-12-14T08:00:00Z'), utcDay)   // +5
  recordSample(s, 'a', { pct: 3, resetsAt: RESET2 }, T('2026-12-14T10:00:00Z'), utcDay)    // reset at 09:00, then +3
  recordSample(s, 'a', { pct: 7, resetsAt: RESET2 }, T('2026-12-14T11:00:00Z'), utcDay)    // +4
  assert.equal(s.a.days['2026-12-14'], 12)
  // a reset time that only drifts by seconds is the same window
  recordSample(s, 'a', { pct: 8, resetsAt: '2026-12-21T09:00:30Z' }, T('2026-12-14T12:00:00Z'), utcDay)
  assert.equal(s.a.days['2026-12-14'], 13)
})

test('a gap in readings across midnight is shared out over the days by time, not all put on the last day (review)', () => {
  const s = {}
  recordSample(s, 'a', { pct: 20, resetsAt: RESET1 }, T('2026-12-08T18:00:00Z'), utcDay)
  recordSample(s, 'a', { pct: 56, resetsAt: RESET1 }, T('2026-12-10T06:00:00Z'), utcDay)   // 36 h off: 6 h, 24 h, 6 h
  assert.equal(s.a.days['2026-12-08'], 6); assert.equal(s.a.days['2026-12-09'], 24); assert.equal(s.a.days['2026-12-10'], 6)
})

test('a bad listing or a damaged usage.json never throws out of the poller (review)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'usage-bad-')), file = join(dir, 'usage.json')
  writeFileSync(file, JSON.stringify({ accounts: { k: { days: null, last: 'x' } } }))
  const logs = []
  const m = new UsageMonitor({ cmd: ['fake'], file, log: l => logs.push(l), run: async () => JSON.stringify({ accounts: [null, 'x', 7, listing().accounts[0]] }) })
  await m.poll()
  assert.equal(m.frame.accounts.length, 1)
  writeFileSync(file, JSON.stringify({ accounts: 'x' }))
  const m2 = new UsageMonitor({ cmd: ['fake'], file, run: async () => JSON.stringify(listing()) })
  await m2.poll()
  assert.equal(m2.frame.accounts.length, 2)
})

test('days are kept for about a week; the 7-day row is oldest first, today last, empty days 0', () => {
  const s = {}
  for (let d = 1; d <= 12; d++) {
    const day = String(d).padStart(2, '0')
    recordSample(s, 'a', { pct: d * 2, resetsAt: RESET1 }, T(`2026-12-${day}T12:00:00Z`), utcDay)
  }
  assert.ok(Object.keys(s.a.days).length <= 8)
  assert.ok(!('2026-12-02' in s.a.days))
  const week = weekOf(s.a, T('2026-12-14T08:00:00Z'), utcDay)
  assert.deepEqual(week.map(w => w.day), ['2026-12-08', '2026-12-09', '2026-12-10', '2026-12-11', '2026-12-12', '2026-12-13', '2026-12-14'])
  assert.deepEqual(week.map(w => w.pct), [2, 2, 2, 2, 1, 0, 0])   // noon to noon: half of each rise on each day
})

test('the frame: one row per account, labels not emails, pace and scoped limits, last-good usage marked stale', () => {
  const s = {}
  const raw = listing()
  const now = T('2026-12-11T10:05:00Z')
  const f = buildFrame(raw, s, now, utcDay)
  assert.equal(f.type, 'usage'); assert.equal(f.available, true)
  assert.equal(f.accounts.length, 2)
  const [a, b] = f.accounts
  assert.equal(a.label, 'work'); assert.equal(a.plan, 'Max 20x'); assert.equal(a.active, true); assert.equal(a.stale, false)
  assert.deepEqual(a.fiveHour, { pct: 42, resetsAt: '2026-12-11T12:00:00Z' })
  assert.equal(a.sevenDay.pct, 30); assert.equal(a.sevenDay.expectedPct, 20); assert.equal(a.sevenDay.aheadOfPace, true)
  assert.equal(a.sevenDay.projectedExhaustionAt, '2026-12-13T16:00:00Z'); assert.equal(a.sevenDay.willLastToReset, false)
  assert.deepEqual(a.scoped, [{ name: 'Opus', pct: 12, resetsAt: RESET1 }])
  assert.equal(a.ageSeconds, 300)
  assert.equal(a.today, 0); assert.equal(a.week.length, 7)
  assert.equal(b.label, 'sam.lee'); assert.equal(b.stale, true); assert.equal(b.status, 'token_expired'); assert.equal(b.sevenDay.pct, 5)
  // nothing private goes to the phone: no emails, no organization names
  const wire = JSON.stringify(f)
  assert.ok(!wire.includes('@') && !wire.includes('Org'), wire)
  // the next poll's rise shows as today's
  const g = buildFrame(listing({ at: '2026-12-11T11:00:00Z', weekA: 34 }), s, T('2026-12-11T11:00:00Z'), utcDay)
  assert.equal(g.accounts[0].today, 4)
  assert.equal(g.accounts[0].week.at(-1).pct, 4)
})

test('the monitor: runs the command, keeps its snapshots on disk, tells phones only on a change, asks at most once a minute', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'usage-')), file = join(dir, 'usage.json')
  let clock = T('2026-12-11T10:00:00Z'), runs = 0, out = listing()
  const sent = []
  const run = async () => { runs++; return JSON.stringify(out) }
  const m = new UsageMonitor({ cmd: ['fake'], file, run, now: () => clock, dayOf: utcDay, onChange: f => sent.push(f) })
  assert.equal(m.enabled, true)
  await m.poll()
  assert.equal(sent.length, 1); assert.equal(m.frame.accounts.length, 2)
  await m.poll()                                    // the same numbers: no new frame
  assert.equal(sent.length, 1)
  clock += 10_000
  await m.ask()                                     // asked 10 s after a poll: the frame it has
  assert.equal(runs, 2)
  clock += 60_000; out = listing({ at: '2026-12-11T10:02:00Z', weekA: 33 })
  const f = await m.ask()
  assert.equal(runs, 3); assert.equal(f.accounts[0].today, 3); assert.equal(sent.length, 2)
  // a restarted hub keeps the day's count
  const m2 = new UsageMonitor({ cmd: ['fake'], file, run: async () => JSON.stringify(listing({ at: '2026-12-11T10:30:00Z', weekA: 35 })), now: () => clock, dayOf: utcDay })
  await m2.poll()
  assert.equal(m2.frame.accounts[0].today, 5)
  assert.deepEqual(readdirSync(dir), ['usage.json'])           // written atomically
})

test('the monitor: a failing or garbled command keeps the last frame; no command means off, with no errors', async () => {
  const logs = []
  let fail = false
  const m = new UsageMonitor({ cmd: ['fake'], run: async () => { if (fail) throw new Error('timed out'); return JSON.stringify(listing()) }, log: l => logs.push(l) })
  await m.poll(); fail = true; await m.poll()
  assert.equal(m.frame.accounts.length, 2); assert.equal(logs.length, 1)
  const g = new UsageMonitor({ cmd: ['fake'], run: async () => 'not json', log: () => {} })
  await g.poll()
  assert.equal(g.frame, null)
  const off = new UsageMonitor({ cmd: null })
  assert.equal(off.enabled, false)
  assert.deepEqual(await off.ask(), { type: 'usage', available: false })
  off.start(); off.stop()
})

test('the monitor runs a real command through execFile, never a shell', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'usage-bin-'))
  mkdirSync(join(dir, 'bin'))
  const bin = join(dir, 'bin', 'fake-swap')
  writeFileSync(bin, `#!/usr/bin/env node\nif (process.argv.slice(2).join(' ') !== 'list --json') process.exit(2)\nprocess.stdout.write(${JSON.stringify(JSON.stringify(listing()))})\n`)
  chmodSync(bin, 0o755)
  const m = new UsageMonitor({ cmd: [bin, 'list', '--json'] })
  await m.poll()
  assert.equal(m.frame?.accounts.length, 2)
  const semi = new UsageMonitor({ cmd: [`${bin}; echo hi`], log: () => {} })   // not a shell: no such file
  await semi.poll()
  assert.equal(semi.frame, null)
})

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
async function hubWith(usage) {
  const WebSocket = (await import('ws')).default
  const { MessageStore } = await import('../src/store.mjs')
  const { Registry } = await import('../src/sessions.mjs')
  const { createHub } = await import('../src/hub.mjs')
  const { startHttp } = await import('../src/http.mjs')
  const store = new MessageStore()
  const hub = createHub({ store, registry: new Registry(join(mkdtempSync(join(tmpdir(), 'usage-hub-')), 's.json')), ...(usage ? { usage } : {}) })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0, ...(usage ? { usage } : {}) }))
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`, { headers: { authorization: `Bearer ${TOKEN}` } })
  const frames = []
  ws.on('message', d => frames.push(JSON.parse(d)))
  await new Promise(r => ws.on('open', r))
  const until = async pred => { for (let i = 0; i < 200 && !frames.some(pred); i++) await new Promise(r => setTimeout(r, 10)); return frames.find(pred) }
  const get = headers => fetch(`http://127.0.0.1:${srv.port}/usage`, { headers })
  return { hub, srv, ws, frames, until, get, close: async () => { ws.close(); await srv.close() } }
}

test('the hub: a phone gets the usage frame on connect and on change, can ask with usage?, and GET /usage needs the token', async () => {
  let h = null, week = 30, clock = T('2026-12-11T10:00:00Z')
  const usage = new UsageMonitor({ cmd: ['fake'], now: () => clock, dayOf: utcDay, askMinMs: 0,
    run: async () => JSON.stringify(listing({ at: new Date(clock).toISOString(), weekA: week })), onChange: f => h?.hub.publishUsage(f) })
  await usage.poll()
  h = await hubWith(usage)
  h.ws.send(JSON.stringify({ type: 'hello', since: 0 }))
  const first = await h.until(f => f.type === 'usage')
  assert.equal(first.accounts[0].label, 'work')
  week = 36; clock += 120_000
  h.ws.send(JSON.stringify({ type: 'usage?' }))
  assert.ok(await h.until(f => f.type === 'usage' && f.accounts[0].today === 6))
  assert.equal((await h.get({})).status, 401)
  const r = await h.get({ authorization: `Bearer ${TOKEN}` })
  assert.equal((await r.json()).accounts[0].today, 6)
  await h.close()
})

test('the hub without a usage source: nothing on connect, usage? answers available:false', async () => {
  const h = await hubWith(null)
  h.ws.send(JSON.stringify({ type: 'hello', since: 0 }))
  await h.until(f => f.type === 'ready')
  h.ws.send(JSON.stringify({ type: 'usage?' }))
  await h.until(f => f.type === 'usage')
  assert.deepEqual(h.frames.filter(f => f.type === 'usage'), [{ type: 'usage', available: false }])
  const r = await h.get({ authorization: `Bearer ${TOKEN}` })
  assert.deepEqual(await r.json(), { type: 'usage', available: false })
  await h.close()
})
