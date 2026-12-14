// Assets review (request 36, the owner via Bolin 2026-12-14: "Build a Goblin Goods tab in the owner's app", phase 1:
// a gallery and a "Needs your eye" queue). The chief PUTs a set (a manifest and its pictures) with his own token from
// his address; the owner's phone reads it and gives each asset a verdict; the hub keeps a verdicts log per set, marks
// the asset at once, tells the chief through his bridge, and the chief pulls the verdicts since a time.
// Tests first (stored records and sign-in): the validation, the verdict flow, the auth.
//
// "Remote" here is 127.0.0.2 (Linux routes all of 127/8 to loopback; the hub does not count it as this machine).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import WebSocket from 'ws'
import { mkdtempSync, statSync, readFileSync, readdirSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { chiefHttpAccess } from '../src/auth.mjs'
import { AssetsReview, checkSet, ASSET_ID, IMAGE_MAX_BYTES, SET_MAX_BYTES, NOTE_MAX } from '../src/assets-review.mjs'
import { until, closeAfter, sync } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const CHIEF_TOKEN = 'c41ef0123456789abcdef0123456789abcdef9876'
const OTHER_TOKEN = 'abcdef0123456789abcdef0123456789abcdef77'
const CHIEF = { session: 'bolin', token: CHIEF_TOKEN, from: ['127.0.0.2'] }
const tmp = () => mkdtempSync(join(tmpdir(), 'assets-review-'))

// the smallest files of each kind: their first bytes are what the hub checks
const GIF = Buffer.from('R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7', 'base64')
const PNG = Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]), Buffer.alloc(16)])
const JPG = Buffer.concat([Buffer.from([0xff, 0xd8, 0xff, 0xe0]), Buffer.alloc(16)])
const WEBP = Buffer.concat([Buffer.from('RIFF'), Buffer.from([20, 0, 0, 0]), Buffer.from('WEBPVP8 '), Buffer.alloc(8)])
const b64 = b => b.toString('base64')

const MANIFEST = {
  generated: '2026-12-14T22:00:00Z',
  title: 'Goblin Goods',
  assets: [
    { id: 'slime-idle', name: 'Slime idle', status: 'critic_passed', images: ['anim/slime-idle.gif', 'sheets/slime.png'], critic: '**Good.** Loops clean.', updated: '2026-12-14T21:00:00Z' },
    { id: 'bat_fly', name: 'Bat fly', status: 'draft', images: ['anim/bat.webp'], updated: '2026-12-14T21:00:00Z' },
    { id: 'chest', name: 'Chest', status: 'owner_approved', images: ['chest.jpg'], verdict: 'approved', updated: '2026-12-14T20:00:00Z' },
  ],
}
const FILES = { 'anim/slime-idle.gif': b64(GIF), 'sheets/slime.png': b64(PNG), 'anim/bat.webp': b64(WEBP), 'chest.jpg': b64(JPG) }
const BODY = { manifest: MANIFEST, files: FILES }

// ---- the rules (src/assets-review.mjs) ----

test('ids and set names: lowercase letters, digits, _ and -, 1 to 64', () => {
  for (const ok of ['a', 'slime-idle', 'bat_fly', '0', 'x'.repeat(64)]) assert.ok(ASSET_ID.test(ok), ok)
  for (const bad of ['', 'A', 'a.b', 'a/b', '..', 'x'.repeat(65), 'a b', 'é']) assert.ok(!ASSET_ID.test(bad), bad)
  assert.equal(IMAGE_MAX_BYTES, 5 * 1024 * 1024)
  assert.equal(SET_MAX_BYTES, 50 * 1024 * 1024)
  assert.equal(NOTE_MAX, 2000)
})

