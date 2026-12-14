// DECISIONS 87 part 1 (the owner, 2026-12-13: "I want all of it"): the chief of staff files work as proposals the owner
// approves with one tap. A new state, `proposed` (before filed: never picked up), and a new token role, `proposer` (it
// only proposes, reads its own, and withdraws its own while still proposed). Approve and decline are the owner's alone.
// Every test runs on each storage kind (test/kinds.mjs).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequestsApi } from '../src/api.mjs'
import { TokenBook, hubSecret, ROLES } from '../src/tokens.mjs'
import { RequestStore } from '../src/store.mjs'
import { STATES, reportProblem } from '../src/requests.mjs'
import { storageKinds } from './kinds.mjs'

const DIR = mkdtempSync(join(tmpdir(), 'gw-prop-'))
after(() => rmSync(DIR, { recursive: true, force: true }))
const OWNER = 'o'.repeat(20) + 'wner-token-for-tests-0123456789'

test('the rules: proposed comes before filed, and no report moves it', () => {
  assert.equal(STATES[0], 'proposed')
  assert.ok(ROLES.includes('proposer'))
  for (const to of ['working', 'blocked', 'ready', 'shipping', 'shipped']) assert.ok(reportProblem('proposed', to), `proposed → ${to} refused`)
})

for (const [kind, openKind] of storageKinds(DIR)) {
  async function hub({ events = null } = {}) {
    const dir = mkdtempSync(join(DIR, 'h-'))
    const storage = await openKind()
    const book = new TokenBook({ storage })
    const secret = hubSecret(join(dir, 'secret'))
    // issued before the server listens, so a refused issue cannot leave a server open (the run would hang)
    let tokens
    try {
      tokens = {
        chief: (await book.issue({ name: 'Bolin', role: 'proposer', projects: ['demo'] })).token,
        other: (await book.issue({ name: 'Another chief', role: 'proposer' })).token,
        filer: (await book.issue({ name: 'Sam', role: 'filer' })).token,
        runner: (await book.issue({ name: 'bench runner', role: 'runner', machine: 'bench' })).token,
      }
    } catch (e) { await storage.close({ drop: true }); throw e }
    const stores = new Map()
    const storeFor = (p) => {
      if (!['demo', 'other'].includes(p)) return null
      if (!stores.has(p)) stores.set(p, new RequestStore({ storage, project: p }))
      return stores.get(p)
    }
    const boardFor = () => ({ read: async () => { throw new Error('the board is not read before the role is checked') }, answers: null })
    const handle = createRequestsApi({ book, storeFor, boardFor, listProjects: () => [{ name: 'demo', dir: null }, { name: 'other', dir: null }], owner: { token: OWNER, name: 'The owner' }, secret, ...(events ? { events } : {}) })
    const server = createServer(async (req, res) => { if (!(await handle(req, res, new URL(req.url, 'http://x')))) { res.writeHead(418); res.end() } })
    await new Promise((r) => server.listen(0, '127.0.0.1', r))
    const base = `http://127.0.0.1:${server.address().port}`
    const call = async (method, path, token, body) => {
      const r = await fetch(`${base}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
      return { status: r.status, body: await r.json().catch(() => null) }
    }
    return { call, tokens, stores, storeFor, close: async () => { server.close(); await storage.close({ drop: true }) } }
  }

  test(`${kind}: a proposer's request is always proposed, whatever it asks; it is never in the queue and no runner claims it`, async (t) => {
    const h = await hub(); t.after(h.close)
    const a = await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'Tidy the README', state: 'filed', byName: 'The owner' })
    assert.equal(a.status, 201)
    assert.equal(a.body.request.state, 'proposed')
    assert.equal(a.body.request.byName, 'Bolin')
    assert.equal(a.body.request.proposedBy, 'Bolin')
    assert.equal((await h.call('GET', '/projects/demo/requests/queue', h.tokens.runner)).body.requests.length, 0)
    const c = await h.call('POST', `/projects/demo/requests/${a.body.request.n}/claim`, h.tokens.runner)
    assert.equal(c.status, 409)
    assert.equal((await h.call('GET', `/projects/demo/requests/${a.body.request.n}`, OWNER)).body.request.state, 'proposed')
    // a row or a key is still the runner's alone
    assert.equal((await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'x', row: 'R1' })).status, 400)
    // kept to its projects
    assert.equal((await h.call('POST', '/projects/other/requests', h.tokens.chief, { words: 'x' })).status, 403)
  })

  test(`${kind}: a proposer cannot approve, decline, report, claim, ship, refile or read the questions — and the filer and runner cannot approve either`, async (t) => {
    const h = await hub(); t.after(h.close)
    const n = (await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'Proposal' })).body.request.n
    for (const what of ['approve', 'decline', 'claim', 'ship', 'refile', 'move-on', 'session', 'row-check']) {
      assert.equal((await h.call('POST', `/projects/demo/requests/${n}/${what}`, h.tokens.chief, { words: 'x' })).status, 403, `${what} refused`)
    }
    assert.equal((await h.call('POST', `/projects/demo/requests/${n}/report`, h.tokens.chief, { state: 'working', words: 'x' })).status, 403)
    assert.equal((await h.call('GET', '/projects/demo/requests/queue', h.tokens.chief)).status, 403)
    assert.equal((await h.call('POST', '/projects/demo/runner/tidy', h.tokens.chief, {})).status, 403)
    assert.equal((await h.call('GET', '/projects/demo/questions', h.tokens.chief)).status, 403)
    for (const tok of [h.tokens.filer, h.tokens.runner, h.tokens.other]) {
      assert.equal((await h.call('POST', `/projects/demo/requests/${n}/approve`, tok)).status, 403)
      assert.equal((await h.call('POST', `/projects/demo/requests/${n}/decline`, tok)).status, 403)
    }
    assert.equal((await h.call('GET', `/projects/demo/requests/${n}`, OWNER)).body.request.state, 'proposed')
  })

  test(`${kind}: a proposer sees only its own requests — never another token's, the owner's or a filer's`, async (t) => {
    const h = await hub(); t.after(h.close)
    await h.call('POST', '/projects/demo/requests', OWNER, { words: 'The owner\'s own, private' })
    await h.call('POST', '/projects/demo/requests', h.tokens.filer, { words: 'Sam\'s' })
    const theirs = (await h.call('POST', '/projects/demo/requests', h.tokens.other, { words: 'Another chief\'s' })).body.request
    const mine = (await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'Mine' })).body.request
    const list = await h.call('GET', '/projects/demo/requests', h.tokens.chief)
    assert.equal(list.status, 200)
    assert.deepEqual(list.body.requests.map((r) => r.n), [mine.n])
    assert.ok(!JSON.stringify(list.body).includes('private'))
    assert.equal((await h.call('GET', `/projects/demo/requests/${mine.n}`, h.tokens.chief)).status, 200)
    for (const ref of [1, 2, theirs.n, theirs.id]) assert.equal((await h.call('GET', `/projects/demo/requests/${ref}`, h.tokens.chief)).status, 403)
    // its own, declined, still shows with its state
    await h.call('POST', `/projects/demo/requests/${mine.n}/decline`, OWNER, { words: 'Not now' })
    const after = (await h.call('GET', '/projects/demo/requests', h.tokens.chief)).body.requests
    assert.deepEqual(after.map((r) => [r.n, r.state]), [[mine.n, 'withdrawn']])
  })

  test(`${kind}: the owner approves (to filed: the runner claims it) or declines (to withdrawn, with a word why: never run)`, async (t) => {
    const h = await hub(); t.after(h.close)
    await h.call('POST', '/projects/demo/requests', OWNER, { words: 'Filed first' })
    const p = (await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'Approve me' })).body.request
    const q = (await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'Decline me' })).body.request
    // the owner's list: every proposal, with who proposed it, and a count
    const props = await h.call('GET', '/projects/demo/requests?state=proposed', OWNER)
    assert.equal(props.status, 200)
    assert.equal(props.body.count, 2)
    assert.deepEqual(props.body.requests.map((r) => [r.n, r.proposedBy]), [[q.n, 'Bolin'], [p.n, 'Bolin']])
    assert.equal((await h.call('GET', '/projects/demo/requests', OWNER)).body.proposals, 2)

    const ok = await h.call('POST', `/projects/demo/requests/${p.n}/approve`, OWNER)
    assert.equal(ok.status, 200); assert.equal(ok.body.request.state, 'filed'); assert.equal(ok.body.request.approvedBy, 'The owner')
    assert.equal((await h.call('POST', `/projects/demo/requests/${p.n}/approve`, OWNER)).status, 409) // once
    const no = await h.call('POST', `/projects/demo/requests/${q.n}/decline`, OWNER, { words: 'Not this week' })
    assert.equal(no.status, 200); assert.equal(no.body.request.state, 'withdrawn'); assert.match(no.body.request.updates.at(-1).words, /Declined by The owner\. Not this week/)
    assert.equal((await h.call('POST', `/projects/demo/requests/${q.n}/approve`, OWNER)).status, 409) // declined stays declined
    assert.equal((await h.call('POST', '/projects/demo/requests/1/approve', OWNER)).status, 409) // only a proposal is approved
    assert.equal((await h.call('POST', '/projects/demo/requests/1/decline', OWNER)).status, 409)

    const queue = (await h.call('GET', '/projects/demo/requests/queue', h.tokens.runner)).body.requests
    assert.deepEqual(queue.map((r) => r.n), [1, p.n]) // in order; the declined one is not there
    assert.equal((await h.call('POST', `/projects/demo/requests/${p.n}/claim`, h.tokens.runner)).status, 200)
    assert.equal((await h.call('POST', `/projects/demo/requests/${q.n}/claim`, h.tokens.runner)).status, 409)
    assert.equal((await h.call('GET', '/projects/demo/requests?state=proposed', OWNER)).body.count, 0)
  })

  test(`${kind}: a proposer withdraws its own while it is proposed — not another's, not once approved`, async (t) => {
    const h = await hub(); t.after(h.close)
    const a = (await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'A' })).body.request
    const b = (await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'B' })).body.request
    const theirs = (await h.call('POST', '/projects/demo/requests', h.tokens.other, { words: 'C' })).body.request
    assert.equal((await h.call('POST', `/projects/demo/requests/${theirs.n}/withdraw`, h.tokens.chief)).status, 403)
    const w = await h.call('POST', `/projects/demo/requests/${a.n}/withdraw`, h.tokens.chief, { words: 'Changed my mind' })
    assert.equal(w.status, 200); assert.equal(w.body.request.state, 'withdrawn')
    await h.call('POST', `/projects/demo/requests/${b.n}/approve`, OWNER)
    assert.equal((await h.call('POST', `/projects/demo/requests/${b.n}/withdraw`, h.tokens.chief)).status, 409)
    assert.equal((await h.call('GET', `/projects/demo/requests/${b.n}`, OWNER)).body.request.state, 'filed')
  })

  test(`${kind}: the filer and owner are unchanged: their requests are filed at once`, async (t) => {
    const h = await hub(); t.after(h.close)
    assert.equal((await h.call('POST', '/projects/demo/requests', OWNER, { words: 'x' })).body.request.state, 'filed')
    assert.equal((await h.call('POST', '/projects/demo/requests', h.tokens.filer, { words: 'y' })).body.request.state, 'filed')
    assert.equal((await h.call('GET', '/projects/demo/requests', h.tokens.filer)).body.requests.length, 2)
  })

  test(`${kind}: proposed, approved and declined go to the event history when there is one — and a history that fails never stops the request`, async (t) => {
    const seen = []
    let failing = false
    const events = { record: (type, e) => { if (failing) throw new Error('the history is down'); seen.push([type, e.project, e.data]); return Promise.resolve() } }
    const h = await hub({ events }); t.after(h.close)
    const a = (await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'A' })).body.request
    const b = (await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'B' })).body.request
    await h.call('POST', `/projects/demo/requests/${a.n}/approve`, OWNER)
    await h.call('POST', `/projects/demo/requests/${b.n}/decline`, OWNER, { words: 'No' })
    assert.deepEqual(seen.map((x) => x[0]), ['request.proposed', 'request.proposed', 'request.approved', 'request.declined'])
    assert.equal(seen[0][1], 'demo'); assert.equal(seen[0][2].n, a.n); assert.equal(seen[0][2].by, 'Bolin')
    failing = true
    const c = await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'C' })
    assert.equal(c.status, 201)
    assert.equal((await h.call('POST', `/projects/demo/requests/${c.body.request.n}/approve`, OWNER)).status, 200)
    // a history whose record rejects later is not waited for either
    failing = false
    events.record = () => Promise.reject(new Error('later'))
    assert.equal((await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'D' })).status, 201)
  })

  test(`${kind}: PR 22 review 1: a proposer with more than 50 requests still sees its oldest proposal still waiting (the state is in the query)`, async (t) => {
    const h = await hub(); t.after(h.close)
    const first = (await h.call('POST', '/projects/demo/requests', h.tokens.chief, { words: 'The oldest, still waiting' })).body.request
    const s = h.storeFor('demo')
    for (let i = 0; i < 51; i++) { const r = await s.file({ words: `Later ${i}`, byName: 'Bolin', via: first.via, proposed: true }); await s.decline(r.n, { by: 'The owner' }) }
    const props = await h.call('GET', '/projects/demo/requests?state=proposed', h.tokens.chief)
    assert.equal(props.status, 200)
    assert.deepEqual(props.body.requests.map((r) => r.n), [first.n])
    assert.equal(props.body.count, 1)
    assert.deepEqual((await s.filedVia(first.via, { states: ['proposed'] })).map((r) => r.n), [first.n])
    await assert.rejects(s.filedVia(first.via, { states: ['nonsense'] }), { code: 'invalid' })
  })

  test(`${kind}: PR 22 review 1: an approved or declined proposal is stored in a form a hub older than proposals reads (no update in the state it does not know)`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    const s = new RequestStore({ storage, project: 'demo' })
    const OLD_STATES = ['filed', 'working', 'blocked', 'ready', 'shipping', 'shipped', 'withdrawn'] // main before DECISIONS 87
    const a = await s.file({ words: 'A', byName: 'Bolin', via: 'token:abc', proposed: true })
    const b = await s.file({ words: 'B', byName: 'Bolin', via: 'token:abc', proposed: true })
    const c = await s.file({ words: 'C', byName: 'Bolin', via: 'token:abc', proposed: true })
    await s.approve(a.n, { by: 'The owner' })
    await s.decline(b.n, { by: 'The owner', words: 'No' })
    await s.withdraw(c.n, { by: 'Bolin', onlyFrom: ['proposed'] })
    for (const n of [a.n, b.n, c.n]) {
      const r = await s.get(n)
      assert.ok(OLD_STATES.includes(r.state), `${n}: ${r.state}`)
      for (const u of r.updates) assert.ok(OLD_STATES.includes(u.state), `${n}: an update in ${u.state}`)
      assert.match(r.updates[0].words, /^Proposed by Bolin/) // the history still says it was a proposal
      assert.equal(r.proposedBy, 'Bolin')
    }
    assert.equal((await s.get(a.n)).approvedBy, 'The owner')
  })

  test(`${kind}: the store: a proposal is approved or declined only from proposed, inside its compare-and-set`, async (t) => {
    const storage = await openKind(); t.after(() => storage.close({ drop: true }))
    const s = new RequestStore({ storage, project: 'demo' })
    const p = await s.file({ words: 'P', byName: 'Bolin', via: 'token:abc', proposed: true })
    assert.equal(p.state, 'proposed'); assert.equal(p.proposedBy, 'Bolin')
    assert.deepEqual((await s.queue()).map((r) => r.n), [])
    await assert.rejects(s.claim(p.n, { machine: 'bench' }), { code: 'conflict' })
    await assert.rejects(s.report(p.n, { state: 'working', words: 'x' }), { code: 'conflict' })
    await assert.rejects(s.refile(p.n, { words: 'x' }), { code: 'conflict' })
    await assert.rejects(s.withdraw(p.n, { by: 'Bolin', onlyFrom: ['filed'] }), { code: 'conflict' })
    const a = await s.approve(p.n, { by: 'The owner' })
    assert.equal(a.state, 'filed')
    await assert.rejects(s.decline(p.n, { by: 'The owner' }), { code: 'conflict' })
    assert.equal((await s.claim(p.n, { machine: 'bench' })).state, 'working')
  })
}

test('PR 22 review 1: hub.mjs token issue --projects that names no project fails, and issues nothing (never every project)', async () => {
  const state = mkdtempSync(join(DIR, 'cli-'))
  const env = { PATH: process.env.PATH, HOME: state, GOBLIN_VOICE_ENV: join(state, 'no.env'), GOBLIN_VOICE_STATE_DIR: state }
  const hubBin = fileURLToPath(new URL('../bin/hub.mjs', import.meta.url))
  const run = (args) => new Promise((res) => { const k = spawn(process.execPath, [hubBin, ...args], { env }); let o = '', e = ''; k.stdout.on('data', (d) => { o += d }); k.stderr.on('data', (d) => { e += d }); k.on('close', (code) => res({ code, o, e })) })
  for (const names of [',', ' ', ' , ']) {
    const out = await run(['token', 'issue', 'chief', '--proposer', '--projects', names])
    assert.notEqual(out.code, 0, `--projects ${JSON.stringify(names)}`)
    assert.match(out.e, /--projects/)
  }
  const list = await run(['token', 'list'])
  assert.equal(list.code, 0); assert.match(list.o, /No tokens issued/)
})
