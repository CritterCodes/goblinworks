// The HTTP server: GET /health (no token, says only that it is up), the JSON API under /api, and the MCP at /mcp
// (streamable HTTP, stateless, JSON answers). Every other call needs `Authorization: Bearer <token>`.
//
// Built for the public internet behind an HTTPS proxy: bodies capped at 64 KB, per-address rate limits and a lockout
// after bad tokens, no CORS (no Access-Control-* headers; preflights refused), JSON only, short timeouts. The log has
// one line per call: method, path (never the query), status, party, ms. Never a token, a body or a header.
import { createServer } from 'node:http'
import { statSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { loadConfig, findParty, Guard } from './auth.mjs'
import { openBoard, BoardError } from './board.mjs'
import { buildMcp } from './mcp.mjs'
import { contextReader } from './context.mjs'
import { openOAuthStore, oauthRoutes } from './oauth.mjs'

export const MAX_BODY = 64 * 1024

const HEADERS = { 'content-type': 'application/json; charset=utf-8', 'x-content-type-options': 'nosniff', 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' }

function send(res, status, obj, extra = {}) {
  if (res.headersSent) { res.destroy(); return }
  res.writeHead(status, { ...HEADERS, ...extra })
  res.end(JSON.stringify(obj) + '\n')
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    const len = Number(req.headers['content-length'])
    if (len > MAX_BODY) { reject(new BoardError(413, `The body is over ${MAX_BODY} bytes.`)); req.resume(); return }
    const chunks = []; let n = 0; let over = false
    req.on('data', (c) => {
      if (over) return
      n += c.length
      if (n > MAX_BODY) { over = true; reject(new BoardError(413, `The body is over ${MAX_BODY} bytes.`)); return }
      chunks.push(c)
    })
    req.on('end', () => { if (!over) resolve(Buffer.concat(chunks).toString('utf8')) })
    req.on('error', reject)
  })
}

async function jsonBody(req) {
  const type = String(req.headers['content-type'] ?? '').split(';')[0].trim().toLowerCase()
  if (type !== 'application/json') throw new BoardError(415, 'Send JSON (content-type: application/json).')
  const raw = await readBody(req)
  let v
  try { v = JSON.parse(raw || '{}') } catch { throw new BoardError(400, 'The body is not JSON.') }
  if (!v || typeof v !== 'object' || Array.isArray(v)) throw new BoardError(400, 'The body must be a JSON object.')
  return v
}

/** The caller's address: the socket's, or behind a trusted proxy on this machine, the last X-Forwarded-For entry. */
function addressOf(req, trustProxy) {
  const sock = req.socket.remoteAddress ?? '?'
  if (!trustProxy) return sock
  const loop = sock === '127.0.0.1' || sock === '::1' || sock === '::ffff:127.0.0.1'
  const xff = req.headers['x-forwarded-for']
  if (!loop || typeof xff !== 'string') return sock
  const last = xff.split(',').map((s) => s.trim()).filter(Boolean).at(-1)
  return last && last.length <= 64 ? last : sock
}

/**
 * The hand-off server, not yet listening. `configFile`: the parties (re-read when it changes); `dataFile`: the board;
 * `trustProxy`: take the address from X-Forwarded-For when the call comes from this machine (Tailscale Funnel, a
 * reverse proxy); `guard`: Guard options; `limits`: board limits; `log(line)`; `oauthFile`: OAuth clients and grants
 * (default oauth.json beside the board); `now()`: the OAuth clock, in ms.
 */
