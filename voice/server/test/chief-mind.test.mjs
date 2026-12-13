// The chief's "Mind" (DECISIONS 95, 2026-12-13, the owner by voice: "its still hard to see in bolins mind, I still feel
// like hes idle a lot but there's no way to know", then "i want it"): a timer on his machine PUTs a small status to
// /chief/mind (his token, from his address); the hub keeps the latest in memory and a file, cleaned like his other
// words; the owner's token reads it (GET) and the phones get it on their socket. Tests first (sign-in and tokens).
//
// "Remote" here is 127.0.0.2 (Linux routes all of 127/8 to loopback; the hub does not count it as this machine).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import http from 'node:http'
import WebSocket from 'ws'
import { mkdtempSync, readFileSync, writeFileSync, statSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { chiefHttpAccess } from '../src/auth.mjs'
import { ChiefMind, cleanMind, MIND_STATES, MIND_STEP_MAX, MIND_JOBS_MAX, MIND_RECENT_MS, MIND_STALE_MS } from '../src/chief-mind.mjs'
import { until, closeAfter } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const CHIEF_TOKEN = 'c41ef0123456789abcdef0123456789abcdef9876'
const CHIEF = { session: 'bolin', token: CHIEF_TOKEN, from: ['127.0.0.2'] }
const tmp = () => mkdtempSync(join(tmpdir(), 'chief-mind-'))
const T0 = Date.parse('2026-12-13T18:00:00Z')

// ---- who may write it (src/auth.mjs) ----

const may = (over = {}, chief = CHIEF) => chiefHttpAccess({ address: '127.0.0.2', authorization: `Bearer ${CHIEF_TOKEN}`, method: 'PUT', path: '/chief/mind', ...over }, chief)

test('his token PUTs /chief/mind from his address; nothing else on that path, nor from elsewhere', () => {
  assert.equal(may(), true)
  for (const method of ['GET', 'POST', 'DELETE']) assert.equal(may({ method }), false, method)
  for (const path of ['/chief/mind/', '/chief/mind/x', '/chief/minds', '/chief']) assert.equal(may({ path }), false, path)
  assert.equal(may({ address: '127.0.0.3' }), false)
  assert.equal(may({ address: '127.0.0.1' }), false, 'never this machine')
  assert.equal(may({ authorization: `Bearer ${TOKEN}` }), false)
  assert.equal(may({}, null), false)
})

// ---- the status, cleaned (src/chief-mind.mjs) ----

test('a status: its state one of the five, times kept as ms, numbers whole, unknown fields dropped', () => {
  assert.deepEqual(MIND_STATES, ['working', 'codex', 'idle', 'out of usage', 'codex-chat'])
  const m = cleanMind({ state: 'working', since: '2026-12-13T17:50:00Z', step: 'listing Winter on Etsy', idleMinutes: 0, inProgress: 2,
    at: T0 - 1000, codexJobs: [{ started: T0 - 60_000, what: 'goblin-goods: photos' }], secret: 'x' }, T0)
  assert.deepEqual(m, { state: 'working', since: Date.parse('2026-12-13T17:50:00Z'), step: 'listing Winter on Etsy',
    codexJobs: [{ started: T0 - 60_000, what: 'goblin-goods: photos' }], idleMinutes: 0, inProgress: 2, at: T0 - 1000, receivedAt: T0 })
  // only the state is needed
  assert.deepEqual(cleanMind({ state: 'idle' }, T0), { state: 'idle', since: null, step: '', codexJobs: [], idleMinutes: null, inProgress: null, at: T0, receivedAt: T0 })
  assert.equal(cleanMind({ state: 'idle', idleMinutes: 18.6 }, T0).idleMinutes, 19)
})

test('refused (400): not an object, an unknown state, numbers that are not numbers, jobs that are not a list', () => {
  for (const body of [null, [], 'idle', 7, {}, { state: 'asleep' }, { state: 'WORKING' }, { state: 'idle', idleMinutes: 'ten' },
    { state: 'idle', idleMinutes: -1 }, { state: 'idle', inProgress: 1.5 }, { state: 'idle', inProgress: -2 }, { state: 'codex', codexJobs: 'two' },
    { state: 'codex', codexJobs: [7] }, { state: 'idle', step: 12 }, { state: 'idle', since: {} }]) {
    assert.throws(() => cleanMind(body, T0), e => e.status === 400, JSON.stringify(body))
  }
})

test('his words cleaned: tags gone, control and bidi characters spaces, zero-width gone, lengths capped, at most so many jobs', () => {
  const m = cleanMind({ state: 'codex', step: 'a<script>alert(1)</script>b‮\u0007c​d\n e', codexJobs: Array.from({ length: 30 }, (_, i) => ({ started: T0, what: `job <b>${i}</b>` })) }, T0)
  assert.equal(m.step, 'a alert(1) b c d e')
  assert.equal(m.codexJobs.length, MIND_JOBS_MAX)
  assert.equal(m.codexJobs[3].what, 'job 3')
  assert.equal([...cleanMind({ state: 'working', step: 'x'.repeat(5000) }, T0).step].length, MIND_STEP_MAX)
  // "<<b>script>" leaves no "<script>"
  assert.doesNotMatch(cleanMind({ state: 'working', step: '<<b>script>' }, T0).step, /<script/)
})

test('times: `at` kept only near when it came (else when it came); `since` and a job\'s start never in the future, never ancient', () => {
  assert.equal(cleanMind({ state: 'idle', at: T0 + 60 * 60_000 }, T0).at, T0)
  assert.equal(cleanMind({ state: 'idle', at: T0 - 40 * 24 * 3600_000 }, T0).at, T0)
  assert.equal(cleanMind({ state: 'idle', at: new Date(T0 - 5000).toISOString() }, T0).at, T0 - 5000)
  assert.equal(cleanMind({ state: 'idle', since: T0 + 60 * 60_000 }, T0).since, null)
  assert.equal(cleanMind({ state: 'idle', since: 'yesterday-ish' }, T0).since, null)
  assert.equal(cleanMind({ state: 'codex', codexJobs: [{ started: 'soon', what: 'x' }] }, T0).codexJobs[0].started, null)
})

test('the steps of the last 15 minutes: each new step once, oldest dropped; stale after 10 minutes without a status', () => {
  let t = T0
  const mind = new ChiefMind({ now: () => t })
  assert.equal(mind.get(), null)
  mind.put({ state: 'working', step: 'reading the runner log' })
  t += 60_000
  mind.put({ state: 'working', step: 'reading the runner log' })
  t += 60_000
  mind.put({ state: 'working', step: 'listing Winter on Etsy' })
  t += 60_000
  mind.put({ state: 'idle', idleMinutes: 0 })
  const m = mind.get()
  assert.equal(m.state, 'idle')
  assert.deepEqual(m.recent.map(r => r.step), ['listing Winter on Etsy', 'reading the runner log'], 'newest first, each once, no empty step')
  assert.deepEqual(m.recent.map(r => r.at), [T0 + 120_000, T0])
  assert.equal(m.stale, false)
  t = T0 + 180_000 + MIND_STALE_MS + 1
  assert.equal(mind.get().stale, true)
  t = T0 + 120_000 + MIND_RECENT_MS + 1
  assert.deepEqual(mind.get().recent, [], 'older than 15 minutes: gone')
})

test('kept in a file (0600) and read back; a file that can\'t be read is set aside', () => {
  const dir = tmp()
  const file = join(dir, 'chief-mind.json')
  let t = T0
  new ChiefMind({ file, now: () => t }).put({ state: 'codex', step: 'waiting on Codex', codexJobs: [{ started: T0, what: 'tests' }] })
  assert.equal(statSync(file).mode & 0o777, 0o600)
  t += 1000
  const back = new ChiefMind({ file, now: () => t }).get()
  assert.equal(back.state, 'codex')
  assert.deepEqual(back.codexJobs, [{ started: T0, what: 'tests' }])
  assert.deepEqual(back.recent.map(r => r.step), ['waiting on Codex'])
  writeFileSync(file, '{not json')
  const logs = []
  assert.equal(new ChiefMind({ file, now: () => t, log: l => logs.push(l) }).get(), null)
  assert.ok(readdirSync(dir).some(f => f.startsWith('chief-mind.json.corrupt-')))
  assert.equal(logs.length, 1)
  // a file someone edited by hand is cleaned as it is read
  writeFileSync(file, JSON.stringify({ mind: { state: 'working', step: '<i>hi</i>', receivedAt: t }, recent: [{ at: t, step: '<b>x</b>' }, { at: 'x', step: 7 }] }))
  const edited = new ChiefMind({ file, now: () => t }).get()
  assert.equal(edited.step, 'hi')
  assert.deepEqual(edited.recent, [{ at: t, step: 'x' }])
})

// ---- over the wire ----

async function setup({ chief = CHIEF, now = Date.now } = {}) {
  const dir = tmp()
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  registry.add({ name: 'demo', dir })
  const mind = chief ? new ChiefMind({ file: join(dir, 'chief-mind.json'), now }) : null
  const hub = createHub({ store, registry, chief: chief?.session ?? null, mind, now })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, chief, hosts: ['127.0.0.1'], port: 0 }))
  return { hub, mind, port: srv.port, base: `127.0.0.1:${srv.port}` }
}

