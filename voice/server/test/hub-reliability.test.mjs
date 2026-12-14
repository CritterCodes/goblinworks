// The hub's day-to-day reliability (critic items 2, 3, 4, 9, 10, 11; 2026-12-11): words never vanish silently,
// "thinking" ends when the turn really ends, replies are never doubled, dead phones are dropped.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { pause, until, sync, closeAfter } from './support.mjs'
import { Outbox } from '../src/outbox.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'

async function setup({ names = ['demo', 'goblin'], dir = mkdtempSync(join(tmpdir(), 'hubr-')), store = new MessageStore(), ...opts } = {}) {
  const registry = new Registry(join(dir, 'sessions.json'))
  for (const name of names) if (!registry.get(name)) registry.add({ name, dir })
  const outbox = opts.outbox ?? new Outbox({ file: join(dir, 'outbox.json') })
  const hub = createHub({ store, registry, outbox, ...opts })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: opts.port ?? 0 }))
  return { dir, store, registry, hub, srv, outbox, base: `127.0.0.1:${srv.port}` }
}

function open(url, headers, opts = {}) {
  const ws = new WebSocket(url, { headers, ...opts })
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
const phone = async (base, opts) => { const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}` }, opts); await ws.opened; ws.send(JSON.stringify({ type: 'hello', since: 0 })); await ws.next(f => f.type === 'ready'); return ws }
/** A bridge of this version: it confirms each delivery (`receipts`), unless told not to. */
const bridge = async (base, name, { confirm = true } = {}) => {
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': name, 'x-goblin-receipts': '1' })
  ws.delivered = []
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') { ws.delivered.push(j); if (confirm) ws.send(JSON.stringify({ type: 'delivered', id: j.id })) } })
  await ws.opened
  return ws
}
const stateOf = (p, name) => p.frames.filter(f => f.type === 'sessions').at(-1)?.list.find(s => s.name === name)?.state

test('item 2: words to a session that is not running are not silent: he hears it is not running and that it waits', async () => {
  const { srv, base } = await setup({ startGraceMs: 0 })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'are you there' }))
  const a = await p.next(f => f.type === 'announce' && f.kind === 'queued')
  assert.equal(a.said, "demo isn't running; it gets this when it's back.")
  assert.equal(a.session, 'demo')
  assert.notEqual(stateOf(p, 'demo'), 'thinking')        // nothing is working on it yet
  p.close(); await srv.close()
})

test('item 2: words to a session mid-turn are said to be queued', async () => {
  const { srv, base, hub } = await setup()
  await bridge(base, 'demo')
  const p = await phone(base)
  hub.setState('demo', 'thinking')
  p.send(JSON.stringify({ type: 'say', id: 'p-2', text: 'and also this' }))
  assert.equal((await p.next(f => f.type === 'announce' && f.kind === 'queued')).said, 'Queued for demo.')
  p.close(); await srv.close()
})

test('item 2: a delivery not confirmed by the bridge is sent again when it reconnects; a confirmed one is not', async () => {
  const { srv, base, outbox } = await setup()
  const p = await phone(base)
  const lost = await bridge(base, 'demo', { confirm: false })
  p.send(JSON.stringify({ type: 'say', id: 'p-3', text: 'first' }))
  await until(() => lost.delivered.length, 'the first send')
  assert.equal(lost.delivered.length, 1)
  assert.deepEqual(outbox.of('demo').map(d => d.id), ['p-3'])
  const gone = () => p.frames.filter(f => f.type === 'sessions').at(-1)?.list.find(s => s.name === 'demo').connected === false
  lost.close(); await until(gone, 'the bridge to be gone')
  const b = await bridge(base, 'demo')
  await until(() => !outbox.has('demo'), 'the words confirmed')
  assert.deepEqual(b.delivered.map(d => d.id), ['p-3'])
  const n = p.frames.length
  b.close(); await until(() => p.frames.slice(n).some(f => f.type === 'sessions' && !f.list.find(s => s.name === 'demo').connected), 'the bridge to be gone')
  const again = await bridge(base, 'demo')
  await until(() => p.frames.filter(f => f.type === 'sessions').at(-1).list.find(s => s.name === 'demo').connected, 'the bridge up')
  await pause(30)                                                          // (nothing may come)
  assert.deepEqual(again.delivered, [])
  p.close(); await srv.close()
})

test('item 2: an older bridge (no receipts) is sent to once, as before', async () => {
  const { srv, base, outbox } = await setup()
  const old = open(`ws://${base}/bridge`, { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': 'demo' }); await old.opened
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'p-4', text: 'hello' }))
  await old.next(f => f.type === 'deliver')
  assert.deepEqual(outbox.of('demo'), [])
  p.close(); await srv.close()
})

