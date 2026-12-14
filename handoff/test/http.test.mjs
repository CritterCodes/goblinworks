// The plain JSON HTTP API: auth, the routes, the body cap, health, no CORS, rate limits and lockout, no tokens logged.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { request } from 'node:http'
import { createHandoff } from '../src/server.mjs'
import { tmp, writeConfig, TOKENS } from './helpers.mjs'

async function start(opts = {}) {
  const dir = tmp()
  const lines = []
  const h = createHandoff({ configFile: writeConfig(dir), dataFile: join(dir, 'board.json'), log: (l) => lines.push(l), ...opts })
  await new Promise((r) => h.server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${h.server.address().port}`
  const call = async (method, path, { token, body, headers = {} } = {}) => {
    const r = await fetch(url + path, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(body !== undefined ? { 'content-type': 'application/json' } : {}), ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
    const text = await r.text()
    let json = null; try { json = JSON.parse(text) } catch { /* not json */ }
    return { status: r.status, json, headers: r.headers, text }
  }
  return { h, url, call, lines, close: () => new Promise((r) => { h.server.closeAllConnections?.(); h.server.close(r) }) }
}

test('/health answers without a token and says nothing more', async () => {
  const s = await start()
  const r = await s.call('GET', '/health')
  assert.equal(r.status, 200); assert.deepEqual(r.json, { ok: true })
  await s.close()
})

test('no token, a bad token, a malformed header: 401, and nothing is told', async () => {
  const s = await start()
  for (const token of [undefined, 'nope']) {
    const r = await s.call('GET', '/api/items', { token })
    assert.equal(r.status, 401); assert.equal(r.headers.get('www-authenticate'), 'Bearer')
  }
  assert.equal((await s.call('GET', '/api/items', { headers: { authorization: 'Basic abc' } })).status, 401)
  await s.close()
})

test('the whole API, as two parties would use it', async () => {
  const s = await start()
  const b = TOKENS.bolin, m = TOKENS.muse
  assert.deepEqual((await s.call('GET', '/api/me', { token: b })).json.name, 'bolin')
  let r = await s.call('PUT', '/api/items/pack-1', { token: b, body: { state: 'spec_ready', fields: { title: 'Tiles' }, note: 'in' } })
  assert.equal(r.status, 200); assert.equal(r.json.item.state, 'spec_ready')
  r = await s.call('PUT', '/api/items/pack-1', { token: b, body: { state: 'project_created', fields: {} } })
  assert.equal(r.status, 403)
  r = await s.call('PUT', '/api/items/pack-1', { token: m, body: { state: 'project_created', fields: { url: 'https://x.itch.io/t' } } })
  assert.equal(r.status, 200)
  assert.equal((await s.call('GET', '/api/items?state=project_created', { token: b })).json.items.length, 1)
  assert.equal((await s.call('GET', '/api/items/pack-1', { token: b })).json.item.fields.project_created.url, 'https://x.itch.io/t')
  assert.equal((await s.call('GET', '/api/items/none', { token: b })).status, 404)
  r = await s.call('POST', '/api/messages', { token: m, body: { to: 'bolin', text: 'project made', item: 'pack-1' } })
  assert.equal(r.status, 200)
  const unread = (await s.call('GET', '/api/messages/unread', { token: b })).json.messages
  assert.equal(unread.length, 1); assert.equal(unread[0].from, 'muse')
  assert.deepEqual((await s.call('POST', '/api/messages/read', { token: b, body: { ids: [unread[0].id] } })).json, { marked: 1 })
  assert.equal((await s.call('GET', '/api/messages/unread', { token: b })).json.messages.length, 0)
  r = await s.call('POST', '/api/decisions', { token: b, body: { item: 'pack-1', question: 'Free or $3?' } })
  const did = r.json.decision.id
  assert.equal((await s.call('GET', '/api/decisions', { token: m })).json.decisions.length, 1)
  assert.equal((await s.call('POST', `/api/decisions/${did}/settle`, { token: m, body: { answer: 'free' } })).status, 403)
  assert.equal((await s.call('POST', `/api/decisions/${did}/settle`, { token: TOKENS.owner, body: { answer: '$3' } })).json.decision.answer, '$3')
  const log = (await s.call('GET', '/api/log', { token: b })).json.log
  assert.deepEqual(log.map((e) => e.what), ['put', 'put', 'message', 'decision', 'settle', 'message'])
  assert.equal((await s.call('GET', `/api/log?since=${log[3].seq}`, { token: b })).json.log.length, 2)
  await s.close()
})

test('bodies: capped at 64 KB, JSON only, objects only', async () => {
  const s = await start()
  let r = await s.call('POST', '/api/messages', { token: TOKENS.bolin, body: JSON.stringify({ to: 'muse', text: 'x'.repeat(70_000) }) })
  assert.equal(r.status, 413)
  r = await s.call('POST', '/api/messages', { token: TOKENS.bolin, body: '{nope' })
  assert.equal(r.status, 400)
  r = await s.call('POST', '/api/messages', { token: TOKENS.bolin, body: 'to=muse', headers: { 'content-type': 'application/x-www-form-urlencoded' } })
  assert.equal(r.status, 415)
  await s.close()
})

test('no CORS: no allow-origin header, preflight refused; unknown routes 404; answers are JSON, never HTML', async () => {
  const s = await start()
  const r = await s.call('GET', '/api/items', { token: TOKENS.bolin, headers: { origin: 'https://evil.example' } })
  assert.equal(r.headers.get('access-control-allow-origin'), null)
  assert.match(r.headers.get('content-type'), /application\/json/)
  assert.equal(r.headers.get('x-content-type-options'), 'nosniff')
  assert.equal((await s.call('OPTIONS', '/api/items', { headers: { origin: 'https://evil.example', 'access-control-request-method': 'PUT' } })).status, 405)
  assert.equal((await s.call('GET', '/nothing', { token: TOKENS.bolin })).status, 404)
  await s.close()
})

test('lockout after bad tokens, per address; a rate limit per address', async () => {
  const s = await start({ guard: { maxFails: 3, rate: 1000, burst: 1000 } })
  for (let i = 0; i < 3; i++) assert.equal((await s.call('GET', '/api/items', { token: 'bad' + i })).status, 401)
  const r = await s.call('GET', '/api/items', { token: 'bad4' })
  assert.equal(r.status, 429); assert.ok(Number(r.headers.get('retry-after')) > 0)
  // review of #36: a valid token is never locked out (256-bit tokens cannot be guessed anyway)
  assert.equal((await s.call('GET', '/api/items', { token: TOKENS.bolin })).status, 200)
  await s.close()
  const s2 = await start({ guard: { rate: 0.001, burst: 2 } })
  assert.equal((await s2.call('GET', '/api/items', { token: TOKENS.bolin })).status, 200)
  assert.equal((await s2.call('GET', '/api/items', { token: TOKENS.bolin })).status, 200)
  assert.equal((await s2.call('GET', '/api/items', { token: TOKENS.bolin })).status, 429)
  await s2.close()
})

test('behind a proxy: the address is the one the proxy adds, only when asked to trust it', async () => {
  const s = await start({ trustProxy: true, guard: { maxFails: 2, rate: 1000, burst: 1000 } })
  const xff = (ip) => ({ 'x-forwarded-for': ip })
  await s.call('GET', '/api/items', { token: 'bad', headers: xff('203.0.113.9') })
  await s.call('GET', '/api/items', { token: 'bad', headers: xff('203.0.113.9') })
  assert.equal((await s.call('GET', '/api/items', { token: 'bad', headers: xff('203.0.113.9') })).status, 429)
  assert.equal((await s.call('GET', '/api/items', { token: 'bad', headers: xff('198.51.100.7') })).status, 401)
  // a spoofed first entry does not help: the last one (the proxy's) counts
  assert.equal((await s.call('GET', '/api/items', { token: 'bad', headers: xff('198.51.100.1, 203.0.113.9') })).status, 429)
  await s.close()
})

test('the log never has a token in it', async () => {
  const s = await start()
  await s.call('GET', '/api/items?x=1', { token: TOKENS.bolin })
  await s.call('GET', '/api/items', { token: 'hb_secret-bad-token' })
  await s.call('GET', `/api/items?token=${TOKENS.muse}`, { token: TOKENS.muse })
  const all = s.lines.join('\n')
  assert.ok(s.lines.length >= 3)
  for (const t of [...Object.values(TOKENS), 'hb_secret-bad-token']) assert.ok(!all.includes(t), 'a token was logged')
  assert.match(all, /GET \/api\/items 200 bolin/)
  await s.close()
})

test('a slow sender is cut off (headers and body timeouts are set)', async () => {
  const s = await start()
  assert.ok(s.h.server.headersTimeout > 0 && s.h.server.headersTimeout <= 30_000)
  assert.ok(s.h.server.requestTimeout > 0 && s.h.server.requestTimeout <= 60_000)
  await s.close()
  assert.ok(request)
})

test('review of #36: token-less and discovery requests never lock anyone out; a valid token gets through a lock; Origin refused', async () => {
  const s = await start({ trustProxy: true })
  try {
    const from = { 'x-forwarded-for': '9.9.9.9' }
    for (let i = 0; i < 12; i++) await s.call('GET', '/.well-known/oauth-protected-resource', { headers: from })
    for (let i = 0; i < 12; i++) await s.call('GET', '/api/me', { headers: from })
    assert.equal((await s.call('GET', '/api/me', { token: TOKENS.muse, headers: from })).status, 200)
    for (let i = 0; i < 12; i++) await s.call('GET', '/api/me', { token: 'hb_wrong-token-0123456789', headers: from })
    assert.equal((await s.call('GET', '/api/me', { token: 'hb_wrong-token-0123456789', headers: from })).status, 429)
    assert.equal((await s.call('GET', '/api/me', { token: TOKENS.muse, headers: from })).status, 200)
    assert.equal((await s.call('POST', '/mcp', { token: TOKENS.muse, headers: { origin: 'https://evil.example' }, body: {} })).status, 403)
  } finally { await s.close() }
})

test('request 30: a bad escape in an id is a 400, never a 500 with a stack in the log', async () => {
  const s = await start()
  try {
    assert.equal((await s.call('GET', '/api/items/%E0', { token: TOKENS.bolin })).status, 400)
    assert.equal((await s.call('PUT', '/api/items/%E0', { token: TOKENS.bolin, body: { state: 'spec_ready' } })).status, 400)
    assert.equal((await s.call('POST', '/api/decisions/%E0/settle', { token: TOKENS.owner, body: { answer: 'x' } })).status, 400)
    assert.ok(!s.lines.some((l) => l.startsWith('error:')), 'an error was logged')
  } finally { await s.close() }
})

test('request 30: behind a proxy, a loopback caller with no X-Forwarded-For is "local", apart from one forwarded as 127.0.0.1', async () => {
  const s = await start({ trustProxy: true, guard: { maxFails: 2, rate: 1000, burst: 1000 } })
  try {
    await s.call('GET', '/api/items', { token: 'bad' })
    await s.call('GET', '/api/items', { token: 'bad' })
    assert.equal((await s.call('GET', '/api/items', { token: 'bad' })).status, 429)
    // an outsider whose forwarded address ends in 127.0.0.1 is not in the local (socket proxy's) bucket
    assert.equal((await s.call('GET', '/api/items', { token: 'bad', headers: { 'x-forwarded-for': '127.0.0.1' } })).status, 401)
  } finally { await s.close() }
})
