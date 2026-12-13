// Bolin's briefs (DECISIONS 76, 2026-12-13: a Briefs view on his tab, each kept in full and dated, 30 days, the newest
// pinned on Today until opened, a short spoken version in the glasses, sent with a `brief` tool so the hub keeps it;
// the owner: "Yes."). Tests first.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync, readFileSync, writeFileSync, statSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { ChiefDay, DAY_KINDS } from '../src/chief-day.mjs'
import { ChiefBriefs, BRIEF_KINDS, BRIEF_KEEP_MS, BRIEF_TEXT_MAX } from '../src/chief-briefs.mjs'
import { bridgeSettings } from '../src/config.mjs'
import { toolsFor, extraInstructions } from '../src/bridge-tools.mjs'
import { parseClientFrame, MAX_SPEAK } from '../src/protocol.mjs'
import { activityOf } from '../src/activity.mjs'
import { until, closeAfter, sync } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const CHIEF_TOKEN = 'c41ef0123456789abcdef0123456789abcdef9876'
const CHIEF = { session: 'bolin', token: CHIEF_TOKEN, from: ['127.0.0.2'] }
const tmp = () => mkdtempSync(join(tmpdir(), 'chief-briefs-'))
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

// ---- the list itself (src/chief-briefs.mjs) ----

test('briefs: newest first, kinds checked, each {id, at, kind, spoken, text, opened}', () => {
  let t = 1_000
  const b = new ChiefBriefs({ now: () => t })
  const a = b.add({ kind: 'morning', spoken: 'Two things need you today.', text: '# Morning\n\n- the runner\n- a proposal' })
  t += 10
  const e = b.add({ kind: 'evening', spoken: 'A quiet day.', text: 'All quiet.' })
  assert.deepEqual(BRIEF_KINDS, ['morning', 'evening', 'other'])
  assert.deepEqual(b.list().map(x => x.id), [e.id, a.id])
  assert.deepEqual(Object.keys(a).sort(), ['at', 'id', 'kind', 'opened', 'spoken', 'text'])
  assert.equal(a.opened, false)
  assert.equal(a.at, 1_000)
  assert.equal(a.text, '# Morning\n\n- the runner\n- a proposal', 'markdown kept as written')
  assert.throws(() => b.add({ kind: 'noon', spoken: 'x', text: 'x' }), /kind/)
  assert.throws(() => b.add({ kind: 'other', spoken: 'x', text: '   ' }), /text/)
})

test('text: kept in full up to its cap, indentation too; control, bidi and zero-width characters go', () => {
  const b = new ChiefBriefs()
  const e = b.add({ kind: 'other', spoken: 'x', text: 'a\u0007b\tc\n  - nested\n\u202eevil\u202c z\u200by' })
  assert.ok(e.text.startsWith('a b\tc\n  - nested\n'), JSON.stringify(e.text))
  assert.ok(!/[\u0007\u202a-\u202e\u200b]/.test(e.text))
  assert.match(e.text, /evil/)
  const long = b.add({ kind: 'other', spoken: 'x', text: 'y'.repeat(BRIEF_TEXT_MAX + 50) })
  assert.ok(long.text.length <= BRIEF_TEXT_MAX)
  assert.ok(BRIEF_TEXT_MAX >= 8000, 'a whole brief, not a line')
})

test('kept on disk 30 days, 0600; opened is kept', () => {
  const file = join(tmp(), 'chief-briefs.json')
  let t = 1_000_000_000
  const b = new ChiefBriefs({ file, now: () => t })
  const old = b.add({ kind: 'morning', spoken: 'old', text: 'old' })
  t += 1000
  const fresh = b.add({ kind: 'evening', spoken: 'fresh', text: 'fresh' })
  assert.equal(statSync(file).mode & 0o777, 0o600)
  assert.equal(b.open(fresh.id).opened, true)
  assert.equal(b.open('nope'), null)
  const again = new ChiefBriefs({ file, now: () => t })
  assert.deepEqual(again.list().map(x => [x.id, x.opened]), [[fresh.id, true], [old.id, false]])
  assert.equal(BRIEF_KEEP_MS, 30 * 24 * 60 * 60_000)
  const later = new ChiefBriefs({ file, now: () => 1_000_000_000 + BRIEF_KEEP_MS + 500 })
  assert.deepEqual(later.list().map(x => x.id), [fresh.id])
})

