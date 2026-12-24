// OAuth sign-in for ChatGPT's app (DECISIONS 97, 2026-12-14): the board as its own OAuth 2.1 authorization server,
// following the MCP authorization spec. Written before the code (the rule for anything touching sign-in or tokens).
//
// The whole flow: register → authorize with the owner token → code → token → MCP as quill (and a refused write) →
// refresh → the old refresh token reused (the grant is revoked) → revoke → 401. And the refusals: a bad PKCE
// verifier, a wrong redirect_uri, a reused code, an expired code, a wrong owner token, http redirect URIs.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync, writeFileSync } from 'node:fs'
import { createHash, randomBytes } from 'node:crypto'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createHandoff } from '../src/server.mjs'
import { tmp, writeConfig, quillConfigObject, TOKENS, QUILL_TOKEN } from './helpers.mjs'

const REDIRECT = 'https://chatgpt.com/connector_platform_oauth_redirect'
const b64url = (b) => Buffer.from(b).toString('base64url')
const pkce = () => { const verifier = b64url(randomBytes(32)); return { verifier, challenge: b64url(createHash('sha256').update(verifier).digest()) } }

async function start({ oauth = {}, guard, trustProxy = false, noQuillToken = false } = {}) {
  const dir = tmp()
  const lines = []
  let clock = Date.parse('2026-12-14T06:00:00Z')
  const o = quillConfigObject()
  o.oauth = { party: 'quill', issuer: 'http://127.0.0.1', redirectHosts: ['chatgpt.com'], ...oauth }
  if (noQuillToken) delete o.parties.quill.sha256   // the port is filled in once it is known
  const configFile = writeConfig(dir, o)
  const h = createHandoff({ configFile, dataFile: join(dir, 'board.json'), log: (l) => lines.push(l), now: () => clock, guard: { burst: 1000, ...guard }, trustProxy })
  await new Promise((r) => h.server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${h.server.address().port}`
  o.oauth.issuer = oauth.issuer ?? url
  writeConfig(dir, o)
  const call = async (method, path, { token, body, form, headers = {} } = {}) => {
    const hd = { ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers }
    let b
    if (form) { hd['content-type'] = 'application/x-www-form-urlencoded'; b = new URLSearchParams(form).toString() }
    else if (body !== undefined) { hd['content-type'] = 'application/json'; b = typeof body === 'string' ? body : JSON.stringify(body) }
    const r = await fetch(url + path, { method, headers: hd, body: b, redirect: 'manual' })
    const text = await r.text()
    let json = null; try { json = JSON.parse(text) } catch { /* html or empty */ }
    return { status: r.status, json, headers: r.headers, text }
  }
  return {
    h, url, dir, lines, call, tick: (ms) => { clock += ms }, now: () => clock,
    close: () => new Promise((r) => { h.server.closeAllConnections?.(); h.server.close(r) }),
  }
}

async function register(s, meta = {}) {
  return s.call('POST', '/oauth/register', { body: { client_name: 'ChatGPT', redirect_uris: [REDIRECT], token_endpoint_auth_method: 'none', grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], ...meta } })
}

const authorizeQuery = (client, p, extra = {}) => '/oauth/authorize?' + new URLSearchParams({
  response_type: 'code', client_id: client.client_id, redirect_uri: REDIRECT, code_challenge: p.challenge, code_challenge_method: 'S256', state: 'st-123', scope: 'board', ...extra,
}).toString()

const ridOf = (html) => /name="rid" value="([^"]+)"/.exec(html)?.[1]

/** Opens the authorize page and approves it with `ownerToken`; the redirect's URL. */
async function approve(s, client, p, { ownerToken = TOKENS.owner, extra } = {}) {
  const page = await s.call('GET', authorizeQuery(client, p, extra))
  assert.equal(page.status, 200, page.text)
  const rid = ridOf(page.text)
  assert.ok(rid, 'the form carries a request id')
  return s.call('POST', '/oauth/authorize', { form: { rid, owner_token: ownerToken, action: 'approve' } })
}

async function codeFor(s, client, p, opts) {
  const r = await approve(s, client, p, opts)
  assert.equal(r.status, 302, r.text)
  const loc = new URL(r.headers.get('location'))
  assert.equal(loc.origin + loc.pathname, REDIRECT)
  assert.equal(loc.searchParams.get('state'), 'st-123')
  return loc.searchParams.get('code')
}

const exchange = (s, client, code, verifier, extra = {}) => s.call('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, redirect_uri: REDIRECT, client_id: client.client_id, code_verifier: verifier, ...extra } })
const refresh = (s, client, rt) => s.call('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: rt, client_id: client.client_id } })

async function mcpClient(url, token) {
  const c = new Client({ name: 'chatgpt-test', version: '0' })
  await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
  return c
}
const parse = (r) => JSON.parse(r.content[0].text)

test('metadata: exactly the protected-resource and authorization-server documents; every other /.well-known is 404', async () => {
  const s = await start()
  try {
    const pr = await s.call('GET', '/.well-known/oauth-protected-resource')
    assert.equal(pr.status, 200)
    assert.equal(pr.json.resource, `${s.url}/mcp`)
    assert.deepEqual(pr.json.authorization_servers, [s.url])
    assert.deepEqual((await s.call('GET', '/.well-known/oauth-protected-resource/mcp')).json, pr.json)
    const as = await s.call('GET', '/.well-known/oauth-authorization-server')
    assert.equal(as.status, 200)
    assert.equal(as.json.issuer, s.url)
    assert.equal(as.json.authorization_endpoint, `${s.url}/oauth/authorize`)
    assert.equal(as.json.token_endpoint, `${s.url}/oauth/token`)
    assert.equal(as.json.registration_endpoint, `${s.url}/oauth/register`)
    assert.deepEqual(as.json.code_challenge_methods_supported, ['S256'])
    assert.deepEqual(as.json.grant_types_supported, ['authorization_code', 'refresh_token'])
    assert.deepEqual(as.json.response_types_supported, ['code'])
    assert.ok(as.json.token_endpoint_auth_methods_supported.includes('none'))
    for (const p of ['/.well-known/openid-configuration', '/.well-known/security.txt', '/.well-known/oauth-authorization-server/x', '/.well-known/'])
      assert.equal((await s.call('GET', p)).status, 404, p)
    // a 401 points at the metadata
    const r = await s.call('POST', '/mcp', { body: {} })
    assert.equal(r.status, 401)
    assert.equal(r.headers.get('www-authenticate'), `Bearer resource_metadata="${s.url}/.well-known/oauth-protected-resource"`)
  } finally { await s.close() }
})

test('without "oauth" in the config there is no OAuth at all: every /.well-known and /oauth path is 404, 401s say only Bearer', async () => {
  const dir = tmp()
  const h = createHandoff({ configFile: writeConfig(dir, quillConfigObject()), dataFile: join(dir, 'board.json'), log: () => {} })
  await new Promise((r) => h.server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${h.server.address().port}`
  try {
    for (const p of ['/.well-known/oauth-protected-resource', '/.well-known/oauth-authorization-server', '/oauth/authorize'])
      assert.equal((await fetch(url + p)).status, 404, p)
    assert.equal((await fetch(url + '/oauth/register', { method: 'POST', headers: { 'content-type': 'application/json' }, body: '{}' })).status, 404)
    assert.equal((await fetch(url + '/mcp', { method: 'POST' })).headers.get('www-authenticate'), 'Bearer')
  } finally { h.server.closeAllConnections?.(); await new Promise((r) => h.server.close(r)) }
})