test('item 3: a reply mid-turn does not end "thinking"; the Stop hook does; a bridge going away does', async () => {
  const { srv, base, hub } = await setup()
  const b = await bridge(base, 'demo')
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'p-5', text: 'do the thing' }))
  await p.next(f => f.type === 'sessions' && f.list.find(s => s.name === 'demo').state === 'thinking')
  b.send(JSON.stringify({ type: 'reply', call: 1, args: { speak: 'On it.', in_reply_to: 'p-5' } }))
  await p.next(f => f.type === 'message' && f.from === 'claude')
  await sync(p)
  assert.equal(stateOf(p, 'demo'), 'thinking')
  hub.notice({ speak: 'Done.', from: 'claude', session: 'demo' })
  await until(() => stateOf(p, 'demo') === 'idle', 'idle')
  hub.setState('demo', 'thinking')
  b.close()
  await p.next(f => f.type === 'sessions' && f.list.find(s => s.name === 'demo').state === 'idle' && !f.list.find(s => s.name === 'demo').connected)
  p.close(); await srv.close()
})

test('item 3: the watchdog ends "thinking" when Claude Code says the session has been idle for 15 s', async () => {
  let t = 0, status = 'busy'
  const { srv, hub } = await setup({ now: () => t, liveStatus: () => status })
  hub.setState('demo', 'thinking')
  hub.checkStuck(); assert.equal(hub.stateOf('demo'), 'thinking')
  status = 'idle'; t = 1000
  hub.checkStuck(); assert.equal(hub.stateOf('demo'), 'thinking')
  t = 10_000; hub.checkStuck(); assert.equal(hub.stateOf('demo'), 'thinking')
  status = 'busy'; t = 12_000; hub.checkStuck()          // busy again: the clock starts over
  status = 'idle'; t = 13_000; hub.checkStuck()
  t = 27_000; hub.checkStuck(); assert.equal(hub.stateOf('demo'), 'thinking')
  t = 28_500; hub.checkStuck(); assert.equal(hub.stateOf('demo'), 'idle')
  await srv.close()
})

test('item 3: the watchdog leaves a session alone while its words have not reached it', async () => {
  let t = 0
  const { srv, hub, outbox } = await setup({ now: () => t, liveStatus: () => 'idle' })
  outbox.add('demo', { id: 'x', text: 'y' })
  hub.setState('demo', 'thinking')
  hub.checkStuck(); t = 60_000; hub.checkStuck()
  assert.equal(hub.stateOf('demo'), 'thinking')
  await srv.close()
})

test('item 4: a reply sent again with the same replyId is stored and shown once', async () => {
  const { srv, base, store } = await setup()
  const b = await bridge(base, 'demo')
  const p = await phone(base)
  const frame = call => JSON.stringify({ type: 'reply', call, replyId: 'r-abc', args: { speak: 'Once only.' } })
  b.send(frame(1)); b.send(frame(2))
  const r1 = await b.next(f => f.type === 'replied' && f.call === 1)
  const r2 = await b.next(f => f.type === 'replied' && f.call === 2)
  assert.equal(r1.seq, r2.seq)
  assert.equal(r2.replyId, 'r-abc')
  assert.equal(store.messages.filter(m => m.from === 'claude').length, 1)
  await sync(p)
  assert.equal(p.frames.filter(f => f.type === 'message' && f.from === 'claude').length, 1)
  p.close(); await srv.close()
})

test('item 9: compacting is shown and said', async () => {
  const { srv, base, hub } = await setup()
  const p = await phone(base)
  hub.setActivity('demo', 'compacting')
  assert.equal((await p.next(f => f.type === 'announce' && f.kind === 'compacting')).said, 'demo is compacting.')
  assert.equal(p.frames.filter(f => f.type === 'sessions').at(-1).list.find(s => s.name === 'demo').activity, 'compacting')
  p.close(); await srv.close()
})

