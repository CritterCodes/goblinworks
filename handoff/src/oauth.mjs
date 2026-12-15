// OAuth sign-in for a remote MCP client such as ChatGPT's app (DECISIONS 97, 2026-12-14): the board is its own OAuth
// 2.1 authorization server, as the MCP authorization spec and OpenAI's connector docs ask. One party (the config's
// `oauth.party`, e.g. quill) can be reached this way, and only over /mcp; the owner approves each sign-in by typing his
// own board token on a plain page here. Every other party keeps its bearer token, unchanged.
//
//   GET  /.well-known/oauth-protected-resource[/mcp]   the resource (…/mcp) and its authorization server
//   GET  /.well-known/oauth-authorization-server       the endpoints below
//   POST /oauth/register    dynamic client registration (RFC 7591): https redirect URIs, at most 20 clients, rate-limited
//   GET  /oauth/authorize   the approval page (PKCE S256 required)        POST: the owner's answer
//   POST /oauth/token       authorization_code and refresh_token; refresh tokens rotate, a reused one revokes the grant
//
// Codes live 2 minutes, access tokens 1 hour, refresh tokens 30 days (each refresh gives a new one). A refresh token
// names its grant (hor_<grant id>.<random>), so any token of a grant other than its newest one is known as a reuse
// however often it rotated, without a list of old tokens (request 39). Only sha256
// hashes of codes, tokens and client secrets are kept: codes and pending approvals in memory, clients and grants in a
// JSON file beside the board (0600).
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { saveJson, clean } from './board.mjs'
import { findParty, Guard } from './auth.mjs'

export const CODE_MS = 2 * 60_000
export const ACCESS_MS = 60 * 60_000
export const REFRESH_MS = 30 * 24 * 60 * 60_000
const PENDING_MS = 10 * 60_000
const MAX_CLIENTS = 20
const MAX_PENDING = 200
const MAX_PENDING_PER_ADDR = 10
const IDLE_CLIENT_MS = 10 * 60_000
const MAX_CODES = 500
const SCOPE = 'board'
const AUTH_METHODS = ['none', 'client_secret_post', 'client_secret_basic']
const GRANTS = ['authorization_code', 'refresh_token']
const META = new Set(['/.well-known/oauth-protected-resource', '/.well-known/oauth-protected-resource/mcp', '/.well-known/oauth-authorization-server'])

const sha = (s) => createHash('sha256').update(String(s)).digest('hex')
const secret = (prefix) => `${prefix}${randomBytes(32).toString('base64url')}`
const sameHash = (a, b) => typeof a === 'string' && typeof b === 'string' && a.length === b.length && timingSafeEqual(Buffer.from(a), Buffer.from(b))
const iso = (ms) => new Date(ms).toISOString()

export class OAuthError extends Error {
  constructor(status, error, description) { super(description); this.status = status; this.error = error }
}

/** The config's "oauth": { issuer, party, approver?, redirectHosts?, allowOrigins? }, checked; null when absent. */
export function checkOAuth(o, parties) {
  if (o === undefined || o === null) return null
  const bad = (m) => { throw new Error(`The config: oauth.${m}`) }
  if (typeof o !== 'object') bad(' must be an object')
  let u
  try { u = new URL(String(o.issuer ?? '')) } catch { bad('issuer: the board\'s public URL, e.g. https://board.example') }
  const local = ['127.0.0.1', 'localhost', '[::1]'].includes(u.hostname)
  if (!(u.protocol === 'https:' || (u.protocol === 'http:' && local))) bad('issuer: https (http only for a local test)')
  if (u.pathname !== '/' || u.search || u.hash || u.username || u.password) bad('issuer: an origin only, no path')
  if (!parties.has(o.party)) bad('party: the party OAuth sign-ins become (e.g. "quill")')
  const approver = o.approver ?? 'owner'
  if (!parties.get(approver)?.settle) bad('approver: a party with "settle" whose token approves sign-ins (default "owner")')
  if (approver === o.party) bad('approver: not the OAuth party itself')
  const list = (k, re) => {
    if (o[k] === undefined) return null
    if (!Array.isArray(o[k]) || o[k].some((h) => typeof h !== 'string' || !re.test(h))) bad(`${k}: a list`)
    return [...o[k]]
  }
  return Object.freeze({
    issuer: u.origin,
    party: o.party,
    approver,
    redirectHosts: list('redirectHosts', /^[a-z0-9.-]{1,253}$/),
    allowOrigins: list('allowOrigins', /^https:\/\/[a-z0-9.-]{1,253}(:\d+)?$/) ?? [],
  })
}

