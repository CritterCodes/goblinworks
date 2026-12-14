// The socket proxy: the caller holds no token; the proxy adds its own and drops any the caller sends.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { writeFileSync, existsSync } from 'node:fs'
import { request } from 'node:http'
import { spawn } from 'node:child_process'
import { setTimeout as sleep } from 'node:timers/promises'
import { createHandoff } from '../src/server.mjs'
import { tmp, writeConfig, TOKENS } from './helpers.mjs'

const viaSocket = (socketPath, method, path, body, headers = {}) => new Promise((resolve, reject) => {
  const r = request({ socketPath, method, path, headers: { host: 'handoff', ...(body ? { 'content-type': 'application/json' } : {}), ...headers } }, (res) => {
    let t = ''; res.on('data', (c) => { t += c }); res.on('end', () => resolve({ status: res.statusCode, json: JSON.parse(t) }))
  })
  r.on('error', reject); r.end(body ? JSON.stringify(body) : undefined)
})

test('the proxy signs calls in as its party, and only /api', async () => {
  const dir = tmp()
  const h = createHandoff({ configFile: writeConfig(dir), dataFile: join(dir, 'board.json'), log: () => {} })
  await new Promise((r) => h.server.listen(0, '127.0.0.1', r))
  writeFileSync(join(dir, 'token'), TOKENS.bolin + '\n', { mode: 0o600 })
  const sock = join(dir, 'p.sock')
  const p = spawn(process.execPath, [new URL('../bin/handoff-socket-proxy.mjs', import.meta.url).pathname], {
    env: { ...process.env, HANDOFF_PROXY_SOCKET: sock, HANDOFF_PROXY_TOKEN_FILE: join(dir, 'token'), HANDOFF_UPSTREAM: `http://127.0.0.1:${h.server.address().port}` }, stdio: 'ignore',
  })
  try {
    for (let i = 0; i < 50 && !existsSync(sock); i++) await sleep(50)
    assert.equal((await viaSocket(sock, 'GET', '/api/me')).json.name, 'bolin')
    // a token the caller sends is dropped: still bolin
    assert.equal((await viaSocket(sock, 'GET', '/api/me', null, { authorization: `Bearer ${TOKENS.owner}` })).json.name, 'bolin')
    const r = await viaSocket(sock, 'PUT', '/api/items/pack-1', { state: 'spec_ready', fields: { title: 'T' } })
    assert.equal(r.status, 200); assert.equal(r.json.item.by, 'bolin')
    assert.equal((await viaSocket(sock, 'POST', '/mcp', {})).status, 400)
  } finally {
    p.kill(); h.server.closeAllConnections?.(); await new Promise((r) => h.server.close(r))
  }
})
