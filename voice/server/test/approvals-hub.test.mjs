// Permission prompts through the hub (DECISIONS 56): the hook says one is open, the phone hears and sees it, its
// buttons answer it with keys in the session's pane, and only while the pane still shows it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { pause, closeAfter } from './support.mjs'
import { PhoneKeys, PHONE_KEY_HEADER } from '../src/phone-keys.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
// the phone's own key (DECISIONS 80): its answers need it
const KEYS = new PhoneKeys()
const { key: PHONE_KEY } = KEYS.issue({ label: 'test phone' })
const fixture = n => readFileSync(new URL(`./fixtures/${n}.txt`, import.meta.url), 'utf8')
const BASH = { kind: 'approval', tool: 'Bash', detail: 'ls -la /home/user/demo | head -3', match: 'ls -la /home/user/demo | head -3' }
const QUESTION = { kind: 'question', tool: 'AskUserQuestion', question: 'Which colour do you like?', options: ['Red', 'Green', 'Blue'] }

async function setup({ pane = fixture('pane-bash') } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hub-'))
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  registry.add({ name: 'demo', dir }); registry.add({ name: 'goblin', dir })
  const sent = []
  const t = { pane, now: 1_000_000 }
  const control = {
    pane: async () => t.pane,
    keys: async (name, keys) => { sent.push([name, ...keys]); return true },
  }
  const hub = createHub({ phoneKeys: KEYS, store, registry, control, now: () => t.now })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0 }))
  return { hub, srv, base: `127.0.0.1:${srv.port}`, sent, t }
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
const phone = async base => { const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}`, [PHONE_KEY_HEADER]: PHONE_KEY }); await ws.opened; ws.send(JSON.stringify({ type: 'hello', since: 0 })); await ws.next(f => f.type === 'ready'); ws.frames.length = 0; return ws }  // only what comes after
const post = (base, body) => fetch(`http://${base}/state`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
const promptOf = (frame, name = 'demo') => frame.list.find(s => s.name === name)?.prompt ?? null
const lastSessions = p => [...p.frames].reverse().find(f => f.type === 'sessions')

test('a permission prompt is said once and shown with its tool and command', async () => {
  const { srv, base } = await setup()
  const p = await phone(base)
  assert.equal((await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })).status, 200)
  const a = await p.next(f => f.type === 'announce' && f.kind === 'approval')
  assert.equal(a.said, 'demo needs your OK.')
  assert.equal(a.session, 'demo')
  assert.deepEqual({ ...a.prompt, id: undefined }, { id: undefined, kind: 'approval', tool: 'Bash', detail: BASH.detail })
  const s = await p.next(f => f.type === 'sessions' && promptOf(f))
  assert.equal(promptOf(s).id, a.prompt.id)
  assert.equal(promptOf(s).match, undefined)                       // the hub's own check stays on the hub
  // the same prompt again (a repeated post, the Notification that follows it): not said again
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 11 })
  await post(base, { session: 'demo', activity: 'needs_approval', at: 12 })
  await pause(50)
  assert.equal(p.frames.filter(f => f.type === 'announce' && f.kind === 'approval').length, 1)
  assert.equal(promptOf(lastSessions(p)).id, a.prompt.id)
  p.close(); await srv.close()
})

test('Approve sends 1 to the pane that shows the prompt, and the prompt goes', async () => {
  const { srv, base, sent } = await setup()
  const p = await phone(base)
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  const { prompt } = await p.next(f => f.type === 'announce' && f.kind === 'approval')
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id: prompt.id, choice: 'approve' }))
  await p.next(f => f.type === 'sessions' && f.list.find(s => s.name === 'demo') && !promptOf(f) && sent.length)
  assert.deepEqual(sent, [['demo', '1']])
  // answering it again: nothing more is sent
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id: prompt.id, choice: 'approve' }))
  await p.next(f => f.type === 'error')
  assert.deepEqual(sent, [['demo', '1']])
  p.close(); await srv.close()
})

