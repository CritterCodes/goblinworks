// The bridge's link to the hub (src/link.mjs; critic items 2, 4 and 10, 2026-12-11): a delivery receipt for each of the
// owner's messages, once only; replies kept while the hub is away and sent when it is back, under the same replyId.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { WebSocketServer } from 'ws'
import { hubLink } from '../src/link.mjs'
import { Backoff } from '../src/backoff.mjs'
import { pause, until, closeAfter } from './support.mjs'

/** A fake hub on `port` (0: any): records what the bridge sends; `answer` decides how it answers a reply. */
async function fakeHub(port = 0, answer = j => ({ type: 'replied', call: j.call, replyId: j.replyId, seq: 7, phones: 1 })) {
  const wss = new WebSocketServer({ port, host: '127.0.0.1' })
  await new Promise(r => wss.on('listening', r))
  const got = [], conns = [], headers = []
  wss.on('connection', (ws, req) => {
    conns.push(ws); headers.push(req.headers)
    ws.on('message', d => { const j = JSON.parse(d); got.push(j); if (j.type === 'reply') { const a = answer(j); if (a) ws.send(JSON.stringify(a)) } })
  })
  const connected = (n = 1) => until(() => conns.length >= n, `${n} connection(s)`)
  return closeAfter({ wss, got, conns, headers, connected, port: wss.address().port, close: () => new Promise(r => { for (const c of wss.clients) c.terminate(); wss.close(() => r()) }) })
}

/** Stopped after its test, whatever happened in it (a running link keeps the test file alive). */
const stopped = l => { closeAfter({ close: async () => l.stop() }); return l }
const link = (port, deliver = async () => true) => stopped(hubLink({ url: `ws://127.0.0.1:${port}/bridge`, headers: { 'x-goblin-session': 'demo' },
  deliver, backoff: new Backoff({ initialMs: 20, maxMs: 40 }), replyTimeoutMs: 150 }))

test('each message goes into the session once and is confirmed; one sent again is confirmed, not put in again', async () => {
  const hub = await fakeHub()
  const put = []
  const l = link(hub.port, async m => { put.push(m.id); return true })
  l.connect(); await hub.connected()
  assert.equal(hub.headers[0]['x-goblin-receipts'], '1')
  hub.conns[0].send(JSON.stringify({ type: 'deliver', id: 'm1', text: 'hello' }))
  hub.conns[0].send(JSON.stringify({ type: 'deliver', id: 'm1', text: 'hello' }))
  await until(() => hub.got.filter(j => j.type === 'delivered').length === 2, 'both receipts')
  assert.deepEqual(put, ['m1'])
  assert.deepEqual(hub.got.filter(j => j.type === 'delivered').map(j => [j.id, !!j.again]), [['m1', false], ['m1', true]])   // the second: already in (review, 2026-12-11)
  l.stop(); await hub.close()
})

test('a message that could not be put in is not confirmed (the hub keeps it)', async () => {
  const hub = await fakeHub()
  const l = link(hub.port, async () => false)
  l.connect(); await hub.connected()
  hub.conns[0].send(JSON.stringify({ type: 'deliver', id: 'm2', text: 'x' }))
  await pause(50)
  assert.deepEqual(hub.got.filter(j => j.type === 'delivered'), [])
  l.stop(); await hub.close()
})

test('a reply while the hub is away is kept, said to be kept, and sent when it is back', async () => {
  const probe = await fakeHub(); const port = probe.port; await probe.close()
  const l = link(port)
  l.connect()
  const r = await l.reply({ speak: 'Build passed.' })
  assert.equal(r.queued, 'down')
  const hub = await fakeHub(port)
  await hub.connected(); await until(() => hub.got.some(j => j.type === 'reply'), 'the kept reply')
  const sent = hub.got.filter(j => j.type === 'reply')
  assert.equal(sent.length, 1)
  assert.equal(sent[0].args.speak, 'Build passed.')
  assert.ok(sent[0].replyId)
  hub.conns[0].terminate(); await hub.connected(2); await pause(50)                // (nothing may come)
  assert.equal(hub.got.filter(j => j.type === 'reply').length, 1)          // confirmed: not sent again
  l.stop(); await hub.close()
})

test('a reply the hub was too slow to confirm is sent again after a reconnect, with the same replyId', async () => {
  let silent = true
  const hub = await fakeHub(0, j => silent ? null : { type: 'replied', call: j.call, replyId: j.replyId, seq: 9, phones: 0 })
  const l = link(hub.port)
  l.connect(); await hub.connected(); await until(() => l.connected, 'the link up')
  const r = await l.reply({ speak: 'Deployed.' })
  assert.equal(r.queued, 'slow')
  silent = false
  hub.conns[0].terminate(); await hub.connected(2)
  await until(() => hub.got.filter(j => j.type === 'reply').length === 2, 'the reply sent again')
  const sent = hub.got.filter(j => j.type === 'reply')
  assert.equal(sent[0].replyId, sent[1].replyId)
  const ok = await l.reply({ speak: 'And done.' }, 'toolu_abc')                   // Claude Code's tool-use id, when given
  assert.deepEqual([ok.seq, ok.phones], [9, 0])
  assert.equal(hub.got.filter(j => j.type === 'reply').at(-1).replyId, 'toolu_abc')
  l.stop(); await hub.close()
})

