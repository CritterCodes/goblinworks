// Pictures for Bolin (the owner, 2026-12-13: "I need … a way to send him pictures"). His session runs on his own machine,
// so the hub's paths are no use to him: his bridge fetches each picture delivered to him from the hub (GET
// /upload/<his session>/<file>, his own token, his address) into a private folder of his, and hands Claude those paths.
// Tests first (sign-in and tokens).
//
// "Remote" here is 127.0.0.2 (Linux routes all of 127/8 to loopback; the hub does not count it as this machine).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import WebSocket from 'ws'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, statSync, symlinkSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { chiefHttpAccess } from '../src/auth.mjs'
import { bridgeSettings } from '../src/config.mjs'
import { fetchAttachments } from '../src/chief-uploads.mjs'
import { withAttachments } from '../src/uploads.mjs'
import { until, closeAfter } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const CHIEF_TOKEN = 'c41ef0123456789abcdef0123456789abcdef9876'
const CHIEF = { session: 'bolin', token: CHIEF_TOKEN, from: ['127.0.0.2'] }
const PNG = Buffer.from('89504e470d0a1a0a0000000d4948445200000001', 'hex')

// ---- who may fetch a picture with the chief's token (src/auth.mjs) ----

const may = (over = {}, chief = CHIEF) => chiefHttpAccess({ address: '127.0.0.2', authorization: `Bearer ${CHIEF_TOKEN}`, method: 'GET', path: '/upload/bolin/17-0.jpg', ...over }, chief)

test('his token fetches a picture in his own session\'s folder, from his address', () => {
  assert.equal(may(), true)
  assert.equal(may({ path: '/upload/bolin/1765000000000-5.png' }), true)
})

test('his token fetches nothing else: another session\'s pictures, a way out of the folder, another method, address or token', () => {
  for (const path of ['/upload/demo/17-0.jpg', '/upload/bolin', '/upload/bolin/', '/upload/bolin/..', '/upload/bolin/.', '/upload/bolin/.hidden',
    '/upload/bolin/../demo/17-0.jpg', '/upload/bolin/a/b.jpg', '/upload/bolin/%2e%2e', '/upload/bolinx/17-0.jpg', '/upload/bolin/17-0.jpg/', '/upload',
    '/uploads/bolin/17-0.jpg', `/upload/bolin/${'a'.repeat(81)}`]) {
    assert.equal(may({ path }), false, path)
  }
  for (const method of ['POST', 'PUT', 'DELETE', 'HEAD']) assert.equal(may({ method }), false, method)
  assert.equal(may({ address: '127.0.0.3' }), false)
  assert.equal(may({ address: '127.0.0.1' }), false)
  assert.equal(may({ authorization: `Bearer ${TOKEN}` }), false)
  assert.equal(may({}, null), false)
})

// ---- over the wire ----

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'chief-pic-'))
  const uploadsDir = join(dir, 'uploads')
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  registry.add({ name: 'demo', dir })
  const chat = { items: [], add: async (session, item) => { chat.items.push({ session, ...item }) } }
  const hub = createHub({ store, registry, chat, chief: 'bolin' })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, chief: CHIEF, hosts: ['127.0.0.1'], port: 0, uploadsDir }))
  return { hub, store, srv, dir, uploadsDir, port: srv.port, base: `127.0.0.1:${srv.port}` }
}

function request(port, { method = 'GET', path, body = null, token = CHIEF_TOKEN, from = '127.0.0.2' } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? '' : JSON.stringify(body)
    const req = http.request({ host: '127.0.0.1', port, method, path, localAddress: from,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, res => {
      const out = []
      res.on('data', c => out.push(c))
      res.on('end', () => resolve({ status: res.statusCode, type: res.headers['content-type'], body: Buffer.concat(out) }))
    })
    req.on('error', reject)
    req.end(data)
  })
}

function chiefBridge(base) {
  const ws = new WebSocket(`ws://${base}/bridge`, { localAddress: '127.0.0.2',
    headers: { authorization: `Bearer ${CHIEF_TOKEN}`, 'x-goblin-session': 'bolin', 'x-goblin-receipts': '1' } })
  ws.delivered = []
  ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'deliver') { ws.delivered.push(j); ws.send(JSON.stringify({ type: 'delivered', id: j.id })) } })
  return new Promise((resolve, reject) => { ws.on('open', () => resolve(ws)); ws.on('error', reject) })
}

