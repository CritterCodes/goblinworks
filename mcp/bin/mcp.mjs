#!/usr/bin/env node
// The Goblinworks MCP server: node mcp/bin/mcp.mjs. Settings from the environment, filled from the repository's
// git-ignored .env (GOBLIN_MCP_ENV names another file). See mcp/README.md.
import { createServer } from 'node:http'
import { readFileSync } from 'node:fs'
import { dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createMcpHandler, unspecified } from '../src/server.mjs'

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

const everywhere = (a) => `Refusing to listen on every address (${a}): put the MCP behind a reverse proxy or a tunnel on this machine, and listen on 127.0.0.1.`
if (host === '*' || unspecified(host.replace(/^\[(.*)\]$/, '$1'))) { console.error(everywhere(host)); process.exit(2) }
if (!Number.isInteger(port) || port < 1 || port > 65535) { console.error('GOBLIN_MCP_PORT: a port number.'); process.exit(2) }

let handle
try { handle = createMcpHandler({ hubUrl, publicUrl: env.GOBLIN_MCP_PUBLIC_URL || null, log }) } catch (e) { console.error(e.message); process.exit(2) }
const server = createServer((req, res) => { handle(req, res).catch((e) => { log(`mcp: ${e.stack ?? e}`); if (!res.headersSent) { res.writeHead(500); res.end() } }) })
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
for (const s of ['SIGINT', 'SIGTERM']) process.on(s, () => server.close(() => process.exit(0)))
