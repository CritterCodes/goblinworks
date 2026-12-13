// R8 (S1c2, DECISIONS 49): OAuth sign-in at the MCP, as the Claude app's custom connectors use it — the metadata
// documents, dynamic client registration, the sign-in page (a one-time code a person made at the hub) and the token
// endpoint with PKCE, against the hub's real API in this process. Refused: a wrong verifier, a reused or expired code, a
// foreign redirect, a withdrawn token.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequestsApi } from '../../devteam/src/api.mjs'
import { TokenBook, hubSecret, GRANT_MS } from '../../devteam/src/tokens.mjs'
import { RequestStore } from '../../devteam/src/store.mjs'
import { openStorage } from '../../devteam/src/storage/index.mjs'
import { createMcpHandler } from '../src/server.mjs'

const TOP = mkdtempSync(join(tmpdir(), 'gw-mcp-oauth-'))
const OWNER = 'o'.repeat(20) + 'wner-token-for-mcp-oauth-tests-01'
const PUBLIC = 'https://mcp.example.org'
const REDIRECT = 'https://claude.example/api/mcp/auth_callback'
const VERIFIER = 'v'.repeat(30) + '-pkce-verifier-for-the-tests-0123'
const CHALLENGE = createHash('sha256').update(VERIFIER).digest('base64url')

let mcp, bare, book, closeAll
const clock = { add: 0, hub: 0 }   // added to the MCP's time (its sign-in cache) and to the hub's (codes' lifetimes)
before(async () => {
  const storage = await openStorage({ kind: 'memory' })
  book = new TokenBook({ storage, now: () => new Date(Date.now() + clock.hub) })
  const stores = new Map()
  const api = createRequestsApi({
    book, secret: hubSecret(join(TOP, 'secret')), owner: { token: OWNER, name: 'The owner' },
    listProjects: () => [{ name: 'demo', dir: null }],
    storeFor: (p) => { if (p !== 'demo') return null; if (!stores.has(p)) stores.set(p, new RequestStore({ storage, project: p })); return stores.get(p) },
  })
  const hs = createServer(async (req, res) => { if (!(await api(req, res, new URL(req.url, 'http://x')))) { res.writeHead(404); res.end() } })
  await new Promise((r) => hs.listen(0, '127.0.0.1', r))
  const hub = `http://127.0.0.1:${hs.address().port}`
  const serve = async (opts) => {
    const handle = createMcpHandler({ hubUrl: hub, now: () => Date.now() + clock.add, ...opts })
    const s = createServer((req, res) => { handle(req, res) })
    await new Promise((r) => s.listen(0, '127.0.0.1', r))
    return [s, `http://127.0.0.1:${s.address().port}`]
  }
  const [ms, a] = await serve({ publicUrl: PUBLIC })
  const [bs, b] = await serve({})   // no public address: no OAuth
  mcp = a; bare = b
  closeAll = () => { for (const s of [hs, ms, bs]) { s.close(); s.closeAllConnections() } storage.close() }
})
after(() => { closeAll?.(); rmSync(TOP, { recursive: true, force: true }) })