test('the whole flow: register, approve with the owner token, code, token, MCP as quill, refresh, reuse revokes, revoke, 401', async () => {
  const s = await start()
  try {
    const reg = await register(s)
    assert.equal(reg.status, 201, reg.text)
    const client = reg.json
    assert.ok(client.client_id)
    assert.deepEqual(client.redirect_uris, [REDIRECT])

    // the page names the client and the party, and is locked down
    const p = pkce()
    const page = await s.call('GET', authorizeQuery(client, p))
    assert.equal(page.status, 200)
    assert.match(page.headers.get('content-type'), /^text\/html/)
    assert.match(page.text, /ChatGPT/)
    assert.match(page.text, /quill/)
    assert.doesNotMatch(page.text, /<script/i)
    const csp = page.headers.get('content-security-policy')
    assert.match(csp, /default-src 'none'/)
    assert.match(csp, /frame-ancestors 'none'/)
    assert.match(csp, /form-action 'self' https:\/\/chatgpt\.com/)
    assert.equal(page.headers.get('x-frame-options'), 'DENY')

    const rid = ridOf(page.text)
    const ok = await s.call('POST', '/oauth/authorize', { form: { rid, owner_token: TOKENS.owner, action: 'approve' } })
    assert.equal(ok.status, 302)
    const loc = new URL(ok.headers.get('location'))
    assert.equal(loc.searchParams.get('iss'), s.url)
    const code = loc.searchParams.get('code')
    // the request id was one-time
    assert.equal((await s.call('POST', '/oauth/authorize', { form: { rid, owner_token: TOKENS.owner, action: 'approve' } })).status, 400)

    const tok = await exchange(s, client, code, p.verifier, { resource: `${s.url}/mcp` })
    assert.equal(tok.status, 200, tok.text)
    assert.equal(tok.json.token_type, 'Bearer')
    assert.equal(tok.json.expires_in, 3600)
    assert.ok(tok.json.access_token && tok.json.refresh_token)
    assert.equal(tok.headers.get('cache-control'), 'no-store')

    // an MCP call as quill, and a write quill may not make
    const c = await mcpClient(s.url, tok.json.access_token)
    assert.equal(parse(await c.callTool({ name: 'whoami', arguments: {} })).name, 'quill')
    const put = await c.callTool({ name: 'board_put', arguments: { id: 'pack-1', state: 'spec_ready', fields: {} } })
    assert.equal(put.isError, true)
    assert.equal(parse(await c.callTool({ name: 'review_submit', arguments: { title: 'From ChatGPT', findings: 'ok' } })).review.by, 'quill')
    const revokeTry = await c.callTool({ name: 'oauth_revoke', arguments: {} })
    assert.equal(revokeTry.isError, true)
    await c.close()
    // an OAuth token is only for the MCP
    assert.equal((await s.call('GET', '/api/me', { token: tok.json.access_token })).status, 401)

    // the owner sees the grant
    const grants = await s.call('GET', '/api/oauth/grants', { token: TOKENS.owner })
    assert.equal(grants.status, 200)
    assert.equal(grants.json.grants.length, 1)
    assert.equal(grants.json.grants[0].client, 'ChatGPT')
    assert.equal(grants.json.grants[0].party, 'quill')
    assert.ok(grants.json.grants[0].created && grants.json.grants[0].last_used)
    assert.equal((await s.call('GET', '/api/oauth/grants', { token: TOKENS.bolin })).status, 403)
    assert.equal((await s.call('GET', '/api/oauth/grants', { token: QUILL_TOKEN })).status, 403)

    // refresh rotates
    const r1 = await refresh(s, client, tok.json.refresh_token)
    assert.equal(r1.status, 200, r1.text)
    assert.notEqual(r1.json.refresh_token, tok.json.refresh_token)
    const c2 = await mcpClient(s.url, r1.json.access_token)
    assert.equal(parse(await c2.callTool({ name: 'whoami', arguments: {} })).name, 'quill')
    await c2.close()

    // the old refresh token again: refused, and the whole grant is revoked
    const reuse = await refresh(s, client, tok.json.refresh_token)
    assert.equal(reuse.status, 400); assert.equal(reuse.json.error, 'invalid_grant')
    assert.equal((await refresh(s, client, r1.json.refresh_token)).status, 400)
    assert.equal((await s.call('POST', '/mcp', { token: r1.json.access_token, body: {} })).status, 401)

    // a new grant, then the owner revokes everything (the JSON route), then MCP is 401
    const p2 = pkce()
    const t2 = await exchange(s, client, await codeFor(s, client, p2), p2.verifier)
    assert.equal(t2.status, 200)
    assert.equal((await s.call('POST', '/api/oauth/revoke', { token: TOKENS.bolin, body: {} })).status, 403)
    const rv = await s.call('POST', '/api/oauth/revoke', { token: TOKENS.owner, body: {} })
    assert.equal(rv.status, 200); assert.equal(rv.json.revoked, 1)
    const after = await s.call('POST', '/mcp', { token: t2.json.access_token, body: {} })
    assert.equal(after.status, 401)
    assert.match(after.headers.get('www-authenticate'), /resource_metadata=/)
    assert.equal((await refresh(s, client, t2.json.refresh_token)).status, 400)
    assert.equal((await s.call('GET', '/api/oauth/grants', { token: TOKENS.owner })).json.grants.length, 0)

    // the existing bearer parties are untouched
    for (const t of [TOKENS.bolin, TOKENS.muse, TOKENS.owner, QUILL_TOKEN]) assert.equal((await s.call('GET', '/api/me', { token: t })).status, 200)

    // nothing secret is stored or logged: only hashes
    const stored = readFileSync(join(s.dir, 'oauth.json'), 'utf8')
    for (const secret of [code, tok.json.access_token, tok.json.refresh_token, r1.json.access_token, r1.json.refresh_token, t2.json.access_token, TOKENS.owner])
      { assert.ok(!stored.includes(secret)); assert.ok(!s.lines.join('\n').includes(secret)) }
  } finally { await s.close() }
})

