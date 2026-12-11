// The app's crash reports (2026-12-11): the phone sends {type:'crash'} on connect; the hub logs and keeps it, answers
// crashSaved so the phone deletes its copy, and lists them at GET /crashes (with the token). Made-up traces only.
import test from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { CrashStore, parseCrash, MAX_TRACE } from '../src/crashes.mjs'
import { parseClientFrame } from '../src/protocol.mjs'
import { closeAfter, until } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const trace = 'java.lang.IllegalStateException: boom\n\tat dev.example.Foo.bar(Foo.kt:12)'

test('a crash frame is checked: id and trace needed, long traces cut, odd fields dropped', () => {
  assert.deepEqual(parseClientFrame(JSON.stringify({ type: 'crash', id: 'c-1', version: '0.22.3', at: '2026-12-11T21:04:00Z', thread: 'main', trace })),
    { type: 'crash', id: 'c-1', version: '0.22.3', at: '2026-12-11T21:04:00Z', thread: 'main', trace })
  assert.ok(parseClientFrame(JSON.stringify({ type: 'crash', id: '../x', trace })).error)
  assert.ok(parseClientFrame(JSON.stringify({ type: 'crash', id: 'c-2', trace: '  ' })).error)
  const c = parseCrash({ id: 'c-3', trace: 'x'.repeat(MAX_TRACE + 10), version: 5 })
  assert.equal(c.trace.length, MAX_TRACE); assert.equal(c.version, null)
})

test('the store keeps one file per crash, newest first, the same id once, and at most `keep`', () => {
  const dir = join(mkdtempSync(join(tmpdir(), 'crashes-')), 'crashes')
  const s = new CrashStore({ dir, keep: 2 })
  assert.deepEqual(s.list(), [])
  s.save({ id: 'a', at: '2026-12-11T10:00:00Z', trace })
  s.save({ id: 'b', at: '2026-12-11T12:00:00Z', trace })
  s.save({ id: 'b', at: '2026-12-11T12:00:00Z', trace })
  assert.deepEqual(s.list().map(c => c.id), ['b', 'a'])
  s.save({ id: 'c', at: '2026-12-11T13:00:00Z', trace })
  assert.deepEqual(s.list().map(c => c.id), ['c', 'b'])
  assert.deepEqual(readdirSync(dir).sort(), ['b.json', 'c.json'])
})

test('the hub: a crash is logged, kept and acked; GET /crashes lists it with the token only', async () => {
  const WebSocket = (await import('ws')).default
  const { MessageStore } = await import('../src/store.mjs')
  const { Registry } = await import('../src/sessions.mjs')
  const { createHub } = await import('../src/hub.mjs')
  const { startHttp } = await import('../src/http.mjs')
  const root = mkdtempSync(join(tmpdir(), 'crash-hub-'))
  const crashes = new CrashStore({ dir: join(root, 'crashes') })
  const logs = []
  const store = new MessageStore()
  const hub = createHub({ store, registry: new Registry(join(root, 's.json')), crashes, log: l => logs.push(l) })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0, crashes }))
  const ws = new WebSocket(`ws://127.0.0.1:${srv.port}/ws`, { headers: { authorization: `Bearer ${TOKEN}` } })
  closeAfter({ close: async () => ws.close() })
  const frames = []
  ws.on('message', d => frames.push(JSON.parse(d)))
  await new Promise(r => ws.on('open', r))
  ws.send(JSON.stringify({ type: 'crash', id: 'c-9', version: '0.22.3', at: '2026-12-11T21:04:00Z', thread: 'main', trace }))
  await until(() => frames.some(f => f.type === 'crashSaved' && f.id === 'c-9'), 'the ack')
  assert.ok(logs.some(l => l.includes('app crash c-9') && l.includes('IllegalStateException')))
  assert.equal((await fetch(`http://127.0.0.1:${srv.port}/crashes`)).status, 401)
  const r = await fetch(`http://127.0.0.1:${srv.port}/crashes`, { headers: { authorization: `Bearer ${TOKEN}` } })
  const body = await r.json()
  assert.equal(body.crashes.length, 1)
  assert.equal(body.crashes[0].trace, trace); assert.equal(body.crashes[0].version, '0.22.3')
})
