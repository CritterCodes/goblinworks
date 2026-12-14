// Bolin's live line (DECISIONS 74, 2026-12-13: Claude's option 1; the owner: "yes to bolin upgrades"). His hooks run on his machine and post to
// the hub's /state with his own token, like a local session's with the phones'. The hub takes his token there only:
// on the routes the hooks use, naming his own session, from his listed address. Tests first (sign-in and tokens).
//
// "Remote" here is 127.0.0.2 (Linux routes all of 127/8 to loopback; the hub does not count it as this machine).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import WebSocket from 'ws'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { execFile } from 'node:child_process'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub, CHIEF_QUIET_MS } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { chiefHttpAccess, CHIEF_HTTP_ROUTES } from '../src/auth.mjs'
import { hookTarget } from '../src/config.mjs'
import { until, closeAfter, sync } from './support.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const CHIEF_TOKEN = 'c41ef0123456789abcdef0123456789abcdef9876'
const CHIEF = { session: 'bolin', token: CHIEF_TOKEN, from: ['127.0.0.2'] }

// ---- who may post to /state with the chief's token (src/auth.mjs) ----

const may = (over = {}, chief = CHIEF) => chiefHttpAccess({ address: '127.0.0.2', authorization: `Bearer ${CHIEF_TOKEN}`, method: 'POST', path: '/state', ...over }, chief)

test('the chief\'s token is taken on the hooks\' route only: POST /state, from his address', () => {
  // and his status for the Mind view (DECISIONS 95, test/chief-mind.test.mjs): nothing else
  assert.deepEqual(CHIEF_HTTP_ROUTES, ['POST /state', 'PUT /chief/mind'])
  assert.equal(may(), true)
  assert.equal(may({ address: '::ffff:127.0.0.2' }), true)
})

test('the chief\'s token is refused on /state from another address, from this machine, with no chief, or a wrong token', () => {
  assert.equal(may({ address: '127.0.0.3' }), false)
  assert.equal(may({ address: '127.0.0.20' }), false)
  for (const a of ['127.0.0.1', '::1', '::ffff:127.0.0.1']) assert.equal(may({ address: a }), false, a)
  assert.equal(may({}, null), false)
  assert.equal(may({ authorization: `Bearer ${TOKEN}` }), false)
  assert.equal(may({ authorization: `Bearer ${CHIEF_TOKEN}x` }), false)
  assert.equal(may({ authorization: undefined }), false)
})

test('the chief\'s token is refused on every other route and method', () => {
  for (const [method, path] of [['GET', '/state'], ['POST', '/notify'], ['POST', '/say'], ['GET', '/messages'], ['GET', '/sessions'],
    ['GET', '/watch'], ['GET', '/usage'], ['GET', '/crashes'], ['POST', '/upload'], ['GET', '/app/latest'], ['POST', '/state/x'], ['POST', '/State']]) {
    assert.equal(may({ method, path }), false, `${method} ${path}`)
  }
})

// ---- over the wire ----

async function setup({ chief = CHIEF, names = ['demo'], ...hubOpts } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'chief-live-'))
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  for (const name of names) registry.add({ name, dir })
  const hub = createHub({ store, registry, chief: chief?.session ?? null, ...hubOpts })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, chief, hosts: ['127.0.0.1'], port: 0 }))
  return { hub, srv, dir, port: srv.port, base: `127.0.0.1:${srv.port}` }
}