const get = (path, base = mcp) => fetch(`${base}${path}`, { redirect: 'manual' })
const postJson = (path, body, base = mcp) => fetch(`${base}${path}`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify(body) })
const postForm = (path, fields, headers = {}) => fetch(`${mcp}${path}`, { method: 'POST', redirect: 'manual', headers: { 'content-type': 'application/x-www-form-urlencoded', ...headers }, body: new URLSearchParams(fields).toString() })
const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '0' } } }
const callMcp = (token) => fetch(`${mcp}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) }, body: JSON.stringify(INIT) })

async function register(o = {}) {
  const r = await postJson('/register', { client_name: 'Claude', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], ...o })
  assert.equal(r.status, 201, await r.clone().text())
  return r.json()
}
const authQuery = (client, o = {}) => `/authorize?${new URLSearchParams({ response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: CHALLENGE, code_challenge_method: 'S256', state: 'st4te', resource: `${PUBLIC}/mcp`, ...o })}`
const formOf = (client, code, o = {}) => ({ client_id: client.client_id, redirect_uri: REDIRECT, response_type: 'code', code_challenge: CHALLENGE, code_challenge_method: 'S256', state: 'st4te', resource: `${PUBLIC}/mcp`, code, ...o })
const tokenCall = (fields) => postForm('/token', fields)

/** A sign-in through the page: the authorization code the app is sent back with. */
async function signInPage(client, name, o = {}) {
  const { code } = await book.issue({ name, role: o.filer ? 'filer' : 'app', app: 'Claude' })
  const r = await postForm('/authorize', formOf(client, code))
  assert.equal(r.status, 302, await r.clone().text())
  const back = new URL(r.headers.get('location'))
  assert.equal(back.origin + back.pathname, REDIRECT)
  assert.equal(back.searchParams.get('state'), 'st4te')
  assert.equal(back.searchParams.get('iss'), PUBLIC)
  assert.match(back.searchParams.get('code') ?? '', /^gwg_/)
  return back.searchParams.get('code')
}
const exchange = (client, code, o = {}) => tokenCall({ grant_type: 'authorization_code', code, code_verifier: VERIFIER, client_id: client.client_id, redirect_uri: REDIRECT, ...o })

test('a 401 says where to sign in; the metadata documents name this server, built from its public address', async () => {
  const r = await callMcp(null)
  assert.equal(r.status, 401)
  assert.match(r.headers.get('www-authenticate'), new RegExp(`resource_metadata="${PUBLIC}/.well-known/oauth-protected-resource/mcp"`))
  for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp']) {
    const pr = await (await get(p)).json()
    assert.equal(pr.resource, `${PUBLIC}/mcp`); assert.deepEqual(pr.authorization_servers, [PUBLIC])
  }
  const as = await (await get('/.well-known/oauth-authorization-server')).json()
  assert.equal(as.issuer, PUBLIC)
  assert.equal(as.authorization_endpoint, `${PUBLIC}/authorize`); assert.equal(as.token_endpoint, `${PUBLIC}/token`); assert.equal(as.registration_endpoint, `${PUBLIC}/register`)
  assert.deepEqual(as.code_challenge_methods_supported, ['S256'])
  assert.deepEqual(as.response_types_supported, ['code'])
  assert.ok(as.grant_types_supported.includes('refresh_token'))
  // without a public address there is no OAuth: the bearer path only
  const b = await fetch(`${bare}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })
  assert.equal(b.status, 401); assert.doesNotMatch(b.headers.get('www-authenticate'), /resource_metadata/)
  assert.equal((await get('/.well-known/oauth-authorization-server', bare)).status, 404)
  assert.equal((await postJson('/register', { redirect_uris: [REDIRECT] }, bare)).status, 404)
})

test('registration: https or loopback redirects only; the client id is this server\'s own, not made up', async () => {
  const c = await register()
  assert.ok(c.client_id); assert.deepEqual(c.redirect_uris, [REDIRECT]); assert.equal(c.token_endpoint_auth_method, 'none')
  for (const bad of [['http://evil.example/cb'], ['javascript:alert(1)'], ['https://a.example/cb#frag'], [], 'x']) {
    assert.equal((await postJson('/register', { client_name: 'x', redirect_uris: bad })).status, 400, JSON.stringify(bad))
  }
  assert.equal((await postJson('/register', { redirect_uris: ['http://127.0.0.1:33418/cb'] })).status, 201, 'a loopback address (an app on this machine)')
  // a client id altered or made up is refused at the sign-in page, and never sent anywhere
  const forged = { client_id: c.client_id.slice(0, -2) + (c.client_id.endsWith('AA') ? 'BB' : 'AA') }
  const r = await get(authQuery(forged))
  assert.equal(r.status, 400); assert.equal(r.headers.get('location'), null)
})

test('the sign-in page: it names the app and what it may do, asks for the one-time code, and cannot be framed', async () => {
  const c = await register({ client_name: 'Claude <b>app</b>' })
  const r = await get(authQuery(c))
  assert.equal(r.status, 200)
  assert.match(r.headers.get('content-type'), /text\/html/)
  assert.match(r.headers.get('x-frame-options'), /DENY/i)
  assert.match(r.headers.get('content-security-policy'), /frame-ancestors 'none'/)
  const html = await r.text()
  assert.match(html, /Claude &lt;b&gt;app&lt;\/b&gt;/, 'the app\'s name, escaped')
  assert.match(html, /hub\.mjs token issue/)
  assert.match(html, /never .*ship it/i)
  assert.match(html, /<form[^>]+method="post"/i)
  // R8 review 1: the app's name is its own to choose; where the sign-in sends access is the redirect's host, said plainly
  assert.match(html, /Signing in sends access to <strong[^>]*>claude\.example<\/strong>/)
  assert.match(html, /name the app chose/i)
})

test('R8 review 1: a code made for one host is refused on the page for an app sending access elsewhere', async () => {
  const evil = await register({ client_name: 'Claude', redirect_uris: ['https://evil.example/cb'] })
  const { code } = await book.issue({ name: 'bound to claude', role: 'app', app: 'Claude', host: 'claude.example' })
  const r = await postForm('/authorize', { ...formOf(evil, code), redirect_uri: 'https://evil.example/cb' })
  assert.equal(r.status, 400); assert.equal(r.headers.get('location'), null)
  assert.match(await r.text(), /claude\.example/)
  const page = await (await get(`${authQuery(evil, { redirect_uri: 'https://evil.example/cb' })}`)).text()
  assert.match(page, /Signing in sends access to <strong[^>]*>evil\.example<\/strong>/)
  // the right app still signs in with it
  const c = await register()
  assert.equal((await postForm('/authorize', formOf(c, code))).status, 302)
})