function request(port, { method = 'GET', path = '/chief/mind', body = null, raw = null, token = CHIEF_TOKEN, from = '127.0.0.2' } = {}) {
  return new Promise((resolve, reject) => {
    const data = raw ?? (body == null ? '' : JSON.stringify(body))
    const req = http.request({ host: '127.0.0.1', port, method, path, localAddress: from,
      headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'content-length': Buffer.byteLength(data) } }, res => {
      const out = []
      res.on('data', c => out.push(c))
      res.on('end', () => { const s = Buffer.concat(out).toString('utf8'); resolve({ status: res.statusCode, body: s ? JSON.parse(s) : null }) })
    })
    req.on('error', reject)
    req.end(data)
  })
}

async function phone(base) {
  const ws = new WebSocket(`ws://${base}/ws`, { headers: { authorization: `Bearer ${TOKEN}` } })
  const frames = []
  ws.on('message', d => frames.push(JSON.parse(d)))
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
  ws.frames = frames
  ws.send(JSON.stringify({ type: 'hello', since: 0 }))
  await until(() => frames.some(f => f.type === 'ready'), 'ready')
  return ws
}

test('he PUTs his status; the owner reads it; the phones get it after hello and on each PUT', async () => {
  const { port, base } = await setup()
  const p = await phone(base)
  assert.deepEqual(p.frames.find(f => f.type === 'chiefMind'), { type: 'chiefMind', mind: null }, 'nothing yet, said')
  const put = await request(port, { method: 'PUT', body: { state: 'working', step: 'listing Winter on Etsy', inProgress: 1 } })
  assert.equal(put.status, 200)
  assert.equal(put.body.ok, true)
  const got = await until(() => p.frames.find(f => f.type === 'chiefMind' && f.mind), 'the pushed status')
  assert.equal(got.mind.state, 'working')
  assert.equal(got.mind.step, 'listing Winter on Etsy')
  assert.equal(got.mind.stale, false)
  const read = await request(port, { token: TOKEN, from: '127.0.0.1' })
  assert.equal(read.status, 200)
  assert.equal(read.body.mind.state, 'working')
  assert.deepEqual(read.body.mind.recent.map(r => r.step), ['listing Winter on Etsy'])
  // a phone that comes later gets the latest after hello
  const q = await phone(base)
  assert.equal(q.frames.find(f => f.type === 'chiefMind').mind.step, 'listing Winter on Etsy')
})