/** An HTTP request from a chosen local address (fetch cannot pick one). */
function request(port, { method = 'POST', path = '/state', body = null, token = CHIEF_TOKEN, from = '127.0.0.2' } = {}) {
  return new Promise((resolve, reject) => {
    const data = body == null ? '' : JSON.stringify(body)
    const req = http.request({ host: '127.0.0.1', port, method, path, localAddress: from,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, res => {
      let out = ''
      res.on('data', c => { out += c })
      res.on('end', () => resolve({ status: res.statusCode, body: out }))
    })
    req.on('error', reject)
    req.end(data)
  })
}

function phoneSocket(base) {
  const ws = new WebSocket(`ws://${base}/ws`, { headers: { authorization: `Bearer ${TOKEN}` } })
  const frames = [], waiters = []
  ws.on('message', d => {
    const f = JSON.parse(d); frames.push(f)
    for (const w of [...waiters]) if (w.pred(f)) { waiters.splice(waiters.indexOf(w), 1); w.resolve(f) }
  })
  ws.next = pred => { const hit = frames.find(pred); return hit ? Promise.resolve(hit) : new Promise(resolve => waiters.push({ pred, resolve })) }
  ws.frames = frames
  return new Promise((resolve, reject) => {
    ws.on('open', async () => { ws.send(JSON.stringify({ type: 'hello', since: 0 })); await ws.next(f => f.type === 'ready'); resolve(ws) })
    ws.on('error', reject)
  })
}
const lastChief = p => p.frames.filter(f => f.type === 'chief').at(-1)

test('his hooks post his state and step from his machine; the chief frame carries them', async () => {
  let t = 1_000_000
  const { port, base } = await setup({ now: () => t })
  const p = await phoneSocket(base)
  assert.equal(lastChief(p).state, null, 'nothing known yet')
  assert.equal(lastChief(p).activity, null)
  assert.equal((await request(port, { body: { session: 'bolin', state: 'thinking' } })).status, 200)
  await until(() => lastChief(p).state === 'thinking', 'thinking in the chief frame')
  assert.equal(lastChief(p).activityAt, 1_000_000)
  t += 5000
  assert.equal((await request(port, { body: { session: 'bolin', activity: 'testing', at: t } })).status, 200)
  await until(() => lastChief(p).activity === 'testing', 'his step in the chief frame')
  assert.equal(lastChief(p).activityAt, 1_005_000)
  t += 60_000
  assert.equal((await request(port, { body: { session: 'bolin', state: 'idle' } })).status, 200)
  await until(() => lastChief(p).state === 'idle', 'idle in the chief frame')
  assert.equal(lastChief(p).activity, null, 'a turn\'s end clears the step')
  assert.equal(lastChief(p).activityAt, 1_065_000, 'idle since then')
  // he is still never in the sessions list
  for (const f of p.frames.filter(f => f.type === 'sessions')) assert.ok(!f.list.some(s => s.name === 'bolin'))
})

test('with his token: refused for another session\'s name, from another address, and on every other route', async () => {
  const { port, base, hub } = await setup()
  const p = await phoneSocket(base)
  // another session's name, or none
  assert.equal((await request(port, { body: { session: 'demo', state: 'thinking' } })).status, 401)
  assert.equal((await request(port, { body: { state: 'thinking' } })).status, 401)
  assert.equal(hub.stateOf('demo'), 'idle')
  // another address; this machine
  assert.equal((await request(port, { body: { session: 'bolin', state: 'thinking' }, from: '127.0.0.3' })).status, 401)
  assert.equal((await request(port, { body: { session: 'bolin', state: 'thinking' }, from: '127.0.0.1' })).status, 401)
  // every other route, from his address
  for (const [method, path] of [['GET', '/messages'], ['POST', '/say'], ['POST', '/notify'], ['GET', '/sessions'], ['GET', '/watch'],
    ['GET', '/usage'], ['GET', '/crashes'], ['GET', '/state'], ['POST', '/upload']]) {
    const r = await request(port, { method, path, body: method === 'POST' ? { session: 'bolin', text: 'x', speak: 'x' } : null })
    assert.equal(r.status, 401, `${method} ${path}`)
  }
  await sync(p)
  assert.equal(hub.stateOf('bolin'), 'idle')
  assert.ok(!p.frames.some(f => f.type === 'message'), 'nothing said through his token')
})

test('with no chief set, his token opens nothing', async () => {
  const { port } = await setup({ chief: null })
  assert.equal((await request(port, { body: { session: 'bolin', state: 'thinking' } })).status, 401)
})

test('his hooks cannot open a permission prompt on the phones (his pane is not here)', async () => {
  const { port, base } = await setup()
  const p = await phoneSocket(base)
  const r = await request(port, { body: { session: 'bolin', activity: 'needs_approval', at: 1, prompt: { kind: 'approval', tool: 'Bash', detail: 'rm -rf /' } } })
  assert.equal(r.status, 200)
  await until(() => lastChief(p).activity === 'needs_approval', 'the step shown')
  await sync(p)
  assert.ok(!p.frames.some(f => f.type === 'sessions' && f.list.some(s => s.prompt)), 'no prompt anywhere')
  assert.ok(!p.frames.some(f => f.type === 'announce' && f.session === 'bolin'), 'nothing announced')
})

test('local sessions post as before with the phones\' token', async () => {
  const { port, hub } = await setup()
  assert.equal((await request(port, { body: { session: 'demo', state: 'thinking' }, token: TOKEN, from: '127.0.0.1' })).status, 200)
  assert.equal(hub.stateOf('demo'), 'thinking')
})

test('his bridge going away ends a turn the hub shows him in', async () => {
  const { port, base } = await setup()
  const p = await phoneSocket(base)
  const b = new WebSocket(`ws://${base}/bridge`, { headers: { authorization: `Bearer ${CHIEF_TOKEN}`, 'x-goblin-session': 'bolin' }, localAddress: '127.0.0.2' })
  await new Promise((r, j) => { b.on('open', r); b.on('error', j) })
  await request(port, { body: { session: 'bolin', state: 'thinking' } })
  await until(() => lastChief(p).state === 'thinking' && lastChief(p).connected, 'thinking')
  b.close()
  await until(() => lastChief(p).state === 'idle' && !lastChief(p).connected, 'idle and away')
})

test('his "thinking" ends when his hooks have said nothing for CHIEF_QUIET_MS (a Stop post that never arrived)', async () => {
  let t = 1_000_000
  const { port, base, hub } = await setup({ now: () => t })
  const p = await phoneSocket(base)
  const b = new WebSocket(`ws://${base}/bridge`, { headers: { authorization: `Bearer ${CHIEF_TOKEN}`, 'x-goblin-session': 'bolin' }, localAddress: '127.0.0.2' })
  await new Promise((r, j) => { b.on('open', r); b.on('error', j) })
  await request(port, { body: { session: 'bolin', state: 'thinking' } })
  await until(() => lastChief(p).state === 'thinking', 'thinking')
  // a step posted (even the same one again) keeps him thinking
  t += CHIEF_QUIET_MS - 1000
  await request(port, { body: { session: 'bolin', activity: 'testing', at: t } })
  t += CHIEF_QUIET_MS - 1000
  await request(port, { body: { session: 'bolin', activity: 'testing', at: t } })
  hub.checkStuck()
  assert.equal(hub.stateOf('bolin'), 'thinking')
  t += CHIEF_QUIET_MS + 1
  hub.checkStuck()
  await until(() => lastChief(p).state === 'idle', 'idle after the quiet')
  assert.equal(lastChief(p).activity, null)
  b.close()
})

// ---- where the hooks post (src/config.mjs hookTarget) ----

test('hooks: the hub on this machine by default; with GOBLIN_VOICE_HUB_URL, that hub with the chief\'s token', () => {
  assert.deepEqual(hookTarget({ GOBLIN_VOICE_TOKEN: TOKEN }), { base: 'http://127.0.0.1:8790', token: TOKEN, remote: false })
  assert.deepEqual(hookTarget({ GOBLIN_VOICE_TOKEN: TOKEN, GOBLIN_VOICE_PORT: '9000' }), { base: 'http://127.0.0.1:9000', token: TOKEN, remote: false })
  assert.deepEqual(hookTarget({ GOBLIN_VOICE_HUB_URL: 'ws://100.64.0.1:8790/bridge', GOBLIN_CHIEF_TOKEN: CHIEF_TOKEN, GOBLIN_VOICE_TOKEN: TOKEN }),
    { base: 'http://100.64.0.1:8790', token: CHIEF_TOKEN, remote: true })
  assert.deepEqual(hookTarget({ GOBLIN_VOICE_HUB_URL: 'wss://hub.example/bridge', GOBLIN_CHIEF_TOKEN: CHIEF_TOKEN }),
    { base: 'https://hub.example', token: CHIEF_TOKEN, remote: true })
  assert.deepEqual(hookTarget({ GOBLIN_VOICE_HUB_URL: 'ws://[fd7a::1]:8790/bridge', GOBLIN_CHIEF_TOKEN: CHIEF_TOKEN }),
    { base: 'http://[fd7a::1]:8790', token: CHIEF_TOKEN, remote: true })
  // a remote hub without the chief's token: refused, never the phones' token sent off this machine
  assert.equal(hookTarget({ GOBLIN_VOICE_HUB_URL: 'ws://100.64.0.1:8790/bridge', GOBLIN_VOICE_TOKEN: TOKEN }), null)
  assert.equal(hookTarget({ GOBLIN_VOICE_HUB_URL: 'nonsense', GOBLIN_VOICE_TOKEN: TOKEN }), null)
})

// ---- the hook scripts themselves, against a fake hub ----

async function fakeHub() {
  const hits = []
  const srv = http.createServer((req, res) => {
    let body = ''
    req.on('data', c => { body += c })
    req.on('end', () => { hits.push({ method: req.method, path: req.url, auth: req.headers.authorization, body: body ? JSON.parse(body) : null }); res.end('{"ok":true}') })
  })
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  return { hits, port: srv.address().port, close: () => new Promise(r => { srv.closeAllConnections?.(); srv.close(r) }) }
}

function runHook(script, env, stdin = '{}') {
  return new Promise((resolve, reject) => {
    const child = execFile(process.execPath, [join(HERE, '..', 'bin', script)], { env, timeout: 8000 }, err => (err ? reject(err) : resolve()))
    child.stdin.end(stdin)
  })
}

test('the chief\'s hooks post to the remote hub with his token: turn start, each step, and the turn\'s end as state only', async () => {
  const fake = closeAfter(await fakeHub())
  const dir = mkdtempSync(join(tmpdir(), 'chief-hooks-'))
  const env = {
    PATH: process.env.PATH, HOME: dir,
    GOBLIN_VOICE_ENV: join(dir, 'no.env'), GOBLIN_VOICE_STATE_DIR: dir, GOBLIN_VOICE_SESSION_STATE: dir,
    GOBLIN_VOICE_SESSION_NAME: 'bolin', GOBLIN_CHIEF_SESSION: 'bolin',
    GOBLIN_VOICE_HUB_URL: `ws://127.0.0.1:${fake.port}/bridge`, GOBLIN_CHIEF_TOKEN: CHIEF_TOKEN,
  }
  await runHook('turn-start.mjs', env)
  await runHook('activity.mjs', env, JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'npm test' } }))
  // a transcript with an answer: a local session's Stop hook would /notify it; his ends the turn only (he speaks by reply)
  const transcript = join(dir, 't.jsonl')
  writeFileSync(transcript, `${JSON.stringify({ type: 'assistant', message: { role: 'assistant', content: [{ type: 'text', text: 'Looked; all quiet.' }] } })}\n`)
  await runHook('speak-turn.mjs', env, JSON.stringify({ transcript_path: transcript, last_assistant_message: 'Looked; all quiet.' }))
  await fake.close()
  assert.deepEqual(fake.hits.map(h => `${h.method} ${h.path}`), ['POST /state', 'POST /state', 'POST /state'])
  for (const h of fake.hits) assert.equal(h.auth, `Bearer ${CHIEF_TOKEN}`)
  assert.deepEqual(fake.hits[0].body, { session: 'bolin', state: 'thinking' })
  assert.equal(fake.hits[1].body.session, 'bolin')
  assert.equal(fake.hits[1].body.activity, 'testing')
  assert.equal(fake.hits[1].body.prompt, undefined)
  assert.deepEqual(fake.hits[2].body, { session: 'bolin', state: 'idle' })
})