test('pictures sent to Bolin from the app land in his folder and reach him with the words, not the active session', async () => {
  const { port, base, uploadsDir, store } = await setup()
  const b = await chiefBridge(base)
  const r = await request(port, { method: 'POST', path: '/upload', token: TOKEN, from: '127.0.0.1',
    body: { text: 'look at this', id: 'pic-1', session: 'bolin', images: [{ mime: 'image/png', data: PNG.toString('base64') }] } })
  assert.equal(r.status, 200, r.body.toString())
  await until(() => b.delivered.length, 'the delivery to Bolin')
  const d = b.delivered[0]
  assert.equal(d.files.length, 1)
  assert.ok(d.files[0].startsWith(join(uploadsDir, 'bolin') + '/'), d.files[0])
  assert.match(d.text, /^look at this\n\n\[Images attached/)
  const m = store.messages.find(x => x.id === 'pic-1')
  assert.equal(m.session, 'bolin')
  assert.match(m.images[0], /^\/upload\/bolin\/[\w.-]+\.png$/)
})

test('a picture to a session that is not there is refused and not kept', async () => {
  const { port, uploadsDir } = await setup()
  const r = await request(port, { method: 'POST', path: '/upload', token: TOKEN, from: '127.0.0.1',
    body: { text: 'x', session: 'gone', images: [{ mime: 'image/png', data: PNG.toString('base64') }] } })
  assert.equal(r.status, 400)
  assert.equal(existsSync(join(uploadsDir, 'gone')), false)
})

test('Bolin fetches his own picture with his token; the owner may too; another session\'s stays closed to him', async () => {
  const { port, uploadsDir } = await setup()
  mkdirSync(join(uploadsDir, 'bolin'), { recursive: true }); mkdirSync(join(uploadsDir, 'demo'), { recursive: true })
  writeFileSync(join(uploadsDir, 'bolin', '1-0.png'), PNG); writeFileSync(join(uploadsDir, 'demo', '1-0.png'), PNG)
  const mine = await request(port, { path: '/upload/bolin/1-0.png' })
  assert.equal(mine.status, 200)
  assert.equal(mine.type, 'image/png')
  assert.deepEqual(mine.body, PNG)
  assert.equal((await request(port, { path: '/upload/bolin/1-0.png', token: TOKEN, from: '127.0.0.1' })).status, 200, 'the owner\'s token')
  assert.equal((await request(port, { path: '/upload/demo/1-0.png' })).status, 401, 'another session\'s')
  assert.equal((await request(port, { path: '/upload/bolin/1-0.png', from: '127.0.0.3' })).status, 401, 'another address')
  assert.equal((await request(port, { path: '/upload/bolin/9-9.png' })).status, 404)
  assert.equal((await request(port, { path: '/messages' })).status, 401, 'still nothing else')
})

test('no way out of a session\'s folder: dot names, links, folders and files too big are not served', async () => {
  const { port, uploadsDir, dir } = await setup()
  mkdirSync(join(uploadsDir, 'bolin', 'sub'), { recursive: true })
  writeFileSync(join(dir, 'secret.png'), 'secret')
  symlinkSync(join(dir, 'secret.png'), join(uploadsDir, 'bolin', 'link.png'))
  writeFileSync(join(uploadsDir, 'bolin', 'big.png'), Buffer.alloc(10 * 1024 * 1024 + 1))
  for (const path of ['/upload/bolin/link.png', '/upload/bolin/sub', '/upload/bolin/big.png', '/upload/bolin/..', '/upload/bolin/.']) {
    for (const [token, from] of [[TOKEN, '127.0.0.1'], [CHIEF_TOKEN, '127.0.0.2']]) {
      const r = await request(port, { path, token, from })
      assert.ok([401, 404, 413].includes(r.status), `${path} ${from}: ${r.status}`)
      assert.notEqual(r.body.toString(), 'secret')
    }
  }
})

// ---- his bridge: the pictures fetched to his machine (src/chief-uploads.mjs) ----

test('the chief\'s bridge knows the hub\'s address for pictures and keeps them in its own state folder', () => {
  const s = bridgeSettings({ GOBLIN_VOICE_SESSION_NAME: 'bolin', GOBLIN_CHIEF_SESSION: 'bolin', GOBLIN_VOICE_HUB_URL: 'wss://hub.example:8790/bridge',
    GOBLIN_CHIEF_TOKEN: CHIEF_TOKEN, XDG_STATE_HOME: '/st' })
  assert.equal(s.httpBase, 'https://hub.example:8790')
  assert.equal(s.uploadsDir, '/st/goblinworks-voice/uploads')
  const local = bridgeSettings({ GOBLIN_VOICE_SESSION_NAME: 'demo', GOBLIN_VOICE_TOKEN: TOKEN })
  assert.equal(local.uploadsDir, null, 'a bridge on the hub\'s machine uses the hub\'s paths as they are')
})

async function fileServer(routes) {
  const srv = http.createServer((req, res) => {
    const r = routes[req.url]
    if (!r || req.headers.authorization !== `Bearer ${CHIEF_TOKEN}`) { res.writeHead(404); return res.end() }
    res.writeHead(r.status ?? 200, { 'content-type': r.type ?? 'image/png' }); res.end(r.body ?? PNG)
  })
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  closeAfter({ close: () => new Promise(r => srv.close(r)) })
  return `http://127.0.0.1:${srv.address().port}`
}

test('each picture is fetched into a private folder of his, and the line names the local paths', async () => {
  const base = await fileServer({ '/upload/bolin/1-0.png': {}, '/upload/bolin/1-1.jpg': { type: 'image/jpeg' } })
  const dir = join(mkdtempSync(join(tmpdir(), 'chief-local-')), 'uploads')
  const hubFiles = ['/hub/state/uploads/bolin/1-0.png', '/hub/state/uploads/bolin/1-1.jpg']
  const msg = { id: 'm1', text: withAttachments('what is this', hubFiles), files: hubFiles }
  const out = await fetchAttachments(msg, { base, token: CHIEF_TOKEN, session: 'bolin', dir })
  const local = [join(dir, 'bolin', '1-0.png'), join(dir, 'bolin', '1-1.jpg')]
  assert.deepEqual(out.files, local)
  assert.equal(out.text, withAttachments('what is this', local))
  assert.equal(out.id, 'm1')
  assert.deepEqual(readFileSync(local[0]), PNG)
  assert.equal(statSync(join(dir, 'bolin')).mode & 0o777, 0o700)
  assert.equal(statSync(local[0]).mode & 0o777, 0o600)
})

test('a picture that could not be fetched is said in the line, never dropped silently', async () => {
  const base = await fileServer({ '/upload/bolin/1-0.png': {}, '/upload/bolin/1-2.png': { type: 'text/html', body: '<x>' } })
  const dir = mkdtempSync(join(tmpdir(), 'chief-local-'))
  const hubFiles = ['/h/bolin/1-0.png', '/h/bolin/1-1.png', '/h/bolin/1-2.png', '/h/bolin/..']
  const out = await fetchAttachments({ id: 'm2', text: withAttachments('see', hubFiles), files: hubFiles }, { base, token: CHIEF_TOKEN, session: 'bolin', dir })
  assert.deepEqual(out.files, [join(dir, 'bolin', '1-0.png')])
  assert.match(out.text, /^see\n\n\[Images attached — open them with the Read tool: [^\]]+1-0\.png\]/)
  assert.match(out.text, /\[3 pictures could not be fetched from the hub: 1-1\.png \(404\), 1-2\.png \(not a picture\), \.\. \(bad name\)\]$/)
  assert.ok(!existsSync(join(dir, 'bolin', '1-2.png')))
})

