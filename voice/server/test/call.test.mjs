// A call that feels like a conversation (2026-12-11): the hub knows a phone is in a call, tells the session
// (call="1"), and speaks each text block as Claude writes it; the Stop hook and a later reply never repeat one.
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
import { pause, until, sync, closeAfter } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'

async function setup({ chief = null } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'call-'))
  const file = join(dir, 'demo.jsonl')
  writeFileSync(file, JSON.stringify({ type: 'assistant', uuid: 'before', message: { content: [{ type: 'text', text: 'An old answer.' }] } }) + '\n')
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  registry.add({ name: 'demo', dir })
  const hub = createHub({ store, registry, transcriptOf: name => name === 'demo' ? file : null, followEveryMs: 20, chief })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0 }))
  return { store, hub, srv, base: `127.0.0.1:${srv.port}`, file }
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
/** A session's bridge that confirms each delivery and answers nothing by itself. */
const bridge = async base => {
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': 'demo', 'x-goblin-receipts': '1' })
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') ws.send(JSON.stringify({ type: 'delivered', id: j.id })) })
  await ws.opened
  return ws
}
const row = (uuid, ...content) => JSON.stringify({ type: 'assistant', uuid, message: { content } }) + '\n'
const text = t => ({ type: 'text', text: t })
const claudeSaid = p => p.frames.filter(f => f.type === 'message' && f.from === 'claude')

async function inCall() {
  const s = await setup()
  const b = await bridge(s.base)
  const p = await phone(s.base)
  p.send(JSON.stringify({ type: 'call', on: true }))
  await sync(p)
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'check the build' }))
  await b.next(f => f.type === 'deliver')
  return { ...s, b, p }
}

test('in a call the session is told so: its message carries call', async () => {
  const { srv, b } = await inCall()
  const d = await b.next(f => f.type === 'deliver')
  assert.equal(d.call, true)
  await srv.close()
})

test('out of a call nothing is followed and nothing says call', async () => {
  const { srv, base, file } = await setup()
  const b = await bridge(base)
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'hello' }))
  const d = await b.next(f => f.type === 'deliver')
  assert.equal(d.call, undefined)
  appendFileSync(file, row('a1', text('Let me look.')))
  await pause(100)
  assert.deepEqual(claudeSaid(p), [])
  await srv.close()
})

test('each text block is spoken as it lands; tool calls and what was there before are not', async () => {
  const { srv, p, file } = await inCall()
  appendFileSync(file, row('a1', text('Let me check the build.')))
  const first = await p.next(f => f.type === 'message' && f.from === 'claude')
  assert.equal(first.speak, 'Let me check the build.')
  assert.equal(first.src, 'a1')
  assert.equal(first.live, true)
  appendFileSync(file, row('a2', { type: 'tool_use', id: 't1', name: 'Bash', input: { command: 'npm test' } }))
  appendFileSync(file, row('a3', text('Forty tests pass.')))
  await p.next(f => f.type === 'message' && f.src === 'a3')
  assert.deepEqual(claudeSaid(p).map(m => m.src), ['a1', 'a3'])
  await srv.close()
})

test('the Stop hook does not repeat a block already spoken (by row id, or by its words), and still ends the turn', async () => {
  const { srv, p, file, hub, store } = await inCall()
  appendFileSync(file, row('a1', text('The build is fixed.')))
  await p.next(f => f.type === 'message' && f.src === 'a1')
  const before = store.messages.length
  hub.notice({ speak: 'The build is fixed.', text: 'The build is fixed.', from: 'claude', session: 'demo', src: 'a1' })
  assert.equal(store.messages.length, before)
  assert.equal(hub.stateOf('demo'), 'idle')
  await srv.close()
})

test('the Stop hook running before the final block reaches the file: the block is not spoken after it', async () => {
  const { srv, p, file, hub } = await inCall()
  hub.notice({ speak: 'All done.', text: 'All done.', from: 'claude', session: 'demo', src: 'a0' })
  appendFileSync(file, row('a9', text('All done.')))
  await pause(100)
  assert.deepEqual(claudeSaid(p).map(m => m.speak), ['All done.'])
  await srv.close()
})

test('a final answer that is new is still spoken by the Stop hook', async () => {
  const { srv, p, file, hub } = await inCall()
  appendFileSync(file, row('a1', text('Looking now.')))
  await p.next(f => f.type === 'message' && f.src === 'a1')
  hub.notice({ speak: 'It was a typo.', text: 'It was a typo.', from: 'claude', session: 'demo', src: 'a2' })
  const m = await p.next(f => f.type === 'message' && f.src === 'a2')
  assert.equal(m.live, undefined)
  await srv.close()
})

