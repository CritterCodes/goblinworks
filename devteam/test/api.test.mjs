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

const DIR = mkdtempSync(join(tmpdir(), 'gw-api-'))
after(() => rmSync(DIR, { recursive: true, force: true }))
const OWNER = 'o'.repeat(20) + 'wner-token-for-tests-0123456789'
const REPORT = fileURLToPath(new URL('../bin/report.mjs', import.meta.url))

for (const [kind, openKind] of storageKinds(DIR)) {
async function hub({ projects = ['demo', 'other'], storeFor = null, now } = {}) {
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
  const handle = createRequestsApi({ book, storeFor: open, owner: { token: OWNER, name: 'The owner' }, secret, log: process.env.API_LOG ? console.error : () => {}, ...(now ? { now } : {}) })
  const server = createServer(async (req, res) => { if (!(await handle(req, res, new URL(req.url, 'http://x')))) { res.writeHead(418); res.end() } })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  const call = async (method, path, token, body, headers = {}) => {
    const r = await fetch(`${base}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json', ...headers }, body: body === undefined ? undefined : typeof body === 'string' ? body : JSON.stringify(body) })
    return { status: r.status, body: await r.json().catch(() => null) }
  }
  return { book, storage, state, secret, base, call, dir, stores, close: async () => { server.close(); await storage.close({ drop: true }) } }
}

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
  const shipped = await h.call('POST', '/projects/demo/requests/1/ship', OWNER)
  assert.equal(shipped.status, 200); assert.equal(shipped.body.request.state, 'shipping'); assert.equal(shipped.body.request.shipBy, 'The owner')
  assert.equal((await h.call('POST', '/projects/demo/requests/1/ship', OWNER)).status, 409)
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
  assert.equal(r.status, 503); assert.match(r.body.error, /cannot be reached/)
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
  assert.match((await importTokens({ storage, file })).skipped, /other token/)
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
}
