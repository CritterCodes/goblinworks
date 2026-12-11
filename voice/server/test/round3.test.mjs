// Round 3 (a critic's list after the features were combined, 2026-12-11): words never answer a prompt, a hub restart
// mid-call keeps the turn, a new session is "starting", /health says whether a call is on, and the hub's memory and
// disk writes stay small.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync, readFileSync, existsSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { Outbox } from '../src/outbox.mjs'
import { ChatLog } from '../src/chat.mjs'
import { filesAdapter, memoryAdapter } from '../src/chat-files.mjs'
import { pause, until, sync, closeAfter } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const BASH = { kind: 'approval', tool: 'Bash', detail: 'rm -rf build', match: 'rm -rf build' }

async function setup({ names = ['demo'], ...opts } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'r3-'))
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  for (const name of names) registry.add({ name, dir })
  const hub = createHub({ store, registry, outbox: new Outbox(), ...opts })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0 }))
  return { dir, store, registry, hub, srv, base: `127.0.0.1:${srv.port}` }
}

function open(url, headers) {
  const ws = new WebSocket(url, { headers })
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
const bridge = async (base, name, { receipts = true } = {}) => {
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': name, ...(receipts ? { 'x-goblin-receipts': '1' } : {}) })
  ws.delivered = []
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') { ws.delivered.push(j); if (receipts) ws.send(JSON.stringify({ type: 'delivered', id: j.id })) } })
  await ws.opened
  return ws
}
const post = (base, body) => fetch(`http://${base}/state`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })

// ---- 1. a prompt is never answered by his words ----

test('words said while a prompt waits are held, and go in once the prompt clears', async () => {
  const { srv, base, hub } = await setup()
  const b = await bridge(base, 'demo')
  const p = await phone(base)
  hub.setState('demo', 'thinking')
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  await p.next(f => f.type === 'announce' && f.kind === 'approval')
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'yes do it' }))
  await p.next(f => f.type === 'ack' && f.id === 'p-1')
  await pause(60)
  assert.deepEqual(b.delivered, [], 'nothing reaches the session while its prompt waits')
  hub.checkStuck()                                                      // the resend timer doesn't send it either
  await pause(30)
  assert.deepEqual(b.delivered, [])
  // another tool starts: the prompt is done, the words go
  await post(base, { session: 'demo', activity: 'working', at: 20 })
  await b.next(f => f.type === 'deliver' && f.id === 'p-1')
  p.close(); b.close(); await srv.close()
})

test('a bridge without receipts gets the held words when the prompt clears too', async () => {
  const { srv, base, hub } = await setup()
  const b = await bridge(base, 'demo', { receipts: false })
  const p = await phone(base)
  hub.setState('demo', 'thinking')
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'go on' }))
  await p.next(f => f.type === 'ack' && f.id === 'p-1')
  await pause(50)
  assert.deepEqual(b.delivered, [])
  hub.setState('demo', 'idle')                                          // the turn ended: no prompt any more
  await b.next(f => f.type === 'deliver' && f.id === 'p-1')
  p.close(); b.close(); await srv.close()
})

test('words while a prompt waits do not clear it, even when the hub thought the session idle (review, 2026-12-11)', async () => {
  const { srv, base, hub } = await setup()
  const b = await bridge(base, 'demo', { receipts: false })
  const p = await phone(base)
  // A hub restart: the prompt is posted again, but the session's state was not (idle by default).
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'yes' }))
  await p.next(f => f.type === 'ack' && f.id === 'p-1')
  await pause(60)
  assert.deepEqual(b.delivered, [], 'his words did not reach the prompt')
  p.close(); b.close(); await srv.close()
})

test('words to a session waiting on a prompt say so (not "Queued")', async () => {
  const { srv, base, hub } = await setup()
  const b = await bridge(base, 'demo')
  const p = await phone(base)
  hub.setState('demo', 'thinking')
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'also check the tests' }))
  const a = await p.next(f => f.type === 'announce' && f.kind === 'queued')
  assert.equal(a.said, 'demo needs your OK first; it gets this after.')
  p.close(); b.close(); await srv.close()
})

// ---- 2. a hub restart mid-call ----

test('after a restart, "ready" says thinking when Claude Code says the session is busy', async () => {
  const { srv, base } = await setup({ liveStatus: () => 'busy' })
  const p = await phone(base)
  const r = p.frames.find(f => f.type === 'ready')
  assert.equal(r.state, 'thinking')
  p.close(); await srv.close()
})

test('"ready" says idle when Claude Code says idle', async () => {
  const { srv, base } = await setup({ liveStatus: () => 'idle' })
  const p = await phone(base)
  assert.equal(p.frames.find(f => f.type === 'ready').state, 'idle')
  p.close(); await srv.close()
})

