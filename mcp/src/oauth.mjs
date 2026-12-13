// OAuth sign-in at the MCP (R8, S1c2; DECISIONS 49: the Claude app's custom connectors and other AI apps sign in with
// OAuth, as the MCP authorization spec describes it). Only with a public address (GOBLIN_MCP_PUBLIC_URL): every address
// below is built from its origin.
//
//   GET  /.well-known/oauth-protected-resource[/mcp]   this server, and that it is its own authorization server (RFC 9728)
//   GET  /.well-known/oauth-authorization-server       the endpoints, S256 only, public or confidential clients (RFC 8414)
//   POST /register                                     dynamic client registration (RFC 7591)
//   GET  /authorize                                    the sign-in page: which app asks, what it may do, the code box
//   POST /authorize                                    the code a person made at the hub → back to the app with a code
//   POST /token                                        authorization code + PKCE verifier, or a refresh token
//   POST /revoke                                       the app gives its token back: its sign-in withdrawn (RFC 7009)
//
// It keeps nothing. A registered app's client id is its registration itself (redirects, name, how it signs in), signed
// with an HMAC under this install's secret (known.mjs's `key`), so copies sharing the state folder know every app and a
// made-up or altered id is refused. Every code and token is the hub's (devteam/src/tokens.mjs, POST /oauth/…): the
// one-time sign-in code, the authorization code bound to the app, its redirect and its PKCE challenge, the access and
// refresh tokens — kept hashed in its token book and withdrawn there like any other token. A redirect is only ever to an
// address the app registered: a foreign one is refused on the page, never followed.
//
// R8 review 1 (2026-12-13): an app's name is its own to choose (anyone may register one called "Claude"), so the page
// says where signing in sends access — the redirect's host — above all else, and a code made with --host works only
// there (the hub checks). Anyone may also register any redirect, so a bad ask is said on a page, never by sending the
// browser to the app's redirect (RFC 9700 §4.11.2): only a sign-in that worked goes back to the app.
// Roles are not scopes: what an app may do is chosen by the owner when the code is made (--app, or --filer for a
// teammate), never by the app's ask, so no scopes are offered and a `scope` asked for is ignored.
import { createHmac, timingSafeEqual } from 'node:crypto'
import { HubError } from './hub.mjs'

const BODY_LIMIT = 16 * 1024
const CLIENT_PREFIX = 'gwapp1.'
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/
const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic']
// per caller address, a minute: sign-in codes typed, token calls, registrations
const LIMITS = { authorize: 20, token: 60, register: 30 }

/** Whether a redirect address is one an app may register: https, or http to this machine (an app running here); no
 *  fragment, no user or password in it. (The hub checks the same: devteam/src/tokens.mjs, redirectOk.) */
export function redirectOk(u) {
  if (typeof u !== 'string' || u.length > 2000) return false
  let x; try { x = new URL(u) } catch { return false }
  if (x.hash || u.includes('#') || x.username || x.password) return false
  if (x.protocol === 'https:') return true
  return x.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(x.hostname)
}

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const sameText = (a, b) => { const x = Buffer.from(String(a)), y = Buffer.from(String(b)); return x.length === y.length && timingSafeEqual(x, y) }

function readBody(req) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0
    req.on('data', (c) => { size += c.length; if (size <= BODY_LIMIT) chunks.push(c) })
    req.on('end', () => {
      if (size > BODY_LIMIT) return reject(Object.assign(new Error('Too big.'), { status: 413 }))
      const text = Buffer.concat(chunks).toString('utf8')
      const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
      if (type === 'application/json') {
        try { const v = JSON.parse(text || '{}'); return v && typeof v === 'object' && !Array.isArray(v) ? resolve(v) : reject(Object.assign(new Error('A JSON object.'), { status: 400 })) } catch { return reject(Object.assign(new Error('Not JSON.'), { status: 400 })) }
      }
      // a form (OAuth's own way): one value per name, the first
      const out = {}
      for (const [k, v] of new URLSearchParams(text)) if (!(k in out)) out[k] = v
      resolve(out)
    })
    req.on('error', reject)
  })
}

/**
 * The OAuth routes. `publicUrl`: a URL (its origin is the issuer); `hub`: a hubClient; `secret`: this install's secret
 * (a Buffer); `mcpPath`: where the MCP is; `addressOf(req)`: who a caller counts as for the limits; `forget(token, name)`:
 * a token given back, and the sign-in the hub withdrew for it (`name`), no longer kept as signed in; `now`; `log`.
 * Returns { handle(req, res, url): true when it answered, challenge: the WWW-Authenticate value for a 401 }.
 */
