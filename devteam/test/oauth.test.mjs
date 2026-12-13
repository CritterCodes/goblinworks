// R8 (S1c2, DECISIONS 49): OAuth sign-in for the Goblinworks MCP, the hub's side. A person makes a one-time sign-in code
// at the hub (`hub.mjs token issue <name> --app <app>`); the MCP's sign-in page trades it for an authorization code
// bound to the app, its redirect and its PKCE challenge (POST /oauth/authorize); the app trades that, with its verifier,
// for an access and a refresh token (POST /oauth/token). All of it kept hashed in the hub's token book, withdrawn like
// any other token. The owner's app token is narrower than the hub's key: the board, answering, filing — never "ship it".
// Every test runs on each storage kind (test/kinds.mjs).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { createHash } from 'node:crypto'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequestsApi } from '../src/api.mjs'
import { TokenBook, hubSecret, CODE_MS, GRANT_MS, ACCESS_MS } from '../src/tokens.mjs'
import { RequestStore } from '../src/store.mjs'
import { AnswerStore } from '../src/answers.mjs'
import { storageKinds } from './kinds.mjs'

const DIR = mkdtempSync(join(tmpdir(), 'gw-oauth-'))
after(() => rmSync(DIR, { recursive: true, force: true }))
const OWNER = 'o'.repeat(20) + 'wner-token-for-oauth-tests-01234'
const VERIFIER = 'v'.repeat(20) + '-the-apps-own-pkce-verifier-0123456789'
const challengeOf = (v) => createHash('sha256').update(v).digest('base64url')
const CLIENT = 'gwc1.client-for-tests', REDIRECT = 'https://app.example/callback'

