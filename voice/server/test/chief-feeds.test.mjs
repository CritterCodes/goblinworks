// The chief's project feeds (DECISIONS 87, item 4: the chief's own small project as a Goblinworks project; the owner,
// 2026-12-13: "dashboard needs to be in goblinworks somewhere"). The chief PUTs a compact JSON feed with his own token
// from his listed address; the owner's token reads and deletes; phones get each change as a frame. Data only: no HTML,
// strings and lists capped, numbers finite. Tests first (sign-in and tokens).
//
// "Remote" here is 127.0.0.2 (Linux routes all of 127/8 to loopback; the hub does not count it as this machine).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import WebSocket from 'ws'
import { mkdtempSync, statSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { chiefHttpAccess } from '../src/auth.mjs'
import { ChiefFeeds, cleanFeed, FEED_NAME, FEEDS_MAX, FEED_MAX_BYTES, FEED_STRING_MAX, FEED_ARRAY_MAX } from '../src/chief-feeds.mjs'
import { until, closeAfter, sync } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const CHIEF_TOKEN = 'c41ef0123456789abcdef0123456789abcdef9876'
const OTHER_TOKEN = 'abcdef0123456789abcdef0123456789abcdef77'
const CHIEF = { session: 'bolin', token: CHIEF_TOKEN, from: ['127.0.0.2'] }
const tmp = () => mkdtempSync(join(tmpdir(), 'chief-feeds-'))

const SAMPLE = {
  updatedAt: '2026-12-13T19:47:31+00:00',
  week: { views: 12, downloads: 3, purchases: 1, earned: 9.5, cost: 2.25, margin: 7.25 },
  products: [{ name: 'Starter pack', views: 10, downloads: 3, purchases: 1, earned: 9.5, public: true, cost: 2.25, margin: 7.25, delta_24h: 2, delta_7d: null },
    { views: 2, downloads: 0, purchases: 0, earned: 0, public: false, cost: 0, margin: 0, delta_24h: null, delta_7d: null }],
  bet: { name: 'A bundle', pieces: '3 pieces', price: '$12', state: 'drafting', success: '5 sales in 7 days' },
  team: { scout: 'running', critic: 'partial', maker: 'off' },
}

// ---- the rules (src/chief-feeds.mjs) ----

test('names: lowercase letters, digits and dashes, starting with a letter or digit, at most 40', () => {
  for (const ok of ['goblin-goods', 'a', '0', 'a-b-c', 'x'.repeat(40)]) assert.ok(FEED_NAME.test(ok), ok)
  for (const bad of ['', '-a', 'A', 'a_b', 'a.b', 'a/b', 'x'.repeat(41), 'goblin goods', '..', 'é']) assert.ok(!FEED_NAME.test(bad), bad)
  assert.equal(FEEDS_MAX, 8)
  assert.equal(FEED_MAX_BYTES, 32 * 1024)
})

test('a feed: a JSON object kept as data; title taken out, or made from the name', () => {
  const a = cleanFeed('goblin-goods', { ...SAMPLE, title: '  Goblin   Goods  ' })
  assert.equal(a.title, 'Goblin Goods')
  assert.equal(a.data.title, undefined, 'the title is not in the data')
  assert.deepEqual(a.data.week, SAMPLE.week)
  assert.deepEqual(a.data.team, SAMPLE.team)
  assert.equal(a.data.products[1].delta_24h, null)
  assert.equal(cleanFeed('goblin-goods', SAMPLE).title, 'Goblin Goods')
  assert.equal(cleanFeed('x2', {}).title, 'X2')
  // unknown fields stay (the shape may grow)
  assert.deepEqual(cleanFeed('a', { extra: { nested: [1, 'two', true, null] } }).data.extra, { nested: [1, 'two', true, null] })
  for (const bad of [null, [], 'x', 3, true]) assert.throws(() => cleanFeed('a', bad), /object/)
})

test('data only: numbers finite, strings cleaned of HTML and capped, lists capped, depth and keys limited', () => {
  assert.throws(() => cleanFeed('a', { n: Infinity }), /finite/)
  assert.throws(() => cleanFeed('a', { n: NaN }), /finite/)
  assert.throws(() => cleanFeed('a', { deep: { a: { b: { c: { d: { e: { f: 1 } } } } } } }), /deep/)
  assert.throws(() => cleanFeed('a', JSON.parse('{"__proto__": {"x": 1}}')), /key/)
  assert.throws(() => cleanFeed('a', { constructor: 1 }), /key/)
  assert.throws(() => cleanFeed('a', { ['k'.repeat(61)]: 1 }), /key/)
  const c = cleanFeed('a', { s: `<b>bold</b> <script>alert(1)</script>x\u0007y\u202e`, long: 'z'.repeat(5000), list: Array.from({ length: 80 }, (_, i) => i) })
  assert.ok(!/[<>]/.test(c.data.s), `no tags kept: ${c.data.s}`)
  assert.ok(c.data.s.includes('bold') && c.data.s.includes('x y'), c.data.s)
  assert.equal(c.data.long.length, FEED_STRING_MAX)
  assert.equal(c.data.list.length, FEED_ARRAY_MAX)
  assert.deepEqual(c.trimmed.sort(), ['list', 'long'])
  assert.ok(!Object.getPrototypeOf(cleanFeed('a', { a: 1 }).data).x, 'no prototype written')
  // "a < b" is not a tag
  assert.equal(cleanFeed('a', { s: 'price < $5 > cost' }).data.s, 'price < $5 > cost')
})

test('the store: put, list (with updatedAt), get, remove; at most 8; on disk 0600 and read again', () => {
  const file = join(tmp(), 'chief-feeds.json')
  let t = 5_000
  const feeds = new ChiefFeeds({ file, now: () => t })
  const { feed: f } = feeds.put('goblin-goods', SAMPLE)
  assert.equal(f.name, 'goblin-goods')
  assert.equal(f.title, 'Goblin Goods')
  assert.equal(f.receivedAt, 5_000)
  assert.equal(f.updatedAt, Date.parse('2026-12-13T19:47:31+00:00'))
  assert.deepEqual(feeds.list(), [{ name: 'goblin-goods', title: 'Goblin Goods', updatedAt: f.updatedAt, receivedAt: 5_000 }])
  assert.equal(statSync(file).mode & 0o777, 0o600)
  // no updatedAt in the feed: when the hub got it
  t = 6_000
  assert.equal(feeds.put('b', { week: {} }).feed.updatedAt, 6_000)
  for (let i = 0; i < FEEDS_MAX - 2; i++) feeds.put(`n${i}`, {})
  assert.throws(() => feeds.put('one-more', {}), e => e.status === 409)
  feeds.put('goblin-goods', { ...SAMPLE, title: 'Goods' })   // a feed already kept may always change
  const again = new ChiefFeeds({ file, now: () => t })
  assert.equal(again.get('goblin-goods').title, 'Goods')
  assert.deepEqual(again.get('goblin-goods').data.week, SAMPLE.week)
  assert.equal(again.list().length, FEEDS_MAX)
  assert.equal(again.remove('b'), true)
  assert.equal(again.remove('b'), false)
  assert.equal(new ChiefFeeds({ file }).get('b'), null)
  assert.throws(() => again.put('Bad Name', {}), e => e.status === 400)
})

test('a file that cannot be read is set aside, never wiped', () => {
  const dir = tmp(), file = join(dir, 'chief-feeds.json')
  writeFileSync(file, '{not json')
  const said = []
  const feeds = new ChiefFeeds({ file, log: m => said.push(m) })
  assert.deepEqual(feeds.list(), [])
  assert.match(said.join(), /corrupt/)
})

test('auth: the chief\'s token opens PUT /chief/feeds/<name> from his address, and nothing else of the feeds', () => {
  const may = over => chiefHttpAccess({ address: '127.0.0.2', authorization: `Bearer ${CHIEF_TOKEN}`, method: 'PUT', path: '/chief/feeds/goblin-goods', ...over }, CHIEF)
  assert.equal(may(), true)
  assert.equal(may({ address: '127.0.0.3' }), false)
  assert.equal(may({ address: '127.0.0.1' }), false)
  assert.equal(may({ authorization: `Bearer ${TOKEN}` }), false)
  for (const [method, path] of [['GET', '/chief/feeds'], ['GET', '/chief/feeds/goblin-goods'], ['DELETE', '/chief/feeds/goblin-goods'],
    ['PUT', '/chief/feeds'], ['PUT', '/chief/feeds/a/b'], ['POST', '/chief/feeds/goblin-goods']]) {
    assert.equal(may({ method, path }), false, `${method} ${path}`)
  }
})

// ---- over the wire ----

async function setup({ chief = CHIEF, dir = tmp(), feeds } = {}) {
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  if (!registry.get('demo')) registry.add({ name: 'demo', dir })
  const kept = feeds === undefined ? (chief ? new ChiefFeeds({ file: join(dir, 'chief-feeds.json') }) : null) : feeds
  const hub = createHub({ store, registry, chief: chief?.session ?? null, feeds: kept })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, chief, hosts: ['127.0.0.1'], port: 0 }))
  return { hub, srv, dir, port: srv.port, base: `127.0.0.1:${srv.port}` }
}

