// DECISIONS 80 (2026-12-13), part 2: Ship. Each project's open pull requests, read on GitHub with the hub's own sign-in
// (gh), each with a plain safe-to-merge verdict: safe = checks green AND mergeable AND no hold; otherwise what it waits
// on. Holds (a `hold` label, and the hub's own record of who and why) by an owner or runner token; Merge and Close by the
// phone's own key only. GitHub here is a fake: no real pull request is read, labelled, merged or closed. Tests first.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, statSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequestsApi } from '../src/api.mjs'
import { TokenBook, hubSecret } from '../src/tokens.mjs'
import { RequestStore } from '../src/store.mjs'
import { openStorage } from '../src/storage/index.mjs'
import { Ship, ShipHolds, verdict, checksOf, requestOf, HOLD_LABEL } from '../src/ship.mjs'

const DIR = mkdtempSync(join(tmpdir(), 'gw-ship-'))
after(() => rmSync(DIR, { recursive: true, force: true }))
const OWNER = 'o'.repeat(20) + 'wner-token-for-tests-0123456789'
const PHONE_KEY = 'gwp_' + 'ab'.repeat(32)
const OID = 'c0ffee0123456789c0ffee0123456789c0ffee01'

const run = (name, conclusion, status = 'COMPLETED') => ({ __typename: 'CheckRun', name, status, conclusion: status === 'COMPLETED' ? conclusion : '' })
const pr = (over = {}) => ({
  number: 7, title: 'Add the Ship section', url: 'https://github.com/example/demo/pull/7', author: { login: 'builder-bot' },
  body: 'What it does.\n\nRequest: req_0123456789ab\n', headRefName: 'work/2026-12-13-request-3', headRefOid: OID, isDraft: false,
  mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [run('test', 'SUCCESS')], labels: [],
  updatedAt: '2026-12-13T02:46:44Z', state: 'OPEN', ...over,
})

// ---- the verdict ----

test('safe to merge: checks green, mergeable, no hold', () => {
  const v = verdict(pr(), null)
  assert.equal(v.safe, true)
  assert.equal(v.line, 'Safe to merge')
  assert.deepEqual(v.waitingOn, [])
})

test('a pull request with no checks at all, from someone with write access, is safe, and says so', () => {
  const v = verdict(pr({ statusCheckRollup: [] }), null, { trusted: new Set(['builder-bot']) })
  assert.equal(v.safe, true)
  assert.equal(v.line, 'Safe to merge (no checks run on it)')
})

test('waiting on: checks running, checks red (named), conflicts, GitHub still working it out', () => {
  assert.equal(verdict(pr({ statusCheckRollup: [run('test', 'SUCCESS'), run('lint', '', 'IN_PROGRESS')] }), null).line, 'Waiting on checks running')
  assert.equal(verdict(pr({ statusCheckRollup: [{ __typename: 'StatusContext', context: 'ci/build', state: 'PENDING' }] }), null).line, 'Waiting on checks running')
  const red = verdict(pr({ statusCheckRollup: [run('test', 'FAILURE'), run('lint', 'SUCCESS'), { __typename: 'StatusContext', context: 'ci/deploy', state: 'ERROR' }] }), null)
  assert.equal(red.safe, false)
  assert.equal(red.line, 'Waiting on checks red: test, ci/deploy')
  assert.deepEqual(red.waitingOn.map((w) => w.kind), ['checks-red'])
  assert.equal(verdict(pr({ mergeable: 'CONFLICTING', mergeStateStatus: 'DIRTY' }), null).line, 'Waiting on conflicts')
  // GitHub still working it out: a grey "Checking…", never amber (2026-12-13 polish, ship-checking.test.mjs)
  assert.equal(verdict(pr({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }), null).line, 'Checking…')
  assert.equal(verdict(pr({ statusCheckRollup: [run('test', 'FAILURE')], mergeable: 'CONFLICTING' }), null).line, 'Waiting on checks red: test, conflicts')
})

