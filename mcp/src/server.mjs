// The Goblinworks MCP over Streamable HTTP (S1c). Stateless: every POST to the MCP path is answered on its own, with a
// server made for that caller, so any number of these can run beside the hub and a restart loses nothing.
//
// Sign-in today: the caller's hub token as a bearer token (Authorization: Bearer <token>), the same tokens the hub
// issues (`node devteam/bin/hub.mjs token issue …`). Each request is checked with the hub first: no token, an unknown
// token or a withdrawn one is answered 401 before any tool runs. OAuth, which the Claude app's custom connectors need,
// is the next job (mcp/README.md, "Sign-in with OAuth"); the 401 already says Bearer, as the MCP spec asks.
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js'
import { buildServer } from './tools.mjs'
import { hubClient, HubError } from './hub.mjs'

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

/**
 * A node http handler: `path` (default /mcp) is the MCP; /health says it is up. `hub`: a hubClient, or `hubUrl` to make
 * one. Returns (req, res) => Promise.
 */
export function createMcpHandler({ hub = null, hubUrl, path = '/mcp', log = () => {} }) {
  hub ??= hubClient({ url: hubUrl })
  const challenge = { 'www-authenticate': 'Bearer realm="goblinworks"' }

  return async function handle(req, res) {
    let url
    try { url = new URL(req.url, 'http://x') } catch { return json(res, 400, { error: 'A bad address.' }) }
    if (url.pathname === '/health' && req.method === 'GET') return json(res, 200, { ok: true })
    if (url.pathname !== path && url.pathname !== `${path}/`) return json(res, 404, { error: 'Not here: the MCP is at ' + path })

    const h = req.headers.authorization
    const token = typeof h === 'string' && /^Bearer\s+/i.test(h) ? h.replace(/^Bearer\s+/i, '').trim() : ''
    if (!token) return rpcError(res, 401, 'Sign in: Authorization: Bearer <your hub token>.', challenge)
    try {
      await hub.call(token, 'GET', '/projects')            // the hub says whether this token is one it knows and has not withdrawn
    } catch (e) {
      if (!(e instanceof HubError)) throw e
      if (e.status === 401) return rpcError(res, 401, e.message, { 'www-authenticate': 'Bearer realm="goblinworks", error="invalid_token"' })
      if (e.status === 403) return rpcError(res, 403, e.message)
      log(`hub: ${e.message}`)
      return rpcError(res, 503, `The hub cannot be reached just now: ${e.message}`)
    }
    if (req.method !== 'POST') return rpcError(res, 405, 'POST only: this MCP keeps no sessions or streams.', { allow: 'POST' })

    const server = buildServer({ hub, token, via: viaOf(req.headers['user-agent']) })
    const transport = new StreamableHTTPServerTransport({ sessionIdGenerator: undefined, enableJsonResponse: true })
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