test('the Stop hook naming an earlier spoken row (its final row not written yet) still speaks the new answer, once', async () => {
  const { srv, p, file, hub, store } = await inCall()
  appendFileSync(file, row('a1', text('Looking now.')))
  await p.next(f => f.type === 'message' && f.src === 'a1')
  const before = store.messages.length
  hub.notice({ speak: 'It was a typo in the config.', text: 'It was a typo in the config.', from: 'claude', session: 'demo', src: 'a1' })
  assert.equal(store.messages.length, before + 1)
  appendFileSync(file, row('a2', text('It was a typo in the config.')))
  await pause(100)
  assert.deepEqual(claudeSaid(p).map(m => m.speak), ['Looking now.', 'It was a typo in the config.'])
  await srv.close()
})

test('talking over Claude: what it goes on writing for the old message is not spoken; the answer to his new one is', async () => {
  const { srv, p, file, hub } = await inCall()
  appendFileSync(file, row('a1', text('Here is the long plan.')))
  await p.next(f => f.type === 'message' && f.src === 'a1')
  p.send(JSON.stringify({ type: 'say', id: 'p-2', text: 'no wait use the other branch' }))
  await p.next(f => f.type === 'message' && f.id === 'p-2')
  // Claude Code writes the channel text into a queue-operation row about 40 ms after delivery: not yet his turn.
  appendFileSync(file, JSON.stringify({ type: 'queue-operation', operation: 'enqueue', content: '<channel source="goblin-voice" message_id="p-2" call="1">no wait use the other branch</channel>' }) + '\n')
  appendFileSync(file, row('a2', text('Step two of the old plan.')))
  hub.catchUp('demo')
  appendFileSync(file, JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: '<channel source="goblin-voice" message_id="p-2" call="1">no wait use the other branch</channel>' } }) + '\n')
  appendFileSync(file, row('a3', text('Switching to the other branch.')))
  await p.next(f => f.type === 'message' && f.src === 'a3')
  assert.deepEqual(claudeSaid(p).map(m => m.src), ['a1', 'a3'])
  assert.equal(p.frames.some(f => f.type === 'announce' && /Queued/.test(f.said)), false)
  await srv.close()
})

test('a reply that repeats what was just spoken is shown but marked said; a block repeating a reply is not spoken', async () => {
  const { srv, p, file, b } = await inCall()
  appendFileSync(file, row('a1', text('The deploy finished and the site is up.')))
  await p.next(f => f.type === 'message' && f.src === 'a1')
  b.send(JSON.stringify({ type: 'reply', call: 1, replyId: 'r-1', args: { speak: 'The deploy finished and the site is up.', in_reply_to: 'p-1' } }))
  const r = await p.next(f => f.type === 'message' && f.src === 'r-1')
  assert.equal(r.said, true)
  b.send(JSON.stringify({ type: 'reply', call: 2, replyId: 'r-2', args: { speak: 'Want me to tag a release?' } }))
  const r2 = await p.next(f => f.type === 'message' && f.src === 'r-2')
  assert.equal(r2.said, undefined)
  appendFileSync(file, row('a5', text('Want me to tag a release?')))
  await pause(100)
  assert.equal(claudeSaid(p).filter(m => m.src === 'a5').length, 0)
  await srv.close()
})

test('for the ear: a block is shaped as it is spoken, and a reply repeating it in its written form is still not said again', async () => {
  const { srv, p, file, b } = await inCall()
  appendFileSync(file, row('a1', text('Bumped to 0.21.1 in voice/android/app/build.gradle.kts and pushed.')))
  const first = await p.next(f => f.type === 'message' && f.src === 'a1')
  assert.equal(first.speak, 'Bumped to 0 point 21 point 1 in build.gradle.kts in voice android and pushed.')
  assert.equal(first.text, 'Bumped to 0.21.1 in voice/android/app/build.gradle.kts and pushed.')
  b.send(JSON.stringify({ type: 'reply', call: 1, replyId: 'r-1', args: { speak: 'Bumped to 0.21.1 in voice/android/app/build.gradle.kts and pushed.', in_reply_to: 'p-1' } }))
  const r = await p.next(f => f.type === 'message' && f.src === 'r-1')
  assert.equal(r.said, true)
  // a long block: its first sentences, the rest on the phone
  appendFileSync(file, row('a2', text('One. Two. Three. Here is a much longer fourth sentence about the build. And a fifth one, also long enough.')))
  const long = await p.next(f => f.type === 'message' && f.src === 'a2')
  assert.equal(long.speak, 'One. Two. Three. The rest is on your phone.')
  await srv.close()
})