test('a hold: the hub\'s record says who and why; a bare label says so', () => {
  const held = verdict(pr({ labels: [{ name: 'hold' }] }), { by: 'Claude (review)', reason: 'a review is pending', at: '2026-12-13T03:00:00Z' })
  assert.equal(held.safe, false)
  assert.equal(held.line, 'Waiting on a hold: Claude (review), a review is pending')
  const label = verdict(pr({ labels: [{ name: 'Hold' }] }), null)
  assert.equal(label.line, 'Waiting on a hold: the hold label on GitHub (no reason given on the hub)')
  // the hub's hold counts even if the label could not be put on
  assert.equal(verdict(pr(), { by: 'the runner on bench', reason: 'reviewing', at: 'x' }).safe, false)
})

test('a draft, and a review asking for changes, wait too', () => {
  assert.equal(verdict(pr({ isDraft: true }), null).line, 'Waiting on it being a draft')
  assert.equal(verdict(pr({ reviewDecision: 'CHANGES_REQUESTED' }), null).line, 'Waiting on changes asked for in a review')
  assert.equal(verdict(pr({ reviewDecision: 'REVIEW_REQUIRED', mergeStateStatus: 'BLOCKED' }), null).line, 'Waiting on a review')
  assert.equal(verdict(pr({ mergeStateStatus: 'BLOCKED' }), null).line, 'Waiting on the branch\'s protection rules')
})

test('checks and the request line, read', () => {
  assert.deepEqual(checksOf([]), { state: 'none', failing: [], running: [], total: 0 })
  assert.equal(checksOf([run('a', 'SKIPPED'), run('b', 'NEUTRAL'), run('c', 'SUCCESS')]).state, 'green')
  assert.equal(checksOf([run('a', 'CANCELLED')]).state, 'red')
  assert.equal(requestOf('x\nRequest: req_0123456789ab\ny'), 'req_0123456789ab')
  assert.equal(requestOf('Request: something else'), null)
  assert.equal(requestOf(null), null)
  assert.equal(HOLD_LABEL, 'hold')
})

// ---- the hub's routes, GitHub faked ----