function request(port, { method = 'PUT', path = '/chief/feeds/goblin-goods', body = null, raw = null, token = CHIEF_TOKEN, from = '127.0.0.2' } = {}) {
  return new Promise((resolve, reject) => {
    const data = raw ?? (body == null ? '' : JSON.stringify(body))
    const req = http.request({ host: '127.0.0.1', port, method, path, localAddress: from,
      headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, res => {
      let out = ''
      res.on('data', c => { out += c })
      res.on('end', () => { let j = null; try { j = JSON.parse(out) } catch {} resolve({ status: res.statusCode, body: j }) })
    })
    req.on('error', reject)
    req.end(data)
  })
}
const owner = (port, method, path = '/chief/feeds') => request(port, { method, path, token: TOKEN, from: '127.0.0.1' })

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

test('the chief PUTs a feed; the owner lists and reads it; phones get it as a frame', async () => {
  const { port, base } = await setup()
  const p = await phoneSocket(base)
  assert.deepEqual(p.frames.find(f => f.type === 'chiefFeeds')?.feeds, [], 'none yet, said after hello')
  const r = await request(port, { body: { ...SAMPLE, title: 'Goblin Goods' } })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.ok, true)
  const f = await until(() => p.frames.find(f => f.type === 'chiefFeed'), 'the feed frame')
  assert.equal(f.feed.name, 'goblin-goods')
  assert.equal(f.feed.title, 'Goblin Goods')
  assert.deepEqual(f.feed.data.bet, SAMPLE.bet)
  const list = await owner(port, 'GET')
  assert.equal(list.status, 200)
  assert.deepEqual(list.body.feeds.map(x => [x.name, x.title, x.updatedAt]), [['goblin-goods', 'Goblin Goods', Date.parse(SAMPLE.updatedAt)]])
  const one = await owner(port, 'GET', '/chief/feeds/goblin-goods')
  assert.equal(one.status, 200)
  assert.deepEqual(one.body.feed.data.week, SAMPLE.week)
  assert.equal((await owner(port, 'GET', '/chief/feeds/nope')).status, 404)
  // a new phone gets the whole list after hello
  const p2 = await phoneSocket(base)
  assert.deepEqual(p2.frames.find(f => f.type === 'chiefFeeds').feeds.map(x => x.name), ['goblin-goods'])
  p.close(); p2.close()
})