test('a good set passes, its files decoded', () => {
  const s = checkSet(BODY)
  assert.equal(s.manifest.assets.length, 3)
  assert.equal(s.manifest.title, 'Goblin Goods')
  assert.deepEqual(s.files.get('anim/slime-idle.gif'), GIF)
  assert.equal(s.manifest.assets[0].critic, '**Good.** Loops clean.')
})

test('bad paths are refused: "..", absolute, backslashes, empty or dot segments, odd characters', () => {
  for (const p of ['../x.png', 'a/../x.png', '/x.png', 'a\\x.png', 'a//x.png', './x.png', '.hidden.png', 'a/.x/b.png', 'a b.png', 'x.png/', '', 'a/%2e%2e/x.png', 'c:x.png']) {
    const body = { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images: [p] }] }, files: { [p]: b64(PNG) } }
    assert.throws(() => checkSet(body), e => e.status === 400, JSON.stringify(p))
  }
})

test('types: gif, png, jpg/jpeg and webp only, and the bytes must be what the name says', () => {
  for (const p of ['x.svg', 'x.html', 'x.txt', 'x', 'x.PNG.exe', 'x.json']) {
    const body = { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images: [p] }] }, files: { [p]: b64(PNG) } }
    assert.throws(() => checkSet(body), e => e.status === 400, p)
  }
  // a page named .png
  const html = { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images: ['x.png'] }] }, files: { 'x.png': b64(Buffer.from('<html><script>alert(1)</script>')) } }
  assert.throws(() => checkSet(html), e => e.status === 400)
  // a gif named .png
  const gif = { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images: ['x.png'] }] }, files: { 'x.png': b64(GIF) } }
  assert.throws(() => checkSet(gif), e => e.status === 400)
  // jpeg is a jpg
  const jpeg = { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images: ['x.jpeg'] }] }, files: { 'x.jpeg': b64(JPG) } }
  assert.doesNotThrow(() => checkSet(jpeg))
  // not base64
  assert.throws(() => checkSet({ manifest: MANIFEST, files: { ...FILES, 'chest.jpg': '!!!not base64!!!' } }), e => e.status === 400)
})

test('sizes: each picture at most 5 MB, all of them at most 50 MB (413)', () => {
  const big = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES - PNG.length + 1)])
  const one = { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images: ['big.png'] }] }, files: { 'big.png': b64(big) } }
  assert.throws(() => checkSet(one), e => e.status === 413)
  const just = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES - PNG.length)])
  assert.doesNotThrow(() => checkSet({ manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images: ['ok.png'] }] }, files: { 'ok.png': b64(just) } }))
  // eleven of 5 MB: over 50 MB together
  const files = {}, images = []
  for (let i = 0; i < 11; i++) { files[`p${i}.png`] = b64(just); images.push(`p${i}.png`) }
  assert.throws(() => checkSet({ manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images }] }, files }), e => e.status === 413)
})

test('the manifest: its shape, ids unique, statuses known, every picture sent', () => {
  const bad = [
    null, [], { files: FILES }, { manifest: MANIFEST }, { manifest: MANIFEST, files: [] },
    { manifest: { ...MANIFEST, assets: 'x' }, files: FILES },
    { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], id: 'Bad Id' }] }, files: FILES },
    { manifest: { ...MANIFEST, assets: [MANIFEST.assets[0], MANIFEST.assets[0]] }, files: FILES },
    { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], status: 'published' }] }, files: FILES },
    { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], name: '' }] }, files: FILES },
    { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images: 'a.png' }] }, files: FILES },
    { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images: ['missing.png'] }] }, files: FILES },
    { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], critic: 5 }] }, files: FILES },
    // an own "__proto__" key, as JSON.parse makes it
    { manifest: MANIFEST, files: { ...FILES, ...JSON.parse(`{"__proto__": "${b64(PNG)}"}`) } },
  ]
  for (const b of bad) assert.throws(() => checkSet(b), e => e.status === 400, JSON.stringify(b)?.slice(0, 120))
})