test('Deny sends Escape and the turn is over', async () => {
  const { hub, srv, base, sent } = await setup()
  hub.setState('demo', 'thinking')
  const p = await phone(base)
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  const { prompt } = await p.next(f => f.type === 'announce' && f.kind === 'approval')
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id: prompt.id, choice: 'deny' }))
  await p.next(f => f.type === 'sessions' && !promptOf(f) && f.list.find(s => s.name === 'demo').state === 'idle')
  assert.deepEqual(sent, [['demo', 'Escape']])
  p.close(); await srv.close()
})

test('no keys when the pane no longer shows that prompt, or the id is an old one', async () => {
  const { srv, base, sent, t } = await setup()
  const p = await phone(base)
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  const { prompt } = await p.next(f => f.type === 'announce' && f.kind === 'approval')
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id: 'a-old', choice: 'approve' }))
  await p.next(f => f.type === 'error' && /no longer waiting/.test(f.error))
  t.pane = fixture('idle-prompt')                     // answered in the terminal meanwhile
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id: prompt.id, choice: 'approve' }))
  await p.next(f => f.type === 'error' && /nothing was sent/.test(f.error))
  assert.deepEqual(sent, [])
  assert.equal(promptOf(await p.next(f => f.type === 'sessions' && !promptOf(f))), null)
  p.close(); await srv.close()
})

test('another tool starting clears it; a post from before it opened does not', async () => {
  const { srv, base } = await setup()
  const p = await phone(base)
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 100 })
  await p.next(f => f.type === 'sessions' && promptOf(f))
  // the same tool's PreToolUse, its post landing late (both hooks run in the background)
  await post(base, { session: 'demo', activity: 'terminal', at: 99 })
  await pause(50)
  assert.ok(promptOf(lastSessions(p)))
  assert.equal(lastSessions(p).list.find(s => s.name === 'demo').activity, 'needs_approval')
  await post(base, { session: 'demo', activity: 'reading', at: 101 })
  const s = await p.next(f => f.type === 'sessions' && !promptOf(f))
  assert.equal(s.list.find(x => x.name === 'demo').activity, 'reading')
  p.close(); await srv.close()
})

test("a question: its options, answered by number; the turn's end clears one left open", async () => {
  const { hub, srv, base, sent, t } = await setup({ pane: fixture('pane-ask') })
  const p = await phone(base)
  await post(base, { session: 'demo', activity: 'needs_input', prompt: QUESTION, at: 10 })
  const a = await p.next(f => f.type === 'announce' && f.kind === 'question')
  assert.equal(a.said, 'demo is asking you something.')
  assert.deepEqual(a.prompt.options, ['Red', 'Green', 'Blue'])
  assert.equal(a.prompt.question, 'Which colour do you like?')
  // the permission Notification that follows a question does not make it a permission
  await post(base, { session: 'demo', activity: 'needs_approval', at: 11 })
  await pause(30)
  assert.equal(promptOf(lastSessions(p)).kind, 'question')
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id: a.prompt.id, choice: 2 }))
  await p.next(f => f.type === 'sessions' && !promptOf(f))
  assert.deepEqual(sent, [['demo', '2']])
  // another, left open, and the turn ends
  hub.setState('demo', 'thinking')
  await post(base, { session: 'demo', activity: 'needs_input', prompt: { ...QUESTION, question: 'Again?' }, at: 20 })
  await p.next(f => f.type === 'sessions' && promptOf(f)?.question === 'Again?')
  hub.notice({ speak: 'Done.', from: 'claude', session: 'demo' })
  await p.next(f => f.type === 'sessions' && !promptOf(f))
  p.close(); await srv.close()
})

test('a Notification with no hook before it: the dialog is read from the pane', async () => {
  const { srv, base, t } = await setup()
  const p = await phone(base)
  await post(base, { session: 'demo', activity: 'needs_approval' })
  const a = await p.next(f => f.type === 'announce' && f.kind === 'approval')
  assert.equal(a.prompt.tool, 'Bash command')
  assert.equal(a.prompt.detail, 'ls -la /home/user/demo | head -3')
  // no dialog on screen (already answered): no prompt
  t.pane = fixture('idle-prompt')
  await post(base, { session: 'goblin', activity: 'needs_approval' })
  await pause(50)
  assert.equal(promptOf(lastSessions(p), 'goblin'), null)
  p.close(); await srv.close()
})

