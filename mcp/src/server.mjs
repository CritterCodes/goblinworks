// The Goblinworks MCP over Streamable HTTP (S1c). Stateless: every POST to the MCP path is answered on its own, with a
// server made for that caller, so any number of these can run beside the hub and a restart loses nothing.
//
// Sign-in today: the caller's hub token as a bearer token (Authorization: Bearer <token>), the same tokens the hub
// issues (`node devteam/bin/hub.mjs token issue …`). A token is checked with the hub (GET /projects) before any tool
// runs, and a good check is kept for a few seconds (SIGNED_IN_MS), so a withdrawn token stops within them. No token, a
// bad or a withdrawn one: 401. Failed sign-ins are capped per minute for everyone (429 past the cap). OAuth, which the
// Claude app's custom connectors need, is the next job (READY R8; mcp/README.md, "Sign-in with OAuth").
//
// The hub's own trouble (5xx, unreachable) is logged here and never shown to callers: its messages can name its files.
// Host and Origin are checked first (DNS rebinding): this machine's names on the port it listens on, and the public
// address (GOBLIN_MCP_PUBLIC_URL).
import { createHash } from 'node:crypto'
import { isIPv4, isIPv6 } from 'node:net'
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { buildServer } from './tools.mjs'
import { hubClient, hubTrouble } from './hub.mjs'

export const SIGNED_IN_MS = 5_000
const FAIL_WINDOW_MS = 60_000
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

/**
 * A node http handler: `path` (default /mcp) is the MCP; /health says it is up. `hub`: a hubClient, or `hubUrl` to make
 * one. `publicUrl`: the address apps use (its host and origin are allowed). `failCap`: failed sign-ins a minute, for
 * everyone. `now`: the clock (tests). Returns (req, res) => Promise.
 */
export function createMcpHandler({ hub = null, hubUrl, path = '/mcp', publicUrl = null, failCap = 30, now = Date.now, log = () => {} }) {
  hub ??= hubClient({ url: hubUrl })
  let pub = null
  if (publicUrl) { try { pub = new URL(publicUrl) } catch { throw new Error(`GOBLIN_MCP_PUBLIC_URL is not a URL: ${publicUrl}`) } }
  const signedIn = new Map()   // sha256(token) → { until, me }
  let failures = []            // times of failed sign-ins, the last minute's

  const allowed = (req) => {
    const port = req.socket.localPort
    const local = ['localhost', '127.0.0.1', '[::1]'].map((h) => `${h}:${port}`)
    return {
      hosts: [...local, ...(pub ? [pub.host.toLowerCase()] : [])],
      origins: [...local.map((h) => `http://${h}`), ...(pub ? [pub.origin.toLowerCase()] : [])],
    }
  }
  const failed = () => { const t = now(); failures = failures.filter((x) => t - x < FAIL_WINDOW_MS); return failures }

  return async function handle(req, res) {
    let url
    try { url = new URL(req.url, 'http://x') } catch { return json(res, 400, { error: 'A bad address.' }) }
    if (url.pathname === '/health' && req.method === 'GET') return json(res, 200, { ok: true })
    if (url.pathname !== path && url.pathname !== `${path}/`) return json(res, 404, { error: 'Not here: the MCP is at ' + path })

    // DNS rebinding: a page in a browser naming this machine by another name, or calling from another site
    const ok = allowed(req)
    const host = String(req.headers.host ?? '').toLowerCase()
    if (!ok.hosts.includes(host)) return rpcError(res, 403, 'Not this server\'s address (set GOBLIN_MCP_PUBLIC_URL to the address apps use).')
    const origin = req.headers.origin
    if (origin !== undefined && !ok.origins.includes(String(origin).toLowerCase())) return rpcError(res, 403, 'Not from an origin this server allows.')

    const h = req.headers.authorization
    const token = typeof h === 'string' && /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '').trim() : ''
    if (!token) return rpcError(res, 401, 'Sign in: Authorization: Bearer <your hub token>.', { 'www-authenticate': 'Bearer realm="goblinworks"' })
    const refused = () => rpcError(res, 401, 'That token is not one the hub knows, or it was withdrawn.', { 'www-authenticate': 'Bearer realm="goblinworks", error="invalid_token"' })
    if (!TOKEN.test(token)) return refused()

    const key = createHash('sha256').update(token).digest('hex')
    let me = signedIn.get(key)
    if (!me || me.until <= now()) {
      signedIn.delete(key)
      const fails = failed()
      if (fails.length >= failCap) return rpcError(res, 429, 'Too many failed sign-ins in the last minute; try again shortly.', { 'retry-after': String(Math.max(1, Math.ceil((fails[0] + FAIL_WINDOW_MS - now()) / 1000))) })
      try {
        me = { until: now() + SIGNED_IN_MS, me: await hub.call(token, 'GET', '/projects') }
      } catch (e) {
        const t = hubTrouble(e, { log, signIn: true })
        if (t.status === 401) { failures.push(now()); return refused() }
        return rpcError(res, t.status, t.message, t.headers)
      }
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
}
