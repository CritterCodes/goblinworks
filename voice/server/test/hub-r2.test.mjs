// Hub bugs an end-to-end test drive found (2026-12-11, round 2): the phone showing idle while Claude works, "thinking"
// stuck after an undelivered message, a voice command run twice across a hub restart, two bridges taking turns, words
// reaching Claude out of order, the same short words in one turn spoken once, live blocks spoken on a phone not in a
// call, and idle flashing when he talks over Claude.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync, writeFileSync, appendFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { Outbox, SeenIds } from '../src/outbox.mjs'
import { pause, until, sync, closeAfter } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'

async function setup({ names = ['demo', 'goblin'], dir = mkdtempSync(join(tmpdir(), 'hubr2-')), store = new MessageStore(), ...opts } = {}) {
  const registry = new Registry(join(dir, 'sessions.json'))
  for (const name of names) if (!registry.get(name)) registry.add({ name, dir })
  const outbox = opts.outbox ?? new Outbox({ file: join(dir, 'outbox.json') })
  const hub = createHub({ store, registry, outbox, ...opts })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0 }))
  return { dir, store, registry, hub, srv, outbox, base: `127.0.0.1:${srv.port}` }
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
  ws.closed = new Promise(resolve => ws.on('close', (code, reason) => resolve({ code, reason: String(reason) })))
  ws.opened = new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
  return ws
}
const phone = async base => { const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}` }); await ws.opened; ws.send(JSON.stringify({ type: 'hello', since: 0 })); await ws.next(f => f.type === 'ready'); return ws }
const bridge = async (base, name = 'demo', { confirm = true } = {}) => {
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': name, 'x-goblin-receipts': '1' })
  ws.delivered = []
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') { ws.delivered.push(j); if (confirm) ws.send(JSON.stringify({ type: 'delivered', id: j.id })) } })
  await ws.opened
  return ws
}
const say = (p, id, text) => p.send(JSON.stringify({ type: 'say', id, text }))
const statuses = (p, from = 0) => p.frames.slice(from).filter(f => f.type === 'status').map(f => f.state)

// ---- 1. the phone shows idle while Claude works ----

test('1: a bridge that comes up while Claude Code says the session is busy (a hub restart mid-turn) shows thinking', async () => {
  const { srv, base, hub } = await setup({ liveStatus: () => 'busy' })
  assert.equal(hub.stateOf('demo'), 'idle')
  await bridge(base)
  await until(() => hub.stateOf('demo') === 'thinking', 'thinking')
  await srv.close()
})

test('1: the watchdog shows thinking when Claude Code says busy on two looks; not just after a turn ended or he stopped it', async () => {
  let t = 100_000, status = 'busy'
  const { srv, hub } = await setup({ now: () => t, liveStatus: () => status })
  hub.checkStuck(); assert.equal(hub.stateOf('demo'), 'idle')          // one look is not enough
  t += 5000; hub.checkStuck(); assert.equal(hub.stateOf('demo'), 'thinking')
  hub.setState('demo', 'idle')                                           // the turn ended (or he stopped it)
  t += 5000; hub.checkStuck(); t += 4000; hub.checkStuck()                // Claude Code's record lags: still "busy"
  assert.equal(hub.stateOf('demo'), 'idle')
  t += 5000; hub.checkStuck(); t += 5000; hub.checkStuck()
  assert.equal(hub.stateOf('demo'), 'thinking')                          // busy long after: a turn the hub missed
  status = 'idle'; hub.setState('demo', 'idle')
  t += 60_000; hub.checkStuck(); t += 5000; hub.checkStuck()
  assert.equal(hub.stateOf('demo'), 'idle')
  await srv.close()
})

test('1: a bridge dropping while Claude Code says busy keeps thinking; a session gone for good ends it after the watchdog', async () => {
  let t = 0, status = 'busy'
  const { srv, base, hub } = await setup({ now: () => t, liveStatus: () => status })
  const b = await bridge(base)
  await until(() => hub.stateOf('demo') === 'thinking', 'thinking')
  const p = await phone(base)
  b.close()
  await until(() => p.frames.filter(f => f.type === 'sessions').at(-1)?.list.find(s => s.name === 'demo').connected === false, 'the bridge to be gone')
  assert.equal(hub.stateOf('demo'), 'thinking')
  status = null                                                           // Claude Code is gone
  hub.checkStuck(); t = 16_000; hub.checkStuck()
  assert.equal(hub.stateOf('demo'), 'idle')
  await srv.close()
})

test('1: in a call, a turn found by the watchdog is followed: Claude is heard as it writes', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hubr2-'))
  const file = join(dir, 'demo.jsonl'); writeFileSync(file, '')
  let t = 0
  const { srv, base, hub } = await setup({ dir, now: () => t, liveStatus: () => 'busy', transcriptOf: () => file, followEveryMs: 20 })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'call', on: true })); await sync(p)
  hub.checkStuck(); t = 5000; hub.checkStuck()
  assert.equal(hub.stateOf('demo'), 'thinking')
  appendFileSync(file, JSON.stringify({ type: 'assistant', uuid: 'a1', message: { content: [{ type: 'text', text: 'Still on the tests.' }] } }) + '\n')
  const m = await p.next(f => f.type === 'message' && f.src === 'a1')
  assert.equal(m.live, true)
  await srv.close()
})

// ---- 2. stuck on thinking after "Couldn't deliver" ----

test('2: words that never got in end "thinking" at once when nothing else is working', async () => {
  let t = 0
  const { srv, base, hub } = await setup({ now: () => t, liveStatus: () => null })
  await bridge(base, 'demo', { confirm: false })
  const p = await phone(base)
  say(p, 'u-1', 'hello?'); await p.next(f => f.type === 'ack' && f.id === 'u-1')
  assert.equal(hub.stateOf('demo'), 'thinking')
  for (const at of [31_000, 62_000, 93_000]) { t = at; hub.checkStuck() }
  await p.next(f => f.type === 'announce' && f.kind === 'undelivered')
  assert.equal(hub.stateOf('demo'), 'idle')
  await srv.close()
})

test('2: ...but not while Claude Code says the session is busy with an earlier turn', async () => {
  let t = 0
  const { srv, base, hub } = await setup({ now: () => t, liveStatus: () => 'busy' })
  await bridge(base, 'demo', { confirm: false })
  const p = await phone(base)
  say(p, 'u-2', 'and this'); await p.next(f => f.type === 'ack' && f.id === 'u-2')
  for (const at of [31_000, 62_000, 93_000]) { t = at; hub.checkStuck() }
  await p.next(f => f.type === 'announce' && f.kind === 'undelivered')
  assert.equal(hub.stateOf('demo'), 'thinking')
  await srv.close()
})

// ---- 3. a voice command re-sent after a hub restart runs again ----

test('3: a command re-sent after a hub restart is not run again (handled ids are kept on disk, bounded)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hubr2-'))
  const seenFile = join(dir, 'said-ids.json')
  const a = await setup({ dir, seen: new SeenIds({ file: seenFile }) })
  const p = await phone(a.base)
  say(p, 'c-1', 'switch to goblin'); await p.next(f => f.type === 'ack' && f.id === 'c-1')
  say(p, 'c-2', 'go back'); await p.next(f => f.type === 'ack' && f.id === 'c-2')
  assert.equal(a.registry.active, 'demo')
  p.close(); await a.srv.close()
  assert.ok(existsSync(seenFile))
  const b = await setup({ dir, seen: new SeenIds({ file: seenFile }) })
  const q = await phone(b.base)
  say(q, 'c-1', 'switch to goblin'); await q.next(f => f.type === 'ack' && f.id === 'c-1'); await sync(q)
  assert.equal(q.frames.some(f => f.type === 'announce' && f.kind === 'switched'), false)
  assert.equal(b.registry.active, 'demo')
  q.close(); await b.srv.close()
  const s = new SeenIds({ file: join(dir, 'many.json'), max: 5 })
  for (let i = 0; i < 8; i++) s.add(`x-${i}`)
  const again = new SeenIds({ file: join(dir, 'many.json'), max: 5 })
  assert.equal(again.has('x-2'), false); assert.equal(again.has('x-7'), true)
  assert.equal(JSON.parse(readFileSync(join(dir, 'many.json'), 'utf8')).length, 5)
})

// ---- 4. two bridges for one session take turns forever ----

test('4: a newer bridge for the same session closes the older one with "replaced"', async () => {
  const { srv, base } = await setup()
  const old = await bridge(base)
  await bridge(base)
  const c = await old.closed
  assert.equal(c.code, 4001)
  assert.equal(c.reason, 'replaced')
  const p = await phone(base)
  await until(() => p.frames.filter(f => f.type === 'sessions').at(-1).list.find(s => s.name === 'demo').connected, 'the newer bridge listed')
  await srv.close()
})

test('4 (review): an older Claude Code connecting last does not replace the newer one; it is the one told "replaced"', async () => {
  const { srv, base } = await setup()
  const at = started => open(`ws://${base}/bridge`, { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': 'demo', 'x-goblin-receipts': '1', 'x-goblin-started': String(started) })
  const fresh = at(2000); await fresh.opened
  const stale = at(1000); await stale.opened
  assert.equal((await stale.closed).code, 4001)
  const p = await phone(base)
  assert.equal(fresh.readyState, 1)
  await until(() => p.frames.filter(f => f.type === 'sessions').at(-1).list.find(s => s.name === 'demo').connected, 'the newer bridge listed')
  await srv.close()
})

