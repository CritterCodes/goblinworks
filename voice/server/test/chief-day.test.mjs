// Bolin's day (DECISIONS 74, 2026-12-13: Claude's option 2; the owner: "yes to bolin upgrades"): what passes through the hub for him is written
// down by itself (alerts, asks, requests, proposals and their outcomes, his replies' first lines), and he notes the
// rest with note_day (what he looked at, alerts he chose not to raise and why, workshop builds). Kept 7 days, capped.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync, readFileSync, writeFileSync, statSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { ChiefDay, NOTE_KINDS, DAY_KINDS, DAY_KEEP_MS } from '../src/chief-day.mjs'
import { bridgeSettings } from '../src/config.mjs'
import { toolsFor, extraInstructions } from '../src/bridge-tools.mjs'
import { parseClientFrame } from '../src/protocol.mjs'
import { until, closeAfter, sync } from './support.mjs'
import { PhoneKeys, PHONE_KEY_HEADER } from '../src/phone-keys.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
// the phone's own key (DECISIONS 80): its answers need it
const KEYS = new PhoneKeys()
const { key: PHONE_KEY } = KEYS.issue({ label: 'test phone' })
const CHIEF_TOKEN = 'c41ef0123456789abcdef0123456789abcdef9876'
const CHIEF = { session: 'bolin', token: CHIEF_TOKEN, from: ['127.0.0.2'] }
const tmp = () => mkdtempSync(join(tmpdir(), 'chief-day-'))

// ---- the log itself (src/chief-day.mjs) ----

test('entries: newest first, one id each, kinds checked, text cleaned and capped', () => {
  let t = 1_000
  const day = new ChiefDay({ now: () => t })
  const a = day.add({ kind: 'looked', text: '  looked at runner.log: builders paused on purpose  ' })
  t += 10
  const b = day.add({ kind: 'reply', text: 'All quiet.', session: null })
  assert.notEqual(a.id, b.id)
  assert.deepEqual(day.list().map(e => e.id), [b.id, a.id])
  assert.equal(a.text, 'looked at runner.log: builders paused on purpose')
  assert.equal(a.at, 1_000)
  assert.throws(() => day.add({ kind: 'nonsense', text: 'x' }), /kind/)
  assert.throws(() => day.add({ kind: 'other', text: '  ' }), /empty/)
  const long = day.add({ kind: 'other', text: `a\u0007b\nsecond line\n${'x'.repeat(5000)}` })
  assert.ok(long.text.length <= 1000)
  assert.ok(long.text.startsWith('a b\nsecond line'), 'newlines kept, other control characters gone')
  assert.deepEqual(NOTE_KINDS, ['looked', 'quiet', 'built', 'other'])
  for (const k of NOTE_KINDS) assert.ok(DAY_KINDS.includes(k))
})

test('since: only entries from then on', () => {
  let t = 1_000
  const day = new ChiefDay({ now: () => t })
  day.add({ kind: 'other', text: 'early' }); t = 5_000
  day.add({ kind: 'other', text: 'late' })
  assert.deepEqual(day.list({ since: 2_000 }).map(e => e.text), ['late'])
})

test('kept on disk, 7 days, at most `max` entries', () => {
  const file = join(tmp(), 'chief-day.json')
  let t = 1_000_000_000
  const day = new ChiefDay({ file, now: () => t, max: 5 })
  day.add({ kind: 'other', text: 'old' })
  t += DAY_KEEP_MS + 1
  for (let i = 0; i < 7; i++) day.add({ kind: 'other', text: `n${i}` })
  assert.deepEqual(day.list().map(e => e.text), ['n6', 'n5', 'n4', 'n3', 'n2'])
  const again = new ChiefDay({ file, now: () => t, max: 5 })
  assert.deepEqual(again.list().map(e => e.text), ['n6', 'n5', 'n4', 'n3', 'n2'])
  // older than 7 days when read back: gone
  const later = new ChiefDay({ file, now: () => t + DAY_KEEP_MS + 1 })
  assert.deepEqual(later.list(), [])
})

