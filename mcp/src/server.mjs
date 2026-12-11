// The Goblinworks MCP over Streamable HTTP (S1c). Stateless: every POST to the MCP path is answered on its own, with a
// server made for that caller, so any number of these can run beside the hub and a restart loses nothing.
//
// Sign-in today: the caller's hub token as a bearer token (Authorization: Bearer <token>), the same tokens the hub
// issues (`node devteam/bin/hub.mjs token issue …`). A token is checked with the hub (GET /projects) before any tool
// runs, and a good check is kept for a few seconds (SIGNED_IN_MS), so a withdrawn token stops within them. No token, a
// bad or a withdrawn one: 401. A token checked good in the last day is known (known.mjs: kept on disk, as salted hashes,
// across restarts and between processes sharing the file) and asked about straight away. A token not known waits for
// one of a few slots: `unknownMax` checking with the hub at once, `unknownQueue` waiting, and at most
// `unknownPerAddress` of those from one client address (the socket's; a forwarded one only from a proxy named in
// GOBLIN_MCP_TRUST_PROXY); past them, 429.
//
// What a flood of junk tokens can still do: keep a token this MCP has never seen good (or not for a day) waiting, or
// refused with 429, while it lasts — from the flood's own address always, and from everywhere when the flood comes from
// many addresses at once, or through a proxy that is not named in GOBLIN_MCP_TRUST_PROXY (then every caller shares its
// address). It cannot keep known tokens out or flood the hub. A public deployment should rate-limit at its proxy or
// tunnel too (mcp/README.md). OAuth, which the Claude app's custom connectors need, is the next job (READY R8).
//
// The hub's own trouble (5xx, unreachable) is logged here and never shown to callers: its messages can name its files.
// Host and Origin are checked first (DNS rebinding): this machine's names on the port it listens on, the address and
// port the call came in on (an IP can't be rebound: a proxy may name it), and the public address (GOBLIN_MCP_PUBLIC_URL).
import { createServer } from 'node:http'
import { isIP, isIPv4, isIPv6 } from 'node:net'
import { KnownTokens, tokenKey } from './known.mjs'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { buildServer } from './tools.mjs'
import { hubClient, hubTrouble } from './hub.mjs'

export const SIGNED_IN_MS = 5_000
const TOKEN = /^[\x21-\x7e]{8,512}$/          // printable ASCII, no spaces: anything else is not a token any hub gives

const json = (res, status, obj, headers = {}) => {
  if (res.headersSent) return
  res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store', ...headers })
  res.end(JSON.stringify(obj))
}
const rpcError = (res, status, message, headers) => json(res, status, { jsonrpc: '2.0', error: { code: -32000, message }, id: null }, headers)

