// Review of DECISIONS 76 (the coordinator's, 2026-12-13). Tests first.
// SHOULD (an older hole, sign-in): a bridge from this machine with the phones' token could claim the chief's name: send
// his briefs, and replace his real bridge (4001), after which his link stopped for good. The chief's name now opens only
// on the chief's own sign-in; any other is refused with its own close code and never touches his bridge.
// Nits: `spoken` cleaned; phones get the list without text (fetched on open), capped; a brief call counts as a reply in
// the transcript (never spoken again by the Stop hook, shown as his answer in the chat).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket, { WebSocketServer } from 'ws'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { ChiefBriefs, BRIEF_PAGE } from '../src/chief-briefs.mjs'
import { hubLink, CHIEF_ONLY } from '../src/link.mjs'
import { Backoff } from '../src/backoff.mjs'
import { parseClientFrame } from '../src/protocol.mjs'
import { turnToSpeak } from '../src/transcript.mjs'
import { chatItemsFrom } from '../src/chat.mjs'
import { pause, until, closeAfter } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const CHIEF_TOKEN = 'c41ef0123456789abcdef0123456789abcdef9876'
const CHIEF = { session: 'bolin', token: CHIEF_TOKEN, from: ['127.0.0.2'] }
const tmp = () => mkdtempSync(join(tmpdir(), 'chief-briefs-review-'))

async function setup() {
  const dir = tmp()
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  registry.add({ name: 'demo', dir })
  const briefs = new ChiefBriefs({ file: join(dir, 'chief-briefs.json') })
  const hub = createHub({ store, registry, chief: 'bolin', briefs })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, chief: CHIEF, hosts: ['127.0.0.1'], port: 0 }))
  return { hub, briefs, store, base: `127.0.0.1:${srv.port}` }
}

function open(url, headers, localAddress) {
  const ws = new WebSocket(url, { headers, ...(localAddress ? { localAddress } : {}) })
  const frames = []
  ws.on('message', d => frames.push(JSON.parse(d)))
  ws.frames = frames
  ws.opened = new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
  ws.closed = new Promise(resolve => ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })))
  return ws
}
const next = (ws, pred) => until(() => ws.frames.find(pred), 'a frame')
const phone = async base => {
  const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}` }); await ws.opened
  ws.send(JSON.stringify({ type: 'hello', since: 0 })); await next(ws, f => f.type === 'ready'); return ws
}
const chiefBridge = async (base, started = 0) => {
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${CHIEF_TOKEN}`, 'x-goblin-session': 'bolin', 'x-goblin-receipts': '1',
    ...(started ? { 'x-goblin-started': String(started) } : {}) }, '127.0.0.2')
  await ws.opened; return ws
}
// a bridge on this machine with the phones' token, naming the chief
const impostor = (base, started = 0) => open(`ws://${base}/bridge`, { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': 'bolin',
  'x-goblin-receipts': '1', ...(started ? { 'x-goblin-started': String(started) } : {}) })

test('SHOULD: a local bridge with the phones\' token naming the chief is refused (its own close code); his real bridge stays', async () => {
  const { base, briefs } = await setup()
  const real = await chiefBridge(base, 1000)
  const p = await phone(base)
  await until(() => p.frames.filter(f => f.type === 'chief').at(-1)?.connected, 'his bridge listed')
  // a newer process, even: still refused, never "replaces" him
  const fake = impostor(base, 9_999_999)
  const c = await fake.closed
  assert.equal(c.code, CHIEF_ONLY)
  assert.match(c.reason, /chief/i)
  await pause(50)
  assert.equal(real.readyState, 1, 'his real bridge is not knocked off')
  assert.ok(p.frames.filter(f => f.type === 'chief').at(-1).connected)
  // nothing it sent was taken: no brief from it
  assert.equal(briefs.list().length, 0)
  // and his real bridge still works
  real.send(JSON.stringify({ type: 'brief', call: 1, kind: 'morning', spoken: 'Morning.', text: 'All quiet.' }))
  assert.equal((await next(real, f => f.type === 'briefed')).error, undefined)
})