test('1 (review): with no bridge and Claude Code gone, waiting words do not hold "thinking" on', async () => {
  let t = 0, status = 'busy'
  const { srv, base, hub, outbox } = await setup({ now: () => t, liveStatus: () => status })
  const b = await bridge(base)
  await until(() => hub.stateOf('demo') === 'thinking', 'thinking')
  const p = await phone(base)
  b.close()
  await until(() => p.frames.filter(f => f.type === 'sessions').at(-1)?.list.find(s => s.name === 'demo').connected === false, 'the bridge to be gone')
  outbox.add('demo', { id: 'z-1', text: 'still there?' })
  status = null
  hub.checkStuck(); t = 16_000; hub.checkStuck()
  assert.equal(hub.stateOf('demo'), 'idle')
  await srv.close()
})

test('2 (review): "Couldn\'t deliver" leaves a turn on while Claude Code is mid-turn in any way (waiting on a prompt)', async () => {
  let t = 0
  const { srv, base, hub } = await setup({ now: () => t, liveStatus: () => 'waiting' })
  await bridge(base, 'demo', { confirm: false })
  const p = await phone(base)
  say(p, 'u-3', 'and this'); await p.next(f => f.type === 'ack' && f.id === 'u-3')
  for (const at of [31_000, 62_000, 93_000]) { t = at; hub.checkStuck() }
  await p.next(f => f.type === 'announce' && f.kind === 'undelivered')
  assert.equal(hub.stateOf('demo'), 'thinking')
  await srv.close()
})