test('a broken file: a fresh list, the old one kept aside and said once in the log', () => {
  const dir = tmp()
  const file = join(dir, 'chief-briefs.json')
  writeFileSync(file, '{nope')
  const logs = []
  const b = new ChiefBriefs({ file, log: m => logs.push(m) })
  assert.deepEqual(b.list(), [])
  b.add({ kind: 'other', spoken: 'ok', text: 'ok' })
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).briefs.length, 1)
  const kept = readdirSync(dir).filter(f => /^chief-briefs\.json\.corrupt-/.test(f))
  assert.equal(kept.length, 1)
  assert.equal(readFileSync(join(dir, kept[0]), 'utf8'), '{nope')
  assert.equal(logs.length, 1); assert.match(logs[0], /corrupt/)
})

// ---- the tool, his only ----

test('brief is the chief\'s tool only; his instructions: morning and evening briefs with brief, not reply', () => {
  const chief = bridgeSettings({ GOBLIN_VOICE_SESSION_NAME: 'bolin', GOBLIN_VOICE_HUB_URL: 'ws://100.64.0.1:8790/bridge', GOBLIN_CHIEF_TOKEN: CHIEF_TOKEN, GOBLIN_CHIEF_SESSION: 'bolin' })
  const other = bridgeSettings({ GOBLIN_VOICE_TOKEN: TOKEN, GOBLIN_VOICE_SESSION_NAME: 'demo', GOBLIN_CHIEF_SESSION: 'bolin' })
  const tool = toolsFor(chief).find(t => t.name === 'brief')
  assert.ok(tool)
  assert.deepEqual(tool.inputSchema.properties.kind.enum, BRIEF_KINDS)
  assert.deepEqual([...tool.inputSchema.required].sort(), ['kind', 'spoken', 'text'])
  assert.ok(!toolsFor(other).some(t => t.name === 'brief'))
  const ins = extraInstructions(chief)
  assert.match(ins, /`brief`/)
  assert.match(ins, /morning and evening briefs with `brief`, not `reply`/i)
  assert.ok(!/`brief`/.test(extraInstructions(other)))
  // not a step on his live line
  assert.equal(activityOf({ hook_event_name: 'PreToolUse', tool_name: 'mcp__goblin-voice__brief' }), null)
})

test('allowed without a prompt by default: the launcher and .env.example', () => {
  const launcher = readFileSync(join(ROOT, 'voice/server/bin/voice-session.sh'), 'utf8')
  assert.match(launcher.match(/ALLOWED_TOOLS="\$\{GOBLIN_VOICE_ALLOWED_TOOLS:-([^}]*)\}"/)[1], /(^|,)mcp__goblin-voice__brief(,|$)/)
  const example = readFileSync(join(ROOT, '.env.example'), 'utf8')
  assert.match(example.match(/^GOBLIN_VOICE_ALLOWED_TOOLS=(.*)$/m)[1], /(^|,)mcp__goblin-voice__brief(,|$)/)
})

test('the phones ask for his briefs and mark one opened', () => {
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: 'briefs' })), { type: 'briefs' })
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: 'briefOpened', id: 'b-1234abcd' })), { type: 'briefOpened', id: 'b-1234abcd' })
  assert.ok(parseClientFrame(JSON.stringify({ type: 'briefOpened' })).error)
  assert.ok(parseClientFrame(JSON.stringify({ type: 'briefOpened', id: 'x'.repeat(200) })).error)
})

