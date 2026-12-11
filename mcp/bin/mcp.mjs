#!/usr/bin/env node
// The Goblinworks MCP server: node mcp/bin/mcp.mjs. Settings from the environment, filled from the repository's
// git-ignored .env (GOBLIN_MCP_ENV names another file). See mcp/README.md.
import { homedir } from 'node:os'
import { isIP } from 'node:net'
import { readFileSync } from 'node:fs'
import { dirname, join, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMcpHandler, createMcpHttpServer, unspecified } from '../src/server.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))

/** KEY=VALUE lines, no shell, no expansion; only this server's settings (GOBLIN_MCP_*, and GOBLIN_VOICE_PORT for the
 *  hub's default address), never the rest of .env; never overrides what is already set. */
export function loadEnv(file, env = process.env) {
  let text
  try { text = readFileSync(file, 'utf8') } catch { return false }
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (m && (m[1].startsWith('GOBLIN_MCP_') || m[1] === 'GOBLIN_VOICE_PORT') && env[m[1]] === undefined) env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return true
}

loadEnv(process.env.GOBLIN_MCP_ENV || resolve(HERE, '../../.env'))
const env = process.env
const host = env.GOBLIN_MCP_HOST || '127.0.0.1'
const port = Number(env.GOBLIN_MCP_PORT || 8791)
const hubUrl = env.GOBLIN_MCP_HUB || `http://127.0.0.1:${env.GOBLIN_VOICE_PORT || 8790}`
const log = (m) => console.log(`${new Date().toISOString()} ${m}`)
const fail = (m) => { console.error(m); process.exit(2) }
const num = (name, dflt, min, max) => {
  const v = env[name] ? Number(env[name]) : dflt
  return Number.isInteger(v) && v >= min && v <= max ? v : fail(`${name}: a whole number from ${min} to ${max}.`)
}
// where known tokens are kept (hashes only): GOBLIN_MCP_STATE_DIR, else ~/.local/state/goblinworks-mcp
const stateDir = (env.GOBLIN_MCP_STATE_DIR || join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'goblinworks-mcp')).replace(/^~(?=\/|$)/, homedir())
const trustProxy = (env.GOBLIN_MCP_TRUST_PROXY || '').split(',').map((x) => x.trim()).filter(Boolean)
for (const a of trustProxy) if (!isIP(a)) fail(`GOBLIN_MCP_TRUST_PROXY: the proxies' IP addresses, comma-separated (not ${a}).`)
const timeouts = { requestTimeoutMs: num('GOBLIN_MCP_REQUEST_TIMEOUT_MS', 30_000, 1_000, 600_000), headersTimeoutMs: num('GOBLIN_MCP_HEADERS_TIMEOUT_MS', 10_000, 1_000, 600_000), maxConnections: num('GOBLIN_MCP_MAX_CONNECTIONS', 256, 1, 100_000) }

const everywhere = (a) => `Refusing to listen on every address (${a}): put the MCP behind a reverse proxy or a tunnel on this machine, and listen on 127.0.0.1.`
if (host === '*' || unspecified(host.replace(/^\[(.*)\]$/, '$1'))) { console.error(everywhere(host)); process.exit(2) }
if (!Number.isInteger(port) || port < 1 || port > 65535) { console.error('GOBLIN_MCP_PORT: a port number.'); process.exit(2) }

let handle
try { handle = createMcpHandler({ hubUrl, publicUrl: env.GOBLIN_MCP_PUBLIC_URL || null, trustProxy, knownFile: join(stateDir, 'known.json'), log }) } catch (e) { fail(e.message) }
const server = createMcpHttpServer(handle, { ...timeouts, log })
server.on('error', (e) => {
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} on ${host} is in use: stop what holds it, or set GOBLIN_MCP_PORT.`
    : e.code === 'EADDRNOTAVAIL' || e.code === 'ENOTFOUND' ? `This machine has no address ${host}: set GOBLIN_MCP_HOST.` : `Cannot listen on ${host}:${port}: ${e.message}`)
  process.exit(1)
})
server.listen(port, host, () => {
  const bound = server.address().address    // a name can resolve to every address: what was bound is what counts
  if (unspecified(bound)) { console.error(everywhere(bound)); server.close(); process.exit(2) }
  log(`Goblinworks MCP on http://${host}:${port}/mcp, for the hub at ${hubUrl}${env.GOBLIN_MCP_PUBLIC_URL ? `; apps reach it at ${env.GOBLIN_MCP_PUBLIC_URL}` : ''}`)
})
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => { handle.flush(); server.close(() => process.exit(0)) })
