// End to end without Claude: a phone and fake session bridges talk to the hub over real WebSockets.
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
import { until, sync, closeAfter } from './support.mjs'
import { PhoneKeys, PHONE_KEY_HEADER } from '../src/phone-keys.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'

async function setup(names = ['demo', 'goblin'], control = {}, { phoneKeys = undefined } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'hub-'))
  const uploadsDir = join(dir, 'uploads')
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  for (const name of names) registry.add({ name, dir })
  const hub = createHub({ store, registry, control, phoneKeys })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0, uploadsDir }))
  return { store, registry, hub, srv, base: `127.0.0.1:${srv.port}`, uploadsDir }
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
  ws.opened = new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); ws.on('unexpected-response', (_, r) => reject(new Error(String(r.statusCode)))) })
  return ws
}
const phone = async (base, key = null) => { const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}`, ...(key ? { [PHONE_KEY_HEADER]: key } : {}) }); await ws.opened; ws.send(JSON.stringify({ type: 'hello', since: 0 })); await ws.next(f => f.type === 'ready'); return ws }
/** A fake session: answers every delivery with reply. */
const bridge = async (base, name, answer = t => `${name} heard ${t}.`) => {
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': name })
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') ws.send(JSON.stringify({ type: 'reply', call: 1, args: { speak: answer(j.text), in_reply_to: j.id } })) })
  await ws.opened
  return ws
}

test('phones and bridges need the token', async () => {
  const { srv, base } = await setup()
  await assert.rejects(open(`ws://${base}/ws`, {}).opened)
  await assert.rejects(open(`ws://${base}/bridge`, { authorization: 'Bearer nope', 'x-goblin-session': 'demo' }).opened)
  await srv.close()
})

test('say goes to the active session; its reply comes back tagged with the session', async () => {
  const { srv, base } = await setup()
  await bridge(base, 'demo'); await bridge(base, 'goblin')
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'run the tests' }))
  const r = await p.next(f => f.type === 'message' && f.from === 'claude')
  assert.equal(r.session, 'demo'); assert.equal(r.speak, 'Demo heard run the tests.'); assert.equal(r.replyTo, 'p-1')
  assert.ok(p.frames.some(f => f.type === 'sessions' && f.list.find(s => s.name === 'demo')?.state === 'thinking'))
  await srv.close()
})

test('another session answers → "go there" jumps to it and replays the answer → "go back" returns', async () => {
  const { srv, base, hub } = await setup()
  await bridge(base, 'demo'); await bridge(base, 'goblin')
  const p = await phone(base)
  hub.reply('goblin', { speak: 'The build passed.' })
  await p.next(f => f.type === 'sessions' && f.lastAnswered === 'goblin')
  p.send(JSON.stringify({ type: 'say', id: 'p-2', text: 'Go there' }))
  const sw = await p.next(f => f.type === 'announce' && f.kind === 'switched')
  assert.equal(sw.session, 'goblin'); assert.equal(sw.said, 'Switched to goblin.')
  const replayed = p.frames.find(f => f.type === 'message' && f.seq === sw.replaySeq)
  assert.equal(replayed.speak, 'The build passed.')
  p.send(JSON.stringify({ type: 'back' }))
  assert.equal((await p.next(f => f.type === 'announce' && f.session === 'demo')).said, 'Switched to demo.')
  assert.ok(!p.frames.some(f => f.type === 'message' && f.from === 'you' && /go there/i.test(f.text)), 'commands never reach a session')
  await srv.close()
})