test('the store: put whole, read, replace atomically (the old pictures gone), on disk 0600', () => {
  const dir = tmp()
  const a = new AssetsReview({ dir, now: () => Date.parse('2026-12-14T22:10:00Z') })
  a.put('goblin-goods', BODY)
  assert.deepEqual(a.list().map(s => [s.set, s.title, s.counts.critic_passed]), [['goblin-goods', 'Goblin Goods', 1]])
  assert.equal(a.get('goblin-goods').assets.length, 3)
  assert.deepEqual(a.file('goblin-goods', 'anim/slime-idle.gif').bytes, GIF)
  assert.equal(a.file('goblin-goods', 'anim/slime-idle.gif').type, 'image/gif')
  assert.equal(a.file('goblin-goods', '../x'), null)
  assert.equal(a.file('goblin-goods', 'nope.png'), null)
  const m = statSync(join(dir, 'goblin-goods')).mode & 0o777
  assert.equal(m & 0o077, 0, `the set's folder is the owner's only (${m.toString(8)})`)
  // a new set replaces the old whole: a picture no longer sent is gone
  a.put('goblin-goods', { manifest: { generated: 'x', assets: [MANIFEST.assets[2]] }, files: { 'chest.jpg': b64(JPG) } })
  assert.equal(a.get('goblin-goods').assets.length, 1)
  assert.equal(a.file('goblin-goods', 'anim/slime-idle.gif'), null)
  // one that fails leaves the one before as it was, and nothing half-written
  assert.throws(() => a.put('goblin-goods', { manifest: MANIFEST, files: {} }), e => e.status === 400)
  assert.equal(a.get('goblin-goods').assets.length, 1)
  const again = new AssetsReview({ dir })
  assert.equal(again.get('goblin-goods').assets[0].id, 'chest')
  assert.deepEqual(again.file('goblin-goods', 'chest.jpg').bytes, JPG)
  assert.ok(readdirSync(join(dir, 'goblin-goods')).every(n => !n.startsWith('.tmp')), 'no temporary folder left')
})

test('a verdict: appended to the set\'s log, the asset marked at once, read back since a time', () => {
  const dir = tmp()
  let t = Date.parse('2026-12-14T22:20:00Z')
  const a = new AssetsReview({ dir, now: () => t })
  a.put('goblin-goods', BODY)
  const v1 = a.verdict('goblin-goods', { id: 'slime-idle', verdict: 'approved' })
  assert.equal(v1.asset.status, 'owner_approved')
  assert.equal(a.get('goblin-goods').assets[0].status, 'owner_approved')
  assert.deepEqual(Object.keys(v1.entry).sort(), ['at', 'id', 'note', 'verdict'])
  assert.equal(v1.entry.note, null)
  t += 1000
  const v2 = a.verdict('goblin-goods', { id: 'bat_fly', verdict: 'changes', note: '  Wings too fast.  ' })
  assert.equal(v2.asset.status, 'changes_requested')
  assert.equal(v2.entry.note, 'Wings too fast.')
  assert.deepEqual(a.verdicts('goblin-goods').map(v => v.id), ['slime-idle', 'bat_fly'])
  assert.deepEqual(a.verdicts('goblin-goods', v1.entry.at).map(v => v.id), ['bat_fly'])
  assert.deepEqual(a.verdicts('goblin-goods', v2.entry.at), [])
  // one in the same millisecond still comes after
  const v3 = a.verdict('goblin-goods', { id: 'chest', verdict: 'changes' })
  assert.ok(v3.entry.at > v2.entry.at)
  assert.deepEqual(a.verdicts('goblin-goods', v2.entry.at).map(v => v.id), ['chest'])
  // the log is kept across a restart, as JSON lines
  const lines = readFileSync(join(dir, 'goblin-goods', 'verdicts.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l))
  assert.equal(lines.length, 3)
  assert.equal(new AssetsReview({ dir }).get('goblin-goods').assets[1].status, 'changes_requested')
  // refused: an unknown set or asset (404), a bad verdict, a note too long (400)
  assert.throws(() => a.verdict('nope', { id: 'chest', verdict: 'approved' }), e => e.status === 404)
  assert.throws(() => a.verdict('goblin-goods', { id: 'nope', verdict: 'approved' }), e => e.status === 404)
  assert.throws(() => a.verdict('goblin-goods', { id: 'chest', verdict: 'maybe' }), e => e.status === 400)
  assert.throws(() => a.verdict('goblin-goods', { id: 'chest', verdict: 'changes', note: 'x'.repeat(NOTE_MAX + 1) }), e => e.status === 400)
  assert.throws(() => a.verdict('goblin-goods', { id: 'chest', verdict: 'changes', note: 5 }), e => e.status === 400)
})

test('a set put again keeps the owner\'s verdicts made after the asset\'s own `updated`', () => {
  let t = Date.parse('2026-12-14T22:20:00Z')
  const a = new AssetsReview({ dir: tmp(), now: () => t })
  a.put('goblin-goods', BODY)
  a.verdict('goblin-goods', { id: 'slime-idle', verdict: 'approved' })
  // the chief sends the same manifest again before pulling the verdicts: the owner's verdict stands
  a.put('goblin-goods', BODY)
  assert.equal(a.get('goblin-goods').assets[0].status, 'owner_approved')
  // a newer version of it, made after the verdict: his status stands
  const newer = { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], status: 'critic_passed', updated: new Date(t + 60_000).toISOString() }] }
  a.put('goblin-goods', { manifest: newer, files: FILES })
  assert.equal(a.get('goblin-goods').assets[0].status, 'critic_passed')
})

