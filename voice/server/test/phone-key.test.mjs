// DECISIONS 80 (2026-12-13), part 1: the phone's own key. Until now the phone and every local session signed in with the
// one shared token (GOBLIN_VOICE_TOKEN), so a session could Approve a proposal or answer another session's prompt. A phone
// key is issued at pairing (or once, by the app's one-tap upgrade, while the hub holds none), kept on the hub only as a
// hash (0600), and the phone-only actions take it. Tests first (sign-in).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync, readFileSync, writeFileSync, statSync, existsSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { PhoneKeys, PHONE_KEY_HEADER, PHONE_KEY_NEEDED } from '../src/phone-keys.mjs'
import { until, closeAfter, pause } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const CHIEF_TOKEN = 'c41ef0123456789abcdef0123456789abcdef9876'
const CHIEF = { session: 'bolin', token: CHIEF_TOKEN, from: ['127.0.0.2'] }
const KEY = /^gwp_[0-9a-f]{64}$/

// ---- the store ----

test('a phone key: issued once, kept only as a hash in a 0600 file, checked, revoked', () => {
  const dir = mkdtempSync(join(tmpdir(), 'pk-'))
  const file = join(dir, 'phone-keys.json')
  const keys = new PhoneKeys({ file })
  assert.equal(keys.count, 0)
  const { id, key } = keys.issue({ label: 'Galaxy', via: 'pair' })
  assert.match(key, KEY)
  assert.match(id, /^pk_[0-9a-f]{8}$/)
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const text = readFileSync(file, 'utf8')
  assert.ok(!text.includes(key) && !text.includes(key.slice(4)), 'never the key itself on disk')
  assert.equal(keys.check(key)?.id, id)
  assert.equal(keys.check(key.replace(/.$/, c => (c === '0' ? '1' : '0'))), null)
  assert.equal(keys.check(''), null); assert.equal(keys.check(undefined), null); assert.equal(keys.check(TOKEN), null)
  assert.deepEqual(keys.list().map(k => [k.id, k.label, k.via]), [[id, 'Galaxy', 'pair']])
  assert.ok(!JSON.stringify(keys.list()).includes('hash'), 'the list carries no hashes')
  assert.equal(keys.revoke(id), true)
  assert.equal(keys.check(key), null)
  assert.equal(keys.revoke(id), false)
})

test('the hub sees a key the pairing script wrote, and a revoke from it, without a restart', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'pk-')), 'phone-keys.json')
  const hubSide = new PhoneKeys({ file })
  assert.equal(hubSide.count, 0)
  const script = new PhoneKeys({ file })
  const { id, key } = script.issue({ label: 'phone', via: 'pair' })
  assert.equal(hubSide.check(key)?.id, id)
  new PhoneKeys({ file }).revoke(id)
  assert.equal(hubSide.check(key), null)
})

test('a broken keys file: no key counts, and none is issued over it', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'pk-')), 'phone-keys.json')
  const keys = new PhoneKeys({ file })
  const { key } = keys.issue({ label: 'phone' })
  writeFileSync(file, '{ not json')
  assert.equal(keys.check(key), null)
  assert.throws(() => keys.issue({ label: 'phone' }), /broken/)
  assert.equal(readFileSync(file, 'utf8'), '{ not json', 'left as it is, for a person to look at')
})

// ---- the hub ----

async function setup({ keys = new PhoneKeys(), chief = CHIEF } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'pkh-'))
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  for (const name of ['demo', 'goblin']) registry.add({ name, dir })
  const lines = []
  const sent = []
  const control = { pane: async () => PANE, keys: async (name, k) => { sent.push([name, ...k]); return true } }
  const hub = createHub({ store, registry, chief: chief?.session ?? null, phoneKeys: keys, control, log: l => lines.push(String(l)) })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, chief, hosts: ['127.0.0.1'], port: 0, log: l => lines.push(String(l)) }))
  return { hub, srv, keys, lines, sent, base: `127.0.0.1:${srv.port}` }
}
const PANE = readFileSync(new URL('./fixtures/pane-bash.txt', import.meta.url), 'utf8')
const BASH = { kind: 'approval', tool: 'Bash', detail: 'ls -la /home/user/demo | head -3', match: 'ls -la /home/user/demo | head -3' }