test('switch by voice, list by voice, and an unknown name goes to Claude', async () => {
  const { srv, base, registry } = await setup()
  const delivered = []
  const k = await bridge(base, 'demo'); k.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') delivered.push(j.text) })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'a', text: 'which sessions are there' }))
  assert.equal((await p.next(f => f.type === 'announce')).said, 'Sessions: demo, goblin. You are in demo.')
  p.send(JSON.stringify({ type: 'say', id: 'b', text: 'switch to the dev branch' }))
  await p.next(f => f.type === 'message' && f.from === 'claude')
  assert.deepEqual(delivered, ['switch to the dev branch'])
  p.send(JSON.stringify({ type: 'say', id: 'c', text: 'switch to goblin' }))
  await p.next(f => f.type === 'announce' && f.session === 'goblin')
  assert.equal(registry.active, 'goblin')
  await srv.close()
})

test('words for a session whose bridge is down wait, and arrive when it connects', async () => {
  const { srv, base } = await setup()
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 'w', text: 'still there?' }))
  await p.next(f => f.type === 'message' && f.id === 'w')
  await bridge(base, 'demo')
  assert.equal((await p.next(f => f.type === 'message' && f.from === 'claude')).speak, 'Demo heard still there?')
  await srv.close()
})

test('a phone that was away gets what it missed', async () => {
  const { srv, base, hub } = await setup()
  hub.notice({ speak: 'The build finished.' })
  hub.reply('demo', { speak: 'Deploy is live.' })
  const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}` }); await ws.opened
  ws.send(JSON.stringify({ type: 'hello', since: 1 }))
  await ws.next(f => f.type === 'ready')
  assert.deepEqual(ws.frames.filter(f => f.type === 'message').map(m => [m.speak, m.session]), [['Deploy is live.', 'demo']])
  await srv.close()
})

test('create and remove go to the hub\'s control; projects and conversations are listed', async () => {
  const calls = []
  const { srv, base } = await setup(['demo'], {
    create: async f => { calls.push(['create', f.name, f.from]); return { name: f.name } },
    remove: async s => { calls.push(['remove', s]) },
    projects: () => [{ dir: '/x', conversations: 2 }],
    conversations: dir => [{ id: 'c1', dir }],
  })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'create', name: 'dev', dir: '/tmp', from: '845da2d1-15b2-4a21-b49e-0418515ebed9' }))
  p.send(JSON.stringify({ type: 'projects' }))
  p.send(JSON.stringify({ type: 'conversations', dir: '/x' }))
  assert.deepEqual((await p.next(f => f.type === 'projects')).list, [{ dir: '/x', conversations: 2 }])
  assert.deepEqual((await p.next(f => f.type === 'conversations')).list, [{ id: 'c1', dir: '/x' }])
  p.send(JSON.stringify({ type: 'remove', session: 'dev' }))
  await until(() => calls.length === 2, 'the remove')
  assert.deepEqual(calls, [['create', 'dev', '845da2d1-15b2-4a21-b49e-0418515ebed9'], ['remove', 'dev']])
  await srv.close()
})

test('HTTP: /notify (from a session\'s hook), /state, /messages; a hook-spoken answer ends "thinking"', async () => {
  const { srv, base, hub } = await setup()
  const auth = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }
  assert.equal((await fetch(`http://${base}/health`)).status, 200)
  assert.equal((await fetch(`http://${base}/messages`)).status, 401)
  await fetch(`http://${base}/state`, { method: 'POST', headers: auth, body: JSON.stringify({ session: 'goblin', state: 'thinking' }) })
  const n = await fetch(`http://${base}/notify`, { method: 'POST', headers: auth, body: JSON.stringify({ speak: 'All pass.', from: 'claude', session: 'goblin' }) })
  assert.equal(n.status, 200)
  const m = await (await fetch(`http://${base}/messages?since=0`, { headers: auth })).json()
  assert.deepEqual([m.messages.at(-1).speak, m.messages.at(-1).session, m.messages.at(-1).from], ['All pass.', 'goblin', 'claude'])
  assert.equal(hub.lastAnswered, 'goblin')
  assert.equal((await fetch(`http://${base}/notify`, { method: 'POST', headers: auth, body: '{}' })).status, 400)
  assert.equal((await fetch(`http://${base}/state`, { method: 'POST', headers: auth, body: '{"state":"x"}' })).status, 400)
  await srv.close()
})