// ---- 5. words reach Claude out of order ----

test('5: words go to a session in order: a later one waits while an earlier one is unconfirmed', async () => {
  let t = 0
  const { srv, base, hub, outbox } = await setup({ now: () => t })
  const b = await bridge(base, 'demo', { confirm: false })
  const p = await phone(base)
  say(p, 'o-1', 'first do this'); await p.next(f => f.type === 'ack' && f.id === 'o-1')
  say(p, 'o-2', 'then that'); await p.next(f => f.type === 'ack' && f.id === 'o-2')
  await until(() => b.delivered.length >= 1, 'the first words')
  await pause(20)                                                          // (nothing else may follow)
  assert.deepEqual(b.delivered.map(d => d.id), ['o-1'])
  t = 31_000; hub.checkStuck()
  await until(() => b.delivered.length >= 2, 'the first words sent again')
  assert.deepEqual(b.delivered.map(d => d.id), ['o-1', 'o-1'])            // only the first is sent again
  b.send(JSON.stringify({ type: 'delivered', id: 'o-1' }))
  await until(() => b.delivered.length >= 3, 'the next words')
  assert.deepEqual(b.delivered.map(d => d.id), ['o-1', 'o-1', 'o-2'])
  assert.deepEqual(outbox.of('demo').map(d => d.id), ['o-2'])
  await srv.close()
})

test('5: a reconnecting bridge gets only the first waiting words, then the next after each receipt', async () => {
  const { srv, base, outbox } = await setup()
  outbox.add('demo', { id: 'w-1', text: 'one' }); outbox.add('demo', { id: 'w-2', text: 'two' })
  const b = await bridge(base)                                            // confirms each
  await until(() => !outbox.has('demo'), 'both confirmed')
  assert.deepEqual(b.delivered.map(d => d.id), ['w-1', 'w-2'])
  await srv.close()
})

// ---- 6 and 7: in a call ----

async function inCall({ phones = 1 } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hubr2-'))
  const file = join(dir, 'demo.jsonl'); writeFileSync(file, '')
  const s = await setup({ dir, transcriptOf: n => n === 'demo' ? file : null, followEveryMs: 20 })
  const b = await bridge(s.base)
  const ps = []
  for (let i = 0; i < phones; i++) ps.push(await phone(s.base))
  ps[0].send(JSON.stringify({ type: 'call', on: true })); await sync(ps[0])
  say(ps[0], 'p-1', 'fix both bugs'); await b.next(f => f.type === 'deliver')
  return { ...s, b, p: ps[0], q: ps[1], file }
}
const row = (uuid, t) => JSON.stringify({ type: 'assistant', uuid, message: { content: [{ type: 'text', text: t }] } }) + '\n'
const tool = uuid => JSON.stringify({ type: 'assistant', uuid, message: { content: [{ type: 'tool_use', id: `t-${uuid}`, name: 'Bash', input: {} }] } }) + '\n'