function open(url, headers, localAddress) {
  const ws = new WebSocket(url, { headers, ...(localAddress ? { localAddress } : {}) })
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
async function phone(base, { key = null, token = TOKEN } = {}) {
  const ws = open(`ws://${base}/ws`, { authorization: `Bearer ${token}`, ...(key ? { [PHONE_KEY_HEADER]: key } : {}) })
  await ws.opened
  ws.send(JSON.stringify({ type: 'hello', since: 0 }))
  await ws.next(f => f.type === 'ready')
  return ws
}
const bridge = async (base, name, { token = TOKEN, from = null } = {}) => {
  const ws = open(`ws://${base}/bridge`, { authorization: `Bearer ${token}`, 'x-goblin-session': name, 'x-goblin-receipts': '1' }, from)
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') ws.send(JSON.stringify({ type: 'delivered', id: j.id })) })
  await ws.opened
  return ws
}
const lastProposals = p => p.frames.filter(f => f.type === 'proposals').at(-1)?.list
async function proposal(base, p) {
  const b = await bridge(base, 'bolin', { token: CHIEF_TOKEN, from: '127.0.0.2' })
  b.send(JSON.stringify({ type: 'propose', call: 1, session: 'demo', message: 'merge the nav branch', why: 'tests pass' }))
  const { id } = await b.next(f => f.type === 'proposed')
  await until(() => lastProposals(p)?.length, 'listed')
  return { id, b }
}

test('after hello the phone is told whether its connection carries its own key, and whether it may upgrade', async () => {
  const keys = new PhoneKeys()
  const { base } = await setup({ keys })
  const shared = await phone(base)
  assert.deepEqual(await shared.next(f => f.type === 'keyState'), { type: 'keyState', own: false, offered: false, canUpgrade: true })
  const { key } = keys.issue({ label: 'Galaxy' })
  const own = await phone(base, { key })
  assert.deepEqual(await own.next(f => f.type === 'keyState'), { type: 'keyState', own: true, offered: true, canUpgrade: false })
  // a key the hub doesn't hold (revoked, another hub's): the phone still works for the rest, and hears its key isn't taken
  const stale = await phone(base, { key: 'gwp_' + 'ab'.repeat(32) })
  assert.deepEqual(await stale.next(f => f.type === 'keyState'), { type: 'keyState', own: false, offered: true, canUpgrade: false })
})

test('the phone key alone opens nothing: the shared token is still the door', async () => {
  const keys = new PhoneKeys()
  const { base } = await setup({ keys })
  const { key } = keys.issue({ label: 'Galaxy' })
  await assert.rejects(open(`ws://${base}/ws`, { authorization: `Bearer ${key}` }).opened, /401/)
  await assert.rejects(open(`ws://${base}/ws`, { [PHONE_KEY_HEADER]: key }).opened, /401/)
  const r = await fetch(`http://${base}/messages`, { headers: { authorization: `Bearer ${key}` } })
  assert.equal(r.status, 401)
})

test('Approve or Deny on a proposal with the shared token only: refused, said plainly, the proposal still waits', async () => {
  const { base } = await setup()
  const p = await phone(base)
  const demo = await bridge(base, 'demo')
  const { id } = await proposal(base, p)
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id, choice: 'approve' }))
  const e = await p.next(f => f.type === 'error')
  assert.equal(e.error, PHONE_KEY_NEEDED)
  assert.equal(e.needsPhoneKey, true)
  assert.match(PHONE_KEY_NEEDED, /phone's own key/i)
  await pause(50)
  assert.equal(lastProposals(p).length, 1, 'still waiting')
  assert.ok(!demo.frames.some(f => f.type === 'deliver'), 'nothing reached the session')
})

test('with the phone key the same Approve goes through', async () => {
  const keys = new PhoneKeys()
  const { base } = await setup({ keys })
  const { key } = keys.issue({ label: 'Galaxy' })
  const p = await phone(base, { key })
  const demo = await bridge(base, 'demo')
  const { id } = await proposal(base, p)
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id, choice: 'approve' }))
  const d = await demo.next(f => f.type === 'deliver')
  assert.match(d.text, /^\[The owner approved, via Bolin\] merge the nav branch/)
  assert.ok(!p.frames.some(f => f.type === 'error'))
})