test('a broken file is a fresh day, not a crash: the old one is kept aside and said once in the log', () => {
  const dir = tmp()
  const file = join(dir, 'chief-day.json')
  writeFileSync(file, '{nope')
  const logs = []
  const day = new ChiefDay({ file, log: m => logs.push(m) })
  assert.deepEqual(day.list(), [])
  day.add({ kind: 'other', text: 'ok' })
  day.add({ kind: 'other', text: 'ok again' })
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).entries.length, 2)
  const kept = readdirSync(dir).filter(f => /^chief-day\.json\.corrupt-/.test(f))
  assert.equal(kept.length, 1, 'a copy of the broken file')
  assert.equal(readFileSync(join(dir, kept[0]), 'utf8'), '{nope')
  assert.equal(logs.length, 1); assert.match(logs[0], /corrupt/)
})

test('the file is the owner\'s only (0600)', () => {
  const file = join(tmp(), 'chief-day.json')
  new ChiefDay({ file }).add({ kind: 'other', text: 'x' })
  assert.equal(statSync(file).mode & 0o777, 0o600)
})

test('list: every entry from `since`, even when the file is out of order (a clock that moved)', () => {
  const file = join(tmp(), 'chief-day.json')
  const t = 1_000_000_000
  writeFileSync(file, JSON.stringify({ entries: [
    { id: 'a', at: t + 5000, kind: 'other', text: 'newer, first' },
    { id: 'b', at: t + 100, kind: 'other', text: 'older' },
    { id: 'c', at: t + 3000, kind: 'other', text: 'newer, last' },
  ] }))
  const day = new ChiefDay({ file, now: () => t + 10_000 })
  assert.deepEqual(day.list({ since: t + 1000 }).map(e => e.id).sort(), ['a', 'c'])
  assert.deepEqual(day.list().map(e => e.id), ['a', 'c', 'b'], 'newest first')
})

test('text: line and paragraph separators, bidi overrides and zero-width characters go', () => {
  const day = new ChiefDay()
  const e = day.add({ kind: 'other', text: 'a\u2028b\u2029c \u202Eevil\u202C \u2066x\u2069 z\u200By\u200C\u200D\uFEFFw\u2060' })
  assert.ok(!/[\u2028\u2029\u202A-\u202E\u2066-\u2069\u200B-\u200D\u2060\uFEFF]/.test(e.text), JSON.stringify(e.text))
  assert.match(e.text, /evil/)
})

// ---- note_day: his tool only ----

test('note_day is the chief\'s tool only; his instructions say to note what the owner would want to see later', () => {
  const chief = bridgeSettings({ GOBLIN_VOICE_SESSION_NAME: 'bolin', GOBLIN_VOICE_HUB_URL: 'ws://100.64.0.1:8790/bridge', GOBLIN_CHIEF_TOKEN: CHIEF_TOKEN, GOBLIN_CHIEF_SESSION: 'bolin' })
  const other = bridgeSettings({ GOBLIN_VOICE_TOKEN: TOKEN, GOBLIN_VOICE_SESSION_NAME: 'demo', GOBLIN_CHIEF_SESSION: 'bolin' })
  const tool = toolsFor(chief).find(t => t.name === 'note_day')
  assert.ok(tool)
  assert.deepEqual(tool.inputSchema.properties.kind.enum, NOTE_KINDS)
  assert.ok(!toolsFor(other).some(t => t.name === 'note_day'))
  assert.match(extraInstructions(chief), /note_day/)
  assert.match(extraInstructions(chief), /chose not to raise/)
  // the watcher on his machine types "[alert] …" into his session: the hub never sees it, so he notes each one
  assert.match(extraInstructions(chief), /each \[alert\] line you handle/i)
})