test('item 10: words waiting for a session survive a hub restart', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hubr-'))
  const one = await setup({ dir })
  const p = await phone(one.base)
  p.send(JSON.stringify({ type: 'say', id: 'p-6', text: 'remember me' }))
  await p.next(f => f.type === 'announce' && f.kind === 'queued')
  p.close(); await one.srv.close()
  const two = await setup({ dir })                     // a new hub, the same state folder
  const b = await bridge(two.base, 'demo')
  await until(() => !two.outbox.has('demo'), 'the kept words confirmed')
  assert.deepEqual(b.delivered.map(d => [d.id, d.text]), [['p-6', 'remember me']])
  await two.srv.close()
})

test('item 11: the same words sent again (same id) are not stored or delivered twice', async () => {
  const { srv, base, store } = await setup()
  const b = await bridge(base, 'demo')
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'p-7', text: 'once' }))
  p.send(JSON.stringify({ type: 'say', id: 'p-7', text: 'once' }))
  await sync(p); await until(() => b.delivered.length, 'the delivery'); await pause(20)
  assert.equal(store.messages.filter(m => m.from === 'you').length, 1)
  assert.equal(b.delivered.length, 1)
  assert.ok(p.frames.filter(f => f.type === 'message' && f.id === 'p-7').length >= 1)  // echoed, so the phone stops re-sending
  p.close(); await srv.close()
})

test('item 11: a phone that stops answering pings is dropped, so "delivered to N phones" is true', async () => {
  const { srv, base, hub } = await setup()
  const live = await phone(base)
  const dead = await phone(base, { autoPong: false })
  assert.equal(hub.clients, 2)
  // the live phone pongs before it sees the first answer; the second question follows that pong, so the hub has it
  hub.pingPhones(); await sync(live); await sync(live)
  hub.pingPhones()
  await until(() => hub.clients === 1, 'the deaf phone dropped')
  live.close(); dead.terminate(); await srv.close()
})

// Review 1 (2026-12-11), must-fix: commands were never stored, so never echoed, so the app replayed "go back" or
// "hang up" on every reconnect. Every say is acked by id, and an id already seen is acked again, never run again.
test('review: every say is acked by id, commands included; a command sent again is not run again', async () => {
  const { srv, base, registry } = await setup()
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'c-1', text: 'switch to goblin' }))
  assert.deepEqual(await p.next(f => f.type === 'ack' && f.id === 'c-1'), { type: 'ack', id: 'c-1' })
  assert.equal(registry.active, 'goblin')
  p.send(JSON.stringify({ type: 'say', id: 'c-2', text: 'go back' }))
  await p.next(f => f.type === 'ack' && f.id === 'c-2')
  assert.equal(registry.active, 'demo')
  const switches = p.frames.filter(f => f.type === 'announce' && f.kind === 'switched').length
  p.send(JSON.stringify({ type: 'say', id: 'c-2', text: 'go back' }))          // re-sent after a reconnect
  await p.next(f => f.type === 'ack' && f.id === 'c-2' && p.frames.filter(g => g.type === 'ack' && g.id === 'c-2').length === 2)
  await sync(p)
  assert.equal(registry.active, 'demo')
  assert.equal(p.frames.filter(f => f.type === 'announce' && f.kind === 'switched').length, switches)
  p.send(JSON.stringify({ type: 'say', id: 'w-1', text: 'plain words' }))
  await p.next(f => f.type === 'ack' && f.id === 'w-1')
  p.close(); await srv.close()
})

test('merge: typed words are acked and kept once too, and never read as a command', async () => {
  const { srv, base, store, registry } = await setup()
  const b = await bridge(base, 'demo')
  const p = await phone(base)
  const typed = JSON.stringify({ type: 'say', id: 't-1', text: 'go back', typed: true })
  p.send(typed); p.send(typed)
  await p.next(f => f.type === 'ack' && f.id === 't-1' && p.frames.filter(g => g.type === 'ack' && g.id === 't-1').length === 2)
  await until(() => b.delivered.length, 'the delivery'); await pause(20)
  assert.equal(store.messages.filter(m => m.id === 't-1').length, 1)
  assert.deepEqual(b.delivered.map(d => d.text), ['go back'])
  assert.equal(registry.active, 'demo')
  p.close(); await srv.close()
})

test('review: words that name their session go there, not to whichever session is active now', async () => {
  const { srv, base, registry } = await setup()
  const g = await bridge(base, 'goblin'), d = await bridge(base, 'demo')
  const p = await phone(base)
  assert.equal(registry.active, 'demo')
  p.send(JSON.stringify({ type: 'say', id: 's-1', text: 'for goblin', session: 'goblin' }))
  await p.next(f => f.type === 'ack' && f.id === 's-1')
  await until(() => g.delivered.length, 'the delivery to goblin'); await pause(20)
  assert.deepEqual(g.delivered.map(x => x.id), ['s-1'])
  assert.deepEqual(d.delivered, [])
  assert.equal(p.frames.find(f => f.type === 'message' && f.id === 's-1').session, 'goblin')
  p.close(); await srv.close()
})