test('replaced by a newer bridge for the same session (close 4001), the link stops for good and says why', async () => {
  const hub = await fakeHub()
  const logged = []
  const l = stopped(hubLink({ url: `ws://127.0.0.1:${hub.port}/bridge`, headers: { 'x-goblin-session': 'demo' }, deliver: async () => true,
    backoff: new Backoff({ initialMs: 20, maxMs: 40 }), log: m => logged.push(m) }))
  l.connect(); await hub.connected()
  hub.conns[0].close(4001, 'replaced')
  await until(() => logged.some(m => /replaced/.test(m)), 'the link to say replaced')
  await pause(200)                                                           // (no reconnect may come)
  assert.equal(hub.conns.length, 1)                                          // no reconnect
  assert.equal(l.connected, false)
  assert.ok(logged.some(m => /replaced/.test(m)), logged.join(' | '))
  const r = await l.reply({ speak: 'Anyone there?' })                        // never sent: said so, not "kept"
  assert.equal(r.queued, undefined)
  assert.match(r.error, /replaced/)
  assert.ok(hub.headers[0]['x-goblin-started'])                              // when this bridge's process started
  l.stop(); await hub.close()
})

test('the bridge reconnects to a local hub within a few seconds, however long it was away', () => {
  assert.ok(new Backoff(Backoff.LOCAL_HUB).next() <= 1000)
  const b = new Backoff(Backoff.LOCAL_HUB)
  let last = 0; for (let i = 0; i < 20; i++) last = b.next()
  assert.ok(last >= 3000 && last <= 5000, `tops out at ${last} ms`)
})

test('a tell\'s marker (kind, from) reaches the delivery with the words', async () => {
  const hub = await fakeHub()
  const put = []
  const l = link(hub.port, async m => { put.push(m); return true })
  l.connect(); await hub.connected()
  hub.conns[0].send(JSON.stringify({ type: 'deliver', id: 't1', text: '[from demo] x', kind: 'tell', from: 'demo' }))
  await until(() => put.length, 'the delivery')
  assert.equal(put[0].kind, 'tell'); assert.equal(put[0].from, 'demo')
  l.stop(); await hub.close()
})

// Review of the chief hub (2026-12-12): a remote hub that went silent (a half-open socket) is noticed.
test('with an idle limit, a hub that sends nothing (no ping) is dropped and connected to again', async () => {
  const hub = await fakeHub()
  const l = stopped(hubLink({ url: `ws://127.0.0.1:${hub.port}/bridge`, deliver: async () => true,
    backoff: new Backoff({ initialMs: 20, maxMs: 40 }), idleMs: 80 }))
  l.connect()
  await hub.connected(2)
  l.stop(); await hub.close()
})

test('a hub that pings is not dropped', async () => {
  const hub = await fakeHub()
  const timer = setInterval(() => { for (const c of hub.conns) try { c.ping() } catch {} }, 20)
  const l = stopped(hubLink({ url: `ws://127.0.0.1:${hub.port}/bridge`, deliver: async () => true,
    backoff: new Backoff({ initialMs: 20, maxMs: 40 }), idleMs: 80 }))
  l.connect(); await hub.connected()
  await pause(300)
  clearInterval(timer)
  assert.equal(hub.conns.length, 1)
  l.stop(); await hub.close()
})

test('tell (tell_bolin): a line to the hub, answered with whether the chief has it or it is kept', async () => {
  const hub = await fakeHub()
  hub.wss.on('connection', ws => ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'tell') ws.send(JSON.stringify({ type: 'told', call: j.call, queued: true })) }))
  const l = link(hub.port)
  assert.match((await l.tell('too soon')).error, /not reachable/)       // no hub yet: said, not kept
  l.connect(); await hub.connected()
  const r = await l.tell('paused the runner on purpose')
  assert.equal(r.queued, true)
  assert.deepEqual(hub.got.filter(j => j.type === 'tell').map(j => j.text), ['paused the runner on purpose'])
  l.stop(); await hub.close()
})

test('ask (ask_session, the chief): a question for a session goes to the hub; its marker reaches a delivery', async () => {
  const hub = await fakeHub()
  hub.wss.on('connection', ws => ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'ask') ws.send(JSON.stringify({ type: 'asked', call: j.call, queued: false })) }))
  const put = []
  const l = link(hub.port, async m => { put.push(m); return true })
  assert.match((await l.ask('demo', 'status?')).error, /not reachable/)
  l.connect(); await hub.connected()
  assert.equal((await l.ask('demo', 'status?')).queued, false)
  assert.deepEqual(hub.got.filter(j => j.type === 'ask').map(j => [j.session, j.question]), [['demo', 'status?']])
  hub.conns[0].send(JSON.stringify({ type: 'deliver', id: 'k1', text: '[Bolin asks] x', kind: 'ask', from: 'bolin' }))
  await until(() => put.length, 'the delivery')
  assert.deepEqual([put[0].kind, put[0].from], ['ask', 'bolin'])
  l.stop(); await hub.close()
})