// ---- auth ----

test('auth: the chief\'s token opens PUT /chief/assets/<set> and GET …/verdicts, from his address, and nothing else of it', () => {
  const may = (method, path, over = {}) => chiefHttpAccess({ address: '127.0.0.2', authorization: `Bearer ${CHIEF_TOKEN}`, method, path, ...over }, CHIEF)
  assert.equal(may('PUT', '/chief/assets/goblin-goods'), true)
  assert.equal(may('GET', '/chief/assets/goblin-goods/verdicts'), true)
  assert.equal(may('PUT', '/chief/assets/goblin-goods', { address: '127.0.0.3' }), false)
  assert.equal(may('PUT', '/chief/assets/goblin-goods', { address: '127.0.0.1' }), false)
  assert.equal(may('GET', '/chief/assets/goblin-goods/verdicts', { authorization: `Bearer ${TOKEN}` }), false)
  for (const [method, path] of [['GET', '/chief/assets'], ['GET', '/chief/assets/goblin-goods'], ['GET', '/chief/assets/goblin-goods/files/a.png'],
    ['POST', '/chief/assets/goblin-goods/verdicts'], ['PUT', '/chief/assets'], ['PUT', '/chief/assets/a/b'], ['DELETE', '/chief/assets/goblin-goods']]) {
    assert.equal(may(method, path), false, `${method} ${path}`)
  }
})

// ---- over the wire ----

async function setup({ chief = CHIEF, dir = tmp() } = {}) {
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  if (!registry.get('demo')) registry.add({ name: 'demo', dir })
  const assets = chief ? new AssetsReview({ dir: join(dir, 'assets') }) : null
  const hub = createHub({ store, registry, chief: chief?.session ?? null, assets })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, chief, hosts: ['127.0.0.1'], port: 0 }))
  return { hub, store, srv, dir, port: srv.port, base: `127.0.0.1:${srv.port}` }
}

