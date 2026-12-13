// Bolin sees Claude usage (the owner, 2026-12-13, on app 0.28: "also bolin needs access to usage data"): a usage tool
// on his bridge only, read-only, the same data the phones' usage card gets (src/usage.mjs), never a token. Tests first.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { bridgeSettings } from '../src/config.mjs'
import { toolsFor, extraInstructions } from '../src/bridge-tools.mjs'
import { hubLink } from '../src/link.mjs'
import { UsageMonitor } from '../src/usage.mjs'
import { activityOf } from '../src/activity.mjs'
import { closeAfter } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const CHIEF_TOKEN = 'c41ef0123456789abcdef0123456789abcdef9876'
const CHIEF = { session: 'bolin', token: CHIEF_TOKEN, from: ['127.0.0.2'] }
const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), '../../..')

// What Claude Swap's `list --json` may hold beside the readings: none of it may leave the hub (made-up values).
const SECRET = 'sk-ant-oat01-MADEUPSECRETTOKENVALUE'
const REFRESH = 'sk-ant-ort01-MADEUPREFRESHVALUE'
const AT = '2026-12-13T15:00:00Z'
const listing = () => JSON.stringify({ accounts: [
  { number: 1, email: 'pat@example.com', alias: 'work', organizationName: 'Example Org', organizationUuid: 'org-uuid-1234',
    accessToken: SECRET, refreshToken: REFRESH, oauth: { accessToken: SECRET, refreshToken: REFRESH }, active: true,
    usageStatus: 'ok', usage: { fiveHour: { pct: 42, resetsAt: '2026-12-13T18:00:00Z' }, sevenDay: { pct: 61, resetsAt: '2026-12-17T00:00:00Z' } },
    plan: { label: 'Max 20x' }, usageFetchedAt: AT },
  { number: 2, email: 'sam.lee@example.net', token: SECRET, active: false, usageStatus: 'ok',
    usage: { fiveHour: { pct: 3, resetsAt: '2026-12-13T19:00:00Z' }, sevenDay: { pct: 10, resetsAt: '2026-12-18T00:00:00Z' } }, usageFetchedAt: AT },
] })
const monitor = () => new UsageMonitor({ cmd: ['claude-swap', 'list', '--json'], run: async c => c[1] === 'config' ? '{}' : listing(), now: () => Date.parse(AT) + 60_000 })

async function setup({ usage = monitor(), chief = CHIEF } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'chief-usage-'))
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  registry.add({ name: 'demo', dir })
  const hub = createHub({ store, registry, chat: { add: async () => {} }, chief: chief?.session ?? null, usage })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, chief, hosts: ['127.0.0.1'], port: 0, usage }))
  return { hub, base: `127.0.0.1:${srv.port}` }
}

function open(url, headers, localAddress) {
  const ws = new WebSocket(url, { headers, ...(localAddress ? { localAddress } : {}) })
  const frames = [], waiters = []
  ws.on('message', d => {
    const f = JSON.parse(d); frames.push(f)
    for (const w of [...waiters]) if (w.pred(f)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(f) }
  })
  ws.next = pred => { const hit = frames.find(pred); return hit ? Promise.resolve(hit) : new Promise(resolve => waiters.push({ pred, resolve })) }
  ws.opened = new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject); ws.on('unexpected-response', (_, r) => reject(new Error(String(r.statusCode)))) })
  return ws
}
const bridge = async (base, name, { token = TOKEN, from = null } = {}) => {
  const ws = closeAfter(open(`ws://${base}/bridge`, { authorization: `Bearer ${token}`, 'x-goblin-session': name }, from))
  await ws.opened
  return ws
}
const chiefBridge = base => bridge(base, 'bolin', { token: CHIEF_TOKEN, from: '127.0.0.2' })
const phone = async base => {
  const ws = closeAfter(open(`ws://${base}/ws`, { authorization: `Bearer ${TOKEN}` }))
  await ws.opened; ws.send(JSON.stringify({ type: 'hello', since: 0 })); await ws.next(f => f.type === 'ready')
  return ws
}

const chiefSettings = () => bridgeSettings({ GOBLIN_VOICE_SESSION_NAME: 'bolin', GOBLIN_VOICE_HUB_URL: 'ws://100.64.0.1:8790/bridge', GOBLIN_CHIEF_TOKEN: CHIEF_TOKEN, GOBLIN_CHIEF_SESSION: 'bolin' })
const otherSettings = () => bridgeSettings({ GOBLIN_VOICE_TOKEN: TOKEN, GOBLIN_VOICE_SESSION_NAME: 'demo', GOBLIN_CHIEF_SESSION: 'bolin' })