test('the phones ask for his day: {type:"chiefDay", since?}', () => {
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: 'chiefDay' })), { type: 'chiefDay' })
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: 'chiefDay', since: 1234 })), { type: 'chiefDay', since: 1234 })
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: 'chiefDay', since: 'x' })), { type: 'chiefDay' })
})

// ---- the hub writes it down ----

async function setup({ chief = CHIEF, names = ['demo', 'goblin'], ...hubOpts } = {}) {
  const dir = tmp()
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  for (const name of names) registry.add({ name, dir })
  const day = chief ? new ChiefDay({ file: join(dir, 'chief-day.json'), ...(hubOpts.now ? { now: hubOpts.now } : {}) }) : null
  const hub = createHub({ phoneKeys: KEYS, store, registry, chief: chief?.session ?? null, day, ...hubOpts })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, chief, hosts: ['127.0.0.1'], port: 0 }))
  return { hub, day, base: `127.0.0.1:${srv.port}` }
}

function open(url, headers, localAddress) {
  const ws = new WebSocket(url, { headers, ...(localAddress ? { localAddress } : {}) })
  const frames = [], waiters = []
  ws.on('message', d => {
    const f = JSON.parse(d); frames.push(f)
    for (const w of [...waiters]) if (w.pred(f)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(f) }
  })
  ws.next = pred => { const hit = frames.find(pred); return hit ? Promise.resolve(hit) : new Promise(resolve => waiters.push({ pred, resolve })) }
  ws.frames = frames
  ws.opened = new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
  return ws
}
const phone = async base => { const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}`, [PHONE_KEY_HEADER]: PHONE_KEY }); await ws.opened; ws.send(JSON.stringify({ type: 'hello', since: 0 })); await ws.next(f => f.type === 'ready'); return ws }
const bridge = async (base, name, { token = TOKEN, from = null } = {}) => {
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${token}`, 'x-goblin-session': name, 'x-goblin-receipts': '1' }, from)
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') ws.send(JSON.stringify({ type: 'delivered', id: j.id })) })
  await ws.opened
  return ws
}
const chiefBridge = base => bridge(base, 'bolin', { token: CHIEF_TOKEN, from: '127.0.0.2' })

test('what passes through the hub is written down: tells (an "[alert]" in one is still a session\'s line), asks, requests, proposals, outcomes, his replies', async () => {
  const { base, day } = await setup()
  const b = await chiefBridge(base)
  const demo = await bridge(base, 'demo')
  const p = await phone(base)
  b.send(JSON.stringify({ type: 'ask', call: 1, session: 'demo', question: 'why are the builders off?' }))
  await b.next(f => f.type === 'asked')
  demo.send(JSON.stringify({ type: 'tell', call: 1, text: 'engine work, on purpose' }))
  await demo.next(f => f.type === 'told')
  demo.send(JSON.stringify({ type: 'tell', call: 2, text: '[alert] runner stalled 20 min' }))
  await demo.next(f => f.type === 'told' && f.call === 2)
  b.send(JSON.stringify({ type: 'nudge', call: 2, session: 'demo', request: 're-run the failed job' }))
  await b.next(f => f.type === 'nudged')
  b.send(JSON.stringify({ type: 'propose', call: 3, session: 'goblin', message: 'merge the runner fix', why: 'tests pass' }))
  const { id } = await b.next(f => f.type === 'proposed')
  p.send(JSON.stringify({ type: 'answer', session: 'goblin', id, choice: 'deny' }))
  await b.next(f => f.type === 'deliver' && f.kind === 'outcome')
  b.send(JSON.stringify({ type: 'reply', call: 4, replyId: 'tu-1', args: { speak: 'All quiet.', text: 'All quiet.\nThe builders are off on purpose.' } }))
  await b.next(f => f.type === 'replied')
  const kinds = day.list().map(e => e.kind).reverse()
  assert.deepEqual(kinds, ['ask', 'tell', 'tell', 'nudge', 'proposal', 'outcome', 'reply'])
  const by = k => day.list().find(e => e.kind === k)
  assert.equal(by('ask').session, 'demo'); assert.match(by('ask').text, /why are the builders off/)
  const tells = day.list().filter(e => e.kind === 'tell')
  assert.ok(tells.every(e => e.session === 'demo'))
  assert.match(tells[1].text, /engine work, on purpose/)
  assert.match(tells[0].text, /^\[alert\] runner stalled/)
  assert.ok(!day.list().some(e => e.kind === 'alert'), 'never kind alert: it came from a session')
  assert.match(by('nudge').text, /re-run the failed job/)
  assert.equal(by('proposal').session, 'goblin'); assert.match(by('proposal').text, /merge the runner fix/)
  assert.match(by('outcome').text, /^\[declined\] goblin/)
  assert.equal(by('reply').text, 'All quiet.', 'his reply: the first line only')
  // the phones got each one as it was written
  await until(() => p.frames.filter(f => f.type === 'chiefDay' && f.added).length === 7, 'seven pushed entries')
})