test('a session\'s permission prompt is answered only with the phone key too (the app answers prompts)', async () => {
  const keys = new PhoneKeys()
  const { base, sent } = await setup({ keys })
  const shared = await phone(base)
  const post = body => fetch(`http://${base}/state`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' }, body: JSON.stringify(body) })
  await post({ session: 'demo', activity: 'needs_approval', prompt: BASH, at: 10 })
  const { prompt } = await shared.next(f => f.type === 'announce' && f.kind === 'approval')
  shared.send(JSON.stringify({ type: 'answer', session: 'demo', id: prompt.id, choice: 'approve' }))
  assert.equal((await shared.next(f => f.type === 'error')).needsPhoneKey, true)
  await pause(30)
  assert.deepEqual(sent, [], 'no key went to the pane')
  const { key } = keys.issue({ label: 'Galaxy' })
  const own = await phone(base, { key })
  own.send(JSON.stringify({ type: 'answer', session: 'demo', id: prompt.id, choice: 'approve' }))
  await until(() => sent.length, 'the key in the pane')
  assert.deepEqual(sent, [['demo', '1']])
})

test('the one-tap upgrade: while the hub holds no phone key, the asking phone gets one (only it), and its socket counts at once', async () => {
  const { base, keys, lines } = await setup()
  const p = await phone(base)
  const other = await phone(base)
  const demo = await bridge(base, 'demo')
  p.send(JSON.stringify({ type: 'phoneKey?', label: 'Galaxy S26' }))
  const got = await p.next(f => f.type === 'phoneKey')
  assert.match(got.key, KEY)
  assert.match(got.id, /^pk_/)
  assert.equal(keys.check(got.key)?.label, 'Galaxy S26')
  assert.equal(keys.check(got.key)?.via, 'upgrade')
  // every phone hears that a key was made (so one a session took would be seen), never the key
  const told = await other.next(f => f.type === 'message' && /phone key/i.test(f.text || f.speak || ''))
  assert.ok(!JSON.stringify(told).includes(got.key))
  assert.ok(!other.frames.some(f => JSON.stringify(f).includes(got.key)), 'no other phone sees the key')
  assert.ok(!lines.some(l => l.includes(got.key) || l.includes(got.key.slice(4))), 'never in the log')
  await until(() => p.frames.some(f => f.type === 'keyState' && f.own === true), 'its new key state')
  // the same socket now answers
  const { id } = await proposal(base, p)
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id, choice: 'deny' }))
  await until(() => lastProposals(p)?.length === 0, 'answered')
  assert.ok(!p.frames.some(f => f.type === 'error'))
  void demo
})

test('the upgrade is refused once the hub holds any phone key: a second one only by pairing at the hub', async () => {
  const keys = new PhoneKeys()
  const { base } = await setup({ keys })
  keys.issue({ label: 'Galaxy', via: 'pair' })
  const p = await phone(base)
  assert.equal((await p.next(f => f.type === 'keyState')).canUpgrade, false)
  p.send(JSON.stringify({ type: 'phoneKey?', label: 'a session' }))
  const e = await p.next(f => f.type === 'error')
  assert.match(e.error, /npm run pair/)
  assert.ok(!p.frames.some(f => f.type === 'phoneKey'))
  assert.equal(keys.count, 1)
})

test('a phone that has its key asks again: told it has one, no second key', async () => {
  const keys = new PhoneKeys()
  const { base } = await setup({ keys })
  const { key } = keys.issue({ label: 'Galaxy' })
  const p = await phone(base, { key })
  p.send(JSON.stringify({ type: 'phoneKey?', label: 'Galaxy' }))
  const f = await p.next(x => x.type === 'phoneKey')
  assert.equal(f.already, true)
  assert.equal(f.key, undefined)
  assert.equal(keys.count, 1)
})