test('/health says whether any phone is in a call, so a restart can wait', async () => {
  const { srv, base } = await setup()
  assert.deepEqual(await (await fetch(`http://${base}/health`)).json(), { ok: true, inCall: false })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'call', on: true }))
  await sync(p)
  assert.equal((await (await fetch(`http://${base}/health`)).json()).inCall, true)
  p.send(JSON.stringify({ type: 'call', on: false }))
  await sync(p)
  assert.equal((await (await fetch(`http://${base}/health`)).json()).inCall, false)
  p.close(); await srv.close()
})

// ---- 5. a new session is "starting", not "not running" ----

test('words to a session just made: "X is starting; it gets this in a moment."', async () => {
  let t = 1_000_000
  const { srv, base, registry, dir } = await setup({
    now: () => t, startGraceMs: 0,
    control: { create: async ({ name }) => registry.add({ name, dir }) },
  })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'create', name: 'fresh', dir }))
  await p.next(f => f.type === 'announce' && f.kind === 'switched' && f.session === 'fresh')
  t += 20_000
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'hello' }))
  assert.equal((await p.next(f => f.type === 'announce' && f.kind === 'queued')).said, 'fresh is starting; it gets this in a moment.')
  t += 120_000
  p.send(JSON.stringify({ type: 'say', id: 'p-2', text: 'hello again' }))
  await p.next(f => f.type === 'announce' && f.said === "fresh isn't running; it gets this when it's back.")
  p.close(); await srv.close()
})

test('the call is said "Call started" / "Call ended"', async () => {
  const { srv, base } = await setup()
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: "let's talk" }))
  const a = await p.next(f => f.type === 'announce' && f.kind === 'conversation')
  assert.equal(a.said, 'Call started.')
  p.close(); await srv.close()
})

// ---- 8. the message store writes at most about once a second, and on exit ----

test('the message store batches its writes, and flush writes at once', async () => {
  const file = join(mkdtempSync(join(tmpdir(), 'r3s-')), 'm.json')
  const s = new MessageStore({ file, writeEveryMs: 200 })
  const first = readFileSync(file, 'utf8')
  for (const t of ['a', 'b', 'c']) s.append({ from: 'you', text: t })
  assert.equal(readFileSync(file, 'utf8'), first, 'not written on every message')
  await until(() => JSON.parse(readFileSync(file, 'utf8')).lastSeq === 3, 'the batched write')
  s.append({ from: 'you', text: 'd' })
  s.flush()
  assert.equal(JSON.parse(readFileSync(file, 'utf8')).lastSeq, 4)
  assert.equal(new MessageStore({ file }).lastSeq, 4)
})

// ---- 8. the chat lists in memory ----

const row = (uuid, text, ts = '2026-12-11T10:00:00Z') => JSON.stringify({ type: 'assistant', uuid, timestamp: ts, message: { content: [{ type: 'text', text }] } }) + '\n'

test('an idle session\'s chat list leaves memory, and comes back when its transcript grows', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'r3c-'))
  const file = join(dir, 't.jsonl')
  writeFileSync(file, row('a', 'First answer.'))
  let t = 0
  const log = new ChatLog({ adapter: memoryAdapter(), transcriptOf: () => file, clock: () => t, idleMs: 10 * 60_000 })
  await log.follow('demo')
  assert.equal(log.open.has('demo'), true)
  t = 11 * 60_000
  await log.follow('demo')                                              // nothing new: it may go
  log.dropIdle()
  assert.equal(log.open.has('demo'), false)
  await log.follow('demo')                                              // still nothing new: not loaded again
  assert.equal(log.open.has('demo'), false)
  writeFileSync(file, row('a', 'First answer.') + row('b', 'Second answer.'))
  await log.follow('demo')
  assert.equal(log.open.has('demo'), true)
  const page = await log.page('demo')
  assert.deepEqual(page.items.map(i => i.text), ['First answer.', 'Second answer.'])
})

test('search reads a list that is not in memory without keeping it there', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'r3d-'))
  const adapter = filesAdapter(join(dir, 'chat'))
  const file = join(dir, 't.jsonl')
  writeFileSync(file, row('a', 'The blue widget is fixed.'))
  const first = new ChatLog({ adapter, transcriptOf: () => file })
  await first.follow('demo')
  // a fresh hub: nothing in memory
  const log = new ChatLog({ adapter, transcriptOf: () => null })
  const hits = await log.search('blue widget')
  assert.deepEqual(hits.map(h => [h.session, h.text]), [['demo', 'The blue widget is fixed.']])
  assert.equal(log.open.has('demo'), false)
  assert.ok(existsSync(join(dir, 'chat', 'demo.jsonl')))
})