test('the hub away: every picture is said missing; words without pictures pass as they are', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'chief-local-'))
  const out = await fetchAttachments({ id: 'm3', text: withAttachments('', ['/h/bolin/1-0.png']), files: ['/h/bolin/1-0.png'] },
    { base: 'http://127.0.0.1:9', token: CHIEF_TOKEN, session: 'bolin', dir })
  assert.deepEqual(out.files, [])
  assert.match(out.text, /^\[1 picture could not be fetched from the hub: 1-0\.png \([^)]+\)\]$/)
  const plain = { id: 'm4', text: 'hello' }
  assert.equal(await fetchAttachments(plain, { base: 'http://127.0.0.1:9', token: CHIEF_TOKEN, session: 'bolin', dir }), plain)
})

test('review 1: a file or link already at a picture\'s path is replaced, never written through, and is private', async () => {
  const base = await fileServer({ '/upload/bolin/1-0.png': {} })
  const top = mkdtempSync(join(tmpdir(), 'chief-local-')), dir = join(top, 'uploads')
  mkdirSync(join(dir, 'bolin'), { recursive: true })
  const outside = join(top, 'outside.txt'); writeFileSync(outside, 'keep')
  symlinkSync(outside, join(dir, 'bolin', '1-0.png'))
  const out = await fetchAttachments({ id: 'm9', text: withAttachments('', ['/h/bolin/1-0.png']), files: ['/h/bolin/1-0.png'] },
    { base, token: CHIEF_TOKEN, session: 'bolin', dir })
  assert.equal(readFileSync(outside, 'utf8'), 'keep')
  assert.deepEqual(readFileSync(out.files[0]), PNG)
  assert.equal(statSync(out.files[0]).mode & 0o777, 0o600)
})