test('note_day from his bridge: written down with its kind; refused from any other bridge, with a bad kind, or empty', async () => {
  const { base, day } = await setup()
  const b = await chiefBridge(base)
  const demo = await bridge(base, 'demo')
  b.send(JSON.stringify({ type: 'note', call: 1, kind: 'quiet', text: 'runner alert: builders paused on purpose, stayed quiet' }))
  const ok = await b.next(f => f.type === 'noted' && f.call === 1)
  assert.ok(ok.id); assert.equal(ok.error, undefined)
  assert.deepEqual(day.list().map(e => [e.kind, e.text]), [['quiet', 'runner alert: builders paused on purpose, stayed quiet']])
  b.send(JSON.stringify({ type: 'note', call: 2, kind: 'reply', text: 'faking a reply' }))
  assert.match((await b.next(f => f.type === 'noted' && f.call === 2)).error, /kind/)
  b.send(JSON.stringify({ type: 'note', call: 3, kind: 'built', text: '   ' }))
  assert.match((await b.next(f => f.type === 'noted' && f.call === 3)).error, /empty/)
  demo.send(JSON.stringify({ type: 'note', call: 4, kind: 'other', text: 'me too' }))
  assert.match((await demo.next(f => f.type === 'noted' && f.call === 4)).error, /only the chief/i)
  assert.equal(day.list().length, 1)
})

test('a phone asks for his day: newest first, from `since`; nothing for a hub with no chief', async () => {
  let t = 10_000
  const { base, day } = await setup({ now: () => t })
  day.add({ kind: 'looked', text: 'yesterday' })
  t = 50_000
  const b = await chiefBridge(base)
  b.send(JSON.stringify({ type: 'note', call: 1, kind: 'built', text: 'workshop: built the stuck finder' }))
  await b.next(f => f.type === 'noted')
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'chiefDay' }))
  const all = await p.next(f => f.type === 'chiefDay' && !f.added)
  assert.deepEqual(all.entries.map(e => e.text), ['workshop: built the stuck finder', 'yesterday'])
  for (const e of all.entries) assert.deepEqual(Object.keys(e).sort(), ['at', 'id', 'kind', 'text', ...(e.session ? ['session'] : [])].sort())
  const n = p.frames.length
  p.send(JSON.stringify({ type: 'chiefDay', since: 20_000 }))
  await until(() => p.frames.slice(n).some(f => f.type === 'chiefDay' && !f.added), 'the second answer')
  assert.deepEqual(p.frames.slice(n).find(f => f.type === 'chiefDay').entries.map(e => e.text), ['workshop: built the stuck finder'])
  const none = await setup({ chief: null })
  const q = await phone(none.base)
  q.send(JSON.stringify({ type: 'chiefDay' }))
  assert.deepEqual((await q.next(f => f.type === 'chiefDay')).entries, [])
  await sync(q)
})