test('the call ending stops the following', async () => {
  const { srv, p, file } = await inCall()
  p.send(JSON.stringify({ type: 'call', on: false }))
  await sync(p)
  appendFileSync(file, row('a1', text('Still working.')))
  await pause(100)
  assert.deepEqual(claudeSaid(p), [])
  await srv.close()
})

test('a call that starts while the session works follows from then on', async () => {
  const { srv, base, file, hub } = await setup()
  await bridge(base)
  const p = await phone(base)
  hub.setState('demo', 'thinking')
  appendFileSync(file, row('a0', text('Said before the call.')))
  p.send(JSON.stringify({ type: 'call', on: true }))
  await sync(p)
  appendFileSync(file, row('a1', text('Said in the call.')))
  await p.next(f => f.type === 'message' && f.src === 'a1')
  assert.deepEqual(claudeSaid(p).map(m => m.src), ['a1'])
  await srv.close()
})

// Round 2 (2026-12-11): the instant he starts talking over Claude the phone sends {type:'barge'}; what Claude goes on
// writing for the old message is not spoken from then, even before his words are sent.
test('a barge mutes the rest of the old turn at once; his words then lift it when they show in the transcript', async () => {
  const { srv, p, file, hub } = await inCall()
  appendFileSync(file, row('a1', text('Here is the long plan.')))
  await p.next(f => f.type === 'message' && f.src === 'a1')
  p.send(JSON.stringify({ type: 'barge', session: 'demo' }))
  await sync(p)
  appendFileSync(file, row('a2', text('Step two of the old plan.')))
  hub.catchUp('demo')
  p.send(JSON.stringify({ type: 'say', id: 'p-2', text: 'use the other branch' }))
  await p.next(f => f.type === 'message' && f.id === 'p-2')
  appendFileSync(file, row('a3', text('Step three of the old plan.')))
  hub.catchUp('demo')
  appendFileSync(file, JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: '<channel source="goblin-voice" message_id="p-2" call="1">use the other branch</channel>' } }) + '\n')
  appendFileSync(file, row('a4', text('Switching to the other branch.')))
  await p.next(f => f.type === 'message' && f.src === 'a4')
  assert.deepEqual(claudeSaid(p).map(m => m.src), ['a1', 'a4'])
  await srv.close()
})

// Review of round 2: the phone's new reconnects (a network change, no ack in 5 s) dropped the follow and its mute.
test('the mute and the wait for his words survive the phone reconnecting', async () => {
  const { srv, p, file, base, hub } = await inCall()
  appendFileSync(file, row('a1', text('Here is the plan.')))
  await p.next(f => f.type === 'message' && f.src === 'a1')
  p.send(JSON.stringify({ type: 'barge', session: 'demo' }))
  p.send(JSON.stringify({ type: 'say', id: 'p-2', text: 'use the other branch' }))
  await p.next(f => f.type === 'message' && f.id === 'p-2')
  p.close()
  await until(() => !hub.inCall, 'the call to end with the phone')
  const q = await phone(base)
  q.send(JSON.stringify({ type: 'call', on: true }))
  await sync(q)
  appendFileSync(file, row('a2', text('Step two of the old plan.')))
  hub.catchUp('demo')
  appendFileSync(file, JSON.stringify({ type: 'attachment', attachment: { type: 'queued_command', prompt: '<channel source="goblin-voice" message_id="p-2" call="1">use the other branch</channel>' } }) + '\n')
  appendFileSync(file, row('a3', text('Switching.')))
  await q.next(f => f.type === 'message' && f.src === 'a3')
  assert.equal(claudeSaid(q).some(m => m.src === 'a2'), false)
  await srv.close()
})

test('a barge that heard nothing (on:false) lets the turn be heard again', async () => {
  const { srv, p, file, hub } = await inCall()
  appendFileSync(file, row('a1', text('Looking.')))
  await p.next(f => f.type === 'message' && f.src === 'a1')
  p.send(JSON.stringify({ type: 'barge', session: 'demo' }))
  await sync(p)
  appendFileSync(file, row('a2', text('Said while he coughed.')))
  hub.catchUp('demo')
  p.send(JSON.stringify({ type: 'barge', session: 'demo', on: false }))
  await sync(p)
  appendFileSync(file, row('a3', text('Found it.')))
  await p.next(f => f.type === 'message' && f.src === 'a3')
  assert.deepEqual(claudeSaid(p).map(m => m.src), ['a1', 'a3'])
  await srv.close()
})