test('only the chief writes it, only the owner reads it; a bad status is said (400) and changes nothing', async () => {
  const { port } = await setup()
  assert.equal((await request(port, { method: 'PUT', body: { state: 'idle' }, token: TOKEN, from: '127.0.0.1' })).status, 403, 'the owner\'s token does not write it')
  assert.equal((await request(port, { method: 'PUT', body: { state: 'idle' }, from: '127.0.0.3' })).status, 401, 'not from his address')
  assert.equal((await request(port, { method: 'PUT', body: { state: 'idle' }, token: 'nope' })).status, 401)
  assert.equal((await request(port, {})).status, 401, 'his token does not read it')
  assert.equal((await request(port, { method: 'PUT', body: { state: 'asleep' } })).status, 400)
  assert.equal((await request(port, { method: 'PUT', raw: '{nope' })).status, 400)
  assert.equal((await request(port, { method: 'PUT', raw: JSON.stringify({ state: 'idle', step: 'x'.repeat(20_000) }) })).status, 400, 'a body past its size')
  const read = await request(port, { token: TOKEN, from: '127.0.0.1' })
  assert.deepEqual(read.body, { mind: null })
})

test('a hub with no chief: nothing to write, nothing to read, null to the phones', async () => {
  const { port, base } = await setup({ chief: null })
  assert.equal((await request(port, { method: 'PUT', body: { state: 'idle' }, token: TOKEN, from: '127.0.0.1' })).status, 403)
  assert.deepEqual((await request(port, { token: TOKEN, from: '127.0.0.1' })).body, { mind: null })
  const p = await phone(base)
  assert.deepEqual(p.frames.find(f => f.type === 'chiefMind'), { type: 'chiefMind', mind: null })
})

test('the README documents the route and its body', () => {
  const readme = readFileSync(new URL('../README.md', import.meta.url), 'utf8')
  assert.match(readme, /PUT \/chief\/mind/)
  for (const field of ['state', 'since', 'step', 'codexJobs', 'idleMinutes', 'inProgress', 'at']) assert.match(readme, new RegExp(`\\b${field}\\b`))
})