test('only the chief writes: the owner\'s token 403; no token, another token, his token from elsewhere or this machine 401', async () => {
  const { port, base } = await setup()
  const p = await phoneSocket(base)
  assert.equal((await request(port, { body: SAMPLE, token: TOKEN, from: '127.0.0.1' })).status, 403)
  assert.equal((await request(port, { body: SAMPLE, token: null })).status, 401)
  assert.equal((await request(port, { body: SAMPLE, token: OTHER_TOKEN })).status, 401)
  assert.equal((await request(port, { body: SAMPLE, from: '127.0.0.3' })).status, 401)
  assert.equal((await request(port, { body: SAMPLE, from: '127.0.0.1' })).status, 401)
  // his token reads nothing and deletes nothing
  for (const [method, path] of [['GET', '/chief/feeds'], ['GET', '/chief/feeds/goblin-goods'], ['DELETE', '/chief/feeds/goblin-goods']]) {
    assert.equal((await request(port, { method, path })).status, 401, `${method} ${path}`)
  }
  // nobody else reads
  assert.equal((await request(port, { method: 'GET', path: '/chief/feeds', token: null, from: '127.0.0.1' })).status, 401)
  assert.equal((await request(port, { method: 'GET', path: '/chief/feeds', token: OTHER_TOKEN, from: '127.0.0.1' })).status, 401)
  await sync(p)
  assert.ok(!p.frames.some(f => f.type === 'chiefFeed'), 'nothing was written')
  assert.deepEqual((await owner(port, 'GET')).body.feeds, [])
  p.close()
})