/** A fake `gh`: pull requests by number, the repository's merge methods; every call recorded. */
function fakeGh({ pulls = [pr()], methods = { mergeCommitAllowed: true, squashMergeAllowed: true, rebaseMergeAllowed: true }, labelMissing = false, fail = null } = {}) {
  const calls = []
  const state = { labelMissing }
  const gh = async (args, { cwd } = {}) => {
    calls.push({ args, cwd })
    if (fail) throw new Error(fail)
    const [a, b] = args
    if (a === 'api' && /collaborators/.test(b)) return 'builder-bot\nCritterCodes\n'
    if (a === 'pr' && b === 'list') return JSON.stringify(pulls.filter((p) => p.state === 'OPEN'))
    if (a === 'pr' && b === 'view') { const p = pulls.find((x) => String(x.number) === args[2]); if (!p) throw new Error('no pull requests found'); return JSON.stringify(p) }
    if (a === 'repo' && b === 'view') return JSON.stringify(methods)
    if (a === 'pr' && b === 'edit') {
      const p = pulls.find((x) => String(x.number) === args[2])
      if (args.includes('--add-label')) { if (state.labelMissing) throw new Error("could not add label: 'hold' not found"); p.labels = [...p.labels, { name: 'hold' }] }
      if (args.includes('--remove-label')) p.labels = p.labels.filter((l) => l.name !== 'hold')
      return ''
    }
    if (a === 'label' && b === 'create') { state.labelMissing = false; return '' }
    if (a === 'pr' && (b === 'merge' || b === 'close')) { const p = pulls.find((x) => String(x.number) === args[2]); p.state = b === 'merge' ? 'MERGED' : 'CLOSED'; return '' }
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
  return { gh, calls, pulls }
}

async function hub({ gh = fakeGh(), phoneKey = PHONE_KEY } = {}) {
  const dir = mkdtempSync(join(DIR, 'h-'))
  const storage = await openStorage({ kind: 'memory' })
  const book = new TokenBook({ storage: () => storage })
  const store = new RequestStore({ storage, project: 'demo' })
  const holds = new ShipHolds({ file: join(dir, 'ship-holds.json') })
  const ship = new Ship({ gh: gh.gh, holds, now: () => Date.parse('2026-12-13T03:00:00Z') })
  const handle = createRequestsApi({
    book, secret: hubSecret(join(dir, 'secret')), owner: { token: OWNER, name: 'The owner' },
    storeFor: (p) => (p === 'demo' || p === 'nodir' ? store : null),
    listProjects: () => [{ name: 'demo', dir: '/somewhere/demo' }, { name: 'nodir', dir: null }],
    ship, phoneKey: (req) => req.headers['x-goblin-phone-key'] === phoneKey, log: () => {},
  })
  const server = createServer(async (req, res) => { if (!(await handle(req, res, new URL(req.url, 'http://x')))) { res.writeHead(418); res.end() } })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  const call = async (method, path, token, body, { key = null } = {}) => {
    const r = await fetch(`${base}${path}`, { method, headers: { ...(token ? { authorization: `Bearer ${token}` } : {}), ...(key ? { 'x-goblin-phone-key': key } : {}), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: r.status, body: await r.json().catch(() => null) }
  }
  const runner = (await book.issue({ name: 'bench runner', role: 'runner', machine: 'bench' })).token
  const filer = (await book.issue({ name: 'Sam', role: 'filer' })).token
  return { call, gh, holds, store, dir, runner, filer, close: () => { server.close() } }
}

test('the list: each open pull request with its verdict, its builder\'s request, read in the project\'s folder', async (t) => {
  const gh = fakeGh({ pulls: [pr(), pr({ number: 8, title: 'Red one', statusCheckRollup: [run('test', 'FAILURE')], body: 'no request line' })] })
  const h = await hub({ gh }); t.after(h.close)
  const r = await h.call('GET', '/projects/demo/ship', OWNER)
  assert.equal(r.status, 200)
  const [a, b] = r.body.pulls
  assert.deepEqual({ n: a.number, title: a.title, author: a.author, request: a.request, checks: a.checks.state, review: a.review, mergeable: a.mergeable, safe: a.safe, line: a.line, url: a.url, head: a.head },
    { n: 7, title: 'Add the Ship section', author: 'builder-bot', request: 'req_0123456789ab', checks: 'green', review: '', mergeable: 'MERGEABLE', safe: true, line: 'Safe to merge', url: 'https://github.com/example/demo/pull/7', head: OID })
  assert.equal(b.safe, false); assert.equal(b.line, 'Waiting on checks red: test'); assert.equal(b.request, null)
  const list = h.gh.calls.find((c) => c.args[0] === 'pr' && c.args[1] === 'list')
  assert.equal(list.cwd, '/somewhere/demo')
  assert.ok(list.args.includes('--state') && list.args.includes('open'))
  assert.ok(!JSON.stringify(r.body).match(/gh[pousr]_|token/i), 'nothing of the hub\'s sign-in')
})

test('who reads it: the owner and a runner; a filer no; a project with no folder: 404', async (t) => {
  const h = await hub(); t.after(h.close)
  assert.equal((await h.call('GET', '/projects/demo/ship', h.runner)).status, 200)
  assert.equal((await h.call('GET', '/projects/demo/ship', h.filer)).status, 403)
  assert.equal((await h.call('GET', '/projects/demo/ship')).status, 401)
  assert.equal((await h.call('GET', '/projects/nodir/ship', OWNER)).status, 404)
})

test('GitHub not readable: said plainly (503), never an empty list', async (t) => {
  const h = await hub({ gh: fakeGh({ fail: 'gh: not logged in' }) }); t.after(h.close)
  const r = await h.call('GET', '/projects/demo/ship', OWNER)
  assert.equal(r.status, 503)
  assert.match(r.body.error, /GitHub/)
})

test('a hold by a runner (Claude, a review pending): the label goes on, the hub keeps who and why; the card says so', async (t) => {
  const h = await hub(); t.after(h.close)
  const r = await h.call('POST', '/projects/demo/ship/7/hold', h.runner, { reason: 'a review is pending', by: 'Claude (review)' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.ok(h.gh.calls.some((c) => c.args.join(' ') === 'pr edit 7 --add-label hold'))
  const card = (await h.call('GET', '/projects/demo/ship', OWNER)).body.pulls[0]
  assert.equal(card.safe, false)
  // the review (F): `by` is the token's name, never what the body says
  assert.equal(card.line, 'Waiting on a hold: bench runner, a review is pending')
  assert.deepEqual({ by: card.hold.by, reason: card.hold.reason, token: card.hold.token }, { by: 'bench runner', reason: 'a review is pending', token: 'bench runner' })
  assert.equal(statSync(join(h.dir, 'ship-holds.json')).mode & 0o777, 0o600)
  // without a reason: no hold
  assert.equal((await h.call('POST', '/projects/demo/ship/7/hold', OWNER, {})).status, 400)
  // a filer: no
  assert.equal((await h.call('POST', '/projects/demo/ship/7/hold', h.filer, { reason: 'x' })).status, 403)
})

test('a hold where the repository has no hold label yet: the label is made, then put on', async (t) => {
  const h = await hub({ gh: fakeGh({ labelMissing: true }) }); t.after(h.close)
  const r = await h.call('POST', '/projects/demo/ship/7/hold', OWNER, { reason: 'wait for the release notes' })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const said = h.gh.calls.map((c) => c.args.slice(0, 3).join(' '))
  assert.deepEqual(said.filter((x) => /edit|label create/.test(x)), ['pr edit 7', 'label create hold', 'pr edit 7'])
  assert.equal((await h.call('GET', '/projects/demo/ship', OWNER)).body.pulls[0].line, 'Waiting on a hold: The owner, wait for the release notes')
})

test('unhold: the label comes off and the hub forgets it; safe again', async (t) => {
  const h = await hub(); t.after(h.close)
  await h.call('POST', '/projects/demo/ship/7/hold', h.runner, { reason: 'reviewing' })
  assert.equal((await h.call('POST', '/projects/demo/ship/7/unhold', h.runner)).status, 200)
  assert.ok(h.gh.calls.some((c) => c.args.join(' ') === 'pr edit 7 --remove-label hold'))
  assert.equal((await h.call('GET', '/projects/demo/ship', OWNER)).body.pulls[0].safe, true)
})

test('Merge needs the phone\'s own key: the shared owner token, a runner, a wrong key: refused, nothing merged', async (t) => {
  const h = await hub(); t.after(h.close)
  for (const [token, key] of [[OWNER, null], [h.runner, PHONE_KEY], [OWNER, 'gwp_' + 'cd'.repeat(32)]]) {
    const r = await h.call('POST', '/projects/demo/ship/7/merge', token, {}, { key })
    assert.equal(r.status, 403, `${token === OWNER ? 'owner' : 'runner'} ${key ? 'with a key' : ''}`)
  }
  assert.match((await h.call('POST', '/projects/demo/ship/7/merge', OWNER, {})).body.error, /phone's own key/i)
  assert.ok(!h.gh.calls.some((c) => c.args[1] === 'merge'))
})

test('Merge, safe, with the phone key: the repository\'s allowed method, only the head that was judged', async (t) => {
  const h = await hub(); t.after(h.close)
  const r = await h.call('POST', '/projects/demo/ship/7/merge', OWNER, {}, { key: PHONE_KEY })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  assert.equal(r.body.merged, true); assert.equal(r.body.method, 'merge')
  assert.ok(h.gh.calls.some((c) => c.args.join(' ') === `pr merge 7 --merge --match-head-commit ${OID}` && c.cwd === '/somewhere/demo'))
  // gone from the list
  assert.deepEqual((await h.call('GET', '/projects/demo/ship', OWNER)).body.pulls, [])
})

test('Merge in a repository that allows only squash: --squash', async (t) => {
  const h = await hub({ gh: fakeGh({ methods: { mergeCommitAllowed: false, squashMergeAllowed: true, rebaseMergeAllowed: false } }) }); t.after(h.close)
  const r = await h.call('POST', '/projects/demo/ship/7/merge', OWNER, {}, { key: PHONE_KEY })
  assert.equal(r.body.method, 'squash')
  assert.ok(h.gh.calls.some((c) => c.args.join(' ') === `pr merge 7 --squash --match-head-commit ${OID}`))
})

test('Merge when not safe: refused with what it waits on, unless "merge anyway"', async (t) => {
  const gh = fakeGh({ pulls: [pr({ statusCheckRollup: [run('test', '', 'IN_PROGRESS')] })] })
  const h = await hub({ gh }); t.after(h.close)
  const no = await h.call('POST', '/projects/demo/ship/7/merge', OWNER, {}, { key: PHONE_KEY })
  assert.equal(no.status, 409)
  assert.match(no.body.error, /Not safe to merge: waiting on checks running/)
  assert.ok(!h.gh.calls.some((c) => c.args[1] === 'merge'))
  const yes = await h.call('POST', '/projects/demo/ship/7/merge', OWNER, { anyway: true }, { key: PHONE_KEY })
  assert.equal(yes.status, 200, JSON.stringify(yes.body))
  assert.equal(yes.body.anyway, true)
})

test('a hold stops Merge too; Merge anyway goes past it and the hold is forgotten', async (t) => {
  const h = await hub(); t.after(h.close)
  await h.call('POST', '/projects/demo/ship/7/hold', h.runner, { reason: 'reviewing', by: 'Claude (review)' })
  const no = await h.call('POST', '/projects/demo/ship/7/merge', OWNER, {}, { key: PHONE_KEY })
  assert.equal(no.status, 409); assert.match(no.body.error, /a hold: bench runner, reviewing/)
  assert.equal((await h.call('POST', '/projects/demo/ship/7/merge', OWNER, { anyway: true }, { key: PHONE_KEY })).status, 200)
  assert.equal(h.holds.get('demo', 7), null)
})

test('Merge of one that is not open: 409', async (t) => {
  const h = await hub({ gh: fakeGh({ pulls: [pr({ state: 'MERGED' })] }) }); t.after(h.close)
  assert.equal((await h.call('POST', '/projects/demo/ship/7/merge', OWNER, {}, { key: PHONE_KEY })).status, 409)
})

test('Close: the phone key and a reason, written on the pull request', async (t) => {
  const h = await hub(); t.after(h.close)
  assert.equal((await h.call('POST', '/projects/demo/ship/7/close', OWNER, { reason: 'not needed' })).status, 403)
  assert.equal((await h.call('POST', '/projects/demo/ship/7/close', OWNER, {}, { key: PHONE_KEY })).status, 400)
  const r = await h.call('POST', '/projects/demo/ship/7/close', OWNER, { reason: 'built twice; #8 has it' }, { key: PHONE_KEY })
  assert.equal(r.status, 200, JSON.stringify(r.body))
  const c = h.gh.calls.find((x) => x.args[1] === 'close')
  assert.deepEqual(c.args.slice(0, 4), ['pr', 'close', '7', '--comment'])
  assert.match(c.args[4], /built twice; #8 has it/)
})

test('a bad number is refused before GitHub is asked', async (t) => {
  const h = await hub(); t.after(h.close)
  assert.equal((await h.call('POST', '/projects/demo/ship/abc/merge', OWNER, {}, { key: PHONE_KEY })).status, 400)
  assert.equal((await h.call('POST', '/projects/demo/ship/7/explode', OWNER, {}, { key: PHONE_KEY })).status, 404)
  assert.ok(!h.gh.calls.length)
})

test('the holds file: kept across a restart', () => {
  const file = join(mkdtempSync(join(DIR, 'holds-')), 'ship-holds.json')
  new ShipHolds({ file }).set('demo', 7, { by: 'Claude (review)', reason: 'reviewing', token: 'bench runner', at: '2026-12-13T03:00:00Z' })
  assert.equal(new ShipHolds({ file }).get('demo', 7).reason, 'reviewing')
  assert.ok(!readFileSync(file, 'utf8').includes('gwp_'))
})
