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
import { TokenBook, hubSecret, CODE_MS, GRANT_MS, ACCESS_MS, REFRESH_MS, REFRESH_GRACE_MS, RACE_EXTRA_USES, refreshLifetimeFromEnv, refreshGraceFromEnv } from '../src/tokens.mjs'
import { RequestStore } from '../src/store.mjs'
import { AnswerStore } from '../src/answers.mjs'
import { storageKinds } from './kinds.mjs'
import { mutate } from '../src/storage/index.mjs'

const DIR = mkdtempSync(join(tmpdir(), 'gw-oauth-'))
after(() => rmSync(DIR, { recursive: true, force: true }))
const OWNER = 'o'.repeat(20) + 'wner-token-for-oauth-tests-01234'
const VERIFIER = 'v'.repeat(20) + '-the-apps-own-pkce-verifier-0123456789'
const challengeOf = (v) => createHash('sha256').update(v).digest('base64url')
const CLIENT = 'gwc1.client-for-tests', REDIRECT = 'https://app.example/callback'

for (const [kind, openKind] of storageKinds(DIR)) {
async function hub(o = {}) {
  const dir = mkdtempSync(join(DIR, 'h-'))
  const storage = await openKind()
  const clock = { at: Date.parse('2026-12-12T10:00:00Z') }
  const now = () => new Date(clock.at)
  const logs = [], notices = []
  const book = new TokenBook({ storage, now, log: (m) => logs.push(m), ...(o.refreshMs ? { refreshMs: o.refreshMs } : {}), ...(o.graceMs !== undefined ? { graceMs: o.graceMs } : {}) })
  // how often the API asked the book to refresh (R8 review 2: never for junk before a limit applies)
  const asked = { refresh: 0 }
  const refreshOf = book.refresh.bind(book)
  book.refresh = async (...a) => { asked.refresh++; if (o.slowMs) await new Promise((r) => setTimeout(r, o.slowMs)); return refreshOf(...a) } // slowMs: calls in flight together
  const stores = new Map()
  const answers = new AnswerStore({ storage, project: 'demo' })
  const view = { ref: 'refs/heads/main', commit: 'c0ffee0123456789c0ffee0123456789c0ffee01', questions: [{ id: 'Q1', title: 'Which licence?', state: 'open' }], closed: [], recorded: new Set(), problems: [] }
  const handle = createRequestsApi({
    book, owner: { token: OWNER, name: 'The owner' }, secret: hubSecret(join(dir, 'secret')), now: () => clock.at,
    listProjects: () => [{ name: 'demo', dir: '/x/demo' }, { name: 'other', dir: null }],
    storeFor: (p) => { if (!['demo', 'other'].includes(p)) return null; if (!stores.has(p)) stores.set(p, new RequestStore({ storage, project: p })); return stores.get(p) },
    boardFor: (p) => (p === 'demo' ? { read: async () => view, answers } : null),
    log: (m) => logs.push(m), notice: (n) => notices.push(n),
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
    const { code } = await book.issue({ name, role: o.filer ? 'filer' : 'app', app: o.app ?? 'Claude', projects: o.projects ?? ['*'], ...(o.host ? { host: o.host } : {}) })
    const a = await authorize(code); assert.equal(a.status, 200, JSON.stringify(a.body))
    const t = await exchange(a.body.code); assert.equal(t.status, 200, JSON.stringify(t.body))
    return t.body
  }
  return { book, storage, clock, logs, notices, asked, call, authorize, exchange, refresh, signIn, close: async () => { server.close(); await storage.close({ drop: true }) } }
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
  assert.equal((await h.refresh(r.body.refresh_token, { client: 'gwc1.another-app' })).status, 400, 'another app')
  assert.equal((await h.refresh('gwr_000000000000_' + 'a'.repeat(43))).status, 400)
  assert.equal((await h.refresh(r.body.refresh_token)).status, 200, 'refused for another app, it is still good for its own')
})

// R8 review 1 (2026-12-13): RFC 9700 §4.14.2 — a refresh token rotated out and presented again was copied: the sign-in
// is withdrawn, said in the log and told to the owner
test(`${kind}: a refresh token used again after it was rotated out withdraws the app's sign-in, logged and told`, async (t) => {
  const h = await hub(); t.after(h.close)
  const first = await h.signIn('phone')
  const r = await h.refresh(first.refresh_token)
  assert.equal(r.status, 200)
  h.clock.at += REFRESH_GRACE_MS + 1 // R8 review 2: after the grace window
  const again = await h.refresh(first.refresh_token)
  assert.equal(again.status, 400); assert.equal(again.body.error, 'invalid_grant'); assert.match(again.body.error_description, /withdrawn/)
  assert.equal((await h.call('GET', '/projects', r.body.access_token)).status, 401, 'the access token it gave ends')
  assert.equal((await h.refresh(r.body.refresh_token)).status, 400, 'and the newest refresh token')
  assert.ok((await h.book.list()).find((x) => x.name === 'phone').revokedAt, 'the entry is withdrawn')
  assert.ok(h.logs.some((m) => /phone/.test(m) && /refresh token/i.test(m) && /withdrawn/.test(m)), h.logs.join('\n'))
  assert.equal(h.notices.length, 1); assert.match(h.notices[0].speak, /phone/)
  // an older one still (two rotations back) is refused, not mistaken for a reuse of another entry
  assert.equal((await h.refresh('gwr_000000000000_' + 'a'.repeat(43))).status, 400)
})

// R8 review 2 (2026-12-13): two refreshes at once with the same token, or a retry whose answer was lost, are not a copy.
// R8 review 3 (2026-12-13): a refusal there made the MCP's client drop its sign-in and start over, so within the grace
// window the token just rotated out is accepted for a few more uses (RACE_EXTRA_USES), each giving a sibling pair that
// stays good as current; past the cap it is refused without withdrawing; after the window it withdraws. Each such use is
// logged ("racing"), so a copied token racing the app stays visible.
test(`${kind}: two refreshes at once with one token: both get a pair, both stay good; the app stays signed in`, async (t) => {
  assert.equal(REFRESH_GRACE_MS, 60_000)
  assert.equal(RACE_EXTRA_USES, 2)
  assert.equal(refreshGraceFromEnv({}), REFRESH_GRACE_MS)
  assert.equal(refreshGraceFromEnv({ GOBLIN_OAUTH_REFRESH_GRACE_SECONDS: '0' }), 0)
  assert.equal(refreshGraceFromEnv({ GOBLIN_OAUTH_REFRESH_GRACE_SECONDS: '300' }), 300_000)
  for (const bad of ['x', '-1', '1.5', '3601']) assert.throws(() => refreshGraceFromEnv({ GOBLIN_OAUTH_REFRESH_GRACE_SECONDS: bad }), (e) => e.code === 'settings', bad)
  const h = await hub(); t.after(h.close)
  const first = await h.signIn('phone')
  const both = await Promise.all([h.refresh(first.refresh_token), h.refresh(first.refresh_token)])
  assert.deepEqual(both.map((x) => x.status), [200, 200], JSON.stringify(both))
  assert.notEqual(both[0].body.refresh_token, both[1].body.refresh_token)
  for (const x of both) assert.equal((await h.call('GET', '/projects', x.body.access_token)).status, 200, 'each access token works')
  assert.equal((await h.book.list()).find((x) => x.name === 'phone').revokedAt, null)
  assert.equal(h.notices.length, 0, 'nothing told')
  assert.ok(h.logs.some((m) => /racing/.test(m) && /phone/.test(m)), h.logs.join('\n'))
  // a retry whose answer was lost, inside the window: one more use, then the cap — refused, nothing withdrawn
  h.clock.at += REFRESH_GRACE_MS - 1_000
  const retry = await h.refresh(first.refresh_token)
  assert.equal(retry.status, 200, JSON.stringify(retry.body))
  const over = await h.refresh(first.refresh_token)
  assert.equal(over.status, 400); assert.doesNotMatch(over.body.error_description, /withdrawn/)
  assert.ok(h.logs.filter((m) => /racing/.test(m)).length >= 3, h.logs.join('\n'))
  // every sibling stays good as current: whichever the app kept refreshes, and that same token races within the window
  // (R8 review 5: only the token presented at the rotation races; its pair rotated out with it does not — below)
  const next = await h.refresh(both[1].body.refresh_token)
  assert.equal(next.status, 200, JSON.stringify(next.body))
  assert.equal((await h.refresh(both[1].body.refresh_token)).status, 200, 'the token just presented, again, races')
  assert.equal((await h.call('GET', '/projects', next.body.access_token)).status, 200)
  // after the window (counted from that last rotation): one rotated out presented again withdraws
  h.clock.at += REFRESH_GRACE_MS + 1
  const late = await h.refresh(retry.body.refresh_token)
  assert.equal(late.status, 400); assert.match(late.body.error_description, /withdrawn/)
  assert.ok((await h.book.list()).find((x) => x.name === 'phone').revokedAt, 'withdrawn')
  assert.equal((await h.call('GET', '/projects', next.body.access_token)).status, 401)
  // R8 review 4: told once that it was withdrawn (a rotation from a sibling, above, may have been told too)
  assert.equal(h.notices.filter((n) => /was withdrawn/.test(n.speak)).length, 1, JSON.stringify(h.notices))
  // the window is a setting: 0 withdraws at once
  const strict = await hub({ graceMs: 0 }); t.after(strict.close)
  const s = await strict.signIn('phone')
  assert.equal((await strict.refresh(s.refresh_token)).status, 200)
  assert.match((await strict.refresh(s.refresh_token)).body.error_description, /withdrawn/)
})

// R8 review 3: a token two or more rotations old was refused quietly (only the one before was kept): now a short list of
// earlier hashes is kept, so its late reuse is seen and withdraws the sign-in
test(`${kind}: a refresh token two rotations old, presented again, withdraws the sign-in`, async (t) => {
  const h = await hub(); t.after(h.close)
  const r0 = await h.signIn('phone')
  const r1 = await h.refresh(r0.refresh_token); assert.equal(r1.status, 200)
  h.clock.at += REFRESH_GRACE_MS + 1
  const r2 = await h.refresh(r1.body.refresh_token); assert.equal(r2.status, 200)
  h.clock.at += REFRESH_GRACE_MS + 1
  const r3 = await h.refresh(r2.body.refresh_token); assert.equal(r3.status, 200)
  const old = await h.refresh(r0.refresh_token)
  assert.equal(old.status, 400); assert.match(old.body.error_description, /withdrawn/)
  assert.ok((await h.book.list()).find((x) => x.name === 'phone').revokedAt, 'withdrawn')
  assert.equal((await h.call('GET', '/projects', r3.body.access_token)).status, 401)
  assert.equal(h.notices.length, 1)
})

// R8 review 4 (2026-12-13), must-fix: a stolen old token became a lasting sign-in, never reported. The app rotates R0
// to R1; within the window an attacker presents R0 and gets a sibling, then rotates from it every 30 s. Each rotation
// pushed up to 3 hashes onto the 8-hash earlier list, so R1 fell off it, and when the app came back with R1 the hub
// answered "not one the hub gave": nothing withdrawn, nobody told. Now every refresh token carries its generation and a
// mark only the hub can make, so any genuine one older than current withdraws the sign-in and tells the owner.
test(`${kind}: a stolen token raced in, then rotated 20 times: the app's own token, coming back, withdraws the sign-in and tells the owner`, async (t) => {
  const h = await hub(); t.after(h.close)
  const r0 = await h.signIn('phone')
  const r1 = await h.refresh(r0.refresh_token); assert.equal(r1.status, 200)
  h.clock.at += 10_000
  const s = await h.refresh(r0.refresh_token) // the attacker, within the window: a sibling
  assert.equal(s.status, 200, JSON.stringify(s.body))
  let tk = s.body
  for (let i = 0; i < 20; i++) {
    h.clock.at += 30_000
    const n = await h.refresh(tk.refresh_token)
    assert.equal(n.status, 200, `rotation ${i}: ${JSON.stringify(n.body)}`)
    tk = n.body
  }
  const back = await h.refresh(r1.body.refresh_token) // the app, with the token it was given
  assert.equal(back.status, 400); assert.match(back.body.error_description, /withdrawn/)
  assert.ok((await h.book.list()).find((x) => x.name === 'phone').revokedAt, 'the entry is withdrawn')
  assert.equal((await h.call('GET', '/projects', tk.access_token)).status, 401, 'the attacker is signed out')
  assert.equal((await h.refresh(tk.refresh_token)).status, 400)
  assert.ok(h.notices.some((n) => /withdrawn/.test(n.speak) && /phone/.test(n.speak)), JSON.stringify(h.notices))
})

test(`${kind}: any genuine refresh token older than current withdraws, however many rotations back`, async (t) => {
  const h = await hub(); t.after(h.close)
  const r0 = await h.signIn('phone')
  let tk = r0
  for (let i = 0; i < 15; i++) { h.clock.at += REFRESH_GRACE_MS + 1; const n = await h.refresh(tk.refresh_token); assert.equal(n.status, 200); tk = n.body }
  const old = await h.refresh(r0.refresh_token)
  assert.equal(old.status, 400); assert.match(old.body.error_description, /withdrawn/)
  assert.ok((await h.book.list()).find((x) => x.name === 'phone').revokedAt)
  assert.equal(h.notices.length, 1)
})

// the mark is what tells a genuine old token from junk: junk shaped like an old token of a real app (its id is readable)
// is refused without withdrawing anything, so nobody can sign an app out by guessing
test(`${kind}: junk shaped like an old refresh token of a real app withdraws nothing`, async (t) => {
  const h = await hub(); t.after(h.close)
  const r0 = await h.signIn('phone')
  h.clock.at += REFRESH_GRACE_MS + 1
  const r1 = await h.refresh(r0.refresh_token); assert.equal(r1.status, 200)
  const [, id, gen] = /^gwr_([0-9a-f]{12})_(\d+)_/.exec(r1.body.refresh_token) ?? []
  assert.ok(id && gen, r1.body.refresh_token)
  for (const g of ['0', gen, String(Number(gen) + 1)]) {
    const junk = await h.refresh(`gwr_${id}_${g}_` + 'b'.repeat(43))
    assert.equal(junk.status, 400); assert.doesNotMatch(junk.body.error_description, /sign-in is withdrawn/)
  }
  assert.equal((await h.book.list()).find((x) => x.name === 'phone').revokedAt, null)
  assert.equal(h.notices.length, 0)
  assert.equal((await h.refresh(r1.body.refresh_token)).status, 200, 'the app still refreshes')
})

// R8 review 5 (2026-12-13), must-fix: a racing use was granted to any genuine token among those rotated out, and after a
// rotation those are the siblings too. An attacker who raced a stolen R0 in got a sibling S; never refreshing from S, it
// polled with S's access token, and when that ended (the app had just rotated) presented S again within the window for a
// new quiet sibling — for 90 days, nobody told. Now the rotation records which token was presented, and only that one
// races; any other genuine token of the generation before withdraws the sign-in and tells the owner.
test(`${kind}: a sibling never refreshed from, presented after the app's rotation, withdraws the sign-in and tells`, async (t) => {
  const h = await hub(); t.after(h.close)
  const r0 = await h.signIn('phone')
  const r1 = await h.refresh(r0.refresh_token); assert.equal(r1.status, 200) // the app
  h.clock.at += 5_000
  const s = await h.refresh(r0.refresh_token); assert.equal(s.status, 200, JSON.stringify(s.body)) // the attacker: a sibling
  assert.equal((await h.call('GET', '/projects', s.body.access_token)).status, 200, 'its access token works for now')
  h.clock.at += 30 * 60_000
  const r2 = await h.refresh(r1.body.refresh_token); assert.equal(r2.status, 200) // the app's next rotation
  assert.equal((await h.call('GET', '/projects', s.body.access_token)).status, 401, 'the sibling\'s access token ended with it')
  h.clock.at += 10_000 // within the window after that rotation
  const again = await h.refresh(s.body.refresh_token)
  assert.equal(again.status, 400, JSON.stringify(again.body)); assert.match(again.body.error_description, /withdrawn/)
  assert.ok((await h.book.list()).find((x) => x.name === 'phone').revokedAt, 'the entry is withdrawn')
  assert.equal((await h.call('GET', '/projects', r2.body.access_token)).status, 401)
  assert.equal(h.notices.filter((n) => /was withdrawn/.test(n.speak) && /phone/.test(n.speak)).length, 1, JSON.stringify(h.notices))
})

test(`${kind}: after a rotation, the other pair of the generation before (not the one presented) withdraws, even within the window`, async (t) => {
  const h = await hub(); t.after(h.close)
  const r0 = await h.signIn('phone')
  const both = await Promise.all([h.refresh(r0.refresh_token), h.refresh(r0.refresh_token)])
  assert.deepEqual(both.map((x) => x.status), [200, 200])
  h.clock.at += 1_000
  assert.equal((await h.refresh(both[0].body.refresh_token)).status, 200)
  const other = await h.refresh(both[1].body.refresh_token)
  assert.equal(other.status, 400); assert.match(other.body.error_description, /withdrawn/)
  assert.ok((await h.book.list()).find((x) => x.name === 'phone').revokedAt)
  assert.equal(h.notices.length, 1, JSON.stringify(h.notices))
})

// the real cases all present the same token: two or three refreshes at once, and a retry whose answer was lost — each
// keeps the sign-in, and (R8 review 5, should-fix) none is told to the owner: logged only, so a notice still means something
test(`${kind}: the real cases keep the sign-in and tell nobody: three refreshes at once; a lost answer retried, then a refresh from the sibling`, async (t) => {
  const h = await hub(); t.after(h.close)
  const r0 = await h.signIn('phone')
  const three = await Promise.all([h.refresh(r0.refresh_token), h.refresh(r0.refresh_token), h.refresh(r0.refresh_token)])
  assert.deepEqual(three.map((x) => x.status), [200, 200, 200], JSON.stringify(three))
  h.clock.at += 30 * 60_000
  // the app kept the last pair it was given, whichever: a refresh from it, its answer lost, retried
  const kept = three[2].body.refresh_token
  const lost = await h.refresh(kept); assert.equal(lost.status, 200)
  h.clock.at += 2_000
  const retry = await h.refresh(kept); assert.equal(retry.status, 200, JSON.stringify(retry.body))
  h.clock.at += 30 * 60_000
  const next = await h.refresh(retry.body.refresh_token); assert.equal(next.status, 200, JSON.stringify(next.body))
  assert.equal((await h.call('GET', '/projects', next.body.access_token)).status, 200)
  assert.equal((await h.book.list()).find((x) => x.name === 'phone').revokedAt, null, 'the sign-in stands')
  assert.equal(h.notices.length, 0, JSON.stringify(h.notices))
  assert.ok(h.logs.some((m) => /racing/.test(m)), h.logs.join('\n'))
  // R8 review 5, nit: a refresh from a sibling is logged once, not by the book and again by the API
  // (two here: the pair kept from the three at once, and the retry's)
  const fromSibling = h.logs.filter((m) => /refreshed from a sibling/.test(m))
  assert.equal(fromSibling.length, 2, h.logs.join('\n'))
})

// R8 review 5, should-fix: told only for the suspicious patterns — a racing use followed by a rotation from a sibling
// while the other pair of that generation was in use too (two holders: the app and a copy), besides a genuine old token
test(`${kind}: a rotation from a sibling while the other pair was in use too is told to the owner (the sign-in stands)`, async (t) => {
  const h = await hub(); t.after(h.close)
  const r0 = await h.signIn('phone')
  const r1 = await h.refresh(r0.refresh_token); assert.equal(r1.status, 200)
  assert.equal((await h.call('GET', '/projects', r1.body.access_token)).status, 200) // one holder uses its pair
  h.clock.at += 5_000
  const s = await h.refresh(r0.refresh_token); assert.equal(s.status, 200)
  assert.equal(h.notices.length, 0, 'a racing use alone: logged, not told')
  assert.equal((await h.call('GET', '/projects', s.body.access_token)).status, 200) // and another the sibling
  assert.equal((await h.call('GET', '/projects', r1.body.access_token)).status, 200)
  h.clock.at += 30_000
  const n = await h.refresh(s.body.refresh_token); assert.equal(n.status, 200)
  assert.equal(h.notices.length, 1, JSON.stringify(h.notices))
  assert.match(h.notices[0].speak, /phone/); assert.doesNotMatch(h.notices[0].speak, /was withdrawn/)
  assert.match(h.notices[0].text, /withdraw/i, 'says how to end it')
  assert.equal(h.logs.filter((m) => /phone/.test(m) && /refreshed from a sibling/.test(m)).length, 1, h.logs.join('\n'))
  assert.equal((await h.book.list()).find((x) => x.name === 'phone').revokedAt, null, 'the sign-in stands')
  // a rotation from the app's own current token tells nothing
  h.clock.at += 30_000
  assert.equal((await h.refresh(n.body.refresh_token)).status, 200)
  assert.equal(h.notices.length, 1)
})

// R8 review 5, should-fix: a sign-in made before review 4 has refresh tokens without a generation (gwr_<id>_<secret>)
// and no mark on its entry: refused (the app signs in again), said in the hub's log once; given back, it withdraws nothing
test(`${kind}: a sign-in from before this change: its old-format refresh token is refused, logged once; given back, nothing withdrawn`, async (t) => {
  const h = await hub(); t.after(h.close)
  await h.signIn('phone')
  const id = (await h.book.list()).find((x) => x.name === 'phone').id
  const oldToken = `gwr_${id}_` + 'c'.repeat(43)
  await mutate(h.storage.collection('tokens'), id, (x) => {
    const { mark, gen, previous, siblings, ...o } = x.oauth
    return { ...x, oauth: { ...o, refresh: { hash: createHash('sha256').update(oldToken).digest('hex') } } }
  })
  for (let i = 0; i < 2; i++) {
    const r = await h.refresh(oldToken)
    assert.equal(r.status, 400); assert.equal(r.body.error, 'invalid_grant'); assert.match(r.body.error_description, /sign in again/)
  }
  assert.equal(h.logs.filter((m) => /phone/.test(m) && /before/.test(m) && /sign in again/.test(m)).length, 1, h.logs.join('\n'))
  const back = await h.call('POST', '/oauth/revoke', null, { token: oldToken, client: CLIENT })
  assert.equal(back.status, 200); assert.equal(back.body.revoked, false)
  assert.equal((await h.book.list()).find((x) => x.name === 'phone').revokedAt, null)
  assert.equal(h.notices.length, 0)
})

// R8 review 4, nit: the API kept the old token's hash among the ones it lets past a full address budget; only the new one
test(`${kind}: a token just rotated out does not pass a full address budget`, async (t) => {
  const h = await hub(); t.after(h.close)
  const r0 = await h.signIn('phone')
  const r1 = await h.refresh(r0.refresh_token); assert.equal(r1.status, 200)
  let limited = false
  for (let i = 0; i < 130 && !limited; i++) limited = (await h.refresh(`gwr_${'0'.repeat(11)}${i % 10}_` + 'a'.repeat(43))).status === 429
  assert.ok(limited, 'the address is full')
  const before = h.asked.refresh
  assert.equal((await h.refresh(r0.refresh_token)).status, 429, 'the old token is held by the address')
  assert.equal(h.asked.refresh, before)
  assert.equal((await h.refresh(r1.body.refresh_token)).status, 200, 'the newest still passes')
})

test(`${kind}: a refresh token lasts at most the refresh lifetime from the sign-in (90 days by default, a setting)`, async (t) => {
  assert.equal(REFRESH_MS, 90 * 24 * 60 * 60_000)
  assert.equal(refreshLifetimeFromEnv({}), REFRESH_MS)
  assert.equal(refreshLifetimeFromEnv({ GOBLIN_OAUTH_REFRESH_DAYS: '30' }), 30 * 24 * 60 * 60_000)
  for (const bad of ['0', 'x', '-1', '1.5', '10000']) assert.throws(() => refreshLifetimeFromEnv({ GOBLIN_OAUTH_REFRESH_DAYS: bad }), (e) => e.code === 'settings', bad)
  const h = await hub(); t.after(h.close)
  const first = await h.signIn('phone')
  h.clock.at += REFRESH_MS - 60_000
  const r = await h.refresh(first.refresh_token)
  assert.equal(r.status, 200, 'still within it')
  h.clock.at += 2 * 60_000
  const late = await h.refresh(r.body.refresh_token)
  assert.equal(late.status, 400, 'a refresh does not lengthen it'); assert.match(late.body.error_description, /sign in again/)
  const short = await hub({ refreshMs: 24 * 60 * 60_000 }); t.after(short.close)
  const s = await short.signIn('phone')
  short.clock.at += 24 * 60 * 60_000 + 1
  assert.equal((await short.refresh(s.refresh_token)).status, 400, 'the setting is used')
})

// R8 review 1: the sign-in budget is per calling address, and all of it comes from the MCP's one address — junk must
// not starve a real refresh
test(`${kind}: junk at the sign-in steps does not use up a known app's refreshes`, async (t) => {
  const h = await hub(); t.after(h.close)
  const tk = await h.signIn('phone')
  let limited = false
  for (let i = 0; i < 130 && !limited; i++) limited = (await h.refresh('gwr_000000000000_' + 'a'.repeat(43))).status === 429
  assert.ok(limited, 'junk is limited')
  assert.equal((await h.authorize('gwc_000000000000_' + 'a'.repeat(32))).status, 429, 'on the address')
  const r = await h.refresh(tk.refresh_token)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  // a known entry has its own budget, so one app refreshing in a loop is held too
  let own = false
  let cur = r.body.refresh_token
  for (let i = 0; i < 40 && !own; i++) { const x = await h.refresh(cur); if (x.status === 429) own = true; else { assert.equal(x.status, 200); cur = x.body.refresh_token } }
  assert.ok(own, 'one entry\'s refreshes are limited')
})

// R8 review 2: ids are readable (`via: token:<id>`), so junk shaped gwr_<a real id>_… must not use up that app's own
// budget: it is charged only once the token's hash matches; failed tries go to the address's budget, which applies
// before the hub reads its storage for an id it has not seen refresh
test(`${kind}: junk shaped like a known app's refresh token does not use up that app's refreshes`, async (t) => {
  const h = await hub(); t.after(h.close)
  const tk = await h.signIn('phone')
  const id = /^gwr_([0-9a-f]{12})_/.exec(tk.refresh_token)[1]
  const junk = `gwr_${id}_` + 'b'.repeat(43)
  for (let i = 0; i < 40; i++) assert.equal((await h.refresh(junk)).status, 400, `try ${i}`)
  const r = await h.refresh(tk.refresh_token)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  // the junk counted against the address: once it is full, more junk is refused before the storage is read
  let limited = false
  for (let i = 0; i < 130 && !limited; i++) limited = (await h.refresh(`gwr_${'0'.repeat(11)}${i % 10}_` + 'a'.repeat(43))).status === 429
  assert.ok(limited, 'junk is limited on the address')
  const before = h.asked.refresh
  assert.equal((await h.refresh('gwr_123456789abc_' + 'a'.repeat(43))).status, 429)
  assert.equal(h.asked.refresh, before, 'no storage read for an id never seen refresh, once the address is full')
  // an app seen to refresh here still refreshes while the address is full
  const r2 = await h.refresh(r.body.refresh_token)
  assert.equal(r2.status, 200, JSON.stringify(r2.body))
})

// R8 review 3: an app seen to refresh here skipped every limit, so junk carrying its id reached the storage without one.
// Now only a token whose hash is one this process last gave that app (or the one before) passes a full address budget
test(`${kind}: junk carrying a known app's id is limited and stops reaching the storage`, async (t) => {
  const h = await hub(); t.after(h.close)
  const tk = await h.signIn('phone')
  const id = /^gwr_([0-9a-f]{12})_/.exec(tk.refresh_token)[1]
  const junk = `gwr_${id}_` + 'b'.repeat(43)
  const got = []
  for (let i = 0; i < 300; i++) got.push((await h.refresh(junk)).status)
  assert.ok(got.filter((x) => x === 429).length >= 150, `limited: ${got.filter((x) => x === 429).length} × 429`)
  assert.ok(h.asked.refresh <= 120, `reached the storage ${h.asked.refresh} times`)
  // the app's own token still refreshes while the address is full, and so does the one it got
  const before = h.asked.refresh
  const r = await h.refresh(tk.refresh_token)
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const r2 = await h.refresh(r.body.refresh_token)
  assert.equal(r2.status, 200, JSON.stringify(r2.body))
  assert.equal((await h.refresh(junk)).status, 429)
  assert.equal(h.asked.refresh, before + 2, 'junk does not reach the storage once the address is full')
})

// R8 review 3: limits were looked at before the storage call and charged after, so calls at once overshot them; a place
// is now held before the call and given back when it is not to be charged
test(`${kind}: junk sent all at once stays within the address's budget`, async (t) => {
  const h = await hub({ slowMs: 300 }); t.after(h.close)
  const got = await Promise.all(Array.from({ length: 200 }, (_, i) => h.refresh(`gwr_${'0'.repeat(10)}${String(i % 100).padStart(2, '0')}_` + 'a'.repeat(43))))
  const refused = got.filter((x) => x.status === 400).length
  assert.ok(refused <= 120, `${refused} reached the book`)
  assert.ok(h.asked.refresh <= 120, `reached the storage ${h.asked.refresh} times`)
  assert.equal(got.filter((x) => x.status === 429).length + refused, 200)
})

// R8 review 1: a sign-in code can be bound to the host the app sends access to (--host); the host it signed in to is kept
test(`${kind}: a sign-in code made for a host works only for a redirect there; the host signed in to is kept and listed`, async (t) => {
  const h = await hub(); t.after(h.close)
  const { code } = await h.book.issue({ name: 'bound', role: 'app', app: 'Claude', host: 'App.Example' })
  const evil = await h.authorize(code, { client: 'gwc1.evil', redirect: 'https://evil.example/cb' })
  assert.equal(evil.status, 400); assert.equal(evil.body.error, 'invalid_grant'); assert.match(evil.body.error_description, /app\.example/)
  const ok = await h.authorize(code)
  assert.equal(ok.status, 200, 'a refusal for another host leaves it unused'); assert.equal(ok.body.host, 'app.example')
  const listed = await h.book.list()
  assert.equal(listed.find((x) => x.name === 'bound').host, 'app.example')
  await h.signIn('free')
  assert.equal((await h.book.list()).find((x) => x.name === 'free').host, 'app.example', 'an unbound code: the host it signed in to')
  for (const bad of ['https://app.example', 'app.example/cb', 'a b', '']) await assert.rejects(h.book.issue({ name: 'b2', role: 'app', app: 'Claude', host: bad }), /host/, bad)
  await assert.rejects(h.book.issue({ name: 'b3', role: 'filer', host: 'app.example' }), /host/, 'a host only with an app')
})

// R8 review 1: RFC 7009 — an app gives back its token; its sign-in is withdrawn
test(`${kind}: revocation: an app's refresh or access token given back withdraws its sign-in; anything else is a quiet 200`, async (t) => {
  const h = await hub(); t.after(h.close)
  const revoke = (token, o = {}) => h.call('POST', '/oauth/revoke', null, { token, client: CLIENT, ...o })
  const a = await h.signIn('by refresh')
  assert.equal((await revoke(a.refresh_token, { client: 'gwc1.another-app' })).status, 200)
  assert.equal((await h.call('GET', '/projects', a.access_token)).status, 200, 'another app cannot withdraw it')
  assert.equal((await revoke(a.refresh_token)).status, 200)
  assert.equal((await h.call('GET', '/projects', a.access_token)).status, 401)
  assert.equal((await h.refresh(a.refresh_token)).status, 400)
  const b = await h.signIn('by access')
  assert.equal((await revoke(b.access_token)).status, 200)
  assert.equal((await h.refresh(b.refresh_token)).status, 400)
  for (const junk of ['gwr_000000000000_' + 'a'.repeat(43), 'nonsense', OWNER]) assert.equal((await revoke(junk)).status, 200, junk)
  assert.equal((await h.call('GET', '/projects', OWNER)).status, 200, 'the hub\'s key is never withdrawn by it')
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
  const ans = await h.call('POST', '/projects/demo/questions/Q1/answers', app, { stance: 'answer', words: 'MIT.', via: 'mcp:SomethingElse' })
  assert.equal(ans.status, 201); assert.equal(ans.body.answer.byName, 'The owner'); assert.equal(ans.body.answer.yours, true)
  assert.equal(ans.body.answer.via, 'mcp:Claude', 'which app answered: from its token\'s entry, not what the caller says')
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
  // R8 review 1: --host binds the code to where the app sends access; the output says to check the page's host
  const bound = hubCli('token', 'issue', 'bound', '--app', 'Claude', '--host', 'claude.ai')
  assert.equal(bound.status, 0, bound.stderr)
  assert.match(bound.stdout, /only for an app that sends access to claude\.ai/)
  assert.match(owner.stdout, /Signing in sends access to/, 'without --host: check the host the page names')
  assert.match(hubCli('token', 'list').stdout, /bound {2}app app Claude .* for claude\.ai/)
  assert.equal(hubCli('token', 'issue', 'x2', '--app', 'Claude', '--host', 'https://claude.ai').status, 2, 'a host, not an address')
  assert.equal(hubCli('token', 'issue', 'x3', '--filer', '--host', 'claude.ai').status, 2, 'a host only with --app')
})