test('refused: a foreign redirect — never sent there; no PKCE or a plain one — said to the app', async () => {
  const c = await register()
  const foreign = await get(authQuery(c, { redirect_uri: 'https://evil.example/cb' }))
  assert.equal(foreign.status, 400); assert.equal(foreign.headers.get('location'), null)
  const { code } = await book.issue({ name: 'foreign', role: 'app', app: 'Claude' })
  const post = await postForm('/authorize', formOf(c, code, { redirect_uri: 'https://evil.example/cb' }))
  assert.equal(post.status, 400); assert.equal(post.headers.get('location'), null)
  // the code was not used up by a refusal before it was checked: it still signs in
  assert.equal((await postForm('/authorize', formOf(c, code))).status, 302)
  // R8 review 1 (RFC 9700 §4.11.2): anyone may register a redirect, so a bad ask is said on a page, never by a
  // redirect — the server is no open redirector
  for (const o of [{ code_challenge_method: 'plain' }, { code_challenge: '' }, { response_type: 'token' }, { resource: 'https://other.example/' }]) {
    for (const r of [await get(authQuery(c, o)), await postForm('/authorize', formOf(c, 'gwc_000000000000_' + 'a'.repeat(32), o))]) {
      assert.equal(r.status, 400, JSON.stringify(o))
      assert.equal(r.headers.get('location'), null)
      assert.match(await r.text(), /PKCE|response_type|signs in for/)
    }
  }
  // a form posted from another site, or from an opaque origin (a sandboxed frame, a data: page)
  const { code: code2 } = await book.issue({ name: 'cross', role: 'app', app: 'Claude' })
  assert.equal((await postForm('/authorize', formOf(c, code2), { origin: 'https://evil.example' })).status, 403)
  assert.equal((await postForm('/authorize', formOf(c, code2), { origin: 'null' })).status, 403)
  assert.equal((await postForm('/authorize', formOf(c, code2), { origin: PUBLIC })).status, 302, 'its own page')
})

test('a wrong sign-in code is said on the page, never sent to the app; the whole flow signs in to the MCP', async () => {
  const c = await register()
  const wrong = await postForm('/authorize', formOf(c, 'gwc_000000000000_' + 'a'.repeat(32)))
  assert.equal(wrong.status, 400); assert.equal(wrong.headers.get('location'), null)
  assert.match(await wrong.text(), /not a sign-in code|used|expired/i)
  const code = await signInPage(c, 'owner on Claude')
  const t = await exchange(c, code)
  assert.equal(t.status, 200)
  assert.equal(t.headers.get('cache-control'), 'no-store')
  const tk = await t.json()
  assert.equal(tk.token_type, 'Bearer'); assert.ok(tk.expires_in > 0)
  assert.equal((await callMcp(tk.access_token)).status, 200)
  // a refresh: a new pair; the old refresh token, within the hub's grace window, taken twice more (R8 review 3: a
  // refresh racing another, or retried, keeps the app signed in), then refused
  const r = await tokenCall({ grant_type: 'refresh_token', refresh_token: tk.refresh_token, client_id: c.client_id })
  assert.equal(r.status, 200)
  const r2 = await r.json()
  assert.equal((await callMcp(r2.access_token)).status, 200)
  for (const want of [200, 200, 400]) assert.equal((await tokenCall({ grant_type: 'refresh_token', refresh_token: tk.refresh_token, client_id: c.client_id })).status, want)
  assert.equal((await callMcp(r2.access_token)).status, 200, 'still signed in')
})

test('refused at the token endpoint: a wrong verifier, a reused code, an expired code, another app\'s code', async () => {
  const c = await register(), other = await register({ client_name: 'Other' })
  const bad = await exchange(c, await signInPage(c, 'wrong verifier'), { code_verifier: 'x'.repeat(43) })
  assert.equal(bad.status, 400); assert.equal((await bad.json()).error, 'invalid_grant')
  const code = await signInPage(c, 'reused')
  assert.equal((await exchange(c, code)).status, 200)
  const again = await exchange(c, code)
  assert.equal(again.status, 400); assert.equal((await again.json()).error, 'invalid_grant')
  const slow = await signInPage(c, 'slow')
  clock.hub += GRANT_MS + 1_000
  try { assert.equal((await exchange(c, slow)).status, 400) } finally { clock.hub -= GRANT_MS + 1_000 }
  const theirs = await exchange(other, await signInPage(c, 'stolen'))
  assert.equal(theirs.status, 400)
  const pw = await tokenCall({ grant_type: 'password', username: 'a', password: 'b', client_id: c.client_id })
  assert.equal(pw.status, 400); assert.equal((await pw.json()).error, 'unsupported_grant_type')
  assert.equal((await tokenCall({ grant_type: 'authorization_code', code: 'x' })).status, 401, 'no app named: invalid_client')
})