test('the owner revokes over MCP too, and oauth_grants lists them', async () => {
  const s = await start()
  try {
    const client = (await register(s)).json
    const p = pkce()
    const tok = (await exchange(s, client, await codeFor(s, client, p), p.verifier)).json
    const owner = await mcpClient(s.url, TOKENS.owner)
    const g = parse(await owner.callTool({ name: 'oauth_grants', arguments: {} }))
    assert.equal(g.grants.length, 1); assert.equal(g.grants[0].client, 'ChatGPT')
    assert.equal(parse(await owner.callTool({ name: 'oauth_revoke', arguments: {} })).revoked, 1)
    await owner.close()
    assert.equal((await s.call('POST', '/mcp', { token: tok.access_token, body: {} })).status, 401)
  } finally { await s.close() }
})

test('grants survive a restart (only hashes on disk)', async () => {
  const s = await start()
  try {
    const client = (await register(s)).json
    const p = pkce()
    const tok = (await exchange(s, client, await codeFor(s, client, p), p.verifier)).json
    const h2 = createHandoff({ configFile: join(s.dir, 'handoff.json'), dataFile: join(s.dir, 'board.json'), log: () => {}, now: s.now })
    await new Promise((r) => h2.server.listen(0, '127.0.0.1', r))
    const url2 = `http://127.0.0.1:${h2.server.address().port}`
    try {
      const c = await mcpClient(url2, tok.access_token)
      assert.equal(parse(await c.callTool({ name: 'whoami', arguments: {} })).name, 'quill')
      await c.close()
    } finally { h2.server.closeAllConnections?.(); await new Promise((r) => h2.server.close(r)) }
  } finally { await s.close() }
})