function request(port, { method = 'PUT', path = '/chief/assets/goblin-goods', body = null, raw = null, token = CHIEF_TOKEN, from = '127.0.0.2' } = {}) {
  return new Promise((resolve, reject) => {
    const data = raw ?? (body == null ? '' : JSON.stringify(body))
    const req = http.request({ host: '127.0.0.1', port, method, path, localAddress: from,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, res => {
      const parts = []
      res.on('data', c => parts.push(c))
      res.on('end', () => {
        const bytes = Buffer.concat(parts)
        let j = null; try { j = JSON.parse(bytes.toString('utf8')) } catch {}
        resolve({ status: res.statusCode, headers: res.headers, body: j, bytes })
      })
    })
    req.on('error', reject)
    req.end(data)
  })
}
const phone = (port, method, path, body = null) => request(port, { method, path, body, token: TOKEN, from: '127.0.0.1' })

function bridgeOf(base, name = 'bolin') {
  const ws = new WebSocket(`ws://${base}/bridge`, { localAddress: '127.0.0.2', headers: { authorization: `Bearer ${CHIEF_TOKEN}`, 'x-goblin-session': name } })
  const frames = []
  ws.on('message', d => frames.push(JSON.parse(d)))
  ws.frames = frames
  return new Promise((resolve, reject) => { ws.on('open', () => resolve(ws)); ws.on('error', reject) })
}

function phoneSocket(base) {
  const ws = new WebSocket(`ws://${base}/ws`, { headers: { authorization: `Bearer ${TOKEN}` } })
  const frames = []
  ws.on('message', d => frames.push(JSON.parse(d)))
  ws.frames = frames
  return new Promise((resolve, reject) => {
    ws.on('open', async () => { ws.send(JSON.stringify({ type: 'hello', since: 0 })); await until(() => frames.some(f => f.type === 'ready'), 'ready'); resolve(ws) })
    ws.on('error', reject)
  })
}

test('the chief PUTs a set; the phone lists it, reads the manifest and gets each picture inline, with nosniff', async () => {
  const { port, base } = await setup()
  const p = await phoneSocket(base)
  assert.deepEqual(p.frames.find(f => f.type === 'assetSets')?.sets, [], 'none yet, said after hello')
  const r = await request(port, { body: BODY })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const f = await until(() => p.frames.find(f => f.type === 'assetSets' && f.sets.length), 'the sets frame')
  assert.deepEqual(f.sets.map(s => [s.set, s.title]), [['goblin-goods', 'Goblin Goods']])
  const list = await phone(port, 'GET', '/chief/assets')
  assert.equal(list.status, 200)
  assert.equal(list.body.sets[0].set, 'goblin-goods')
  const one = await phone(port, 'GET', '/chief/assets/goblin-goods')
  assert.equal(one.status, 200)
  assert.deepEqual(one.body.manifest.assets.map(a => a.id), ['slime-idle', 'bat_fly', 'chest'])
  for (const [path, type, bytes] of [['anim/slime-idle.gif', 'image/gif', GIF], ['sheets/slime.png', 'image/png', PNG], ['anim/bat.webp', 'image/webp', WEBP], ['chest.jpg', 'image/jpeg', JPG]]) {
    const img = await phone(port, 'GET', `/chief/assets/goblin-goods/files/${path}`)
    assert.equal(img.status, 200, path)
    assert.equal(img.headers['content-type'], type)
    assert.equal(img.headers['x-content-type-options'], 'nosniff')
    assert.equal(img.headers['content-disposition'], 'inline')
    assert.deepEqual(img.bytes, bytes)
  }
  for (const path of ['nope.png', '..%2f..%2fsessions.json', '%2e%2e/x.png', 'anim/../chest.jpg']) {
    assert.equal((await phone(port, 'GET', `/chief/assets/goblin-goods/files/${path}`)).status, 404, path)
  }
  assert.equal((await phone(port, 'GET', '/chief/assets/nope')).status, 404)
  p.close()
})

test('auth over the wire: phone vs chief', async () => {
  const { port } = await setup()
  // only the chief writes: the owner's token 403; no token, another, his from elsewhere or this machine 401
  assert.equal((await request(port, { body: BODY, token: TOKEN, from: '127.0.0.1' })).status, 403)
  assert.equal((await request(port, { body: BODY, token: null })).status, 401)
  assert.equal((await request(port, { body: BODY, token: OTHER_TOKEN })).status, 401)
  assert.equal((await request(port, { body: BODY, from: '127.0.0.3' })).status, 401)
  assert.equal((await request(port, { body: BODY, from: '127.0.0.1' })).status, 401)
  assert.equal((await request(port, { body: BODY })).status, 200)
  // his token reads no manifest or picture and gives no verdict
  for (const [method, path] of [['GET', '/chief/assets'], ['GET', '/chief/assets/goblin-goods'], ['GET', '/chief/assets/goblin-goods/files/chest.jpg']]) {
    assert.equal((await request(port, { method, path })).status, 401, `${method} ${path}`)
  }
  assert.equal((await request(port, { method: 'POST', path: '/chief/assets/goblin-goods/verdicts', body: { id: 'chest', verdict: 'approved' } })).status, 401)
  // his token reads the verdicts; so does the owner's; nobody else
  assert.equal((await request(port, { method: 'GET', path: '/chief/assets/goblin-goods/verdicts' })).status, 200)
  assert.equal((await phone(port, 'GET', '/chief/assets/goblin-goods/verdicts')).status, 200)
  assert.equal((await request(port, { method: 'GET', path: '/chief/assets/goblin-goods/verdicts', token: OTHER_TOKEN })).status, 401)
  assert.equal((await request(port, { method: 'GET', path: '/chief/assets/goblin-goods/verdicts', token: null, from: '127.0.0.1' })).status, 401)
  assert.equal((await request(port, { method: 'GET', path: '/chief/assets/goblin-goods', token: OTHER_TOKEN, from: '127.0.0.1' })).status, 401)
})

test('the verdict flow: the phone approves; the asset is marked, the chief told through his bridge, the verdict pulled since a time', async () => {
  const { port, base, store } = await setup()
  const bridge = await bridgeOf(base)
  const p = await phoneSocket(base)
  assert.equal((await request(port, { body: BODY })).status, 200)
  const r1 = await phone(port, 'POST', '/chief/assets/goblin-goods/verdicts', { set: 'goblin-goods', id: 'slime-idle', verdict: 'approved' })
  assert.equal(r1.status, 200, JSON.stringify(r1.body))
  assert.equal(r1.body.asset.status, 'owner_approved')
  const d1 = await until(() => bridge.frames.find(f => f.type === 'deliver' && /Slime idle/.test(f.text)), 'the chief told')
  assert.equal(d1.text, 'Asset Slime idle: approved')
  assert.equal((await phone(port, 'GET', '/chief/assets/goblin-goods')).body.manifest.assets[0].status, 'owner_approved')
  // the phones see the new counts
  await until(() => p.frames.some(f => f.type === 'assetSets' && f.sets[0]?.counts.owner_approved === 2), 'the counts')
  const r2 = await phone(port, 'POST', '/chief/assets/goblin-goods/verdicts', { id: 'bat_fly', verdict: 'changes', note: 'Wings too fast.' })
  assert.equal(r2.status, 200)
  assert.equal(r2.body.asset.status, 'changes_requested')
  const d2 = await until(() => bridge.frames.find(f => f.type === 'deliver' && /Bat fly/.test(f.text)), 'the chief told again')
  assert.equal(d2.text, 'Asset Bat fly: changes requested: Wings too fast.')
  // with no note
  await phone(port, 'POST', '/chief/assets/goblin-goods/verdicts', { id: 'chest', verdict: 'changes' })
  const d3 = await until(() => bridge.frames.find(f => f.type === 'deliver' && /Chest/.test(f.text)), 'the third')
  assert.equal(d3.text, 'Asset Chest: changes requested')
  // on Bolin's page, as words from the owner
  assert.ok(store.messages.some(m => m.from === 'you' && m.session === 'bolin' && m.text === 'Asset Slime idle: approved'))
  // the chief pulls them
  const all = await request(port, { method: 'GET', path: '/chief/assets/goblin-goods/verdicts' })
  assert.equal(all.status, 200)
  assert.deepEqual(all.body.verdicts.map(v => [v.id, v.verdict, v.note]), [['slime-idle', 'approved', null], ['bat_fly', 'changes', 'Wings too fast.'], ['chest', 'changes', null]])
  const since = await request(port, { method: 'GET', path: `/chief/assets/goblin-goods/verdicts?since=${encodeURIComponent(all.body.verdicts[0].at)}` })
  assert.deepEqual(since.body.verdicts.map(v => v.id), ['bat_fly', 'chest'])
  assert.equal((await request(port, { method: 'GET', path: '/chief/assets/goblin-goods/verdicts?since=soon' })).status, 400)
  assert.equal((await request(port, { method: 'GET', path: '/chief/assets/nope/verdicts' })).status, 404)
  // refused verdicts
  for (const [body, code] of [[{ id: 'nope', verdict: 'approved' }, 404], [{ id: 'chest', verdict: 'maybe' }, 400],
    [{ id: 'chest', verdict: 'changes', note: 'x'.repeat(NOTE_MAX + 1) }, 400], [{ set: 'other', id: 'chest', verdict: 'approved' }, 400]]) {
    assert.equal((await phone(port, 'POST', '/chief/assets/goblin-goods/verdicts', body)).status, code, JSON.stringify(body).slice(0, 80))
  }
  assert.equal((await phone(port, 'POST', '/chief/assets/nope/verdicts', { id: 'chest', verdict: 'approved' })).status, 404)
  await sync(p)
  bridge.close(); p.close()
})

test('bad sets over the wire: a bad name 400, a bad path 400, too large 413; the one before stays', async () => {
  const { port } = await setup()
  assert.equal((await request(port, { body: BODY })).status, 200)
  for (const path of ['/chief/assets/Goblin', '/chief/assets/a.b', `/chief/assets/${'x'.repeat(65)}`, '/chief/assets/a%20b']) {
    assert.equal((await request(port, { path, body: BODY })).status, 400, path)
  }
  const evil = { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images: ['../../sessions.png'] }] }, files: { '../../sessions.png': b64(PNG) } }
  assert.equal((await request(port, { body: evil })).status, 400)
  assert.equal((await request(port, { raw: '{not json' })).status, 400)
  const big = Buffer.concat([PNG, Buffer.alloc(IMAGE_MAX_BYTES)])
  assert.equal((await request(port, { body: { manifest: { ...MANIFEST, assets: [{ ...MANIFEST.assets[0], images: ['b.png'] }] }, files: { 'b.png': b64(big) } } })).status, 413)
  assert.equal((await phone(port, 'GET', '/chief/assets/goblin-goods')).body.manifest.assets.length, 3, 'the one before stays')
})

test('kept across a hub restart; with no chief there are no assets', async () => {
  const dir = tmp()
  const a = await setup({ dir })
  assert.equal((await request(a.port, { body: BODY })).status, 200)
  await a.srv.close()
  const b = await setup({ dir })
  assert.equal((await phone(b.port, 'GET', '/chief/assets/goblin-goods')).body.manifest.assets.length, 3)
  assert.ok(existsSync(join(dir, 'assets', 'goblin-goods')))
  const c = await setup({ chief: null })
  assert.equal((await request(c.port, { body: BODY })).status, 401)
  assert.deepEqual((await phone(c.port, 'GET', '/chief/assets')).body.sets, [])
  assert.equal((await phone(c.port, 'POST', '/chief/assets/goblin-goods/verdicts', { id: 'chest', verdict: 'approved' })).status, 404)
})
