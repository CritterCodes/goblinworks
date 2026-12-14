// The MCP endpoint: tools listed, called with each party's rights, errors as tool errors, auth required.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createHandoff } from '../src/server.mjs'
import { tmp, writeConfig, TOKENS } from './helpers.mjs'

async function start() {
  const dir = tmp()
  const h = createHandoff({ configFile: writeConfig(dir), dataFile: join(dir, 'board.json'), log: () => {} })
  await new Promise((r) => h.server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${h.server.address().port}`
  const clients = []
  const as = async (who) => {
    const c = new Client({ name: 'test', version: '0' })
    await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${TOKENS[who]}` } } }))
    clients.push(c)
    return c
  }
  return { url, as, close: async () => { for (const c of clients) await c.close(); h.server.closeAllConnections?.(); await new Promise((r) => h.server.close(r)) } }
}
const data = (r) => JSON.parse(r.content[0].text)

test('the tools are all there', async () => {
  const s = await start()
  const muse = await s.as('muse')
  const names = (await muse.listTools()).tools.map((t) => t.name).sort()
  assert.deepEqual(names, ['board_get', 'board_items', 'board_put', 'decision_add', 'decision_settle', 'decisions_list', 'log', 'message_send', 'messages_read', 'messages_unread', 'whoami', 'get_context', 'get_business_metrics', 'report_submit', 'review_submit', 'reviews_list', 'proposal_submit', 'proposals_list', 'proposal_settle'].sort())
  await s.close()
})

test('a pack handed over through the tools', async () => {
  const s = await start()
  const bolin = await s.as('bolin'), muse = await s.as('muse'), owner = await s.as('owner')
  const call = (c, name, args = {}) => c.callTool({ name, arguments: args })
  let r = await call(bolin, 'board_put', { id: 'pack-1', state: 'spec_ready', fields: { title: 'Tiles', price_usd: 3 }, note: 'spec in' })
  assert.ok(!r.isError); assert.equal(data(r).item.state, 'spec_ready')
  await call(bolin, 'message_send', { to: 'muse', text: 'pack-1 ready', item: 'pack-1' })
  const unread = data(await call(muse, 'messages_unread'))
  assert.equal(unread.messages.length, 1)
  assert.deepEqual(data(await call(muse, 'messages_read', { ids: [unread.messages[0].id] })), { marked: 1 })
  r = await call(muse, 'board_put', { id: 'pack-1', state: 'spec_ready', fields: { price_usd: 1 } })
  assert.equal(r.isError, true)   // review of #36: only a party that may set spec_ready changes its fields
  r = await call(bolin, 'board_put', { id: 'pack-1', state: 'spec_ready', fields: { price_usd: 4 } })
  assert.ok(!r.isError)   // the same state, by its own party: an update
  r = await call(muse, 'board_put', { id: 'pack-1', state: 'zip_uploaded', fields: {} })
  assert.equal(r.isError, true); assert.match(r.content[0].text, /muse may not/)
  r = await call(muse, 'board_put', { id: 'pack-1', state: 'project_created', fields: { url: 'https://x.itch.io/t' } })
  assert.ok(!r.isError)
  assert.equal(data(await call(bolin, 'board_items', { state: 'project_created' })).items[0].id, 'pack-1')
  assert.equal(data(await call(bolin, 'board_get', { id: 'pack-1' })).item.fields.project_created.url, 'https://x.itch.io/t')
  const d = data(await call(muse, 'decision_add', { item: 'pack-1', question: 'Cover art ok?' })).decision
  assert.equal(data(await call(bolin, 'decisions_list')).decisions[0].status, 'open')
  assert.equal((await call(muse, 'decision_settle', { id: d.id, answer: 'yes' })).isError, true)
  assert.equal(data(await call(owner, 'decision_settle', { id: d.id, answer: 'yes' })).decision.status, 'settled')
  assert.ok(data(await call(owner, 'log', {})).log.length >= 5)
  assert.equal(data(await call(muse, 'whoami')).name, 'muse')
  await s.close()
})

test('the MCP needs a token', async () => {
  const s = await start()
  const r = await fetch(`${s.url}/mcp`, { method: 'POST', headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream' }, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/list' }) })
  assert.equal(r.status, 401)
  await s.close()
})