export function createOAuth({ publicUrl, hub, secret, mcpPath = '/mcp', addressOf = (req) => req.socket.remoteAddress, forget = () => {}, now = Date.now, log = () => {} }) {
  const issuer = publicUrl.origin
  const resource = `${issuer}${mcpPath}`
  const metadataUrl = `${issuer}/.well-known/oauth-protected-resource${mcpPath}`
  const mac = (what, s) => createHmac('sha256', secret).update(`${what}\n${s}`).digest('base64url')

  // a client id: its registration, signed
  const clientId = (reg) => { const body = Buffer.from(JSON.stringify(reg)).toString('base64url'); return `${CLIENT_PREFIX}${body}.${mac('client', body)}` }
  const clientOf = (id) => {
    if (typeof id !== 'string' || id.length > 4096 || !id.startsWith(CLIENT_PREFIX)) return null
    const [body, sig, extra] = id.slice(CLIENT_PREFIX.length).split('.')
    if (!body || !sig || extra !== undefined || !sameText(sig, mac('client', body))) return null
    try {
      const reg = JSON.parse(Buffer.from(body, 'base64url').toString('utf8'))
      return Array.isArray(reg.r) && AUTH_METHODS.includes(reg.m) ? { redirects: reg.r, name: String(reg.n ?? ''), method: reg.m } : null
    } catch { return null }
  }
  const clientSecret = (id) => mac('client-secret', id)

  const counts = new Map()
  const tooMany = (what, req) => {
    const key = `${what}:${addressOf(req)}`, t = now(), xs = (counts.get(key) ?? []).filter((x) => t - x < 60_000)
    const over = xs.length >= LIMITS[what]
    if (!over) xs.push(t)
    counts.set(key, xs)
    if (counts.size > 5000) for (const [k, v] of counts) if (!v.length || t - v.at(-1) > 60_000) counts.delete(k)
    return over
  }

  const json = (res, status, obj, headers = {}) => { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers }); res.end(JSON.stringify(obj)) }
  const oauthError = (res, status, error, description, headers) => json(res, status, { error, error_description: description }, headers)
  const back = (res, redirect, params) => {
    const u = new URL(redirect)
    for (const [k, v] of Object.entries(params)) if (v !== undefined && v !== null && v !== '') u.searchParams.set(k, v)
    res.writeHead(302, { location: u.toString(), 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }); res.end()
  }

  function page(res, status, { app = null, fields = null, redirect = null, error = null, problem = null }) {
    const host = redirect ? new URL(redirect).host : null
    const formAction = ["'self'", ...(redirect ? [new URL(redirect).origin] : [])].join(' ')
    res.writeHead(status, {
      'content-type': 'text/html; charset=utf-8', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer', 'x-frame-options': 'DENY',
      'x-content-type-options': 'nosniff', 'content-security-policy': `default-src 'none'; style-src 'unsafe-inline'; form-action ${formAction}; frame-ancestors 'none'; base-uri 'none'`,
    })
    const hidden = fields ? Object.entries(fields).map(([k, v]) => `<input type="hidden" name="${esc(k)}" value="${esc(v ?? '')}">`).join('\n') : ''
    res.end(`<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1"><title>Sign in to Goblinworks</title>
<style>body{font-family:system-ui,sans-serif;max-width:34rem;margin:2rem auto;padding:0 1rem;line-height:1.5}code{background:#eee;padding:0 .2em}
input[name=code]{width:100%;font:inherit;padding:.4em;box-sizing:border-box}button{font:inherit;padding:.4em 1.2em;margin-top:.8em}.error{color:#a00}.to{font-size:1.3em;border:2px solid #333;padding:.5em .8em}.host{font-family:ui-monospace,monospace}</style></head>
<body><h1>Sign in to Goblinworks</h1>
${problem ? `<p class="error">${esc(problem)}</p>` : `<p class="to">Signing in sends access to <strong class="host">${esc(host)}</strong></p>
<p>Type a code only if that is your app's address. The app calls itself <strong>${esc(app || '(no name)')}</strong> — a name the app chose; anyone can choose any name.</p>
<p>With the owner's sign-in code it may read your projects' questions boards, answer and take back answers, and file and follow build requests. With a teammate's code it reads the boards and files requests. It can never say “ship it”, withdraw others' requests, act as a runner or drive your live sessions.</p>
<p>Make a one-time sign-in code on the hub's machine — <code>node devteam/bin/hub.mjs token issue &lt;name&gt; --app &lt;app&gt;</code> (add <code>--filer</code> for a teammate) — and type it here. It lasts ten minutes and is used once. Never type the hub's own key here.</p>
${error ? `<p class="error">${esc(error)}</p>` : ''}
<form method="post" action="/authorize">
${hidden}
<label>Sign-in code<br><input name="code" autocomplete="off" autocapitalize="off" spellcheck="false" required autofocus></label><br>
<button type="submit">Sign in</button>
</form>`}
</body></html>`)
  }

  /** The asking app and where it goes back to, checked: { client, redirect } or a page said (never a redirect). */
  function whoAsks(res, q) {
    const client = clientOf(q.client_id)
    if (!client) { page(res, 400, { problem: 'This app is not registered with this server (its client id is not one this server gave). Add the connector again.' }); return null }
    const redirect = q.redirect_uri || (client.redirects.length === 1 ? client.redirects[0] : '')
    if (!client.redirects.includes(redirect)) { page(res, 400, { problem: 'The app asked to be sent back to an address it did not register; it is not sent there.' }); return null }
    return { client, redirect }
  }
  /** OAuth's own checks of the ask, said on a page — never by a redirect, as anyone may register any redirect: true
   *  when it was refused. */
  function refusedAsk(res, q) {
    const say = (error, d) => { page(res, 400, { problem: `The app's sign-in request is not one this server takes (${error}): ${d}` }); return true }
    if (q.response_type !== 'code') return say('unsupported_response_type', 'Only the authorization code flow (response_type=code).')
    if (q.code_challenge_method !== 'S256' || !CHALLENGE.test(q.code_challenge ?? '')) return say('invalid_request', 'PKCE is required, S256 only.')
    if (q.resource && q.resource !== resource && q.resource !== `${resource}/` && q.resource !== issuer) return say('invalid_target', `This server signs in for ${resource} only.`)
    return false
  }
  const askFields = (q, client, redirect) => ({ client_id: q.client_id, redirect_uri: redirect, response_type: 'code', code_challenge: q.code_challenge, code_challenge_method: 'S256', state: q.state ?? '', resource: q.resource ?? '' })

  async function authorize(req, res, url) {
    if (req.method === 'GET') {
      const q = Object.fromEntries(url.searchParams)
      const ok = whoAsks(res, q); if (!ok) return
      if (refusedAsk(res, q)) return
      return page(res, 200, { app: ok.client.name, fields: askFields(q, ok.client, ok.redirect), redirect: ok.redirect })
    }
    if (req.method !== 'POST') return json(res, 405, { error: 'GET or POST.' }, { allow: 'GET, POST' })
    // the form is this server's own page: posted from another site, it is refused
    const origin = req.headers.origin
    // an opaque origin ("null": a sandboxed frame, a data: page) is not this page either
    if (origin !== undefined && origin.toLowerCase() !== issuer.toLowerCase()) return page(res, 403, { problem: 'This form is sent from its own page only.' })
    const q = await readBody(req)
    const ok = whoAsks(res, q); if (!ok) return
    if (refusedAsk(res, q)) return
    const again = (status, error) => page(res, status, { app: ok.client.name, fields: askFields(q, ok.client, ok.redirect), redirect: ok.redirect, error })
    if (tooMany('authorize', req)) return again(429, 'Too many tries in a minute; wait a minute and try again.')
    const code = String(q.code ?? '').trim()
    let r
    try { r = await hub.open('POST', '/oauth/authorize', { code, client: q.client_id, redirect: ok.redirect, challenge: q.code_challenge }) } catch (e) {
      if (!(e instanceof HubError)) throw e
      log(`oauth: the hub: ${e.status || 'unreachable'}: ${e.message}`)
      return again(503, 'The hub can\'t serve just now; try again in a minute.')
    }
    if (r.status !== 200) {
      if (r.status >= 500) log(`oauth: the hub answered ${r.status} to a sign-in`)
      return again(r.status >= 500 ? 503 : 400, r.status === 400 && r.data?.error === 'invalid_grant'
        ? (/made for an app that sends access to/.test(String(r.data.error_description ?? '')) ? String(r.data.error_description) : 'That is not a sign-in code the hub gave, or it was used, expired or withdrawn. Make a new one at the hub.')
        : r.status === 429 ? 'Too many tries just now; wait a minute.' : 'The hub could not take that code just now; try again in a minute.')
    }
    log(`oauth: ${r.data.name} signed in ${ok.client.name || 'an app'} at ${new URL(ok.redirect).host} (${r.data.role})`)
    return back(res, ok.redirect, { code: r.data.code, state: q.state, iss: issuer })
  }

  /** The calling app, from its id (and its secret, if it registered one) in the body or in Basic: { id, client }, or
   *  null with the refusal said. */
  function callingApp(req, res, q) {
    let id = q.client_id, given = q.client_secret
    const basic = /^Basic\s+(.+)$/i.exec(String(req.headers.authorization ?? ''))
    if (basic) {
      const [u, p = ''] = Buffer.from(basic[1], 'base64').toString('utf8').split(':')
      try { id = decodeURIComponent(u); given = decodeURIComponent(p) } catch { oauthError(res, 401, 'invalid_client', 'A bad Basic header.'); return null }
    }
    const client = clientOf(id)
    if (!client) { oauthError(res, 401, 'invalid_client', 'Not an app this server registered.'); return null }
    if (client.method !== 'none' && !(typeof given === 'string' && sameText(given, clientSecret(id)))) { oauthError(res, 401, 'invalid_client', 'The app\'s secret is wrong or missing.', { 'www-authenticate': 'Basic realm="goblinworks"' }); return null }
    return { id, client }
  }

  async function token(req, res) {
    if (req.method !== 'POST') return json(res, 405, { error: 'POST.' }, { allow: 'POST' })
    const q = await readBody(req)
    const app = callingApp(req, res, q); if (!app) return
    const { id, client } = app
    if (tooMany('token', req)) return oauthError(res, 429, 'slow_down', 'Too many in a minute.', { 'retry-after': '60' })
    let body
    if (q.grant_type === 'authorization_code') {
      if (q.redirect_uri !== undefined && !client.redirects.includes(q.redirect_uri)) return oauthError(res, 400, 'invalid_grant', 'Not a redirect this app registered.')
      body = { grant_type: q.grant_type, code: q.code, verifier: q.code_verifier, client: id, redirect: q.redirect_uri ?? (client.redirects.length === 1 ? client.redirects[0] : null) }
    } else if (q.grant_type === 'refresh_token') body = { grant_type: q.grant_type, refresh_token: q.refresh_token, client: id }
    else return oauthError(res, 400, 'unsupported_grant_type', 'authorization_code or refresh_token.')
    let r
    try { r = await hub.open('POST', '/oauth/token', body) } catch (e) {
      if (!(e instanceof HubError)) throw e
      log(`oauth: the hub: ${e.status || 'unreachable'}: ${e.message}`)
      return oauthError(res, 503, 'temporarily_unavailable', 'The hub can\'t serve just now; try again in a minute.', { 'retry-after': '60' })
    }
    if (r.status === 200) return json(res, 200, r.data, { pragma: 'no-cache' })
    if (r.status === 400 && typeof r.data?.error === 'string') return oauthError(res, 400, r.data.error, String(r.data.error_description ?? ''))
    if (r.status === 429) return oauthError(res, 429, 'slow_down', 'Too many just now.', { 'retry-after': '60' })
    log(`oauth: the hub answered ${r.status} to a token call`)
    return oauthError(res, 503, 'temporarily_unavailable', 'The hub can\'t serve just now; try again in a minute.', { 'retry-after': '60' })
  }

  // RFC 7009: the app gives back its token. 200 whatever the hub knows of it (a token it does not know too), so nothing
  // is learnt from the answer; a sign-in the hub withdrew is no longer kept as signed in here (`forget`; junk drops nothing)
  async function revoke(req, res) {
    if (req.method !== 'POST') return json(res, 405, { error: 'POST.' }, { allow: 'POST' })
    const q = await readBody(req)
    const app = callingApp(req, res, q); if (!app) return
    if (tooMany('token', req)) return oauthError(res, 429, 'slow_down', 'Too many in a minute.', { 'retry-after': '60' })
    if (typeof q.token !== 'string' || !q.token) return oauthError(res, 400, 'invalid_request', 'token: the access or refresh token to give back.')
    let r
    try { r = await hub.open('POST', '/oauth/revoke', { token: q.token, client: app.id }) } catch (e) {
      if (!(e instanceof HubError)) throw e
      log(`oauth: the hub: ${e.status || 'unreachable'}: ${e.message}`)
      return oauthError(res, 503, 'temporarily_unavailable', 'The hub can\'t serve just now; try again in a minute.', { 'retry-after': '60' })
    }
    if (r.status !== 200) { log(`oauth: the hub answered ${r.status} to a revocation`); return oauthError(res, 503, 'temporarily_unavailable', 'The hub can\'t serve just now; try again in a minute.', { 'retry-after': '60' }) }
    if (r.data?.revoked === true) forget(q.token, r.data.name)
    return json(res, 200, {})
  }

  async function register(req, res) {
    if (req.method !== 'POST') return json(res, 405, { error: 'POST.' }, { allow: 'POST' })
    if (tooMany('register', req)) return oauthError(res, 429, 'slow_down', 'Too many registrations in a minute.', { 'retry-after': '60' })
    let q
    try { q = await readBody(req) } catch (e) { return oauthError(res, e.status ?? 400, 'invalid_client_metadata', e.message) }
    const bad = (d, error = 'invalid_client_metadata') => oauthError(res, 400, error, d)
    const r = q.redirect_uris
    if (!Array.isArray(r) || !r.length || r.length > 5 || !r.every(redirectOk)) return bad('redirect_uris: one to five https addresses (or http to this machine), without fragments.', 'invalid_redirect_uri')
    const method = q.token_endpoint_auth_method ?? 'client_secret_basic'   // RFC 7591's default
    if (!AUTH_METHODS.includes(method)) return bad(`token_endpoint_auth_method: ${AUTH_METHODS.join(', ')}.`)
    if (q.grant_types !== undefined && (!Array.isArray(q.grant_types) || !q.grant_types.every((g) => g === 'authorization_code' || g === 'refresh_token'))) return bad('grant_types: authorization_code and refresh_token.')
    if (q.response_types !== undefined && (!Array.isArray(q.response_types) || !q.response_types.every((x) => x === 'code'))) return bad('response_types: code.')
    const name = typeof q.client_name === 'string' ? q.client_name.replace(/[\x00-\x1f\x7f]/g, '').trim().slice(0, 100) : ''
    const at = Math.floor(now() / 1000)
    const id = clientId({ r: [...new Set(r)], n: name, m: method, t: at })
    log(`oauth: an app registered: ${name || '(no name)'}`)
    return json(res, 201, {
      client_id: id, client_id_issued_at: at, client_name: name || undefined, redirect_uris: [...new Set(r)],
      grant_types: ['authorization_code', 'refresh_token'], response_types: ['code'], token_endpoint_auth_method: method,
      ...(method === 'none' ? {} : { client_secret: clientSecret(id), client_secret_expires_at: 0 }),
    })
  }

  async function handle(req, res, url) {
    const p = url.pathname.replace(/\/+$/, '') || '/'
    try {
      if (p === '/.well-known/oauth-protected-resource' || p === `/.well-known/oauth-protected-resource${mcpPath}`) {
        return json(res, 200, { resource, authorization_servers: [issuer], bearer_methods_supported: ['header'], resource_name: 'Goblinworks' }, { 'cache-control': 'max-age=300' }), true
      }
      if (p === '/.well-known/oauth-authorization-server' || p === `/.well-known/oauth-authorization-server${mcpPath}`) {
        return json(res, 200, {
          issuer, authorization_endpoint: `${issuer}/authorize`, token_endpoint: `${issuer}/token`, registration_endpoint: `${issuer}/register`,
          response_types_supported: ['code'], grant_types_supported: ['authorization_code', 'refresh_token'], code_challenge_methods_supported: ['S256'],
          token_endpoint_auth_methods_supported: AUTH_METHODS, authorization_response_iss_parameter_supported: true,
          revocation_endpoint: `${issuer}/revoke`, revocation_endpoint_auth_methods_supported: AUTH_METHODS,
        }, { 'cache-control': 'max-age=300' }), true
      }
      if (p === '/register') return await register(req, res), true
      if (p === '/authorize') return await authorize(req, res, url), true
      if (p === '/token') return await token(req, res), true
      if (p === '/revoke') return await revoke(req, res), true
    } catch (e) {
      if (e.status === 400 || e.status === 413) { if (!res.headersSent) oauthError(res, e.status, 'invalid_request', e.message); return true }
      throw e
    }
    return false
  }

  return { handle, challenge: (error = null) => `Bearer realm="goblinworks", resource_metadata="${metadataUrl}"${error ? `, error="${error}"` : ''}` }
}
