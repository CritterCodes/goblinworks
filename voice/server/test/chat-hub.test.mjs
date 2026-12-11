// The hub with its chat history (DECISIONS 56, 2026-12-11): what it says itself lands in the list at once and goes to
// the phones as `chat` frames; `history` and `search` are answered from the list.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { closeAfter } from './support.mjs'
import { ChatLog } from '../src/chat.mjs'
import { memoryAdapter } from '../src/chat-files.mjs'
import { parseClientFrame } from '../src/protocol.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const T = n => `2026-12-11T10:${String(n).padStart(2, '0')}:00.000Z`
const jsonl = rows => rows.map(r => JSON.stringify(r) + '\n').join('')
const said = (uuid, text, n) => ({ type: 'assistant', uuid, timestamp: T(n), message: { content: [{ type: 'text', text }] } })

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'chathub-'))
  const file = join(dir, 'demo.jsonl')
  writeFileSync(file, jsonl([said('a0', 'An old answer about the database.', 0)]))
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  registry.add({ name: 'demo', dir })
  let hub = null
  const chat = new ChatLog({ adapter: memoryAdapter(), transcriptOf: n => n === 'demo' ? file : null, sessions: () => registry.names,
    onChange: (s, items) => hub?.publishChat(s, items) })
  hub = createHub({ store, registry, chat, control: {
    history: (name, o) => chat.page(name, o),
    search: (q, o) => chat.search(q, o),
  } })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0 }))
  return { hub, srv, base: `127.0.0.1:${srv.port}`, file, chat }
}

function open(url, headers) {
  const ws = new WebSocket(url, { headers })
  const frames = [], waiters = []
  ws.on('message', d => {
    const f = JSON.parse(d); frames.push(f)
    for (const w of [...waiters]) if (w.pred(f)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(f) }
  })
  ws.next = pred => { const hit = frames.find(pred); return hit ? Promise.resolve(hit) : new Promise(resolve => waiters.push({ pred, resolve })) }
  ws.opened = new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
  return ws
}
const phone = async base => { const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}` }); await ws.opened; ws.send(JSON.stringify({ type: 'hello', since: 0 })); await ws.next(f => f.type === 'ready'); return ws }
const bridge = async base => {
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': 'demo', 'x-goblin-receipts': '1' })
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') ws.send(JSON.stringify({ type: 'delivered', id: j.id })) })
  await ws.opened
  return ws
}

test('his words and a reply land in the list at once, as chat frames; the transcript\'s copies on the same items', async () => {
  const { srv, base, file } = await setup()
  const b = await bridge(base)
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'is the database up' }))
  const mine = await p.next(f => f.type === 'chat' && f.items.some(i => i.key === 'p-1'))
  assert.equal(mine.session, 'demo')
  assert.equal(mine.items.find(i => i.key === 'p-1').role, 'you')
  b.send(JSON.stringify({ type: 'reply', call: 1, replyId: 'tu-1', args: { speak: 'It is up.', text: 'It is up, 3 ms.', in_reply_to: 'p-1' } }))
  await p.next(f => f.type === 'chat' && f.items.some(i => i.key === 'tu-1'))
  appendFileSync(file, jsonl([
    { type: 'user', uuid: 'r1', timestamp: T(1), message: { content: '<channel source="goblin-voice" message_id="p-1">is the database up</channel>' } },
    { type: 'assistant', uuid: 'r2', timestamp: T(2), message: { content: [{ type: 'tool_use', id: 'tu-1', name: 'mcp__goblin-voice__reply', input: { speak: 'It is up.', text: 'It is up, 3 ms.' } }] } },
  ]))
  p.send(JSON.stringify({ type: 'history', session: 'demo' }))
  const h = await p.next(f => f.type === 'history')
  assert.equal(h.store, true)
  assert.deepEqual(h.items.map(i => [i.key, i.role]), [['a0', 'claude'], ['p-1', 'you'], ['tu-1', 'claude']])
  b.close(); p.close(); srv.close()
})

test('pages by item number, and search across sessions, from the phone', async () => {
  const { srv, base } = await setup()
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'history', session: 'demo', beforeSeq: 2, limit: 10 }))
  const h = await p.next(f => f.type === 'history')
  assert.equal(h.beforeSeq, 2)
  assert.deepEqual(h.items.map(i => i.key), ['a0'])
  p.send(JSON.stringify({ type: 'search', q: 'database' }))
  const s = await p.next(f => f.type === 'search')
  assert.equal(s.q, 'database')
  assert.deepEqual(s.results.map(r => [r.session, r.key]), [['demo', 'a0']])
  p.close(); srv.close()
})

test('a notice from a script, for a session, is a note in its list', async () => {
  const { srv, base, hub } = await setup()
  const p = await phone(base)
  hub.notice({ speak: 'The deploy is live.', session: 'demo' })
  const f = await p.next(f => f.type === 'chat' && f.items.some(i => i.role === 'note'))
  assert.equal(f.items[0].text, 'The deploy is live.')
  p.close(); srv.close()
})

test('the protocol: history by item number, and search', () => {
  assert.deepEqual(parseClientFrame('{"type":"history","session":"demo","beforeSeq":40,"fromSeq":3}'),
    { type: 'history', session: 'demo', beforeSeq: 40, fromSeq: 3 })
  assert.deepEqual(parseClientFrame('{"type":"search","q":" deploy ","session":"demo"}'), { type: 'search', q: 'deploy', session: 'demo' })
  assert.deepEqual(parseClientFrame('{"type":"search","q":""}'), { error: 'empty search' })
  assert.equal(parseClientFrame('{"type":"history","session":"demo","beforeSeq":-1}').beforeSeq, undefined)
})