function load(file) {
  let raw
  try { raw = readFileSync(file, 'utf8') } catch (e) { if (e.code === 'ENOENT') return { version: 1, clients: {}, grants: {} }; throw e }
  const d = JSON.parse(raw)
  if (!d || typeof d !== 'object' || typeof d.clients !== 'object' || typeof d.grants !== 'object') throw new Error(`${file}: not an OAuth store`)
  return d
}

/** Clients and grants, kept in `file`. `now()` in ms. */
export function openOAuthStore({ file, now = Date.now }) {
  const d = load(file)
  const codes = new Map()      // sha(code) → { client_id, redirect_uri, challenge, party, resource, exp, used, grant }
  let lastSave = 0

  function prune() {
    const t = now()
    for (const [id, g] of Object.entries(d.grants)) {
      if (g.refresh.exp <= t) { delete d.grants[id]; continue }
      g.access = g.access.filter((a) => a.exp > t).slice(-5)
    }
  }
  const save = () => { prune(); saveJson(file, d); lastSave = now() }
  const find = (pred) => Object.values(d.grants).find(pred)

  function revokeGrant(id) {
    if (!d.grants[id]) return false
    delete d.grants[id]
    for (const c of codes.values()) if (c.grant === id) c.grant = null
    save()
    return true
  }

  function issue(grant) {
    const access = secret('hoa_'), refresh = secret(`hor_${grant.id}.`)
    const t = now()
    grant.access.push({ hash: sha(access), exp: t + ACCESS_MS })
    grant.refresh = { hash: sha(refresh), exp: t + REFRESH_MS, family: true }
    grant.last_used = t
    save()
    return { access_token: access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: refresh, scope: SCOPE }
  }

  return {
    client: (id) => (typeof id === 'string' && Object.hasOwn(d.clients, id) ? d.clients[id] : null),

    register(meta, { redirectHosts }) {
      const uris = meta.redirect_uris
      const okUri = (s) => {
        if (typeof s !== 'string' || s.length > 500) return false
        let u; try { u = new URL(s) } catch { return false }
        if (u.protocol !== 'https:' || u.hash || u.username || u.password || u.href !== s) return false
        return !redirectHosts || redirectHosts.includes(u.hostname)
      }
      if (!Array.isArray(uris) || !uris.length || uris.length > 5 || !uris.every(okUri)) throw new OAuthError(400, 'invalid_redirect_uri', 'redirect_uris: 1 to 5 https URLs, written in full, no fragment')
      const method = meta.token_endpoint_auth_method ?? 'client_secret_basic'
      if (!AUTH_METHODS.includes(method)) throw new OAuthError(400, 'invalid_client_metadata', `token_endpoint_auth_method: one of ${AUTH_METHODS.join(', ')}`)
      const grants = meta.grant_types ?? ['authorization_code']
      if (!Array.isArray(grants) || !grants.every((g) => GRANTS.includes(g))) throw new OAuthError(400, 'invalid_client_metadata', 'grant_types: authorization_code and refresh_token only')
      const types = meta.response_types ?? ['code']
      if (!Array.isArray(types) || !types.every((r) => r === 'code')) throw new OAuthError(400, 'invalid_client_metadata', 'response_types: code only')
      const name = typeof meta.client_name === 'string' ? clean(meta.client_name).replace(/\s+/g, ' ').trim().slice(0, 80) : ''
      if (Object.keys(d.clients).length >= MAX_CLIENTS) {
        // room: drop clients without a grant, oldest first, registered over 10 minutes ago (review: so one address
        // registering at its limit cannot keep every slot)
        const held = new Set(Object.values(d.grants).map((g) => g.client_id))
        const idle = Object.values(d.clients).filter((c) => !held.has(c.client_id) && now() - c.created > IDLE_CLIENT_MS).sort((a, b) => a.created - b.created)
        while (Object.keys(d.clients).length >= MAX_CLIENTS && idle.length) delete d.clients[idle.shift().client_id]
        if (Object.keys(d.clients).length >= MAX_CLIENTS) throw new OAuthError(400, 'invalid_client_metadata', `The board holds ${MAX_CLIENTS} clients already; the owner can clear them (oauth_revoke with forget_clients).`)
      }
      const client_id = `hoc-${randomBytes(12).toString('base64url')}`
      const client_secret = method === 'none' ? null : secret('hos_')
      const c = { client_id, client_name: name || 'an unnamed client', redirect_uris: [...uris], auth: method, secret: client_secret ? sha(client_secret) : null, created: now() }
      d.clients[client_id] = c
      save()
      return {
        client_id, ...(client_secret ? { client_secret, client_secret_expires_at: 0 } : {}), client_id_issued_at: Math.floor(c.created / 1000),
        client_name: c.client_name, redirect_uris: c.redirect_uris, token_endpoint_auth_method: method, grant_types: GRANTS, response_types: ['code'],
      }
    },

    /** Checks a client's credentials at the token endpoint; the client or an OAuthError (401 invalid_client). */
    authenticate(client_id, presented) {
      const c = this.client(client_id)
      if (!c) throw new OAuthError(401, 'invalid_client', 'Unknown client.')
      if (c.auth !== 'none' && !(typeof presented === 'string' && sameHash(sha(presented), c.secret))) throw new OAuthError(401, 'invalid_client', 'The client secret is missing or wrong.')
      return c
    },

    newCode(rec) {
      if (codes.size >= MAX_CODES) codes.delete(codes.keys().next().value)
      const code = secret('hcd_')
      codes.set(sha(code), { ...rec, exp: now() + CODE_MS, used: false, grant: null })
      return code
    },

    exchangeCode(client, { code, redirect_uri, code_verifier, resource }, okResource) {
      const rec = typeof code === 'string' ? codes.get(sha(code)) : undefined
      if (!rec) throw new OAuthError(400, 'invalid_grant', 'Unknown or expired code.')
      if (rec.used) {                                  // a code used twice: whatever it gave is taken back
        if (rec.grant) revokeGrant(rec.grant)
        throw new OAuthError(400, 'invalid_grant', 'The code was already used; the grant it made is revoked.')
      }
      rec.used = true                                  // spent by any try, good or bad
      if (rec.exp <= now()) throw new OAuthError(400, 'invalid_grant', 'The code has expired.')
      if (rec.client_id !== client.client_id) throw new OAuthError(400, 'invalid_grant', 'The code was given to another client.')
      if (rec.redirectGiven ? redirect_uri !== rec.redirect_uri : redirect_uri !== undefined && redirect_uri !== rec.redirect_uri) throw new OAuthError(400, 'invalid_grant', 'redirect_uri does not match.')
      if (typeof code_verifier !== 'string' || !/^[A-Za-z0-9._~-]{43,128}$/.test(code_verifier)) throw new OAuthError(400, 'invalid_grant', 'code_verifier: 43 to 128 characters.')
      if (!sameHash(createHash('sha256').update(code_verifier).digest('base64url'), rec.challenge)) throw new OAuthError(400, 'invalid_grant', 'The code_verifier does not match the challenge.')
      if (resource !== undefined && !okResource(resource)) throw new OAuthError(400, 'invalid_target', 'Unknown resource.')
      const t = now()
      const g = { id: randomBytes(9).toString('base64url'), client_id: client.client_id, client_name: client.client_name, party: rec.party, created: t, last_used: t, access: [], refresh: null, retired: [] }
      d.grants[g.id] = g
      rec.grant = g.id
      return issue(g)
    },

    refresh(client, token) {
      const h = typeof token === 'string' ? sha(token) : ''
      const reused = (id) => { revokeGrant(id); throw new OAuthError(400, 'invalid_grant', 'That refresh token was already used; the grant is revoked.') }
      // the grant a token names: one of its tokens that is not the newest was used before (or stolen), so the whole
      // grant goes, however many times it has rotated since
      const family = typeof token === 'string' && token.length <= 200 ? /^hor_([A-Za-z0-9_-]{12})\./.exec(token)?.[1] : undefined
      const named = family && Object.hasOwn(d.grants, family) ? d.grants[family] : null
      if (named && !sameHash(named.refresh.hash, h)) reused(named.id)
      const g = named ?? find((x) => sameHash(x.refresh.hash, h))
      if (!g) {
        // a token from before request 39 (no grant id in it): the grant's old list, at most 20, then one more
        const old = find((x) => x.retired.some((r) => sameHash(r, h)))
        if (old) reused(old.id)
        throw new OAuthError(400, 'invalid_grant', 'Unknown or expired refresh token.')
      }
      if (g.refresh.exp <= now()) { revokeGrant(g.id); throw new OAuthError(400, 'invalid_grant', 'The refresh token has expired.') }
      if (g.client_id !== client.client_id) throw new OAuthError(400, 'invalid_grant', 'The refresh token belongs to another client.')
      if (!g.refresh.family) g.retired.push(g.refresh.hash)   // only a token without the grant's id needs the list
      return issue(g)
    },

    /** The party name an access token stands for, or null. */
    access(token) {
      if (typeof token !== 'string' || !token.startsWith('hoa_') || token.length > 200) return null
      const h = sha(token), t = now()
      const g = find((x) => x.access.some((a) => a.exp > t && sameHash(a.hash, h)))
      if (!g) return null
      g.last_used = t
      if (t - lastSave > 60_000) save()
      return g.party
    },

    grants: () => Object.values(d.grants).filter((g) => g.refresh.exp > now()).map((g) => ({
      id: g.id, client: g.client_name, client_id: g.client_id, party: g.party, created: iso(g.created), last_used: iso(g.last_used), refresh_expires: iso(g.refresh.exp),
    })),

    revokeAll({ forgetClients = false } = {}) {
      const n = Object.keys(d.grants).length
      d.grants = {}
      codes.clear()
      let forgot = 0
      if (forgetClients) { forgot = Object.keys(d.clients).length; d.clients = {} }
      save()
      return { revoked: n, ...(forgetClients ? { clients_forgotten: forgot } : {}) }
    },
  }
}