for (const [kind, openKind] of storageKinds(DIR)) {
async function hub() {
  const dir = mkdtempSync(join(DIR, 'h-'))
  const storage = await openKind()
  const clock = { at: Date.parse('2026-12-12T10:00:00Z') }
  const now = () => new Date(clock.at)
  const book = new TokenBook({ storage, now, log: () => {} })
  const stores = new Map()
  const answers = new AnswerStore({ storage, project: 'demo' })
  const view = { ref: 'refs/heads/main', commit: 'c0ffee0123456789c0ffee0123456789c0ffee01', questions: [{ id: 'Q1', title: 'Which licence?', state: 'open' }], closed: [], recorded: new Set(), problems: [] }
  const handle = createRequestsApi({
    book, owner: { token: OWNER, name: 'The owner' }, secret: hubSecret(join(dir, 'secret')), now: () => clock.at,
    listProjects: () => [{ name: 'demo', dir: '/x/demo' }, { name: 'other', dir: null }],
    storeFor: (p) => { if (!['demo', 'other'].includes(p)) return null; if (!stores.has(p)) stores.set(p, new RequestStore({ storage, project: p })); return stores.get(p) },
    boardFor: (p) => (p === 'demo' ? { read: async () => view, answers } : null),
  })
  const server = createServer(async (req, res) => { if (!(await handle(req, res, new URL(req.url, 'http://x')))) { res.writeHead(418); res.end() } })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  const call = async (method, path, token, body) => {
    const r = await fetch(`${base}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: r.status, body: await r.json().catch(() => null) }
  }
  // the sign-in page's step and the app's two exchanges, as the MCP makes them
  const authorize = (code, o = {}) => call('POST', '/oauth/authorize', null, { code, client: CLIENT, redirect: REDIRECT, challenge: challengeOf(VERIFIER), ...o })
  const exchange = (code, o = {}) => call('POST', '/oauth/token', null, { grant_type: 'authorization_code', code, verifier: VERIFIER, client: CLIENT, redirect: REDIRECT, ...o })
  const refresh = (token, o = {}) => call('POST', '/oauth/token', null, { grant_type: 'refresh_token', refresh_token: token, client: CLIENT, ...o })
  // a whole sign-in: the access and refresh tokens
  const signIn = async (name, o = {}) => {
    const { code } = await book.issue({ name, role: o.filer ? 'filer' : 'app', app: o.app ?? 'Claude', projects: o.projects ?? ['*'] })
    const a = await authorize(code); assert.equal(a.status, 200, JSON.stringify(a.body))
    const t = await exchange(a.body.code); assert.equal(t.status, 200, JSON.stringify(t.body))
    return t.body
  }
  return { book, storage, clock, call, authorize, exchange, refresh, signIn, close: async () => { server.close(); await storage.close({ drop: true }) } }
}

test(`${kind}: an app's sign-in: a one-time code, shown once, kept only as a hash; it is not a token by itself`, async (t) => {
  const h = await hub(); t.after(h.close)
  const out = await h.book.issue({ name: 'my phone app', role: 'app', app: 'Claude' })
  assert.match(out.code, /^gwc_[0-9a-f]{12}_[A-Za-z0-9_-]{20,}$/)
  assert.equal(out.token, undefined)
  assert.equal(out.entry.role, 'app'); assert.equal(out.entry.app, 'Claude')
  const raw = JSON.stringify(await h.storage.collection('tokens').find({}))
  assert.ok(!raw.includes(out.code.slice(17)), 'the code itself is never stored')
  assert.equal(await h.book.check(out.code), null, 'a sign-in code is not a token')
  assert.equal((await h.call('GET', '/projects', out.code)).status, 401)
  // an app's code names the app; a runner never signs in through an app; a name is still unique
  await assert.rejects(h.book.issue({ name: 'no app', role: 'app' }), /app/)
  await assert.rejects(h.book.issue({ name: 'r', role: 'runner', machine: 'bench', app: 'Claude' }), /runner/)
  await assert.rejects(h.book.issue({ name: 'my phone app', role: 'app', app: 'Claude' }), /already a token called/)
  const listed = (await h.book.list()).find((x) => x.name === 'my phone app')
  assert.equal(listed.role, 'app'); assert.equal(listed.app, 'Claude'); assert.equal(listed.hash, undefined)
})

test(`${kind}: the whole flow: code → authorization code → access and refresh tokens; the access token signs in`, async (t) => {
  const h = await hub(); t.after(h.close)
  const { code } = await h.book.issue({ name: 'phone', role: 'app', app: 'Claude' })
  const a = await h.authorize(code)
  assert.equal(a.status, 200)
  assert.match(a.body.code, /^gwg_[0-9a-f]{12}_[A-Za-z0-9_-]{32,}$/)
  assert.deepEqual({ name: a.body.name, role: a.body.role, app: a.body.app }, { name: 'phone', role: 'app', app: 'Claude' })
  const tk = await h.exchange(a.body.code)
  assert.equal(tk.status, 200)
  assert.match(tk.body.access_token, /^gwa_[0-9a-f]{12}_/); assert.match(tk.body.refresh_token, /^gwr_[0-9a-f]{12}_/)
  assert.equal(tk.body.token_type, 'Bearer'); assert.equal(tk.body.expires_in, ACCESS_MS / 1000)
  const me = await h.call('GET', '/projects', tk.body.access_token)
  assert.equal(me.status, 200); assert.deepEqual(me.body.you, { name: 'phone', role: 'app' })
  assert.equal((await h.call('GET', '/projects', tk.body.refresh_token)).status, 401, 'a refresh token is not an access token')
  const raw = JSON.stringify(await h.storage.collection('tokens').find({}))
  for (const s of [a.body.code, tk.body.access_token, tk.body.refresh_token]) assert.ok(!raw.includes(s.slice(17)), 'kept hashed')
})

test(`${kind}: refused — a wrong verifier, a plain challenge, a foreign redirect or another app`, async (t) => {
  const h = await hub(); t.after(h.close)
  // the sign-in step: a challenge is S256's (43 base64url characters); the redirect an https or loopback address
  const { code } = await h.book.issue({ name: 'a', role: 'app', app: 'Claude' })
  assert.equal((await h.authorize(code, { challenge: 'plain-verifier' })).status, 400)
  assert.equal((await h.authorize(code, { redirect: 'javascript:alert(1)' })).status, 400)
  const a = await h.authorize(code)
  assert.equal(a.status, 200, 'a refusal before the code is checked does not use it up')
  // a wrong verifier
  const bad = await h.exchange(a.body.code, { verifier: 'w'.repeat(43) })
  assert.equal(bad.status, 400); assert.equal(bad.body.error, 'invalid_grant')
  // the code is spent by that try: the right verifier after it is refused too, and the app's token withdrawn
  assert.equal((await h.exchange(a.body.code)).status, 400)

  const b = await h.authorize((await h.book.issue({ name: 'b', role: 'app', app: 'Claude' })).code)
  const foreign = await h.exchange(b.body.code, { redirect: 'https://evil.example/callback' })
  assert.equal(foreign.status, 400); assert.equal(foreign.body.error, 'invalid_grant')
  const c = await h.authorize((await h.book.issue({ name: 'c', role: 'app', app: 'Claude' })).code)
  const other = await h.exchange(c.body.code, { client: 'gwc1.another-app' })
  assert.equal(other.status, 400); assert.equal(other.body.error, 'invalid_grant')
  const d = await h.authorize((await h.book.issue({ name: 'd', role: 'app', app: 'Claude' })).code)
  assert.equal((await h.exchange(d.body.code, { verifier: '' })).status, 400, 'no verifier')
  assert.equal((await h.exchange(d.body.code, { grant_type: 'password' })).status, 400)
  // junk and made-up codes
  for (const x of ['', 'nonsense', `gwg_000000000000_${'a'.repeat(43)}`]) assert.equal((await h.exchange(x)).status, 400)
  for (const x of ['', 'nonsense', `gwc_000000000000_${'a'.repeat(32)}`]) assert.equal((await h.authorize(x)).status, 400)
})

test(`${kind}: refused — a reused or expired sign-in code, and a reused or expired authorization code`, async (t) => {
  const h = await hub(); t.after(h.close)
  // a sign-in code is used once
  const one = (await h.book.issue({ name: 'once', role: 'app', app: 'Claude' })).code
  const first = await h.authorize(one)
  assert.equal(first.status, 200)
  const again = await h.authorize(one)
  assert.equal(again.status, 400); assert.equal(again.body.error, 'invalid_grant')
  // and lasts ten minutes
  const late = (await h.book.issue({ name: 'late', role: 'app', app: 'Claude' })).code
  h.clock.at += CODE_MS + 1
  assert.equal((await h.authorize(late)).status, 400)
  // an authorization code: once, and for a few minutes
  const tk = await h.exchange((await h.authorize((await h.book.issue({ name: 'twice', role: 'app', app: 'Claude' })).code)).body.code)
  assert.equal(tk.status, 200)
  const g = await h.authorize((await h.book.issue({ name: 'reuse', role: 'app', app: 'Claude' })).code)
  const good = await h.exchange(g.body.code)
  assert.equal(good.status, 200)
  const reused = await h.exchange(g.body.code)
  assert.equal(reused.status, 400); assert.equal(reused.body.error, 'invalid_grant')
  // a code used twice may have been stolen: the tokens it gave are withdrawn (RFC 6749 §4.1.2)
  assert.equal((await h.call('GET', '/projects', good.body.access_token)).status, 401)
  assert.equal((await h.refresh(good.body.refresh_token)).status, 400)
  const slow = await h.authorize((await h.book.issue({ name: 'slow', role: 'app', app: 'Claude' })).code)
  h.clock.at += GRANT_MS + 1
  assert.equal((await h.exchange(slow.body.code)).status, 400)
})

test(`${kind}: an access token lasts an hour; the refresh token gives a new pair and is used once`, async (t) => {
  const h = await hub(); t.after(h.close)
  const first = await h.signIn('phone')
  h.clock.at += ACCESS_MS + 1
  assert.equal((await h.call('GET', '/projects', first.access_token)).status, 401, 'expired')
  const r = await h.refresh(first.refresh_token)
  assert.equal(r.status, 200)
  assert.notEqual(r.body.refresh_token, first.refresh_token)
  assert.equal((await h.call('GET', '/projects', r.body.access_token)).status, 200)
  assert.equal((await h.refresh(first.refresh_token)).status, 400, 'an old refresh token is refused')
  assert.equal((await h.refresh(r.body.refresh_token, { client: 'gwc1.another-app' })).status, 400, 'another app')
  assert.equal((await h.refresh('gwr_000000000000_' + 'a'.repeat(43))).status, 400)
})

test(`${kind}: withdrawn like any other token: the access and refresh tokens stop at once, the name is free again`, async (t) => {
  const h = await hub(); t.after(h.close)
  const tk = await h.signIn('phone')
  assert.equal((await h.call('GET', '/projects', tk.access_token)).status, 200)
  await h.book.revoke('phone')
  assert.equal((await h.call('GET', '/projects', tk.access_token)).status, 401)
  const r = await h.refresh(tk.refresh_token)
  assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_grant')
  // a code not yet used, withdrawn, is refused at the sign-in page
  const { code } = await h.book.issue({ name: 'phone', role: 'app', app: 'Claude' })
  await h.book.revoke('phone')
  assert.equal((await h.authorize(code)).status, 400)
  // and an authorization code whose token was withdrawn before the exchange
  const g = await h.authorize((await h.book.issue({ name: 'phone', role: 'app', app: 'Claude' })).code)
  await h.book.revoke('phone')
  assert.equal((await h.exchange(g.body.code)).status, 400)
})

test(`${kind}: the owner's app token is narrower than the hub's key: board, answers, filing — never ship it`, async (t) => {
  const h = await hub(); t.after(h.close)
  const app = (await h.signIn('owner app')).access_token
  const me = await h.call('GET', '/projects', app)
  assert.deepEqual(me.body.projects.map((p) => p.name), ['demo', 'other'])
  // the board: read, answer (as the owner: answering is the owner's until Q5), take back
  assert.equal((await h.call('GET', '/projects/demo/questions', app)).status, 200)
  assert.equal((await h.call('GET', '/projects/demo/questions/Q1', app)).status, 200)
  const ans = await h.call('POST', '/projects/demo/questions/Q1/answers', app, { stance: 'answer', words: 'MIT.', via: 'mcp:Claude' })
  assert.equal(ans.status, 201); assert.equal(ans.body.answer.byName, 'The owner'); assert.equal(ans.body.answer.yours, true)
  assert.equal((await h.call('POST', `/projects/demo/answers/${ans.body.answer.id}/take-back`, app)).status, 200)
  // filing: as the owner; its own requests it may withdraw, others' not
  const filed = await h.call('POST', '/projects/demo/requests', app, { words: 'Add a dark mode', byName: 'Someone else' })
  assert.equal(filed.status, 201); assert.equal(filed.body.request.byName, 'The owner')
  assert.equal((await h.call('GET', '/projects/demo/requests', app)).status, 200)
  assert.equal((await h.call('GET', `/projects/demo/requests/${filed.body.request.n}`, app)).status, 200)
  const others = await h.call('POST', '/projects/demo/requests', OWNER, { words: 'Fix the login page' })
  assert.equal((await h.call('POST', `/projects/demo/requests/${others.body.request.n}/withdraw`, app)).status, 403)
  // never: ship it, the queue, the answers list with its records prompt, reports, the runner's routes
  await h.call('POST', `/projects/demo/requests/${others.body.request.n}/report`, OWNER, { state: 'ready', words: 'done' })
  assert.equal((await h.call('POST', `/projects/demo/requests/${others.body.request.n}/ship`, app)).status, 403)
  assert.equal((await h.call('GET', '/projects/demo/requests/queue', app)).status, 403)
  assert.equal((await h.call('GET', '/projects/demo/answers', app)).status, 403)
  assert.equal((await h.call('POST', `/projects/demo/requests/${others.body.request.n}/report`, app, { state: 'working', words: 'x' })).status, 403)
  assert.equal((await h.call('POST', `/projects/demo/requests/${others.body.request.n}/refile`, app, { words: 'x' })).status, 403)
  assert.equal((await h.call('POST', '/projects/demo/runner/tidy', app, {})).status, 403)
  assert.equal((await h.call('POST', `/projects/demo/requests/${filed.body.request.n}/withdraw`, app)).status, 200)
})

test(`${kind}: a teammate's app token is a filer's; an app token kept to its projects`, async (t) => {
  const h = await hub(); t.after(h.close)
  const mate = await h.signIn('Sam on Claude', { filer: true })
  const me = await h.call('GET', '/projects', mate.access_token)
  assert.deepEqual(me.body.you, { name: 'Sam on Claude', role: 'filer' })
  assert.equal((await h.call('GET', '/projects/demo/questions', mate.access_token)).status, 200)
  assert.equal((await h.call('POST', '/projects/demo/questions/Q1/answers', mate.access_token, { words: 'MIT.' })).status, 403)
  const filed = await h.call('POST', '/projects/demo/requests', mate.access_token, { words: 'A teammate asks' })
  assert.equal(filed.status, 201); assert.equal(filed.body.request.byName, 'Sam on Claude')
  // a refresh keeps it the same filer: it withdraws what it filed before
  h.clock.at += ACCESS_MS + 1
  const r = await h.refresh(mate.refresh_token)
  assert.equal((await h.call('POST', `/projects/demo/requests/${filed.body.request.n}/withdraw`, r.body.access_token)).status, 200)
  const kept = await h.signIn('demo only', { projects: ['demo'] })
  assert.equal((await h.call('GET', '/projects/other/requests', kept.access_token)).status, 403)
})
}

test('bin/hub.mjs token issue <name> --app <app> [--filer]: a sign-in code, shown once; listed waiting; withdrawn by name', async () => {
  const { spawnSync } = await import('node:child_process')
  const { fileURLToPath } = await import('node:url')
  const env = { PATH: process.env.PATH, HOME: DIR, GOBLIN_VOICE_ENV: join(DIR, 'no.env'), GOBLIN_VOICE_STATE_DIR: mkdtempSync(join(DIR, 'cli-')), GOBLIN_STORE: 'files' }
  const hubCli = (...a) => spawnSync(process.execPath, [fileURLToPath(new URL('../bin/hub.mjs', import.meta.url)), ...a], { env, encoding: 'utf8' })
  const owner = hubCli('token', 'issue', 'my claude', '--app', 'Claude')
  assert.equal(owner.status, 0, owner.stderr)
  assert.match(owner.stdout, /sign-in code gwc_[0-9a-f]{12}_/); assert.match(owner.stdout, /never "ship it"/)
  const mate = hubCli('token', 'issue', 'Sam', '--app', 'Claude', '--filer')
  assert.equal(mate.status, 0, mate.stderr); assert.match(mate.stdout, /as a filer/)
  assert.equal(hubCli('token', 'issue', 'x', '--app').status, 2, 'an app named')
  assert.equal(hubCli('token', 'issue', 'r', '--runner', 'bench', '--app', 'Claude').status, 2, 'a runner never signs in through an app')
  const list = hubCli('token', 'list')
  assert.match(list.stdout, /my claude {2}app app Claude .* waiting for its sign-in code/)
  assert.match(list.stdout, /Sam {2}filer app Claude .* waiting for its sign-in code/)
  assert.equal(hubCli('token', 'withdraw', 'my claude').status, 0)
  assert.match(hubCli('token', 'list').stdout, /my claude .* withdrawn/)
})