export function createHandoff({ configFile, dataFile, trustProxy = false, guard = {}, limits = {}, log = (l) => console.log(l), fetch = globalThis.fetch, oauthFile, now = Date.now }) {
  let cfg = loadConfig(configFile)
  let cfgStamp = stamp(configFile)
  function stamp(f) { try { const s = statSync(f); return `${s.mtimeMs}:${s.size}:${s.ino}` } catch { return null } }
  function config() {
    const s = stamp(configFile)
    if (s !== cfgStamp) {
      cfgStamp = s
      try { cfg = loadConfig(configFile); log('config: re-read') } catch (e) { log(`config: kept the last good one: ${e.message}`) }
    }
    return cfg
  }
  const board = openBoard({ file: dataFile, workflow: cfg.workflow, parties: () => [...config().parties.keys()], limits })
  const g = new Guard(guard)
  // OAuth (DECISIONS 97): only when the config has "oauth"; its tokens stand for that one party, and only on /mcp
  const store = openOAuthStore({ file: oauthFile ?? join(dirname(dataFile), 'oauth.json'), now })
  const oauth = oauthRoutes({ config, store, guard: g, readBody, now, log })
  const ownerOnly = (party) => {
    const o = config().oauth
    if (!o) throw new BoardError(404, 'OAuth is not set up on this board.')
    if (party.name !== o.approver) throw new BoardError(403, `Only ${o.approver} manages OAuth sign-ins.`)
  }
  const oauthAdmin = {
    grants: (party) => { ownerOnly(party); return { grants: store.grants() } },
    revoke: (party, { forget_clients } = {}) => {
      ownerOnly(party)
      const r = store.revokeAll({ forgetClients: forget_clients === true })
      log(`oauth: ${party.name} revoked ${r.revoked} grant(s)${forget_clients === true ? ' and forgot the clients' : ''}`)
      return r
    },
  }
  let ctx = { of: null, read: null }
  const readContext = () => {
    const c = config().context
    const key = c ? `${c.repo}@${c.branch}` : null   // a config re-read keeps the cache unless the repo changed
    if (ctx.of !== key) ctx = { of: key, read: contextReader({ context: c, fetch, log }) }
    return ctx.read()
  }
  const context = async (party) => ({ goblinworks: await readContext(), board: board.openWork(), you: { name: party.name, unread: board.unread(party).length } })

  async function api(req, res, party, path, query) {
    const m = req.method
    let r
    if (m === 'GET' && path === '/api/me') return { name: party.name, states: party.states, settle: party.settle, anyTransition: party.anyTransition, ask: party.ask, report: party.report, sendTo: party.sendTo ?? 'anyone', workflow: cfg.workflow }
    if (m === 'GET' && path === '/api/items') return { items: board.items(query.get('state') || undefined) }
    if ((r = /^\/api\/items\/([^/]+)$/.exec(path))) {
      const id = decodeURIComponent(r[1])
      if (m === 'GET') return { item: board.get(id) }
      if (m === 'PUT' || m === 'POST') { const b = await jsonBody(req); return { item: board.put(party, id, b.state, b.fields ?? {}, b.note) } }
    }
    if (m === 'GET' && path === '/api/messages/unread') return { messages: board.unread(party) }
    if (m === 'POST' && path === '/api/messages') { const b = await jsonBody(req); return { message: board.send(party, b.to, b.text, b.item, b.request_id) } }
    if (m === 'POST' && path === '/api/messages/read') { const b = await jsonBody(req); return board.markRead(party, b.ids) }
    if (m === 'GET' && path === '/api/decisions') return { decisions: board.decisions() }
    if (m === 'POST' && path === '/api/decisions') { const b = await jsonBody(req); return { decision: board.addDecision(party, b.item, b.question) } }
    if ((r = /^\/api\/decisions\/([^/]+)\/settle$/.exec(path)) && m === 'POST') { const b = await jsonBody(req); return { decision: board.settle(party, decodeURIComponent(r[1]), b.answer) } }
    if (m === 'GET' && path === '/api/log') return { log: board.log(query.get('since') ?? undefined) }
    if (m === 'GET' && path === '/api/reviews') return { reviews: board.reviews(query.get('item') || undefined) }
    if (m === 'POST' && path === '/api/reviews') return { review: board.submitReview(party, await jsonBody(req)) }
    if (m === 'GET' && path === '/api/proposals') return { proposals: board.proposals(query.get('status') || undefined) }
    if (m === 'POST' && path === '/api/proposals') return { proposal: board.submitProposal(party, await jsonBody(req)) }
    if ((r = /^\/api\/proposals\/([^/]+)\/settle$/.exec(path)) && m === 'POST') { const b = await jsonBody(req); return { proposal: board.settleProposal(party, decodeURIComponent(r[1]), b) } }
    if (m === 'GET' && path === '/api/reports') return { reports: board.reports(query.get('limit') || undefined) }
    if (m === 'POST' && path === '/api/reports') return { report: board.submitReport(party, await jsonBody(req)) }
    if (m === 'GET' && path === '/api/context') return await context(party)
    if (m === 'GET' && path === '/api/oauth/grants') return oauthAdmin.grants(party)
    if (m === 'POST' && path === '/api/oauth/revoke') return oauthAdmin.revoke(party, await jsonBody(req))
    throw new BoardError(404, 'No such call. See /api/me, /api/items, /api/messages, /api/decisions, /api/reviews, /api/proposals, /api/reports, /api/context, /api/log.')
  }

  async function mcp(req, res, party) {
    if (req.method !== 'POST') return send(res, 405, { jsonrpc: '2.0', error: { code: -32000, message: 'POST only: this MCP keeps no sessions or streams.' }, id: null }, { allow: 'POST' })
    const body = await jsonBody(req)
    const server = buildMcp({ board, party, workflow: cfg.workflow, log, context: () => context(party), oauth: cfg.oauth ? oauthAdmin : null })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
    res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}) })
    await server.connect(transport)
    await transport.handleRequest(req, res, body)
  }

  async function handle(req, res) {
    const t0 = Date.now()
    let path = '/', who = '-'
    res.on('finish', () => log(`${req.method} ${path.slice(0, 120)} ${res.statusCode} ${who} ${Date.now() - t0}ms`))
    try {
      let url
      try { url = new URL(req.url ?? '/', 'http://x') } catch { path = '(bad url)'; return send(res, 400, { error: 'Bad URL.' }) }
      path = url.pathname
      if (req.method === 'GET' && path === '/health') return send(res, 200, { ok: true })
      if (req.method === 'OPTIONS') return send(res, 405, { error: 'No CORS here.' }, { allow: 'GET, POST, PUT' })
      const addr = addressOf(req, trustProxy)
      // OAuth (DECISIONS 97): its two metadata documents and /oauth/*, only when set up. The approval form checks its
      // own Origin; the rest answer machines, and no CORS header lets a browser page read them.
      if (oauth.owns(path)) {
        const wait = g.allow(addr)
        if (wait) return send(res, 429, { error: 'Too many calls; slow down.' }, { 'retry-after': String(wait) })
        who = 'oauth'
        await oauth.handle(req, res, path, url, addr)
        return
      }
      // review of #36: no browser client is expected, so a request carrying Origin is refused (the MCP spec's Origin
      // check), unless the config's oauth.allowOrigins names it; discovery paths are not ours and never count against anyone
      if (req.headers.origin && !config().oauth?.allowOrigins.includes(req.headers.origin)) return send(res, 403, { error: 'Browser requests are not accepted.' })
      if (path.startsWith('/.well-known/') || path.startsWith('/oauth/') || path === '/favicon.ico') return send(res, 404, { error: 'Not found.' })
      const wait = g.allow(addr)
      if (wait) return send(res, 429, { error: 'Too many calls; slow down.' }, { 'retry-after': String(wait) })
      const auth = req.headers.authorization
      const token = typeof auth === 'string' && /^Bearer [^\s]+$/i.test(auth) ? auth.slice(7) : null
      const cfgNow = config()
      let party = token ? findParty(cfgNow, token) : null
      let oauthToken = false
      if (!party && token && cfgNow.oauth) {
        const name = store.access(token)
        if (name && name === cfgNow.oauth.party) { oauthToken = true; party = path === '/mcp' ? cfgNow.parties.get(name) ?? null : null }
      }
      if (!party) {
        const locked = g.locked(addr)
        if (locked) return send(res, 429, { error: 'Too many bad tokens from here; wait.' }, { 'retry-after': String(locked) })
        // only a presented token that matches no one counts; a valid one is never locked out, and neither is an expired or
        // revoked OAuth token (review: ChatGPT's addresses are shared, and its retries must not lock the approval page)
        if (token && !oauthToken && !(cfgNow.oauth && /^hoa_[A-Za-z0-9_-]{43}$/.test(token))) g.fail(addr)
        const msg = oauthToken ? 'An OAuth token is only for /mcp.' : 'A valid bearer token is needed.'
        return send(res, 401, { error: msg }, { 'www-authenticate': oauth.challenge(token ? 'invalid_token' : undefined) })
      }
      who = oauthToken ? `${party.name}(oauth)` : party.name
      if (path === '/mcp') return await mcp(req, res, party)
      if (path.startsWith('/api/')) return send(res, 200, await api(req, res, party, path, url.searchParams))
      return send(res, 404, { error: 'Not found.' })
    } catch (e) {
      if (e instanceof BoardError) return send(res, e.status, { error: e.message })
      log(`error: ${e.stack ?? e}`)
      return send(res, 500, { error: 'The board failed; it is logged.' })
    }
  }

  const server = createServer({ requestTimeout: 30_000, headersTimeout: 15_000, keepAliveTimeout: 5_000, maxHeaderSize: 16 * 1024 }, (req, res) => { handle(req, res) })
  server.maxHeadersCount = 60
  server.maxRequestsPerSocket = 100
  return { server, board }
}