test('usage is the chief\'s tool only, read-only, no arguments; his instructions name it', () => {
  const tool = toolsFor(chiefSettings()).find(t => t.name === 'usage')
  assert.ok(tool, 'the chief has usage')
  assert.deepEqual(tool.inputSchema, { type: 'object', properties: {} })
  assert.match(tool.description, /changes nothing/i)
  assert.ok(!toolsFor(otherSettings()).some(t => t.name === 'usage'), 'no other session has it')
  assert.match(extraInstructions(chiefSettings()), /`usage`/)
  assert.ok(!/`usage`/.test(extraInstructions(otherSettings())))
  // a read, not a step on his live line
  assert.equal(activityOf({ hook_event_name: 'PreToolUse', tool_name: 'mcp__goblin-voice__usage' }), null)
})

test('allowed without a prompt by default: the launcher and .env.example', () => {
  const launcher = readFileSync(join(ROOT, 'voice/server/bin/voice-session.sh'), 'utf8')
  assert.match(launcher.match(/ALLOWED_TOOLS="\$\{GOBLIN_VOICE_ALLOWED_TOOLS:-([^}]*)\}"/)[1], /(^|,)mcp__goblin-voice__usage(,|$)/)
  const example = readFileSync(join(ROOT, '.env.example'), 'utf8')
  assert.match(example.match(/^GOBLIN_VOICE_ALLOWED_TOOLS=(.*)$/m)[1], /(^|,)mcp__goblin-voice__usage(,|$)/)
})

test('his bridge asks; he gets what the phones\' usage card gets, and never a token, an email or an organization', async () => {
  const { base } = await setup()
  const b = await chiefBridge(base)
  b.send(JSON.stringify({ type: 'usage?', call: 7 }))
  const r = await b.next(f => f.type === 'usageNow')
  assert.equal(r.call, 7); assert.equal(r.error, undefined)
  assert.equal(r.usage.type, 'usage'); assert.equal(r.usage.available, true)
  assert.deepEqual(r.usage.accounts.map(a => [a.label, a.active, a.fiveHour.pct, a.sevenDay.pct]), [['work', true, 42, 61], ['sam.lee', false, 3, 10]])
  // the same as a phone's usage? (asked after, the hub's frame of the same minute)
  const p = await phone(base)
  p.send(JSON.stringify({ type: 'usage?' }))
  const pf = await p.next(f => f.type === 'usage')
  assert.deepEqual(r.usage.accounts, pf.accounts)
  const raw = JSON.stringify(r)
  for (const never of [SECRET, REFRESH, 'pat@example.com', 'sam.lee@example.net', 'Example Org', 'org-uuid-1234', TOKEN, CHIEF_TOKEN, 'accessToken', 'refreshToken'])
    assert.ok(!raw.includes(never), `never ${never}`)
})

test('no usage source on the hub: available false, said plainly', async () => {
  const { base } = await setup({ usage: null })
  const b = await chiefBridge(base)
  b.send(JSON.stringify({ type: 'usage?', call: 1 }))
  const r = await b.next(f => f.type === 'usageNow')
  assert.deepEqual(r.usage, { type: 'usage', available: false })
})

test('refused from any bridge but the chief\'s', async () => {
  const { base } = await setup()
  const demo = await bridge(base, 'demo')
  demo.send(JSON.stringify({ type: 'usage?', call: 1 }))
  const r = await demo.next(f => f.type === 'usageNow')
  assert.match(r.error, /only the chief/i)
  assert.equal(r.usage, undefined)
})

test('the link: usage() resolves with the hub\'s answer', async () => {
  const { base } = await setup()
  // not connected yet (connect() never called)
  const l = hubLink({ url: `ws://${base}/bridge`, headers: { authorization: `Bearer ${CHIEF_TOKEN}`, 'x-goblin-session': 'bolin' },
    deliver: async () => true, log: () => {} })
  try {
    assert.equal(typeof l.usage, 'function')
    // not connected: said, nothing kept
    assert.match((await l.usage()).error, /not reachable/i)
  } finally { l.stop() }
})