// ---- the hub ----

async function setup({ chief = CHIEF, names = ['demo'], ...hubOpts } = {}) {
  const dir = tmp()
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  for (const name of names) registry.add({ name, dir })
  const day = chief ? new ChiefDay({ file: join(dir, 'chief-day.json') }) : null
  const briefs = chief ? new ChiefBriefs({ file: join(dir, 'chief-briefs.json'), ...(hubOpts.now ? { now: hubOpts.now } : {}) }) : null
  const hub = createHub({ store, registry, chief: chief?.session ?? null, day, briefs, ...hubOpts })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, chief, hosts: ['127.0.0.1'], port: 0 }))
  return { hub, day, briefs, store, base: `127.0.0.1:${srv.port}` }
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
const phone = async base => { const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}` }); await ws.opened; ws.send(JSON.stringify({ type: 'hello', since: 0 })); await ws.next(f => f.type === 'ready'); return ws }
const bridge = async (base, name, { token = TOKEN, from = null } = {}) => {
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${token}`, 'x-goblin-session': name, 'x-goblin-receipts': '1' }, from)
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') ws.send(JSON.stringify({ type: 'delivered', id: j.id })) })
  await ws.opened
  return ws
}
const chiefBridge = base => bridge(base, 'bolin', { token: CHIEF_TOKEN, from: '127.0.0.2' })

test('a brief: kept, sent to the phones like his reply (spoken short, full text), pushed to the list, an entry in his day', async () => {
  const { base, day, briefs } = await setup()
  const b = await chiefBridge(base)
  const p = await phone(base)
  const text = '# Morning brief\n\n- **runner**: two jobs merged overnight\n- demo waits on your OK'
  const spoken = 'Good morning. Two jobs merged, and demo waits on your OK.'
  b.send(JSON.stringify({ type: 'brief', call: 1, replyId: 'tu-b1', kind: 'morning', spoken, text }))
  const ok = await b.next(f => f.type === 'briefed' && f.call === 1)
  assert.equal(ok.error, undefined); assert.match(ok.id, /^b-/); assert.ok(ok.seq > 0)
  // like a reply: a message from him, spoken words and the full text
  const m = await p.next(f => f.type === 'message' && f.session === 'bolin')
  assert.equal(m.from, 'claude')
  assert.equal(m.speak, spoken)
  assert.equal(m.text, text)
  assert.equal(m.brief, ok.id)
  assert.ok(!m.said, 'spoken in the glasses')
  // pushed as a new brief
  const pushed = await p.next(f => f.type === 'briefs' && f.added)
  assert.deepEqual(pushed.list.map(x => [x.id, x.kind, x.opened]), [[ok.id, 'morning', false]])
  // the list carries no text (review, 2026-12-13): fetched when opened
  assert.equal(pushed.list[0].text, undefined)
  p.send(JSON.stringify({ type: 'brief', id: ok.id }))
  const full = await p.next(f => f.type === 'brief')
  assert.equal(full.brief.id, ok.id); assert.equal(full.brief.text, text); assert.equal(full.brief.spoken, m.speak)
  assert.equal(pushed.list[0].spoken, m.speak)
  // kept, and in his day as a brief (not a reply)
  assert.deepEqual(briefs.list().map(x => x.id), [ok.id])
  assert.ok(DAY_KINDS.includes('brief'))
  const entries = day.list()
  assert.deepEqual(entries.map(e => e.kind), ['brief'])
  assert.match(entries[0].text, /^Morning brief: Good morning/)
  // the same call sent again (a slow answer): kept once
  b.send(JSON.stringify({ type: 'brief', call: 2, replyId: 'tu-b1', kind: 'morning', spoken, text }))
  const again = await b.next(f => f.type === 'briefed' && f.call === 2)
  assert.equal(again.id, ok.id)
  assert.equal(briefs.list().length, 1)
  assert.equal(day.list().length, 1)
  await sync(p)
  assert.equal(p.frames.filter(f => f.type === 'message' && f.session === 'bolin').length, 1)
})