/** How an answer or request came: mcp:<the app>, from its User-Agent's first word (the hub's `via` rule), else mcp. */
export function viaOf(userAgent) {
  const app = typeof userAgent === 'string' ? userAgent.trim().split(/[\s/;(]/)[0].replace(/[^\w.-]/g, '').slice(0, 40) : ''
  return /^[A-Za-z0-9]/.test(app) ? `mcp:${app}` : 'mcp'
}

/** Whether an address means every address (0.0.0.0, ::, and their other spellings). */
export function unspecified(addr) {
  if (isIPv4(addr)) return addr.split('.').every((x) => Number(x) === 0)
  if (isIPv6(addr)) {
    let h; try { h = new URL(`http://[${addr}]`).hostname } catch { return true }
    return h === '[::]' || h === '[::ffff:0:0]'
  }
  return false
}

const plainIp = (a) => (typeof a === 'string' && a.startsWith('::ffff:') && isIPv4(a.slice(7)) ? a.slice(7) : a ?? '')

/**
 * The caller's address: the socket's, or — when the socket is a proxy named in `trusted` (GOBLIN_MCP_TRUST_PROXY) — the
 * last address in X-Forwarded-For that is not itself a trusted proxy (the hop the proxy saw; the ones before it are the
 * caller's to make up).
 */
export function clientAddress(req, trusted = []) {
  const peer = plainIp(req.socket?.remoteAddress)
  if (!trusted.includes(peer)) return peer
  const hops = String(req.headers?.['x-forwarded-for'] ?? '').split(',').map((x) => plainIp(x.trim())).filter((x) => isIP(x))
  while (hops.length && trusted.includes(hops.at(-1))) hops.pop()
  return hops.at(-1) ?? peer
}

/** The HTTP server for a handler, with deadlines and a cap on connections (slow or piled-up callers cost little). */
export function createMcpHttpServer(handle, { requestTimeoutMs = 30_000, headersTimeoutMs = 10_000, maxConnections = 256, log = () => {} } = {}) {
  const server = createServer({ requestTimeout: requestTimeoutMs, headersTimeout: headersTimeoutMs }, (req, res) => {
    handle(req, res).catch((e) => { log(`mcp: ${e.stack ?? e}`); if (!res.headersSent) { res.writeHead(500); res.end() } })
  })
  server.requestTimeout = requestTimeoutMs; server.headersTimeout = headersTimeoutMs; server.maxConnections = maxConnections
  return server
}

/**
 * A node http handler: `path` (default /mcp) is the MCP; /health says it is up. `hub`: a hubClient, or `hubUrl` to make
 * one. `publicUrl`: the address apps use (its host and origin are allowed). `unknownMax`: tokens not known checked with
 * the hub at once; `unknownQueue`: how many more may wait; `unknownPerAddress`: of those, from one address.
 * `trustProxy`: proxies' addresses whose X-Forwarded-For is believed. `knownFile`: where known tokens are kept (null: in
 * memory). `now`: the clock (tests). Returns (req, res) => Promise, with `flush()` to write the known tokens now.
 */
export function createMcpHandler({ hub = null, hubUrl, path = '/mcp', publicUrl = null, unknownMax = 4, unknownQueue = 64, unknownPerAddress = 8, trustProxy = [], knownFile = null, now = Date.now, log = () => {} }) {
  hub ??= hubClient({ url: hubUrl })
  let pub = null
  if (publicUrl) { try { pub = new URL(publicUrl) } catch { throw new Error(`GOBLIN_MCP_PUBLIC_URL is not a URL: ${publicUrl}`) } }
  const signedIn = new Map()   // tokenKey(token) → { until, me }: checked good in the last few seconds
  const known = new KnownTokens({ file: knownFile, now, log })

  // the slots for checking tokens not known: taken at once (before any wait), handed straight to the next in line;
  // each address holds at most unknownPerAddress of them (checking or waiting)
  let checking = 0
  const waiting = []
  const perAddress = new Map()
  const release = (addr) => {
    const n = (perAddress.get(addr) ?? 1) - 1
    if (n > 0) perAddress.set(addr, n); else perAddress.delete(addr)
    const next = waiting.shift(); if (next) next(); else checking--
  }
  const slot = (addr) => {
    if ((perAddress.get(addr) ?? 0) >= unknownPerAddress) return null
    let p
    if (checking < unknownMax) { checking++; p = Promise.resolve() } else if (waiting.length < unknownQueue) p = new Promise((r) => waiting.push(r)); else return null
    perAddress.set(addr, (perAddress.get(addr) ?? 0) + 1)
    return p
  }

  // a port that is the scheme's default may be named or not
  const withDefault = (u) => [u.host.toLowerCase(), `${u.hostname.toLowerCase()}:${u.port || (u.protocol === 'https:' ? '443' : '80')}`]
  const allowed = (req) => {
    const port = req.socket.localPort, ip = req.socket.localAddress ?? ''
    const local = [...new Set(['localhost', '127.0.0.1', '[::1]', isIPv6(ip) ? `[${ip}]` : ip].filter(Boolean))].map((h) => `${h}:${port}`)
    return {
      hosts: [...local, ...(pub ? withDefault(pub) : [])],
      origins: [...local.map((h) => `http://${h}`), ...(pub ? [pub.origin.toLowerCase()] : [])],
    }
  }
  const originOf = (o) => { try { return new URL(o).origin.toLowerCase() } catch { return String(o).toLowerCase() } }

  async function handle(req, res) {
    let url
    try { url = new URL(req.url, 'http://x') } catch { return json(res, 400, { error: 'A bad address.' }) }
    if (url.pathname === '/health' && req.method === 'GET') return json(res, 200, { ok: true })
    if (url.pathname !== path && url.pathname !== `${path}/`) return json(res, 404, { error: 'Not here: the MCP is at ' + path })

    // DNS rebinding: a page in a browser naming this machine by another name, or calling from another site
    const ok = allowed(req)
    const host = String(req.headers.host ?? '').toLowerCase()
    if (!ok.hosts.includes(host)) return rpcError(res, 403, 'The Host header names an address this server does not answer to: localhost or the address it listens on (with its port), or the host in GOBLIN_MCP_PUBLIC_URL.')
    const origin = req.headers.origin
    if (origin !== undefined && !ok.origins.includes(originOf(origin))) return rpcError(res, 403, 'Not from an origin this server allows.')

    const h = req.headers.authorization
    const token = typeof h === 'string' && /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '').trim() : ''
    if (!token) return rpcError(res, 401, 'Sign in: Authorization: Bearer <your hub token>.', { 'www-authenticate': 'Bearer realm="goblinworks"' })
    const refused = () => rpcError(res, 401, 'That token is not one the hub knows, or it was withdrawn.', { 'www-authenticate': 'Bearer realm="goblinworks", error="invalid_token"' })
    if (/^\$\{\w*\}$/.test(token)) return rpcError(res, 401, `The token sent was the words ${token}: that variable was not set when the app started. Set it, then start the app again.`, { 'www-authenticate': 'Bearer realm="goblinworks", error="invalid_token"' })
    if (!TOKEN.test(token)) return refused()

    const key = tokenKey(token)
    let me = signedIn.get(key)
    if (!me || me.until <= now()) {
      signedIn.delete(key)
      const isKnown = known.has(key)
      const addr = clientAddress(req, trustProxy)
      if (!isKnown) {
        const wait = slot(addr)
        if (!wait) return rpcError(res, 429, 'Too many sign-ins being checked just now; try again in a moment.', { 'retry-after': '2' })
        await wait
        if (req.socket.destroyed || res.destroyed) { release(addr); return }   // gone while it waited: the hub is not asked
      }
      try {
        me = { until: now() + SIGNED_IN_MS, me: await hub.call(token, 'GET', '/projects') }
      } catch (e) {
        const t = hubTrouble(e, { log, signIn: true })
        if (t.status === 401) { known.delete(key); return refused() }
        return rpcError(res, t.status, t.message, t.headers)
      } finally { if (!isKnown) release(addr) }
      known.add(key)
      if (signedIn.size >= 1000) for (const [k, v] of signedIn) if (v.until <= now()) signedIn.delete(k)
      if (signedIn.size >= 1000) signedIn.clear()
      signedIn.set(key, me)
    }
    if (req.method !== 'POST') return rpcError(res, 405, 'POST only: this MCP keeps no sessions or streams.', { allow: 'POST' })

    const server = buildServer({ hub, token, via: viaOf(req.headers['user-agent']), me: me.me, log })
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: undefined, enableJsonResponse: true,
      // the SDK's own check as well (it compares exactly: the Host as sent, once it passed the check above)
      enableDnsRebindingProtection: true, allowedHosts: [...ok.hosts, req.headers.host], allowedOrigins: [...ok.origins, ...(origin ? [origin] : [])],
    })
    res.on('close', () => { transport.close().catch(() => {}); server.close().catch(() => {}) })
    try {
      await server.connect(transport)
      await transport.handleRequest(req, res)
    } catch (e) {
      log(`mcp: ${e.stack ?? e}`)
      rpcError(res, 500, 'The MCP failed; it is logged.')
    }
  }
  handle.flush = () => known.flush()
  return handle
}