test('history for a session comes from the hub\'s control', async () => {
  const { srv, base } = await setup(['demo'], { history: name => [{ role: 'you', text: `hi ${name}` }] })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'history', session: 'demo' }))
  assert.deepEqual((await p.next(f => f.type === 'history')).items, [{ role: 'you', text: 'hi demo' }])
  await srv.close()
})

test('a picture from the phone reaches the session as a file Claude can read, and the phone can fetch it back', async () => {
  const { srv, base, uploadsDir } = await setup()
  const got = []
  const k = await bridge(base, 'demo')
  k.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') got.push(j) })
  const p = await phone(base)
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex')
  const auth = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }
  assert.equal((await fetch(`http://${base}/upload`, { method: 'POST', body: '{}' })).status, 401)
  const r = await (await fetch(`http://${base}/upload`, { method: 'POST', headers: auth,
    body: JSON.stringify({ text: 'what is this', images: [{ mime: 'image/png', data: png.toString('base64') }] }) })).json()
  assert.equal(r.ok, true)
  const mine = await p.next(f => f.type === 'message' && f.from === 'you')
  assert.equal(mine.text, 'what is this')
  assert.match(mine.images[0], /^\/upload\/demo\/\d+-0\.png$/)
  await until(() => got.length, 'the delivery')
  assert.equal(got[0].files.length, 1)
  assert.ok(got[0].files[0].startsWith(uploadsDir))
  assert.match(got[0].text, /^what is this\n\n\[Images attached — open them with the Read tool: /)
  const img = await fetch(`http://${base}${mine.images[0]}`, { headers: auth })
  assert.equal(img.headers.get('content-type'), 'image/png')
  assert.deepEqual(Buffer.from(await img.arrayBuffer()), png)
  assert.equal((await fetch(`http://${base}${mine.images[0]}`)).status, 401)
  assert.equal((await fetch(`http://${base}/upload/demo/..%2F..%2Fsecret`, { headers: auth })).status, 404)
  await srv.close()
})

test('a new project from the phone: made, its session started and made active, the phone told; a failure comes back', async () => {
  const made = []
  let reg
  const control = {
    newProject: async f => { if (f.name === 'bad') throw new Error('GitHub said no'); made.push(f); return { dir: '/tmp', session: 'gizmo', github: 'https://github.com/x/gizmo' } },
    create: async f => reg.add({ name: f.name, dir: f.dir }),
  }
  const { registry, srv, base } = await setup(['demo'], control); reg = registry
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'newProject', name: 'gizmo', github: true }))
  const ready = await p.next(f => f.type === 'projectReady')
  assert.deepEqual(ready, { type: 'projectReady', dir: '/tmp', session: 'gizmo', github: 'https://github.com/x/gizmo' })
  assert.equal(registry.active, 'gizmo')
  assert.deepEqual(made, [{ type: 'newProject', name: 'gizmo', github: true }])
  p.send(JSON.stringify({ type: 'newProject', name: 'bad' }))
  assert.match((await p.next(f => f.type === 'error')).error, /GitHub said no/)
  p.close(); await srv.close()
})

test('a project\'s dashboard facts come from control; a refusal comes back as an error', async () => {
  const control = { project: async dir => { if (dir === '/x') throw new Error('not one of your projects'); return { dir, git: true, branch: 'main', changes: 2, commits: [], github: null } } }
  const { srv, base } = await setup(['demo'], control)
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'project', dir: '/a' }))
  assert.deepEqual(await p.next(f => f.type === 'project'), { type: 'project', dir: '/a', git: true, branch: 'main', changes: 2, commits: [], github: null })
  p.send(JSON.stringify({ type: 'project', dir: '/x' }))
  assert.match((await p.next(f => f.type === 'error')).error, /not one of your projects/)
  p.close(); await srv.close()
})