test('words the hub could not take are not acked: an error naming their id, so the phone keeps them', async () => {
  const s = await setup()
  const p = await phone(s.base)
  const append = s.store.append.bind(s.store)
  s.store.append = () => { throw new Error('disk full') }
  p.send(JSON.stringify({ type: 'say', id: 'p-9', text: 'hello there' }))
  const e = await p.next(f => f.type === 'error' || f.type === 'ack')
  assert.equal(e.type, 'error')
  assert.equal(e.id, 'p-9')
  // taken the next time: acked, and stored once
  s.store.append = append
  p.send(JSON.stringify({ type: 'say', id: 'p-9', text: 'hello there' }))
  await p.next(f => f.type === 'ack' && f.id === 'p-9')
  assert.equal(s.store.messages.filter(m => m.id === 'p-9').length, 1)
  await s.srv.close()
})

// ask_session in a call (review, 2026-12-12): the chief's question starts a turn the owner did not ask for; what the
// session writes for it is never spoken to him. His own next words start a turn that is spoken again.
test('in a call, a turn started by the chief\'s question is not spoken; the owner\'s next turn is', async () => {
  const { srv, base, file, hub } = await setup({ chief: 'bolin' })
  const b = await bridge(base)
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'call', on: true }))
  await sync(p)
  hub.ask('bolin', 'demo', 'why are the builders off?')
  await b.next(f => f.type === 'deliver' && f.kind === 'ask')
  await until(() => hub.stateOf('demo') === 'thinking', 'the ask turn on')
  appendFileSync(file, row('k1', text('Engine work; telling Bolin.')))
  await pause(120)
  assert.deepEqual(claudeSaid(p), [], 'nothing of the ask turn spoken')
  hub.setState('demo', 'idle')                       // the ask turn ends (the Stop hook)
  p.send(JSON.stringify({ type: 'say', id: 'p-9', text: 'how is the build' }))
  await b.next(f => f.type === 'deliver' && f.id === 'p-9')
  await until(() => hub.stateOf('demo') === 'thinking', 'his turn on')
  appendFileSync(file, row('o1', text('The build is green.')))
  assert.equal((await p.next(f => f.type === 'message' && f.from === 'claude')).src, 'o1')
  await srv.close()
})

test('in a call, the chief\'s question arriving mid-way through the owner\'s turn does not silence it', async () => {
  const { srv, base, file, hub } = await setup({ chief: 'bolin' })
  const b = await bridge(base)
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'call', on: true }))
  await sync(p)
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'check the build' }))
  await b.next(f => f.type === 'deliver' && f.id === 'p-1')
  await until(() => hub.stateOf('demo') === 'thinking', 'his turn on')
  hub.ask('bolin', 'demo', 'status?')
  await b.next(f => f.type === 'deliver' && f.kind === 'ask')
  await pause(30)
  appendFileSync(file, row('a1', text('The build passes.')))
  assert.equal((await p.next(f => f.type === 'message' && f.from === 'claude')).src, 'a1')
  await srv.close()
})

test('in a call, his own words arriving during the chief\'s question turn are answered aloud', async () => {
  const { srv, base, file, hub } = await setup({ chief: 'bolin' })
  const b = await bridge(base)
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'call', on: true }))
  await sync(p)
  hub.ask('bolin', 'demo', 'status?')
  await b.next(f => f.type === 'deliver' && f.kind === 'ask')
  await until(() => hub.stateOf('demo') === 'thinking', 'the ask turn on')
  appendFileSync(file, row('k1', text('Telling Bolin.')))
  await pause(60)
  p.send(JSON.stringify({ type: 'say', id: 'p-5', text: 'and the build?' }))
  await b.next(f => f.type === 'deliver' && f.id === 'p-5')
  await pause(30)
  // his words land in the transcript (mid-turn in a call, the hub waits for them: the talk-over rule)
  appendFileSync(file, JSON.stringify({ type: 'user', uuid: 'u-p5', message: { content: '<channel source="goblin-voice" message_id="p-5">and the build?</channel>' } }) + '\n')
  appendFileSync(file, row('o1', text('The build is green.')))
  await p.next(f => f.type === 'message' && f.from === 'claude' && f.src === 'o1')
  assert.deepEqual(claudeSaid(p).map(m => m.src), ['o1'])
  await srv.close()
})