test('refused: a bad PKCE verifier, a wrong redirect_uri, a reused code (which revokes its grant), an expired code', async () => {
  const s = await start()
  try {
    const client = (await register(s)).json

    // bad verifier
    let p = pkce()
    let code = await codeFor(s, client, p)
    let r = await exchange(s, client, code, pkce().verifier)
    assert.equal(r.status, 400); assert.equal(r.json.error, 'invalid_grant')
    assert.equal((await exchange(s, client, code, p.verifier)).status, 400, 'a code is spent by a failed try')

    // wrong redirect_uri at the token endpoint
    p = pkce(); code = await codeFor(s, client, p)
    r = await exchange(s, client, code, p.verifier, { redirect_uri: 'https://chatgpt.com/other' })
    assert.equal(r.status, 400); assert.equal(r.json.error, 'invalid_grant')

    // wrong redirect_uri at the authorize endpoint: an error page, never a redirect
    p = pkce()
    for (const bad of ['https://evil.example/cb', `${REDIRECT}/x`, `${REDIRECT}?a=1`, REDIRECT.toUpperCase()]) {
      const page = await s.call('GET', authorizeQuery(client, p, { redirect_uri: bad }))
      assert.equal(page.status, 400, bad); assert.equal(page.headers.get('location'), null)
      assert.doesNotMatch(page.text, /name="rid"/)
    }
    // an unknown client: an error page too
    assert.equal((await s.call('GET', authorizeQuery({ client_id: 'nope' }, p))).status, 400)
    // no PKCE, or plain: back to the client with an error
    for (const extra of [{ code_challenge: '' }, { code_challenge_method: 'plain' }]) {
      const e = await s.call('GET', authorizeQuery(client, p, extra))
      assert.equal(e.status, 302)
      const l = new URL(e.headers.get('location'))
      assert.equal(l.searchParams.get('error'), 'invalid_request'); assert.equal(l.searchParams.get('state'), 'st-123')
    }

    // reused code: the second exchange fails, and the tokens from the first are revoked
    p = pkce(); code = await codeFor(s, client, p)
    const first = await exchange(s, client, code, p.verifier)
    assert.equal(first.status, 200)
    r = await exchange(s, client, code, p.verifier)
    assert.equal(r.status, 400); assert.equal(r.json.error, 'invalid_grant')
    assert.equal((await s.call('POST', '/mcp', { token: first.json.access_token, body: {} })).status, 401)
    assert.equal((await refresh(s, client, first.json.refresh_token)).status, 400)

    // expired code (over 2 minutes)
    p = pkce(); code = await codeFor(s, client, p)
    s.tick(2 * 60_000 + 1)
    r = await exchange(s, client, code, p.verifier)
    assert.equal(r.status, 400); assert.equal(r.json.error, 'invalid_grant')

    // another client's code
    const other = (await register(s, { client_name: 'Other' })).json
    p = pkce(); code = await codeFor(s, client, p)
    r = await exchange(s, other, code, p.verifier)
    assert.equal(r.status, 400); assert.equal(r.json.error, 'invalid_grant')
  } finally { await s.close() }
})