test('what a session is doing reaches the phone, and a turn\'s end or start clears it', async () => {
  const { hub, srv, base } = await setup(['demo'])
  const p = await phone(base)
  const post = body => fetch(`http://${base}/state`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  const act = () => p.frames.filter(f => f.type === 'sessions').at(-1).list[0].activity
  const settle = () => new Promise(r => setTimeout(r, 50))
  assert.equal((await post({ session: 'demo', state: 'thinking' })).status, 200)
  assert.equal((await post({ session: 'demo', activity: 'coding' })).status, 200); await settle()
  assert.equal(act(), 'coding')
  assert.equal((await post({ session: 'demo', activity: 'dancing' })).status, 400)
  await post({ session: 'demo', state: 'idle' }); await settle()
  assert.equal(act(), null)
  await post({ session: 'demo', activity: 'needs_input' }); await settle()
  assert.equal(act(), 'needs_input')
  hub.setState('demo', 'idle'); await settle()
  assert.equal(act(), 'needs_input')                    // still waiting for him after the turn ended
  await post({ session: 'demo', state: 'thinking' }); await settle()
  assert.equal(act(), null)                             // he answered: a new turn
  p.close(); await srv.close()
})

test('a reply sent again with the same replyId (a slow ack, a retry) is stored once', async () => {
  const { srv, base, store } = await setup()
  const k = await bridge(base, 'demo')
  const acks = []
  k.on('message', d => { const j = JSON.parse(d); if (j.type === 'replied') acks.push(j) })
  for (const call of [1, 2]) k.send(JSON.stringify({ type: 'reply', call, replyId: 'toolu_x', args: { speak: 'Once.' } }))
  await until(() => acks.length === 2, 'both acks')
  assert.equal(store.since(0).filter(m => m.speak === 'Once.').length, 1)
  assert.equal(acks.length, 2)
  assert.equal(acks[1].seq, acks[0].seq)
  assert.equal(store.since(0).at(-1).src, 'toolu_x', 'the reply carries its source id for the phone')
  await srv.close()
})

test('the hub names its message log on hello; a phone that knew another log gets everything again', async () => {
  const { srv, base, hub, store } = await setup()
  hub.reply('demo', { speak: 'One.' }); hub.reply('demo', { speak: 'Two.' })
  const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}` }); await ws.opened
  ws.send(JSON.stringify({ type: 'hello', since: 40, log: 'an-older-log' }))
  await ws.next(f => f.type === 'ready')
  assert.equal(ws.frames[0].type, 'log', 'the log id comes before any message')
  assert.equal(ws.frames[0].id, store.logId)
  assert.deepEqual(ws.frames.filter(f => f.type === 'message').map(m => m.speak), ['One.', 'Two.'])
  const same = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}` }); await same.opened
  same.send(JSON.stringify({ type: 'hello', since: 1, log: store.logId }))
  await same.next(f => f.type === 'ready')
  assert.deepEqual(same.frames.filter(f => f.type === 'message').map(m => m.speak), ['Two.'])
  await srv.close()
})

test('/notify keeps the source id the hook sends; /messages names the log', async () => {
  const { srv, base, store } = await setup()
  const auth = { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }
  await fetch(`http://${base}/notify`, { method: 'POST', headers: auth, body: JSON.stringify({ speak: 'Done.', from: 'claude', session: 'demo', src: 'u-9' }) })
  const m = await (await fetch(`http://${base}/messages?since=0`, { headers: auth })).json()
  assert.equal(m.messages.at(-1).src, 'u-9')
  assert.equal(m.log, store.logId)
  await srv.close()
})