test('review: removing a session clears its waiting words; words older than an hour are dropped and said', async () => {
  let t = 0
  const { srv, base, hub, outbox } = await setup({ now: () => t, startGraceMs: 0 })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'o-1', text: 'old one' }))
  await p.next(f => f.type === 'ack' && f.id === 'o-1')
  hub.forgetSession('goblin'); outbox.add('goblin', { id: 'g', text: 'x' }); hub.forgetSession('goblin')
  assert.equal(outbox.has('goblin'), false)
  t = 61 * 60_000; hub.checkStuck()
  assert.equal(outbox.has('demo'), false)
  assert.equal((await p.next(f => f.type === 'announce' && f.kind === 'dropped')).said, 'Dropped 1 old message for demo.')
  p.close(); await srv.close()
})

test('review: an unconfirmed delivery is sent again every 30 s, three times; then he is told and "thinking" can end', async () => {
  let t = 0
  const { srv, base, hub, outbox } = await setup({ now: () => t, liveStatus: () => 'idle' })
  const b = await bridge(base, 'demo', { confirm: false })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'r-1', text: 'hello?' }))
  await p.next(f => f.type === 'ack' && f.id === 'r-1')
  await until(() => b.delivered.length === 1, 'the first send')
  t = 10_000; hub.checkStuck(); await pause(20); assert.equal(b.delivered.length, 1)       // not yet
  for (const [i, at] of [31_000, 62_000].entries()) { t = at; hub.checkStuck(); await until(() => b.delivered.length === 2 + i, `send ${2 + i}`) }
  t = 93_000; hub.checkStuck(); await pause(20)
  assert.equal(b.delivered.length, 3)                                                    // three tries in all
  assert.equal(outbox.has('demo'), false)
  assert.equal((await p.next(f => f.type === 'announce' && f.kind === 'undelivered')).said, "Couldn't deliver to demo.")
  t = 94_000; hub.checkStuck(); t = 110_000; hub.checkStuck()
  assert.equal(hub.stateOf('demo'), 'idle')
  p.close(); await srv.close()
})

// Bug, 2026-12-14: a send stamped on a clock 6 hours fast must not hold the resend back until real time passes it.
test('the clock jumps back 6 hours after a send: the unconfirmed delivery is still sent again', async () => {
  let t = 6 * 3600_000
  const { srv, base, hub } = await setup({ now: () => t, liveStatus: () => 'idle' })
  const b = await bridge(base, 'demo', { confirm: false })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'c-1', text: 'hello?' }))
  await p.next(f => f.type === 'ack' && f.id === 'c-1')
  await until(() => b.delivered.length === 1, 'the first send')
  t -= 6 * 3600_000                                                                        // NTP sets the clock right
  hub.checkStuck(); await until(() => b.delivered.length === 2, 'sent again after the clock went back')
  p.close(); await srv.close()
})

test('review: just after a hub start, a missing session is "reconnecting", not "not running"', async () => {
  let t = 1000
  const { srv, base } = await setup({ now: () => t })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'n-1', text: 'hi' }))
  assert.equal((await p.next(f => f.type === 'announce' && f.kind === 'queued')).said, 'Reconnecting to demo; it gets this in a moment.')
  t = 7000
  p.send(JSON.stringify({ type: 'say', id: 'n-2', text: 'hi again' }))
  await p.next(f => f.type === 'announce' && f.said === "demo isn't running; it gets this when it's back.")
  p.close(); await srv.close()
})

test('review: a bridge that reconnects with words it had already put in does not show "thinking"', async () => {
  const { srv, base, outbox } = await setup()
  outbox.add('demo', { id: 'k-1', text: 'already in' })
  const p = await phone(base)
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': 'demo', 'x-goblin-receipts': '1' })
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') ws.send(JSON.stringify({ type: 'delivered', id: j.id, again: true })) })
  await ws.opened
  await until(() => !outbox.has('demo'), 'the words confirmed')
  await sync(p)
  assert.notEqual(stateOf(p, 'demo'), 'thinking')
  p.close(); await srv.close()
})