test('an access token lasts an hour; a refresh token 30 days', async () => {
  const s = await start()
  try {
    const client = (await register(s)).json
    const p = pkce()
    const tok = (await exchange(s, client, await codeFor(s, client, p), p.verifier)).json
    s.tick(60 * 60_000 + 1)
    assert.equal((await s.call('POST', '/mcp', { token: tok.access_token, body: {} })).status, 401)
    const r = await refresh(s, client, tok.refresh_token)
    assert.equal(r.status, 200)
    s.tick(30 * 24 * 60 * 60_000 + 1)
    assert.equal((await refresh(s, client, r.json.refresh_token)).status, 400)
  } finally { await s.close() }
})

test('refused: a wrong owner token (it counts toward the lockout), another party\'s token, a denial, a stale form', async () => {
  const s = await start({ trustProxy: true, guard: { maxFails: 3 } })
  try {
    const client = (await register(s)).json
    const p = pkce()
    const from = { 'x-forwarded-for': '7.7.7.7' }
    // the wrong token, and the quill and bolin tokens: refused, a fresh form each time
    let page = await s.call('GET', authorizeQuery(client, p), { headers: from })
    let rid = ridOf(page.text)
    for (const wrong of ['hb_wrong-token-0123456789', QUILL_TOKEN]) {
      const r = await s.call('POST', '/oauth/authorize', { form: { rid, owner_token: wrong, action: 'approve' }, headers: from })
      assert.equal(r.status, 401); assert.equal(r.headers.get('location'), null)
      assert.notEqual(ridOf(r.text), rid)
      rid = ridOf(r.text)
    }
    // the third locks the address: even the right token is refused there now
    await s.call('POST', '/oauth/authorize', { form: { rid, owner_token: TOKENS.bolin, action: 'approve' }, headers: from })
    page = await s.call('GET', authorizeQuery(client, p), { headers: from })
    assert.equal(page.status, 429)
    // from elsewhere: a denial goes back with access_denied
    page = await s.call('GET', authorizeQuery(client, p))
    const d = await s.call('POST', '/oauth/authorize', { form: { rid: ridOf(page.text), action: 'deny' } })
    assert.equal(d.status, 302)
    assert.equal(new URL(d.headers.get('location')).searchParams.get('error'), 'access_denied')
    // a form from a foreign page (Origin) is refused; a stale request id too
    page = await s.call('GET', authorizeQuery(client, p))
    rid = ridOf(page.text)
    assert.equal((await s.call('POST', '/oauth/authorize', { form: { rid, owner_token: TOKENS.owner, action: 'approve' }, headers: { origin: 'https://evil.example' } })).status, 403)
    s.tick(11 * 60_000)
    assert.equal((await s.call('POST', '/oauth/authorize', { form: { rid, owner_token: TOKENS.owner, action: 'approve' } })).status, 400)
    // a real browser posts from a page with its referrer policy: Origin is the page's, or "null"
    assert.equal(page.headers.get('referrer-policy'), 'same-origin')
    page = await s.call('GET', authorizeQuery(client, p))
    assert.equal((await s.call('POST', '/oauth/authorize', { form: { rid: ridOf(page.text), owner_token: TOKENS.owner, action: 'approve' }, headers: { origin: 'null' } })).status, 302)
    // the page's own origin is fine
    page = await s.call('GET', authorizeQuery(client, p))
    const okr = await s.call('POST', '/oauth/authorize', { form: { rid: ridOf(page.text), owner_token: TOKENS.owner, action: 'approve' }, headers: { origin: s.url } })
    assert.equal(okr.status, 302)
  } finally { await s.close() }
})