test('SHOULD: with no real bridge up, the impostor is refused too; it never sends briefs or replies as him', async () => {
  const { base, briefs, store } = await setup()
  const fake = impostor(base)
  fake.on('open', () => {
    fake.send(JSON.stringify({ type: 'brief', call: 1, kind: 'morning', spoken: 'fake', text: 'fake' }))
    fake.send(JSON.stringify({ type: 'reply', call: 2, replyId: 'x', args: { speak: 'fake' } }))
  })
  assert.equal((await fake.closed).code, CHIEF_ONLY)
  await pause(50)
  assert.equal(briefs.list().length, 0)
  assert.equal(store.messages.filter(m => m.session === 'bolin').length, 0)
  // his real bridge then connects as usual
  const real = await chiefBridge(base)
  await pause(30)
  assert.equal(real.readyState, 1)
})

test('SHOULD: a link refused as the chief stops for good and says why; never reconnects', async () => {
  const wss = new WebSocketServer({ port: 0 })
  await new Promise(r => wss.once('listening', r))
  let conns = 0
  wss.on('connection', ws => { conns++; ws.close(CHIEF_ONLY, 'the chief signs in with his own token') })
  const logged = []
  const l = hubLink({ url: `ws://127.0.0.1:${wss.address().port}/bridge`, headers: { 'x-goblin-session': 'bolin' }, deliver: async () => true,
    backoff: new Backoff({ initialMs: 20, maxMs: 40 }), log: m => logged.push(m) })
  closeAfter({ close: async () => { l.stop(); await new Promise(r => wss.close(r)) } })
  l.connect()
  await until(() => logged.some(m => /refused/i.test(m)), 'the link to say refused')
  await pause(200)
  assert.equal(conns, 1, 'no reconnect')
  const r = await l.reply({ speak: 'Anyone?' })
  assert.match(r.error, /refused/i)
})

test('nit 1: spoken is cleaned (control, bidi and zero-width characters), as the text', () => {
  const b = new ChiefBriefs().add({ kind: 'other', spoken: 'Good\u0007 \u202emorning\u202c\u200b.', text: 'x' })
  assert.ok(!/[\u0007\u202a-\u202e\u200b]/.test(b.spoken), JSON.stringify(b.spoken))
  assert.match(b.spoken, /morning/)
})

test('nit 4: phones get the list without text, capped; {type:"brief", id} answers one in full', async () => {
  const { base, briefs } = await setup()
  for (let i = 0; i < BRIEF_PAGE + 5; i++) briefs.add({ kind: 'other', spoken: `s${i}`, text: `t${i}` })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'briefs' }))
  const all = await next(p, f => f.type === 'briefs')
  assert.equal(all.list.length, BRIEF_PAGE)
  assert.ok(all.list.every(x => x.text === undefined))
  const id = all.list[0].id
  p.send(JSON.stringify({ type: 'brief', id }))
  const one = await next(p, f => f.type === 'brief')
  assert.equal(one.brief.id, id); assert.match(one.brief.text, /^t\d+$/)
  p.send(JSON.stringify({ type: 'brief', id: 'b-nope' }))
  const none = await next(p, f => f.type === 'brief' && f.id === 'b-nope')
  assert.equal(none.brief, null)
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: 'brief', id: 'b-1' })), { type: 'brief', id: 'b-1' })
  assert.ok(parseClientFrame(JSON.stringify({ type: 'brief' })).error)
})

test('nit 5: a brief call is a reply in the transcript: the Stop hook does not speak the turn again; the chat shows it as his answer', () => {
  const channel = { type: 'user', isMeta: true, origin: { kind: 'channel', server: 'goblin-voice' }, message: { role: 'user', content: '<channel source="goblin-voice">brief me</channel>' } }
  const brief = { type: 'assistant', uuid: 'a1', message: { content: [{ type: 'tool_use', id: 'tu-1', name: 'mcp__goblin-voice__brief', input: { kind: 'morning', spoken: 'Morning.', text: '# All quiet' } }] } }
  const result = { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } }
  const said = { type: 'assistant', uuid: 'a2', message: { content: [{ type: 'text', text: 'Sent.' }] } }
  assert.equal(turnToSpeak([channel, brief, result, said]), null)
  const items = chatItemsFrom([brief])
  assert.deepEqual(items.map(i => [i.id, i.role, i.text]), [['tu-1', 'claude', '# All quiet']])
})