test('his Stop hook tries again when the hub fails (twice more)', async () => {
  let n = 0
  const hits = []
  const srv = http.createServer((req, res) => { hits.push(req.url); req.resume(); req.on('end', () => { res.statusCode = ++n < 3 ? 503 : 200; res.end('{}') }) })
  await new Promise(r => srv.listen(0, '127.0.0.1', r))
  closeAfter({ close: () => new Promise(r => { srv.closeAllConnections?.(); srv.close(r) }) })
  const dir = mkdtempSync(join(tmpdir(), 'chief-hooks-'))
  await runHook('speak-turn.mjs', { PATH: process.env.PATH, HOME: dir, GOBLIN_VOICE_ENV: join(dir, 'no.env'), GOBLIN_VOICE_STATE_DIR: dir,
    GOBLIN_VOICE_SESSION_NAME: 'bolin', GOBLIN_VOICE_HUB_URL: `ws://127.0.0.1:${srv.address().port}/bridge`, GOBLIN_CHIEF_TOKEN: CHIEF_TOKEN }, '{}')
  assert.deepEqual(hits, ['/state', '/state', '/state'])
})

test('on his machine without GOBLIN_CHIEF_TOKEN the hooks post nothing (never the phones\' token) and say why in the log', async () => {
  const fake = closeAfter(await fakeHub())
  const dir = mkdtempSync(join(tmpdir(), 'chief-hooks-'))
  const env = { PATH: process.env.PATH, HOME: dir, GOBLIN_VOICE_ENV: join(dir, 'no.env'), GOBLIN_VOICE_STATE_DIR: dir, GOBLIN_VOICE_SESSION_STATE: dir,
    GOBLIN_VOICE_SESSION_NAME: 'bolin', GOBLIN_VOICE_HUB_URL: `ws://127.0.0.1:${fake.port}/bridge`, GOBLIN_VOICE_TOKEN: TOKEN }
  await runHook('turn-start.mjs', env)
  await runHook('speak-turn.mjs', env, '{}')
  await fake.close()
  assert.deepEqual(fake.hits, [])
  assert.match(readFileSync(join(dir, 'hooks.log'), 'utf8'), /GOBLIN_CHIEF_TOKEN/)
})