test('registration: https redirect URIs only, at most 20 clients, rate-limited; the redirect host list is kept', async () => {
  const s = await start()
  try {
    for (const bad of [['http://chatgpt.com/cb'], ['https://chatgpt.com/cb#frag'], ['javascript:alert(1)'], [], 'https://chatgpt.com/cb', ['not a url']]) {
      const r = await register(s, { redirect_uris: bad })
      assert.equal(r.status, 400, JSON.stringify(bad)); assert.equal(r.json.error, 'invalid_redirect_uri')
    }
    assert.equal((await register(s, { grant_types: ['client_credentials'] })).status, 400)
    assert.equal((await register(s, { token_endpoint_auth_method: 'private_key_jwt' })).status, 400)
    // a secret-holding client must present it
    const sc = await register(s, { token_endpoint_auth_method: 'client_secret_post' })
    assert.equal(sc.status, 201); assert.ok(sc.json.client_secret)
    const p = pkce()
    const code = await codeFor(s, sc.json, p)
    assert.equal((await exchange(s, sc.json, code, p.verifier)).status, 401)
    const code2 = await codeFor(s, sc.json, p)
    assert.equal((await exchange(s, sc.json, code2, p.verifier, { client_secret: sc.json.client_secret })).status, 200)
  } finally { await s.close() }

  const s2 = await start({ oauth: { redirectHosts: ['chatgpt.com'] } })
  try {
    assert.equal((await register(s2, { redirect_uris: ['https://evil.example/cb'] })).status, 400)
    assert.equal((await register(s2)).status, 201)
  } finally { await s2.close() }

  const s3 = await start()
  try {
    let made = 0, last
    for (let i = 0; i < 25; i++) { last = await register(s3, { client_name: `c${i}` }); if (last.status === 201) made++; else break }
    assert.ok(made <= 20)
    assert.ok([429, 400].includes(last.status), `then refused, ${last.status}`)
  } finally { await s3.close() }
})

