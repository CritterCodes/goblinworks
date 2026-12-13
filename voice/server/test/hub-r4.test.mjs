// Hub bugs the second end-to-end test drive found (2026-12-11, round 4): a notification reply to a removed session ran
// in the active one, a hub restart forgot an open prompt and sent held words into its dialog, the barge mute missed
// `reply` and the Stop hook's answer, a reply in a call to another busy session left it "thinking", and one phone's
// "Queued" and "Call ended" reached the other phone's call.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync, readFileSync, writeFileSync, appendFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { Outbox, SavedPrompts } from '../src/outbox.mjs'
import { PhoneKeys, PHONE_KEY_HEADER } from '../src/phone-keys.mjs'
import { pause, until, sync, closeAfter } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
// the phone's own key (DECISIONS 80): its answers need it
const KEYS = new PhoneKeys()
const { key: PHONE_KEY } = KEYS.issue({ label: 'test phone' })
const fixture = n => readFileSync(new URL(`./fixtures/${n}.txt`, import.meta.url), 'utf8')
const BASH = { kind: 'approval', tool: 'Bash', detail: 'ls -la /home/user/demo | head -3', match: 'ls -la /home/user/demo | head -3' }

async function setup({ names = ['demo', 'goblin'], dir = mkdtempSync(join(tmpdir(), 'hubr4-')), store = new MessageStore(), ...opts } = {}) {
  const registry = new Registry(join(dir, 'sessions.json'))
  for (const name of names) if (!registry.get(name)) registry.add({ name, dir })
  const outbox = opts.outbox ?? new Outbox({ file: join(dir, 'outbox.json') })
  const hub = createHub({ phoneKeys: KEYS, store, registry, outbox, ...opts })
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
  ws.opened = new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
  return ws
}
const phone = async base => { const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}`, [PHONE_KEY_HEADER]: PHONE_KEY }); await ws.opened; ws.send(JSON.stringify({ type: 'hello', since: 0 })); await ws.next(f => f.type === 'ready'); return ws }
const bridge = async (base, name = 'demo') => {
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': name, 'x-goblin-receipts': '1' })
  ws.delivered = []
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') { ws.delivered.push(j); ws.send(JSON.stringify({ type: 'delivered', id: j.id })) } })
  await ws.opened
  return ws
}
const say = (p, id, text, extra = {}) => p.send(JSON.stringify({ type: 'say', id, text, ...extra }))
const announced = (p, from = 0) => p.frames.slice(from).filter(f => f.type === 'announce')
const row = (uuid, text) => JSON.stringify({ type: 'assistant', uuid, message: { content: [{ type: 'text', text }] } }) + '\n'
const promptOf = (p, name) => p.frames.filter(f => f.type === 'sessions').at(-1)?.list.find(s => s.name === name)?.prompt ?? null

// ---- 1. a reply naming a session that is not there ----

test('1: words naming a removed or unknown session go nowhere: only that phone is told, with an error naming the id', async () => {
  const { base, hub, store } = await setup()
  const b = await bridge(base, 'demo')
  const p = await phone(base), q = await phone(base)
  const m0 = q.frames.length
  say(p, 'n-3', 'delete the old branch', { typed: true, session: 'other' })
  const e = await p.next(f => f.type === 'error' && f.id === 'n-3')
  assert.match(e.error, /no session called other/)
  assert.equal(e.final, true, 'the phone stops sending it again')
  await pause(50)
  assert.deepEqual(b.delivered, [], 'nothing reaches the active session')
  assert.equal(hub.stateOf('demo'), 'idle')
  assert.ok(!store.messages.some(m => m.id === 'n-3'), 'not stored')
  assert.ok(!p.frames.some(f => f.type === 'ack' && f.id === 'n-3'), 'not acked')
  assert.ok(!q.frames.slice(m0).some(f => f.type === 'message' || f.type === 'announce' || f.type === 'error'), 'the other phone hears nothing')
  // spoken words naming it (re-sent after a reconnect): that phone hears it too
  say(p, 'n-4', 'are you there', { session: 'other' })
  await p.next(f => f.type === 'error' && f.id === 'n-4')
  await p.next(f => f.type === 'announce' && /no session called other/.test(f.said))
  assert.ok(!announced(q, m0).length)
  // naming no session: the active one, as before
  say(p, 'n-5', 'hello')
  await b.next(f => f.type === 'deliver' && f.id === 'n-5')
})

// ---- 2. a hub restart with a prompt open ----

test('2: a prompt open at a hub restart is kept on disk: its buttons come back and the words held behind it stay held', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hubr4-'))
  const t = { pane: fixture('pane-bash'), now: 1_000_000 }
  const control = { pane: async () => t.pane, keys: async () => true }
  const opts = () => ({ dir, control, now: () => t.now, liveStatus: () => 'busy',
    outbox: new Outbox({ file: join(dir, 'outbox.json') }), savedPrompts: new SavedPrompts({ file: join(dir, 'prompts.json') }) })
  const one = await setup(opts())
  const b1 = await bridge(one.base, 'demo')
  const p1 = await phone(one.base)
  one.hub.setState('demo', 'thinking')
  one.hub.setActivity('demo', 'needs_approval', { prompt: BASH, at: 10 })
  const a = await p1.next(f => f.type === 'announce' && f.kind === 'approval')
  say(p1, 'r-2', 'wait use staging'); await p1.next(f => f.type === 'ack' && f.id === 'r-2')
  await pause(30)
  assert.deepEqual(b1.delivered, [])
  assert.ok(existsSync(join(dir, 'prompts.json')))
  await one.srv.close()

  // the hub starts again; the dialog is still on screen
  const two = await setup(opts())
  const p2 = await phone(two.base)
  assert.equal(promptOf(p2, 'demo')?.id, a.prompt.id, 'the buttons come back, under the same id')
  const b2 = await bridge(two.base, 'demo')
  await pause(50)
  assert.deepEqual(b2.delivered, [], 'held words stay held: never typed into the dialog (DECISIONS 56)')
  assert.equal(two.hub.stateOf('demo'), 'thinking', 'Claude Code says busy: thinking, with the prompt kept')
  assert.equal(promptOf(p2, 'demo')?.id, a.prompt.id)
  // the restored buttons answer it
  p2.send(JSON.stringify({ type: 'answer', session: 'demo', id: a.prompt.id, choice: 'approve' }))
  await b2.next(f => f.type === 'deliver' && f.id === 'r-2')
})

test('2: a restored prompt the pane no longer shows is dropped on the next looks, and the held words go', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hubr4-'))
  const t = { pane: fixture('pane-bash'), now: 1_000_000 }
  const control = { pane: async () => t.pane, keys: async () => true }
  const saved = new SavedPrompts({ file: join(dir, 'prompts.json') })
  const one = await setup({ dir, control, now: () => t.now, savedPrompts: saved })
  one.hub.setActivity('demo', 'needs_approval', { prompt: BASH, at: 10 })
  const p1 = await phone(one.base)
  say(p1, 'r-1', 'and then this'); await p1.next(f => f.type === 'ack' && f.id === 'r-1')
  await one.srv.close()
  t.pane = fixture('idle-prompt')                       // answered at the terminal while the hub was down
  const two = await setup({ dir, control, now: () => t.now, savedPrompts: new SavedPrompts({ file: join(dir, 'prompts.json') }) })
  const b = await bridge(two.base, 'demo')
  await pause(30)
  assert.deepEqual(b.delivered, [], 'not before the pane is looked at')
  t.now += 4000; two.hub.checkStuck(); await pause(20)
  t.now += 4000; two.hub.checkStuck()
  await b.next(f => f.type === 'deliver' && f.id === 'r-1')
  assert.deepEqual(JSON.parse(readFileSync(join(dir, 'prompts.json'), 'utf8')), {})
})

test('2: words kept at a restart with no prompt on record: the pane is looked at before they go, and a dialog holds them', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hubr4-'))
  const outbox = new Outbox({ file: join(dir, 'outbox.json') })
  outbox.add('demo', { id: 'r-9', text: 'go on' })
  const t = { pane: fixture('pane-bash') }
  const { base } = await setup({ dir, outbox: new Outbox({ file: join(dir, 'outbox.json') }), control: { pane: async () => t.pane, keys: async () => true } })
  const p = await phone(base)
  const b = await bridge(base, 'demo')
  await until(() => promptOf(p, 'demo'), 'the prompt read from the pane')
  await pause(30)
  assert.deepEqual(b.delivered, [], 'held behind the dialog the pane shows')
})

// ---- 3. the barge mute covers `reply` and the Stop hook's answer ----

async function inCall() {
  const dir = mkdtempSync(join(tmpdir(), 'hubr4-'))
  const file = join(dir, 'demo.jsonl'); writeFileSync(file, '')
  const s = await setup({ dir, transcriptOf: () => file, followEveryMs: 10 })
  const b = await bridge(s.base, 'demo')
  const p = await phone(s.base)
  p.send(JSON.stringify({ type: 'call', on: true }))
  say(p, 'g-1', 'run the tests'); await b.next(f => f.type === 'deliver' && f.id === 'g-1')
  await until(() => s.hub.stateOf('demo') === 'thinking', 'thinking')
  return { ...s, b, p, file }
}

test('3: a reply that comes while he talks over Claude is shown, marked said, and not spoken; nor is its row later', async () => {
  const { hub, p, file } = await inCall()
  p.send(JSON.stringify({ type: 'barge', on: true })); await sync(p)
  hub.reply('demo', { speak: 'Twelve pass, one fails.' }, 'toolu_g3')
  const m = await p.next(f => f.type === 'message' && f.src === 'toolu_g3')
  assert.equal(m.said, true, 'not spoken over him')
  appendFileSync(file, row('gr3', 'Twelve pass, one fails.'))
  hub.catchUp('demo'); await sync(p)
  assert.ok(!p.frames.some(f => f.type === 'message' && f.src === 'gr3' && !f.said), 'its row is not spoken either')
})

test('3: the Stop hook\'s answer after he talked over Claude (his words not in yet) is shown, marked said, not spoken', async () => {
  const { hub, p } = await inCall()
  p.send(JSON.stringify({ type: 'barge', on: true })); await sync(p)
  say(p, 'g-2', 'no tell me about the watchdog'); await p.next(f => f.type === 'ack' && f.id === 'g-2')
  hub.notice({ speak: 'In short, it retries three times.', from: 'claude', session: 'demo' })
  const m = await p.next(f => f.type === 'message' && f.from === 'claude' && /retries/.test(f.speak))
  assert.equal(m.said, true)
  assert.equal(hub.stateOf('demo'), 'thinking', 'his new words are next: no idle flash')
})

// ---- 4. a reply in a call to another busy session ----

test('4: in a call, words to another busy session do not wait for the transcript: its Stop hook ends its turn', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hubr4-'))
  const file = join(dir, 'x.jsonl'); writeFileSync(file, '')
  const { base, hub } = await setup({ dir, transcriptOf: () => file, followEveryMs: 10 })
  await bridge(base, 'demo'); const bg = await bridge(base, 'goblin')
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'call', on: true }))
  say(p, 'o-1', 'start the build', { session: 'goblin' }); await bg.next(f => f.type === 'deliver' && f.id === 'o-1')
  await until(() => hub.stateOf('goblin') === 'thinking', 'goblin thinking')
  say(p, 'o-2', 'use the fast mode', { session: 'goblin' }); await bg.next(f => f.type === 'deliver' && f.id === 'o-2')
  hub.notice({ speak: 'Built in fast mode.', from: 'claude', session: 'goblin' })
  assert.equal(hub.stateOf('goblin'), 'idle')
  assert.equal(hub.active, 'demo')
})

// ---- 5. one phone's commands and announcements stay on that phone ----

test('5: "Queued" and "Call ended" go to the phone that spoke, not to another phone in its call', async () => {
  const { base, hub } = await setup()
  await bridge(base, 'demo')
  const p = await phone(base), q = await phone(base)
  p.send(JSON.stringify({ type: 'call', on: true }))
  hub.setState('demo', 'thinking')
  const m0 = p.frames.length
  say(q, 't-2', 'and the logs')
  await q.next(f => f.type === 'announce' && f.kind === 'queued')
  say(q, 't-4', 'end the call')
  await q.next(f => f.type === 'announce' && f.kind === 'conversation')
  await q.next(f => f.type === 'ack' && f.id === 't-4')
  await pause(30)
  assert.deepEqual(announced(p, m0).map(f => f.said), [], 'the phone in the call hears neither')
})

// ---- review of round 4 ----

test('review: a call ended mid-barge (no "barge off" sent) does not silence the turn\'s answer', async () => {
  const { hub, p } = await inCall()
  p.send(JSON.stringify({ type: 'barge', on: true }))
  p.send(JSON.stringify({ type: 'call', on: false })); await sync(p)
  hub.notice({ speak: 'All done.', from: 'claude', session: 'demo' })
  const m = await p.next(f => f.type === 'message' && f.from === 'claude' && f.speak === 'All done.')
  assert.equal(m.said, undefined)
})

test('review: in a call with no transcript to follow, his words over a busy turn do not hold its answers back', async () => {
  const { base, hub } = await setup({ transcriptOf: () => null })
  const b = await bridge(base, 'demo')
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'call', on: true }))
  say(p, 'g-1', 'run the tests'); await b.next(f => f.type === 'deliver' && f.id === 'g-1')
  await until(() => hub.stateOf('demo') === 'thinking', 'thinking')
  say(p, 'g-2', 'and the lint'); await b.next(f => f.type === 'deliver' && f.id === 'g-2')
  hub.notice({ speak: 'Tests pass.', from: 'claude', session: 'demo' })
  const m = await p.next(f => f.type === 'message' && f.speak === 'Tests pass.')
  assert.equal(m.said, undefined)
  assert.equal(hub.stateOf('demo'), 'idle', 'nothing waits for words it cannot see')
})

test('review: a bridge reconnecting while the pane is looked at keeps the words held until the last look is done', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hubr4-'))
  const outbox = new Outbox({ file: join(dir, 'outbox.json') })
  outbox.add('demo', { id: 'r-7', text: 'go on' })
  const looks = []
  const control = { pane: () => new Promise(r => looks.push(r)), keys: async () => true }
  const { base, hub } = await setup({ dir, outbox: new Outbox({ file: join(dir, 'outbox.json') }), control })
  const b1 = await bridge(base, 'demo')
  await until(() => looks.length === 1, 'the first look')
  const b2 = await bridge(base, 'demo')                                  // replaces b1 mid-look
  await until(() => looks.length === 2, 'the second look')
  looks[0](fixture('idle-prompt'))                                       // the first look ends: no dialog then
  await pause(20)                                                        // (its answer handled)
  hub.checkStuck(); await pause(30)                                      // the resend tick would send what isn't held
  assert.deepEqual(b2.delivered, [], 'held while the second look is still out')
  looks[1](fixture('pane-bash'))                                         // a dialog now: held behind it
  await pause(30)
  assert.deepEqual(b2.delivered, [])
  assert.deepEqual(b1.delivered, [])
})

test('review: saved prompts of a session removed while the hub was down are dropped from disk at start', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'hubr4-'))
  const file = join(dir, 'prompts.json')
  writeFileSync(file, JSON.stringify({ gone: [{ id: 'a-1', kind: 'approval', tool: 'Bash', detail: 'x', match: 'x' }] }))
  await setup({ dir, savedPrompts: new SavedPrompts({ file }) })
  assert.deepEqual(JSON.parse(readFileSync(file, 'utf8')), {})
})