test('spoken follows his replies\' speaking rules: shaped for the ear and capped; none given, the text\'s first sentences', async () => {
  const { base, briefs } = await setup()
  const b = await chiefBridge(base)
  const p = await phone(base)
  b.send(JSON.stringify({ type: 'brief', call: 1, kind: 'evening', spoken: `**Evening.** ${'word '.repeat(200)}`, text: 'All done.' }))
  await b.next(f => f.type === 'briefed')
  const m = await p.next(f => f.type === 'message' && f.session === 'bolin')
  assert.ok(m.speak.length <= MAX_SPEAK)
  assert.ok(!m.speak.includes('**'))
  assert.equal(briefs.list()[0].spoken, m.speak)
  b.send(JSON.stringify({ type: 'brief', call: 2, kind: 'other', text: 'The runner is back. Nothing else.\n\n## Details\nmore' }))
  assert.equal((await b.next(f => f.type === 'briefed' && f.call === 2)).error, undefined)
  await until(() => briefs.list().length === 2, 'the second brief')
  assert.match(briefs.list()[0].spoken, /^The runner is back\./)
})

test('refused: from any other bridge, a bad kind, no text', async () => {
  const { base, briefs } = await setup()
  const b = await chiefBridge(base)
  const demo = await bridge(base, 'demo')
  demo.send(JSON.stringify({ type: 'brief', call: 1, kind: 'morning', spoken: 'hi', text: 'hi' }))
  assert.match((await demo.next(f => f.type === 'briefed')).error, /only the chief/i)
  b.send(JSON.stringify({ type: 'brief', call: 2, kind: 'noon', spoken: 'hi', text: 'hi' }))
  assert.match((await b.next(f => f.type === 'briefed' && f.call === 2)).error, /kind/)
  b.send(JSON.stringify({ type: 'brief', call: 3, kind: 'morning', spoken: 'hi', text: '  ' }))
  assert.match((await b.next(f => f.type === 'briefed' && f.call === 3)).error, /text/)
  assert.equal(briefs.list().length, 0)
})

test('phones: the list newest first; one opened is marked on every phone and kept; none with no chief', async () => {
  let t = 10_000
  const { base, briefs } = await setup({ now: () => t })
  const first = briefs.add({ kind: 'morning', spoken: 'm', text: 'morning text' })
  t = 20_000
  const second = briefs.add({ kind: 'evening', spoken: 'e', text: 'evening text' })
  const p = await phone(base)
  const q = await phone(base)
  p.send(JSON.stringify({ type: 'briefs' }))
  const all = await p.next(f => f.type === 'briefs' && !f.added)
  assert.deepEqual(all.list.map(x => x.id), [second.id, first.id])
  for (const x of all.list) assert.deepEqual(Object.keys(x).sort(), ['at', 'id', 'kind', 'opened', 'spoken'])
  p.send(JSON.stringify({ type: 'briefOpened', id: second.id }))
  const seen = await q.next(f => f.type === 'briefOpened')
  assert.equal(seen.id, second.id)
  await p.next(f => f.type === 'briefOpened')
  assert.equal(briefs.list().find(x => x.id === second.id).opened, true)
  // an unknown id: nothing happens
  const n = q.frames.length
  p.send(JSON.stringify({ type: 'briefOpened', id: 'b-nope' }))
  await sync(p)
  assert.ok(!q.frames.slice(n).some(f => f.type === 'briefOpened'))
  const none = await setup({ chief: null })
  const r = await phone(none.base)
  r.send(JSON.stringify({ type: 'briefs' }))
  assert.deepEqual((await r.next(f => f.type === 'briefs')).list, [])
  await sync(r)
})