test('the config: oauth.party must be a party; the issuer an https URL (or a local http one)', () => {
  for (const bad of [{ party: 'nobody', issuer: 'https://x.example' }, { party: 'quill', issuer: 'http://x.example' }, { party: 'quill', issuer: 'https://x.example/path' }, { party: 'quill' }]) {
    const o = quillConfigObject(); o.oauth = bad
    const dir = tmp()
    assert.throws(() => createHandoff({ configFile: writeConfig(dir, o), dataFile: join(dir, 'board.json'), log: () => {} }), /oauth/)
  }
})

test('the OAuth party may have no token of its own: then only a sign-in reaches it', async () => {
  const s = await start({ noQuillToken: true })
  try {
    assert.equal((await s.call('GET', '/api/me', { token: QUILL_TOKEN })).status, 401)
    const client = (await register(s)).json
    const p = pkce()
    const tok = (await exchange(s, client, await codeFor(s, client, p), p.verifier)).json
    const c = await mcpClient(s.url, tok.access_token)
    assert.equal(parse(await c.callTool({ name: 'whoami', arguments: {} })).name, 'quill')
    await c.close()
    assert.equal((await s.call('GET', '/api/me', { token: TOKENS.owner })).status, 200)
  } finally { await s.close() }
  const o = quillConfigObject(); delete o.parties.bolin.sha256
  o.oauth = { party: 'quill', issuer: 'https://x.example' }
  assert.throws(() => createHandoff({ configFile: writeConfig(tmp(), o), dataFile: join(tmp(), 'board.json'), log: () => {} }), /bolin needs "sha256"/)
})

test('review fixes: no open redirect without redirectHosts, bad Basic credentials are a 401, redirect_uri may be left out, stale OAuth tokens never lock out', async () => {
  const s = await start({ oauth: { redirectHosts: undefined }, trustProxy: true, guard: { maxFails: 3 } })
  try {
    const evil = (await register(s, { redirect_uris: ['https://evil.example/cb'] })).json
    const e = await s.call('GET', authorizeQuery(evil, pkce(), { redirect_uri: 'https://evil.example/cb', code_challenge_method: 'plain' }))
    assert.equal(e.status, 400); assert.equal(e.headers.get('location'), null)
    const bad = await s.call('POST', '/oauth/token', { form: { grant_type: 'refresh_token', refresh_token: 'x' }, headers: { authorization: `Basic ${Buffer.from('%zz:%zz').toString('base64')}` } })
    assert.equal(bad.status, 401); assert.equal(bad.json.error, 'invalid_client')
    // no redirect_uri at authorize (one registered) nor at token
    const client = (await register(s)).json
    const p = pkce()
    const page = await s.call('GET', authorizeQuery(client, p).replace(/&redirect_uri=[^&]*/, ''))
    const r = await s.call('POST', '/oauth/authorize', { form: { rid: ridOf(page.text), owner_token: TOKENS.owner, action: 'approve' } })
    const code = new URL(r.headers.get('location')).searchParams.get('code')
    const tok = await s.call('POST', '/oauth/token', { form: { grant_type: 'authorization_code', code, client_id: client.client_id, code_verifier: p.verifier } })
    assert.equal(tok.status, 200, tok.text)
    // an expired access token, sent many times from one address, locks nothing
    s.tick(60 * 60_000 + 1)
    const from = { 'x-forwarded-for': '5.5.5.5' }
    for (let i = 0; i < 5; i++) assert.equal((await s.call('POST', '/mcp', { token: tok.json.access_token, body: {}, headers: from })).status, 401)
    assert.equal((await s.call('GET', '/api/me', { token: TOKENS.owner, headers: from })).status, 200)
    assert.equal((await s.call('GET', authorizeQuery(client, pkce()), { headers: from })).status, 200)
  } finally { await s.close() }
})