test('the owner deletes a feed; phones are told it is gone', async () => {
  const { port, base } = await setup()
  const p = await phoneSocket(base)
  assert.equal((await request(port, { body: SAMPLE })).status, 200)
  assert.equal((await owner(port, 'DELETE', '/chief/feeds/goblin-goods')).status, 200)
  await until(() => p.frames.some(f => f.type === 'chiefFeed' && f.removed && f.name === 'goblin-goods'), 'the removal frame')
  assert.equal((await owner(port, 'DELETE', '/chief/feeds/goblin-goods')).status, 404)
  assert.deepEqual((await owner(port, 'GET')).body.feeds, [])
  p.close()
})

test('names, size and shape: 400 for a bad name or body, 413 over 32 KB, 409 for a ninth feed', async () => {
  const { port } = await setup()
  for (const path of ['/chief/feeds/Goblin', '/chief/feeds/-a', '/chief/feeds/a_b', `/chief/feeds/${'x'.repeat(41)}`, '/chief/feeds/a%20b']) {
    assert.equal((await request(port, { path, body: SAMPLE })).status, 400, path)
  }
  // a dot-dot segment is the URL's own: never a feed (refused, whichever way)
  assert.ok([400, 401, 404].includes((await request(port, { path: '/chief/feeds/%2e%2e', body: SAMPLE })).status))
  assert.equal((await request(port, { raw: '{not json' })).status, 400)
  assert.equal((await request(port, { raw: '[1,2]' })).status, 400)
  assert.equal((await request(port, { raw: '{"n": 1e999}' })).status, 400)
  assert.equal((await request(port, { raw: JSON.stringify({ big: 'x'.repeat(FEED_MAX_BYTES) }) })).status, 413)
  // a string too long or a list too long is trimmed, and said
  const r = await request(port, { body: { products: Array.from({ length: 70 }, () => ({ views: 1 })) } })
  assert.equal(r.status, 200)
  assert.deepEqual(r.body.trimmed, ['products'])
  for (let i = 1; i < FEEDS_MAX; i++) assert.equal((await request(port, { path: `/chief/feeds/f${i}`, body: {} })).status, 200)
  assert.equal((await request(port, { path: '/chief/feeds/ninth', body: {} })).status, 409)
  assert.equal((await request(port, { path: '/chief/feeds/f1', body: { week: { views: 1 } } })).status, 200, 'one kept may change')
})

test('kept across a hub restart', async () => {
  const dir = tmp()
  const a = await setup({ dir })
  assert.equal((await request(a.port, { body: SAMPLE })).status, 200)
  await a.srv.close()
  const b = await setup({ dir })
  const one = await owner(b.port, 'GET', '/chief/feeds/goblin-goods')
  assert.equal(one.status, 200)
  assert.deepEqual(one.body.feed.data.products, SAMPLE.products)
  assert.equal(statSync(join(dir, 'chief-feeds.json')).mode & 0o777, 0o600)
  assert.ok(!readFileSync(join(dir, 'chief-feeds.json'), 'utf8').includes(CHIEF_TOKEN))
})

test('with no chief set, there are no feeds: his token opens nothing, the owner gets an empty list', async () => {
  const { port, base } = await setup({ chief: null })
  assert.equal((await request(port, { body: SAMPLE })).status, 401)
  assert.deepEqual((await owner(port, 'GET')).body.feeds, [])
  const p = await phoneSocket(base)
  assert.deepEqual(p.frames.find(f => f.type === 'chiefFeeds')?.feeds, [])
  p.close()
})