test('unpairing from the phone removes its key on the hub; its answers are refused from then on', async () => {
  const keys = new PhoneKeys()
  const { base } = await setup({ keys })
  const { key } = keys.issue({ label: 'Galaxy' })
  const p = await phone(base, { key })
  p.send(JSON.stringify({ type: 'unpair' }))
  await p.next(f => f.type === 'unpaired')
  assert.equal(keys.check(key), null)
  assert.equal(keys.count, 0)
  const { id } = await proposal(base, p)
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id, choice: 'approve' }))
  assert.equal((await p.next(f => f.type === 'error')).needsPhoneKey, true)
})

test('a key revoked at the hub while the phone is connected stops counting on that open socket', async () => {
  const keys = new PhoneKeys()
  const { base } = await setup({ keys })
  const { id: kid, key } = keys.issue({ label: 'Galaxy' })
  const p = await phone(base, { key })
  keys.revoke(kid)
  const { id } = await proposal(base, p)
  p.send(JSON.stringify({ type: 'answer', session: 'demo', id, choice: 'approve' }))
  assert.equal((await p.next(f => f.type === 'error')).needsPhoneKey, true)
})

test('a bridge (a local session) never answers, keyed or not', async () => {
  const keys = new PhoneKeys()
  const { base } = await setup({ keys })
  const p = await phone(base)
  const { id } = await proposal(base, p)
  const demo = await bridge(base, 'demo')
  demo.send(JSON.stringify({ type: 'answer', session: 'demo', id, choice: 'approve' }))
  await pause(50)
  assert.equal(lastProposals(p).length, 1)
})

// ---- pairing ----

const PAIR = fileURLToPath(new URL('../bin/pair.mjs', import.meta.url))
function pairEnv() {
  const dir = mkdtempSync(join(tmpdir(), 'pair-'))
  writeFileSync(join(dir, '.env'), `GOBLIN_VOICE_TOKEN=${TOKEN}\nGOBLIN_VOICE_HOSTS=127.0.0.1\n`)
  return { dir, env: { ...process.env, GOBLIN_VOICE_ENV: join(dir, '.env'), GOBLIN_VOICE_STATE_DIR: dir, GOBLIN_VOICE_TOKEN: '', GOBLIN_VOICE_HOSTS: '' } }
}
const runPair = (args, env) => spawnSync(process.execPath, [PAIR, ...args], { env, encoding: 'utf8', timeout: 15_000 })

test('npm run pair issues a key only at a terminal: from a script (a session) nothing is made or printed', () => {
  const { dir, env } = pairEnv()
  delete env.GOBLIN_VOICE_TOKEN; delete env.GOBLIN_VOICE_HOSTS
  const r = runPair(['--show-link'], env)
  assert.notEqual(r.status, 0)
  assert.match(r.stderr, /terminal/i)
  assert.ok(!/gwp_/.test(r.stdout + r.stderr))
  assert.ok(!(r.stdout + r.stderr).includes(TOKEN))
  const file = join(dir, 'phone-keys.json')
  assert.ok(!existsSync(file) || new PhoneKeys({ file }).count === 0)
})

test('npm run pair --list shows ids and labels, never keys; --unpair removes one; --unpair-all every one', () => {
  const { dir, env } = pairEnv()
  delete env.GOBLIN_VOICE_TOKEN; delete env.GOBLIN_VOICE_HOSTS
  const keys = new PhoneKeys({ file: join(dir, 'phone-keys.json') })
  const a = keys.issue({ label: 'Galaxy', via: 'pair' })
  const b = keys.issue({ label: 'Tablet', via: 'pair' })
  const list = runPair(['--list'], env)
  assert.equal(list.status, 0, list.stderr)
  assert.match(list.stdout, new RegExp(a.id)); assert.match(list.stdout, /Galaxy/); assert.match(list.stdout, /Tablet/)
  assert.ok(!list.stdout.includes(a.key) && !list.stdout.includes(b.key))
  assert.equal(runPair(['--unpair', a.id], env).status, 0)
  assert.equal(keys.check(a.key), null)
  assert.ok(keys.check(b.key))
  assert.equal(runPair(['--unpair-all'], env).status, 0)
  assert.equal(keys.count, 0)
})