// ---- the approval page: plain HTML, no scripts ----

const esc = (s) => String(s).replace(/[&<>"']/g, (c) => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[c])
const STYLE = 'body{font:16px/1.5 system-ui,sans-serif;margin:0;background:#f4f1ea;color:#222}main{max-width:32rem;margin:2rem auto;padding:1.5rem;background:#fff;border-radius:12px}h1{font-size:1.3rem}label{display:block;margin:1rem 0}input[type=password]{width:100%;font-size:1rem;padding:.5rem;box-sizing:border-box}button{font-size:1rem;padding:.6rem 1.2rem;margin-right:.5rem}.err{color:#a00}code{background:#eee;padding:0 .2rem}'
const STYLE_HASH = `'sha256-${createHash('sha256').update(STYLE).digest('base64')}'`

function page(res, status, title, body, formTo = null) {
  // same-origin, not no-referrer: with no-referrer a browser posts the form with "Origin: null" (review)
  const csp = `default-src 'none'; style-src ${STYLE_HASH}; form-action ${formTo ? `'self' ${formTo}` : "'none'"}; frame-ancestors 'none'; base-uri 'none'`
  res.writeHead(status, {
    'content-type': 'text/html; charset=utf-8', 'content-security-policy': csp, 'x-frame-options': 'DENY',
    'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'referrer-policy': 'same-origin',
  })
  res.end(`<!doctype html><html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width,initial-scale=1"><title>${esc(title)}</title><style>${STYLE}</style></head><body><main><h1>${esc(title)}</h1>${body}</main></body></html>\n`)
}

function rights(p) {
  const parts = []
  parts.push(p.states === '*' ? 'may move items to any state' : p.states.length ? `may move items to ${p.states.join(', ')}` : 'may move no items')
  if (p.sendTo) parts.push(`may message only ${p.sendTo.join(', ')}`)
  if (!p.ask) parts.push('may not put questions to you')
  parts.push(p.settle ? 'may settle decisions' : 'may not settle decisions or proposals')
  return parts.join('; ')
}

/**
 * The OAuth routes. `config()` gives the current parsed config (its `oauth` and parties); `store` the clients and
 * grants; `guard` the board's Guard (wrong owner tokens count toward its lockout); `readBody(req)` the capped body.
 * handle(req, res, path, url, addr) answers and returns true for an OAuth path, false otherwise.
 */
export function oauthRoutes({ config, store, guard, readBody, now = Date.now, log = () => {} }) {
  const pending = new Map()    // rid → { client_id, redirect_uri, state, challenge, resource, exp }
  const regGuard = new Guard({ now, rate: 10 / 3600, burst: 10, maxAddrs: 5000 })

  const json = (res, status, obj, extra = {}) => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', pragma: 'no-cache', 'referrer-policy': 'no-referrer', ...extra })
    res.end(JSON.stringify(obj) + '\n')
  }
  const oerr = (res, e, extra) => json(res, e.status, { error: e.error, error_description: e.message }, extra)

  const meta = (o) => ({
    resource: { resource: `${o.issuer}/mcp`, authorization_servers: [o.issuer], scopes_supported: [SCOPE], bearer_methods_supported: ['header'], resource_name: 'Hand-off board' },
    server: {
      issuer: o.issuer,
      authorization_endpoint: `${o.issuer}/oauth/authorize`,
      token_endpoint: `${o.issuer}/oauth/token`,
      registration_endpoint: `${o.issuer}/oauth/register`,
      response_types_supported: ['code'],
      response_modes_supported: ['query'],
      grant_types_supported: GRANTS,
      code_challenge_methods_supported: ['S256'],
      token_endpoint_auth_methods_supported: AUTH_METHODS,
      scopes_supported: [SCOPE, 'offline_access'],
      authorization_response_iss_parameter_supported: true,
      service_documentation: 'https://github.com/CritterCodes/goblinworks/tree/main/handoff#chatgpt-over-oauth',
    },
  })
  const okResource = (o) => (r) => [`${o.issuer}/mcp`, o.issuer, `${o.issuer}/`].includes(r)

  /** Back to the client: its redirect URI with the code or an error, the state and the issuer. */
  function back(res, o, p, params) {
    // review: without redirectHosts anyone may register any https address, so an error before the owner has seen the
    // page is shown here rather than sent there (the board would otherwise be an open redirector)
    if (!o.redirectHosts && !params.code && params.error !== 'access_denied') return page(res, 400, 'Refused', `<p>${esc(params.error_description ?? params.error)}</p>`)
    const u = new URL(p.redirect_uri)
    for (const [k, v] of Object.entries(params)) u.searchParams.set(k, v)
    if (p.state) u.searchParams.set('state', p.state)
    u.searchParams.set('iss', o.issuer)
    res.writeHead(302, { location: u.href, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' })
    res.end()
  }

  function newPending(p, addr) {
    const t = now()
    for (const [k, v] of pending) if (v.exp <= t) pending.delete(k)
    // review: one address may hold only a few, so no one can push the owner's open page out
    const mine = [...pending].filter(([, v]) => v.addr === addr)
    if (mine.length >= MAX_PENDING_PER_ADDR) pending.delete(mine[0][0])
    if (pending.size >= MAX_PENDING) pending.delete(pending.keys().next().value)
    const rid = randomBytes(24).toString('base64url')
    pending.set(rid, { ...p, addr, exp: t + PENDING_MS })
    return rid
  }

  function approvalPage(res, status, o, cfg, p, addr, error = '') {
    const c = store.client(p.client_id)
    const party = cfg.parties.get(o.party)
    const rid = newPending(p, addr)
    const to = new URL(p.redirect_uri)
    page(res, status, `Let ${c.client_name} in as ${o.party}?`, `
${error ? `<p class="err">${esc(error)}</p>` : ''}
<p><b>${esc(c.client_name)}</b> (the name it gave itself; registered ${esc(iso(c.created).slice(0, 16).replace('T', ' '))} UTC) asks to use this hand-off board as the party <b>${esc(o.party)}</b>.</p>
<p>As ${esc(o.party)} it ${esc(party ? rights(party) : 'has no rights now')}. It reaches only the MCP endpoint, for an hour at a time, renewed for up to 30 days unless you revoke it (<code>oauth_revoke</code>).</p>
<p>Afterwards you go back to <code>${esc(to.host)}</code>.</p>
<form method="post" action="/oauth/authorize">
<input type="hidden" name="rid" value="${esc(rid)}">
<label>To approve, type your owner token for this board<input type="password" name="owner_token" autocomplete="off" required></label>
<button type="submit" name="action" value="approve">Approve</button>
<button type="submit" name="action" value="deny" formnovalidate>Deny</button>
</form>`, to.origin)
  }

  async function form(req) {
    const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    if (type !== 'application/x-www-form-urlencoded') throw new OAuthError(400, 'invalid_request', 'Send a form (application/x-www-form-urlencoded).')
    return new URLSearchParams(await readBody(req))
  }

  async function authorizeGet(req, res, o, cfg, url, addr) {
    const q = url.searchParams
    const one = (k) => { const v = q.getAll(k); return v.length === 1 ? v[0] : v.length ? null : undefined }
    const c = store.client(one('client_id'))
    if (!c) return page(res, 400, 'Unknown client', '<p>This sign-in link names a client the board does not know. Start again from the app.</p>')
    let redirect_uri = one('redirect_uri')
    const redirectGiven = redirect_uri !== undefined
    if (!redirectGiven && c.redirect_uris.length === 1) redirect_uri = c.redirect_uris[0]
    if (typeof redirect_uri !== 'string' || !c.redirect_uris.includes(redirect_uri)) return page(res, 400, 'Wrong return address', '<p>The link\'s redirect_uri is not one the client registered. Nothing was sent anywhere.</p>')
    const locked = guard.locked(addr)
    if (locked) return page(res, 429, 'Too many wrong tokens', `<p>Too many wrong tokens from here. Wait ${Math.ceil(locked / 60)} minutes and start again from the app.</p>`)
    const state = one('state')
    const p = { client_id: c.client_id, redirect_uri, redirectGiven, state: typeof state === 'string' ? state.slice(0, 500) : undefined }
    if (one('response_type') !== 'code') return back(res, o, p, { error: 'unsupported_response_type', error_description: 'response_type=code only' })
    const challenge = one('code_challenge')
    if (one('code_challenge_method') !== 'S256' || typeof challenge !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(challenge)) return back(res, o, p, { error: 'invalid_request', error_description: 'PKCE with code_challenge_method=S256 is required' })
    const resource = one('resource')
    if (resource !== undefined && (resource === null || !okResource(o)(resource))) return back(res, o, p, { error: 'invalid_target', error_description: 'unknown resource' })
    return approvalPage(res, 200, o, cfg, { ...p, challenge, resource }, addr)
  }

  async function authorizePost(req, res, o, cfg, addr) {
    const origin = req.headers.origin
    if (origin !== undefined && origin !== o.issuer && origin !== 'null') return page(res, 403, 'Refused', '<p>This form can only be sent from the board\'s own page.</p>')
    let f
    try { f = await form(req) } catch (e) { return page(res, 400, 'Refused', `<p>${esc(e.message)}</p>`) }
    const rid = f.get('rid') ?? ''
    const p = pending.get(rid)
    if (p) pending.delete(rid)
    if (!p || p.exp <= now() || !store.client(p.client_id)) return page(res, 400, 'This page has expired', '<p>Start the sign-in again from the app.</p>')
    const locked = guard.locked(addr)
    if (locked) return page(res, 429, 'Too many wrong tokens', `<p>Too many wrong tokens from here. Wait ${Math.ceil(locked / 60)} minutes and start again from the app.</p>`)
    if (f.get('action') === 'deny') return back(res, o, p, { error: 'access_denied', error_description: 'The owner said no.' })
    if (f.get('action') !== 'approve') return page(res, 400, 'Refused', '<p>Approve or deny.</p>')
    const who = findParty(cfg, f.get('owner_token') ?? '')
    if (!who || who.name !== o.approver) {
      guard.fail(addr)
      log(`oauth: a wrong owner token on the approval page`)
      const now2 = guard.locked(addr)
      if (now2) return page(res, 429, 'Too many wrong tokens', `<p>Too many wrong tokens from here. Wait ${Math.ceil(now2 / 60)} minutes and start again from the app.</p>`)
      const { exp, addr: _a, ...again } = p
      return approvalPage(res, 401, o, cfg, again, addr, 'That is not the owner token. Try again.')
    }
    const code = store.newCode({ client_id: p.client_id, redirect_uri: p.redirect_uri, redirectGiven: p.redirectGiven, challenge: p.challenge, resource: p.resource, party: o.party })
    log(`oauth: the owner approved ${store.client(p.client_id).client_name} as ${o.party}`)
    return back(res, o, p, { code })
  }

  async function token(req, res, o) {
    const f = await form(req)
    let client_id = f.get('client_id') ?? undefined, presented = f.get('client_secret') ?? undefined
    const basic = /^Basic ([A-Za-z0-9+/=]+)$/i.exec(String(req.headers.authorization ?? ''))
    if (basic) {
      const raw = Buffer.from(basic[1], 'base64').toString('utf8')
      const i = raw.indexOf(':')
      if (i < 0) throw new OAuthError(401, 'invalid_client', 'Bad Basic credentials.')
      const dec = (x) => { try { return decodeURIComponent(x.replace(/\+/g, ' ')) } catch { throw new OAuthError(401, 'invalid_client', 'Bad Basic credentials.') } }
      client_id = dec(raw.slice(0, i)); presented = dec(raw.slice(i + 1))
    }
    const client = store.authenticate(client_id, presented)
    const g = f.get('grant_type')
    const resource = f.get('resource') ?? undefined
    if (g === 'authorization_code') return json(res, 200, store.exchangeCode(client, { code: f.get('code'), redirect_uri: f.get('redirect_uri') ?? undefined, code_verifier: f.get('code_verifier'), resource }, okResource(o)))
    if (g === 'refresh_token') {
      if (resource !== undefined && !okResource(o)(resource)) throw new OAuthError(400, 'invalid_target', 'Unknown resource.')
      return json(res, 200, store.refresh(client, f.get('refresh_token')))
    }
    throw new OAuthError(400, 'unsupported_grant_type', 'authorization_code or refresh_token')
  }

  async function register(req, res, o, addr) {
    const wait = regGuard.allow(addr)
    if (wait) return json(res, 429, { error: 'too_many_requests', error_description: 'Too many registrations from here.' }, { 'retry-after': String(wait) })
    const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
    if (type !== 'application/json') throw new OAuthError(400, 'invalid_client_metadata', 'Send JSON.')
    let m
    try { m = JSON.parse(await readBody(req)) } catch { throw new OAuthError(400, 'invalid_client_metadata', 'The body is not JSON.') }
    if (!m || typeof m !== 'object' || Array.isArray(m)) throw new OAuthError(400, 'invalid_client_metadata', 'A JSON object.')
    const c = store.register(m, o)
    log(`oauth: registered a client (${c.client_name})`)
    return json(res, 201, c)
  }

  return {
    /** WWW-Authenticate for a 401. */
    challenge(error) {
      const o = config().oauth
      if (!o) return 'Bearer'
      return `Bearer resource_metadata="${o.issuer}/.well-known/oauth-protected-resource"${error ? `, error="${error}"` : ''}`
    },

    /** Whether `path` is an OAuth one and OAuth is set up. */
    owns: (path) => Boolean(config().oauth) && (path.startsWith('/oauth/') || META.has(path)),

    async handle(req, res, path, url, addr) {
      const cfg = config()
      const o = cfg.oauth
      const isMeta = META.has(path)
      const m = req.method
      try {
        if (isMeta) {
          if (m !== 'GET') return json(res, 405, { error: 'GET only.' }, { allow: 'GET' }), true
          const md = meta(o)
          return json(res, 200, path.endsWith('authorization-server') ? md.server : md.resource, { 'cache-control': 'max-age=300' }), true
        }
        if (path === '/oauth/authorize' && m === 'GET') return await authorizeGet(req, res, o, cfg, url, addr), true
        if (path === '/oauth/authorize' && m === 'POST') return await authorizePost(req, res, o, cfg, addr), true
        if (path === '/oauth/token' && m === 'POST') return await token(req, res, o), true
        if (path === '/oauth/register' && m === 'POST') return await register(req, res, o, addr), true
        return json(res, 404, { error: 'Not found.' }), true
      } catch (e) {
        if (e instanceof OAuthError) return oerr(res, e, e.status === 401 ? { 'www-authenticate': 'Basic realm="handoff"' } : {}), true
        if (e?.status === 413) return json(res, 413, { error: 'invalid_request', error_description: e.message }), true
        throw e
      }
    },
  }
}