test('a confidential client: its secret is checked at the token endpoint', async () => {
  const c = await register({ token_endpoint_auth_method: 'client_secret_post' })
  assert.ok(c.client_secret)
  const code = await signInPage(c, 'with secret')
  assert.equal((await exchange(c, code, { client_secret: 'not-it' })).status, 401)
  const code2 = await signInPage(c, 'with secret 2')
  assert.equal((await exchange(c, code2, { client_secret: c.client_secret })).status, 200)
})

test('a withdrawn app token is refused within seconds: the access token at the MCP, the refresh token at once', async () => {
  const c = await register()
  const tk = await (await exchange(c, await signInPage(c, 'to withdraw'))).json()
  assert.equal((await callMcp(tk.access_token)).status, 200)
  await book.revoke('to withdraw')
  clock.add += 6_000   // past the few seconds a good sign-in is kept
  const r = await callMcp(tk.access_token)
  assert.equal(r.status, 401); assert.match(r.headers.get('www-authenticate'), /invalid_token/)
  assert.equal((await tokenCall({ grant_type: 'refresh_token', refresh_token: tk.refresh_token, client_id: c.client_id })).status, 400)
})

test('R8 review 1: revocation (RFC 7009): the app gives back its token, its sign-in is withdrawn; the metadata names it', async () => {
  const as = await (await get('/.well-known/oauth-authorization-server')).json()
  assert.equal(as.revocation_endpoint, `${PUBLIC}/revoke`)
  assert.deepEqual(as.revocation_endpoint_auth_methods_supported, as.token_endpoint_auth_methods_supported)
  const c = await register()
  const tk = await (await exchange(c, await signInPage(c, 'to give back'))).json()
  assert.equal((await callMcp(tk.access_token)).status, 200)
  const r = await postForm('/revoke', { token: tk.refresh_token, token_type_hint: 'refresh_token', client_id: c.client_id })
  assert.equal(r.status, 200)
  assert.equal((await callMcp(tk.access_token)).status, 401, 'at once: not kept as signed in for the few seconds')
  assert.equal((await tokenCall({ grant_type: 'refresh_token', refresh_token: tk.refresh_token, client_id: c.client_id })).status, 400)
  assert.equal((await postForm('/revoke', { token: 'nonsense', client_id: c.client_id })).status, 200, 'a token it does not know: 200, as RFC 7009 says')
  assert.equal((await postForm('/revoke', { token: tk.refresh_token })).status, 401, 'no app named: invalid_client')
  const conf = await register({ token_endpoint_auth_method: 'client_secret_post' })
  assert.equal((await postForm('/revoke', { token: 'x', client_id: conf.client_id, client_secret: 'wrong' })).status, 401)
})

// R8 review 2 (2026-12-13): /revoke with junk must not empty the whole signed-in cache (anyone could make every sign-in
// be checked with the hub again on each call); only a revocation the hub made drops what it ended
test('R8 review 2: a revocation of junk leaves the signed-in cache alone; a real one drops only that sign-in', async () => {
  const c = await register()
  const a = await (await exchange(c, await signInPage(c, 'cache kept'))).json()
  const b = await (await exchange(c, await signInPage(c, 'cache other'))).json()
  assert.equal((await callMcp(a.access_token)).status, 200)
  assert.equal((await callMcp(b.access_token)).status, 200)
  // withdrawn at the hub behind the MCP's back: within the few seconds the MCP still has both as signed in
  await book.revoke('cache kept')
  for (const junk of ['nonsense', 'gwr_000000000000_' + 'a'.repeat(43), 'gwa_000000000000_' + 'a'.repeat(43)]) assert.equal((await postForm('/revoke', { token: junk, client_id: c.client_id })).status, 200, junk)
  assert.equal((await callMcp(a.access_token)).status, 200, 'the cache was not emptied by junk')
  // b gives its refresh token back: b ends at once, a (withdrawn elsewhere) still kept for its few seconds
  assert.equal((await postForm('/revoke', { token: b.refresh_token, client_id: c.client_id })).status, 200)
  assert.equal((await callMcp(b.access_token)).status, 401, 'the one given back ends at once')
  assert.equal((await callMcp(a.access_token)).status, 200, 'only that sign-in was dropped')
})