test('reuse is caught however many times the token rotated: rotate 21 times, replay the original, the grant is revoked (request 39)', async () => {
  const s = await start()
  try {
    const client = (await register(s)).json
    const p = pkce()
    const tok = (await exchange(s, client, await codeFor(s, client, p), p.verifier)).json
    let rt = tok.refresh_token, last
    for (let i = 0; i < 21; i++) {
      last = await refresh(s, client, rt)
      assert.equal(last.status, 200, `rotation ${i + 1}`)
      rt = last.json.refresh_token
    }
    const reuse = await refresh(s, client, tok.refresh_token)
    assert.equal(reuse.status, 400); assert.equal(reuse.json.error, 'invalid_grant')
    assert.match(reuse.json.error_description, /revoked/)
    assert.equal((await refresh(s, client, rt)).status, 400, 'the newest refresh token is revoked with the grant')
    assert.equal((await s.call('POST', '/mcp', { token: last.json.access_token, body: {} })).status, 401, 'and so is the newest access token')
  } finally { await s.close() }
})

test('reuse is caught after a restart too, and the store keeps no growing list of old tokens', async () => {
  const s = await start()
  try {
    const client = (await register(s)).json
    const p = pkce()
    const tok = (await exchange(s, client, await codeFor(s, client, p), p.verifier)).json
    let rt = tok.refresh_token
    for (let i = 0; i < 30; i++) rt = (await refresh(s, client, rt)).json.refresh_token
    const store = JSON.parse(readFileSync(join(s.dir, 'oauth.json'), 'utf8'))
    for (const g of Object.values(store.grants)) assert.ok((g.retired ?? []).length <= 1, 'no list of every old token')
    const h2 = createHandoff({ configFile: join(s.dir, 'handoff.json'), dataFile: join(s.dir, 'board.json'), log: () => {}, now: s.now })
    await new Promise((r) => h2.server.listen(0, '127.0.0.1', r))
    const url2 = `http://127.0.0.1:${h2.server.address().port}`
    try {
      const post = (rt2) => fetch(`${url2}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt2, client_id: client.client_id }).toString() })
      assert.equal((await post(tok.refresh_token)).status, 400)
      assert.equal((await post(rt)).status, 400, 'the grant is gone')
    } finally { h2.server.closeAllConnections?.(); await new Promise((r) => h2.server.close(r)) }
  } finally { await s.close() }
})

test('a grant stored before request 39 (tokens without the grant id) still rotates, and its old tokens still revoke it', async () => {
  const s = await start()
  try {
    const client = (await register(s)).json
    const file = join(s.dir, 'oauth.json')
    const sha = (x) => createHash('sha256').update(x).digest('hex')
    const oldest = `hor_${b64url(randomBytes(32))}`, current = `hor_${b64url(randomBytes(32))}`
    const d = JSON.parse(readFileSync(file, 'utf8'))
    const t = s.now()
    d.grants.legacyGrant1 = { id: 'legacyGrant1', client_id: client.client_id, client_name: 'ChatGPT', party: 'quill', created: t, last_used: t, access: [], refresh: { hash: sha(current), exp: t + 86_400_000 }, retired: [sha(oldest)] }
    writeFileSync(file, JSON.stringify(d))
    const h2 = createHandoff({ configFile: join(s.dir, 'handoff.json'), dataFile: join(s.dir, 'board.json'), log: () => {}, now: s.now })
    await new Promise((r) => h2.server.listen(0, '127.0.0.1', r))
    const url2 = `http://127.0.0.1:${h2.server.address().port}`
    try {
      const post = async (rt) => { const r = await fetch(`${url2}/oauth/token`, { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ grant_type: 'refresh_token', refresh_token: rt, client_id: client.client_id }).toString() }); return { status: r.status, json: await r.json() } }
      const r1 = await post(current)
      assert.equal(r1.status, 200)
      assert.ok(r1.json.refresh_token.startsWith('hor_legacyGrant1.'), 'the new token names its grant')
      const r2 = await post(r1.json.refresh_token)
      assert.equal(r2.status, 200)
      const reuse = await post(current)              // the old-format token, retired on the first rotation
      assert.equal(reuse.status, 400); assert.match(reuse.json.error_description, /revoked/)
      assert.equal((await post(r2.json.refresh_token)).status, 400, 'the grant is gone')
    } finally { h2.server.closeAllConnections?.(); await new Promise((r) => h2.server.close(r)) }
  } finally { await s.close() }
})