test('typed words reach Claude as they are: "goodbye" or "back" typed in the app is not a voice command', async () => {
  const { srv, base, registry } = await setup()
  const delivered = []
  const k = await bridge(base, 'demo'); k.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') delivered.push(j.text) })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'say', id: 't1', text: 'goodbye', typed: true }))
  await p.next(f => f.type === 'message' && f.from === 'claude' && f.replyTo === 't1')
  p.send(JSON.stringify({ type: 'say', id: 't2', text: 'switch to goblin', typed: true }))
  await p.next(f => f.type === 'message' && f.from === 'claude' && f.replyTo === 't2')
  assert.deepEqual(delivered, ['goodbye', 'switch to goblin'])
  assert.equal(registry.active, 'demo')
  // "Queued for demo." (hub fixes, item 2) is said, not a command: a reply mid-turn no longer ends "thinking"
  assert.ok(!p.frames.some(f => f.type === 'announce' && f.kind !== 'queued'), 'no command ran')
  p.close(); await srv.close()
})

test('stop: an interrupt goes to the session\'s control (Escape in its pane) and ends its turn', async () => {
  const stopped = []
  const { srv, base, hub } = await setup(['demo', 'goblin'], { interrupt: async name => { stopped.push(name); return true } })
  const p = await phone(base)
  hub.setState('goblin', 'thinking')
  p.send(JSON.stringify({ type: 'interrupt', session: 'goblin' }))
  await p.next(f => f.type === 'sessions' && f.list.find(s => s.name === 'goblin')?.state === 'idle')
  hub.setState('demo', 'thinking')
  p.send(JSON.stringify({ type: 'interrupt' }))   // no session named: the active one
  await until(() => stopped.length === 2, 'the second stop')
  assert.deepEqual(stopped, ['goblin', 'demo'])
  p.send(JSON.stringify({ type: 'interrupt', session: 'nope' }))
  assert.match((await p.next(f => f.type === 'error')).error, /no session/i)
  p.close(); await srv.close()
})

test('stop is ignored for an idle session (two Escapes there open Claude Code\'s rewind menu)', async () => {
  const stopped = []
  const { srv, base } = await setup(['demo'], { interrupt: async name => { stopped.push(name); return true } })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'interrupt', session: 'demo' }))
  await sync(p)
  assert.deepEqual(stopped, [])
  p.close(); await srv.close()
})

test('stop at a permission prompt clears "needs approval"; a key press that fails says so', async () => {
  let works = true
  // Escape at a permission prompt is Deny: the phone's own key (DECISIONS 80, the security review)
  const keys = new PhoneKeys()
  const { srv, base, hub } = await setup(['demo'], { interrupt: async () => works }, { phoneKeys: keys })
  const p = await phone(base, keys.issue({ label: 'Galaxy' }).key)
  const act = () => p.frames.filter(f => f.type === 'sessions').at(-1).list[0]
  hub.setState('demo', 'thinking'); hub.setActivity('demo', 'needs_approval')
  p.send(JSON.stringify({ type: 'interrupt', session: 'demo' }))
  await p.next(f => f.type === 'sessions' && f.list[0].state === 'idle' && f.list[0].activity === null)
  assert.equal(act().activity, null)
  hub.setState('demo', 'thinking'); works = false
  p.send(JSON.stringify({ type: 'interrupt', session: 'demo' }))
  assert.match((await p.next(f => f.type === 'error')).error, /couldn.t stop it/i)
  assert.equal(hub.state, 'thinking')
  p.close(); await srv.close()
})

test('history pages: the phone asks for what came before an item, a page at a time, and hears whether there is more', async () => {
  const asked = []
  const { srv, base } = await setup(['demo'], { history: (name, o) => { asked.push([name, o]); return { items: [{ role: 'you', text: 'old', ts: 't0' }], more: true } } })
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'history', session: 'demo', before: '2026-12-11T10:00:00Z', limit: 30 }))
  const h = await p.next(f => f.type === 'history')
  assert.deepEqual([h.items, h.before, h.more], [[{ role: 'you', text: 'old', ts: 't0' }], '2026-12-11T10:00:00Z', true])
  assert.deepEqual(asked, [['demo', { before: '2026-12-11T10:00:00Z', limit: 30 }]])
  p.close(); await srv.close()
})