test('6: the same short words twice in one turn, in two rows, are spoken twice', async () => {
  const { srv, p, file } = await inCall()
  appendFileSync(file, row('c1', 'Fixing the first one.') + tool('c2') + row('c3', 'Done.'))
  await p.next(f => f.type === 'message' && f.src === 'c3')
  appendFileSync(file, row('c4', 'Fixing the second one.') + tool('c5') + row('c6', 'Done.'))
  await p.next(f => f.type === 'message' && f.src === 'c6')
  assert.deepEqual(p.frames.filter(f => f.type === 'message' && f.from === 'claude').map(f => f.speak),
    ['Fixing the first one.', 'Done.', 'Fixing the second one.', 'Done.'])
  await srv.close()
})

test('6: words said by the Stop hook or a reply still silence the one row that repeats them, not later ones', async () => {
  const { srv, p, file, b, hub } = await inCall()
  b.send(JSON.stringify({ type: 'reply', call: 1, replyId: 'r-1', args: { speak: 'On it.' } }))
  await p.next(f => f.type === 'message' && f.src === 'r-1')
  appendFileSync(file, row('a1', 'On it.')); hub.catchUp('demo')
  appendFileSync(file, tool('a2') + row('a3', 'On it.'))
  await p.next(f => f.type === 'message' && f.src === 'a3')
  assert.equal(p.frames.some(f => f.type === 'message' && f.src === 'a1'), false)
  await srv.close()
})

test('7: a live block is spoken on the phone in the call; another phone shows it without speaking it', async () => {
  const { srv, p, q, file } = await inCall({ phones: 2 })
  appendFileSync(file, row('a1', 'Let me look.'))
  const mine = await p.next(f => f.type === 'message' && f.src === 'a1')
  const other = await q.next(f => f.type === 'message' && f.src === 'a1')
  assert.equal(mine.said, undefined)
  assert.equal(other.said, true)
  await srv.close()
})

test('7: talking over Claude, the old turn ending first does not flash idle', async () => {
  const { srv, p, file, hub, outbox } = await inCall()
  appendFileSync(file, row('e1', 'Reading the diff.'))
  await p.next(f => f.type === 'message' && f.src === 'e1')
  const m0 = p.frames.length
  say(p, 'p-2', 'just the server part'); await p.next(f => f.type === 'ack' && f.id === 'p-2')
  await until(() => !outbox.has('demo'), 'his words confirmed')       // (a late receipt would start a turn)
  appendFileSync(file, row('e2', 'The diff touches the hub and the app.'))     // (the notice reads it first itself)
  hub.notice({ speak: 'The diff touches the hub and the app.', from: 'claude', session: 'demo' })   // the old turn ends
  assert.equal(hub.stateOf('demo'), 'thinking')
  appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u2', message: { content: '<channel source="goblin-voice" message_id="p-2" call="1">just the server part</channel>' } }) + '\n')
  appendFileSync(file, row('e3', 'The server part adds the outbox.'))
  await p.next(f => f.type === 'message' && f.src === 'e3')
  hub.notice({ speak: 'The server part adds the outbox.', from: 'claude', session: 'demo' })
  assert.equal(hub.stateOf('demo'), 'idle')
  await sync(p)
  assert.deepEqual(statuses(p, m0), ['idle'])                             // no idle before the new turn's end
  await srv.close()
})

test('7 (review): the old turn answered with `reply` (its Stop hook posts state idle) does not flash idle either', async () => {
  const { srv, p, file, hub, base } = await inCall()
  appendFileSync(file, row('e1', 'Reading the diff.'))
  await p.next(f => f.type === 'message' && f.src === 'e1')
  say(p, 'p-2', 'just the server part'); await p.next(f => f.type === 'ack' && f.id === 'p-2')
  const r = await fetch(`http://${base}/state`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ session: 'demo', state: 'idle' }) })
  assert.equal(r.status, 200)
  assert.equal(hub.stateOf('demo'), 'thinking')
  appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u2', message: { content: '<channel source="goblin-voice" message_id="p-2" call="1">just the server part</channel>' } }) + '\n')
  appendFileSync(file, row('e3', 'The server part adds the outbox.'))
  await p.next(f => f.type === 'message' && f.src === 'e3')                // still followed
  await srv.close()
})
