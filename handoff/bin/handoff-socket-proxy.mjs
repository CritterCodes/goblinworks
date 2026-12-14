#!/usr/bin/env node
// A local proxy that holds one party's token, so the assistant using it never does. It listens on a Unix socket (the
// one systemd hands it, or HANDOFF_PROXY_SOCKET) and forwards /api/... calls to the board (HANDOFF_UPSTREAM, default
// http://127.0.0.1:8787), adding `Authorization: Bearer <token>`. Only content-type and accept are passed on from the
// caller; an Authorization it sends is dropped. Bodies capped at 64 KB. The token is read from
// $CREDENTIALS_DIRECTORY/token (systemd's LoadCredential=token:/path) or HANDOFF_PROXY_TOKEN_FILE.
//
//   curl --unix-socket /run/handoff-proxy/handoff.sock http://handoff/api/items
import http from 'node:http'
import fs from 'node:fs'
import { join } from 'node:path'

const env = process.env
const UPSTREAM = new URL(env.HANDOFF_UPSTREAM || 'http://127.0.0.1:8787')
const TOKEN_FILE = env.HANDOFF_PROXY_TOKEN_FILE || (env.CREDENTIALS_DIRECTORY ? join(env.CREDENTIALS_DIRECTORY, 'token') : null)
const MAX_BODY = 64 * 1024
if (!TOKEN_FILE) { console.error('handoff-socket-proxy: no token (LoadCredential=token:... or HANDOFF_PROXY_TOKEN_FILE)'); process.exit(1) }
const token = fs.readFileSync(TOKEN_FILE, 'utf8').trim()
if (!token || /\s/.test(token)) { console.error('handoff-socket-proxy: the token file is empty or odd'); process.exit(1) }

const reply = (res, code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj) + '\n') }

function handle(req, res) {
  const t0 = Date.now()
  const raw = String(req.url || '/')
  const path = raw.split('?')[0]
  let logged = false   // request 30: one line per call, even when a 413 is followed by the upstream's reset
  const done = (code) => { if (logged) return; logged = true; console.log(`handoff-proxy: ${req.method} ${path.slice(0, 120)} ${code} ${Date.now() - t0}ms`) }
  // request 30: check the path as the board will see it, after URL normalising (/api/%2e%2e/mcp is /mcp): refuse any
  // that normalising would change, any with a dot segment, encoded or not
  let url = null
  try { url = raw.startsWith('/') ? new URL(raw, 'http://handoff') : null } catch { url = null }
  const ok = url && url.pathname === path && !path.includes('..') && !/%2e/i.test(path) && (path.startsWith('/api/') || path === '/health')
  if (!ok) { reply(res, 400, { error: 'only /api/... and /health' }); done(400); return }
  if (Number(req.headers['content-length']) > MAX_BODY) { reply(res, 413, { error: `body over ${MAX_BODY} bytes` }); done(413); return }
  const headers = { host: UPSTREAM.host, authorization: `Bearer ${token}` }
  for (const h of ['content-type', 'accept', 'content-length']) if (typeof req.headers[h] === 'string') headers[h] = req.headers[h]
  const up = http.request({ hostname: UPSTREAM.hostname, port: UPSTREAM.port || 80, method: req.method, path: url.pathname + url.search, headers, timeout: 30_000 }, (r) => {
    const out = {}
    for (const h of ['content-type', 'retry-after', 'content-length']) if (r.headers[h]) out[h] = r.headers[h]
    res.writeHead(r.statusCode, out); r.pipe(res); r.on('end', () => done(r.statusCode))
  })
  up.on('timeout', () => up.destroy(new Error('timeout')))
  up.on('error', (e) => { if (!res.headersSent) reply(res, 502, { error: `the board could not be reached (${e.code || e.message})` }); else res.destroy(); done(502) })
  let n = 0
  req.on('data', (c) => {
    n += c.length
    if (n <= MAX_BODY || logged) return
    req.unpipe(up); up.destroy()
    if (!res.headersSent) reply(res, 413, { error: `body over ${MAX_BODY} bytes` }); else res.destroy()
    done(413)
    res.on('finish', () => req.destroy())
  })
  req.pipe(up)
}

const server = http.createServer({ requestTimeout: 60_000, headersTimeout: 15_000 }, handle)
const stop = () => { server.close(); setTimeout(() => process.exit(0), 2000).unref() }
process.on('SIGTERM', stop); process.on('SIGINT', stop)
if (env.HANDOFF_PROXY_SOCKET) {
  try { fs.unlinkSync(env.HANDOFF_PROXY_SOCKET) } catch {}
  server.listen(env.HANDOFF_PROXY_SOCKET, () => { fs.chmodSync(env.HANDOFF_PROXY_SOCKET, 0o660); console.log(`handoff-proxy: listening on ${env.HANDOFF_PROXY_SOCKET}`) })
} else if (Number(env.LISTEN_FDS) >= 1 && Number(env.LISTEN_PID) === process.pid) server.listen({ fd: 3 }, () => console.log('handoff-proxy: listening on the systemd socket'))
else { console.error('handoff-socket-proxy: no socket: start it through its .socket unit, or set HANDOFF_PROXY_SOCKET'); process.exit(1) }