test('a prompt the pane stopped showing (answered in the terminal) goes after two looks', async () => {
  const { hub, srv, base, t } = await setup()
  const p = await phone(base)
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  await p.next(f => f.type === 'sessions' && promptOf(f))
  t.now += 10_000; hub.checkStuck(); await pause(20)
  assert.ok(promptOf(lastSessions(p)))                   // still shown: stays
  t.pane = fixture('idle-prompt')
  t.now += 5_000; hub.checkStuck(); await pause(20)
  assert.ok(promptOf(lastSessions(p)))                   // one look: could be redrawing
  t.now += 5_000; hub.checkStuck()
  await p.next(f => f.type === 'sessions' && !promptOf(f))
  p.close(); await srv.close()
})

test('a turn that ends (the stop button, the watchdog, its bridge gone) clears a waiting prompt', async () => {
  const { hub, srv, base } = await setup()
  hub.setState('demo', 'thinking')
  const p = await phone(base)
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  await p.next(f => f.type === 'sessions' && promptOf(f))
  hub.setState('demo', 'idle')
  await p.next(f => f.type === 'sessions' && !promptOf(f))
  p.close(); await srv.close()
})

test('a bad prompt or answer is refused', async () => {
  const { srv, base } = await setup()
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'answer', session: 'demo', choice: 'approve' }))
  await p.next(f => f.type === 'error' && /answer needs/.test(f.error))
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id: 'a-1', choice: 'yes please' }))
  await p.next(f => f.type === 'error' && /answer needs/.test(f.error))
  const r = await post(base, { session: 'demo', activity: 'needs_approval', prompt: { kind: 'nope' }, at: 1 })
  assert.equal(r.status, 400)
  p.close(); await srv.close()
})

// Review 1 (2026-12-11): two dialogs at once (parallel tool calls) — the phone showed the second while the pane showed
// the first, and Approve answered the one he never saw.
test('two prompts at once: the first is shown and answered first, then the second', async () => {
  const { srv, base, sent, t } = await setup()
  const p = await phone(base)
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  const first = (await p.next(f => f.type === 'announce' && f.kind === 'approval')).prompt
  const OTHER = { kind: 'approval', tool: 'Write', detail: '/home/user/demo/notes.txt', match: 'notes.txt' }
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: OTHER, at: 11 })
  await pause(50)
  assert.equal(p.frames.filter(f => f.type === 'announce' && f.kind === 'approval').length, 1)
  assert.equal(promptOf(lastSessions(p)).id, first.id)
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id: first.id, choice: 'approve' }))
  const second = (await p.next(f => f.type === 'announce' && f.kind === 'approval' && f.prompt.id !== first.id)).prompt
  assert.equal(second.tool, 'Write')
  assert.deepEqual(sent, [['demo', '1']])
  t.pane = fixture('pane-write')
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id: second.id, choice: 'approve' }))
  await p.next(f => f.type === 'sessions' && !promptOf(f) && sent.length === 2)
  assert.deepEqual(sent, [['demo', '1'], ['demo', '1']])
  p.close(); await srv.close()
})

test('a tool with nothing to match: answered only while the dialog is the one first seen', async () => {
  const { hub, srv, base, sent, t } = await setup()
  const p = await phone(base)
  const MCP = { kind: 'approval', tool: 'mcp__x__y', detail: '{"a":1}', match: null }
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: MCP, at: 10 })
  const { prompt } = await p.next(f => f.type === 'announce' && f.kind === 'approval')
  t.now += 4_000; hub.checkStuck(); await pause(20)     // first look: this dialog is the one
  t.pane = fixture('pane-write')                        // another dialog took its place
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id: prompt.id, choice: 'approve' }))
  await p.next(f => f.type === 'error' && /nothing was sent/.test(f.error))
  assert.deepEqual(sent, [])
  p.close(); await srv.close()
})

test('a capture that fails is not a miss', async () => {
  const { hub, srv, base, t } = await setup()
  const p = await phone(base)
  await post(base, { session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  await p.next(f => f.type === 'sessions' && promptOf(f))
  t.pane = null
  for (let i = 0; i < 4; i++) { t.now += 5_000; hub.checkStuck(); await pause(20) }
  assert.ok(promptOf(lastSessions(p)))
  p.close(); await srv.close()
})
