// The security review of DECISIONS 80's phone key (2026-12-13), tests first. B: the one-tap upgrade opens once: after any
// key was made, unpairing, removing every key or deleting the keys file never opens it again. C: stopping a session's
// turn while it waits on the owner (Escape is Deny) needs the phone's key.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync, rmSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { PhoneKeys, PHONE_KEY_HEADER } from '../src/phone-keys.mjs'
import { until, closeAfter, pause } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const keysFile = () => join(mkdtempSync(join(tmpdir(), 'pkr-')), 'phone-keys.json')

test('B: a hub that never made a key offers the upgrade; once any key was made, never again', () => {
  const file = keysFile()
  assert.equal(new PhoneKeys({ file }).upgradeOpen, true)
  const keys = new PhoneKeys({ file })
  const { id } = keys.issue({ label: 'Galaxy', via: 'pair' })
  assert.equal(keys.upgradeOpen, false)
  keys.revoke(id)
  assert.equal(keys.count, 0)
  assert.equal(keys.upgradeOpen, false, 'unpairing does not reopen it')
  keys.issue({ label: 'x' }); keys.revokeAll()
  assert.equal(new PhoneKeys({ file }).upgradeOpen, false, '--unpair-all does not reopen it')
  rmSync(file)
  assert.equal(new PhoneKeys({ file }).upgradeOpen, false, 'deleting the keys file does not reopen it')
})

test('B: in memory too (tests, a hub without a state folder)', () => {
  const keys = new PhoneKeys()
  assert.equal(keys.upgradeOpen, true)
  keys.revoke(keys.issue({ label: 'x' }).id)
  assert.equal(keys.upgradeOpen, false)
})

async function setup(keys) {
  const dir = mkdtempSync(join(tmpdir(), 'pkrh-'))
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  registry.add({ name: 'demo', dir })
  const interrupts = []
  const control = { pane: async () => readFileSync(new URL('./fixtures/pane-bash.txt', import.meta.url), 'utf8'), keys: async () => true, interrupt: async name => { interrupts.push(name); return true } }
  const hub = createHub({ store, registry, phoneKeys: keys, control })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0 }))
  return { hub, interrupts, base: `127.0.0.1:${srv.port}` }
}
function open(url, headers) {
  const ws = new WebSocket(url, { headers })
  const frames = [], waiters = []
  ws.on('message', d => { const f = JSON.parse(d); frames.push(f); for (const w of [...waiters]) if (w.pred(f)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(f) } })
  ws.next = pred => { const hit = frames.find(pred); return hit ? Promise.resolve(hit) : new Promise(resolve => waiters.push({ pred, resolve })) }
  ws.frames = frames
  ws.opened = new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
  return ws
}
async function phone(base, key = null) {
  const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}`, ...(key ? { [PHONE_KEY_HEADER]: key } : {}) })
  await ws.opened
  ws.send(JSON.stringify({ type: 'hello', since: 0 }))
  await ws.next(f => f.type === 'ready')
  return ws
}

test('B: after an unpair the hub says canUpgrade false and refuses the upgrade, naming npm run pair', async () => {
  const keys = new PhoneKeys()
  const { base } = await setup(keys)
  const { key } = keys.issue({ label: 'Galaxy' })
  const p = await phone(base, key)
  p.send(JSON.stringify({ type: 'unpair' }))
  await p.next(f => f.type === 'unpaired')
  const q = await phone(base)
  assert.equal((await q.next(f => f.type === 'keyState')).canUpgrade, false)
  q.send(JSON.stringify({ type: 'phoneKey?', label: 'a session' }))
  assert.match((await q.next(f => f.type === 'error')).error, /npm run pair/)
  assert.equal(keys.count, 0)
})

test('C: stopping a turn that waits on the owner (Escape = Deny) needs the phone\'s key; a working turn stops as before', async () => {
  const keys = new PhoneKeys()
  const { base, hub, interrupts } = await setup(keys)
  const shared = await phone(base)
  hub.setState('demo', 'thinking'); hub.setActivity('demo', 'needs_approval')
  shared.send(JSON.stringify({ type: 'interrupt', session: 'demo' }))
  assert.equal((await shared.next(f => f.type === 'error')).needsPhoneKey, true)
  await pause(30)
  assert.deepEqual(interrupts, [])
  const { key } = keys.issue({ label: 'Galaxy' })
  const own = await phone(base, key)
  own.send(JSON.stringify({ type: 'interrupt', session: 'demo' }))
  await until(() => interrupts.length, 'the stop')
  // a turn that only works (no prompt): the shared token stops it, as before
  hub.setState('demo', 'thinking'); hub.setActivity('demo', 'testing')
  shared.send(JSON.stringify({ type: 'interrupt', session: 'demo' }))
  await until(() => interrupts.length === 2, 'the second stop')
})
