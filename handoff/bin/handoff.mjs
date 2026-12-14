#!/usr/bin/env node
// Starts the hand-off board. Settings come from the environment (set them in the service; see README.md):
//   HANDOFF_CONFIG      the parties file (default ./handoff.json)
//   HANDOFF_DATA        the board's JSON file (default ./data/board.json)
//   HANDOFF_HOST        default 127.0.0.1 (keep it local; put an HTTPS proxy in front)
//   HANDOFF_PORT        default 8787
//   HANDOFF_TRUST_PROXY 1: take the caller's address from X-Forwarded-For on calls from this machine (Tailscale
//                       Funnel or a reverse proxy here); leave it off when nothing in front adds that header
import { createHandoff } from '../src/server.mjs'

const env = process.env
const host = env.HANDOFF_HOST || '127.0.0.1'
const port = Number(env.HANDOFF_PORT || 8787)
let h
try {
  h = createHandoff({
    configFile: env.HANDOFF_CONFIG || 'handoff.json',
    dataFile: env.HANDOFF_DATA || 'data/board.json',
    trustProxy: env.HANDOFF_TRUST_PROXY === '1',
  })
} catch (e) { console.error(`handoff: ${e.message}`); process.exit(1) }
h.server.listen(port, host, () => console.log(`handoff: listening on http://${host}:${port} (MCP at /mcp, API at /api)`))
const stop = () => { h.server.close(); setTimeout(() => process.exit(0), 2000).unref() }
process.on('SIGTERM', stop); process.on('SIGINT', stop)
