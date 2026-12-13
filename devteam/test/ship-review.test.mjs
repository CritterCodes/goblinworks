// The security review of DECISIONS 80's Ship (2026-12-13): fixes, tests first. E: no checks from an outside contributor
// is never safe, and "behind main" waits. F: a hold's `by` is the token's name; another's hold comes off only with the
// phone's key. G: a broken holds file stops only Ship. H: "ship it" needs the phone's key. GitHub faked throughout.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRequestsApi } from '../src/api.mjs'
import { TokenBook, hubSecret } from '../src/tokens.mjs'
import { RequestStore } from '../src/store.mjs'
import { openStorage } from '../src/storage/index.mjs'
import { Ship, ShipHolds, verdict } from '../src/ship.mjs'

const DIR = mkdtempSync(join(tmpdir(), 'gw-shiprev-'))
after(() => rmSync(DIR, { recursive: true, force: true }))
const OWNER = 'o'.repeat(20) + 'wner-token-for-tests-0123456789'
const PHONE_KEY = 'gwp_' + 'ab'.repeat(32)
const OID = 'c0ffee0123456789c0ffee0123456789c0ffee01'
const run = (name, conclusion) => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion })
const pr = (over = {}) => ({
  number: 7, title: 'A change', url: 'https://github.com/example/demo/pull/7', author: { login: 'builder-bot' }, body: '',
  headRefName: 'b', headRefOid: OID, baseRefName: 'main', isDraft: false, isCrossRepository: false, mergeable: 'MERGEABLE',
  mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [run('test', 'SUCCESS')], labels: [], updatedAt: '2026-12-13T02:46:44Z', state: 'OPEN', ...over,
})
const TRUSTED = new Set(['builder-bot', 'CritterCodes'])

// ---- E ----

test('no checks from someone with write access: safe, said', () => {
  const v = verdict(pr({ statusCheckRollup: [] }), null, { trusted: TRUSTED })
  assert.equal(v.safe, true)
  assert.equal(v.line, 'Safe to merge (no checks run on it)')
})

test('no checks from an outside contributor, a fork, or when who may write is unknown: never safe', () => {
  for (const [p, trusted] of [[pr({ statusCheckRollup: [], author: { login: 'stranger' } }), TRUSTED],
    [pr({ statusCheckRollup: [], isCrossRepository: true }), TRUSTED],
    [pr({ statusCheckRollup: [] }), null]]) {
    const v = verdict(p, null, { trusted })
    assert.equal(v.safe, false)
    assert.equal(v.line, 'Waiting on checks not run (outside contributor)')
  }
  // with checks green, an outside contributor's pull request is judged as any
  assert.equal(verdict(pr({ author: { login: 'stranger' } }), null, { trusted: TRUSTED }).safe, true)
})

test('behind its base: waiting (GitHub says BEHIND only when the repository wants branches up to date)', () => {
  const v = verdict(pr({ mergeStateStatus: 'BEHIND' }), null, { trusted: TRUSTED })
  assert.equal(v.safe, false)
  assert.equal(v.line, 'Waiting on behind main (the repository wants branches up to date)')
})

// ---- the routes ----

function fakeGh({ pulls = [pr()], collaborators = ['builder-bot', 'CritterCodes'] } = {}) {
  const calls = []
  const gh = async (args) => {
    calls.push(args)
    const [a, b] = args
    if (a === 'api' && /collaborators/.test(b)) return collaborators.join('\n') + '\n'
    if (a === 'pr' && b === 'list') return JSON.stringify(pulls.filter((p) => p.state === 'OPEN'))
    if (a === 'pr' && b === 'view') return JSON.stringify(pulls.find((x) => String(x.number) === args[2]))
    if (a === 'pr' && b === 'edit') return ''
    if (a === 'repo' && b === 'view') return JSON.stringify({ mergeCommitAllowed: true })
    if (a === 'pr' && b === 'merge') { pulls[0].state = 'MERGED'; return '' }
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
  return { gh, calls }
}

async function hub({ gh = fakeGh(), holdsFile = null } = {}) {
  const dir = mkdtempSync(join(DIR, 'h-'))
  const storage = await openStorage({ kind: 'memory' })
  const book = new TokenBook({ storage: () => storage })
  const store = new RequestStore({ storage, project: 'demo' })
  const holds = new ShipHolds({ file: holdsFile ?? join(dir, 'ship-holds.json') })
  const handle = createRequestsApi({
    book, secret: hubSecret(join(dir, 'secret')), owner: { token: OWNER, name: 'The owner' },
    storeFor: (p) => (p === 'demo' ? store : null), listProjects: () => [{ name: 'demo', dir: '/somewhere/demo' }],
    ship: new Ship({ gh: gh.gh, holds }), phoneKey: (req) => req.headers['x-goblin-phone-key'] === PHONE_KEY, log: () => {},
  })
  const server = createServer(async (req, res) => { if (!(await handle(req, res, new URL(req.url, 'http://x')))) { res.writeHead(418); res.end() } })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  const base = `http://127.0.0.1:${server.address().port}`
  const call = async (method, path, token, body, { key = null } = {}) => {
    const r = await fetch(`${base}${path}`, { method, headers: { authorization: `Bearer ${token}`, ...(key ? { 'x-goblin-phone-key': key } : {}), 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body) })
    return { status: r.status, body: await r.json().catch(() => null) }
  }
  const runner = (await book.issue({ name: 'bench runner', role: 'runner', machine: 'bench' })).token
  const runner2 = (await book.issue({ name: 'shop runner', role: 'runner', machine: 'shop' })).token
  return { call, store, runner, runner2, gh, close: () => server.close() }
}

test('the list uses who may write to the repository: a stranger\'s pull request with no checks waits', async (t) => {
  const h = await hub({ gh: fakeGh({ pulls: [pr({ statusCheckRollup: [], author: { login: 'stranger' } })] }) }); t.after(h.close)
  const r = await h.call('GET', '/projects/demo/ship', OWNER)
  assert.equal(r.status, 200)
  assert.equal(r.body.pulls[0].line, 'Waiting on checks not run (outside contributor)')
  // and Merge (not anyway) is refused on it
  assert.equal((await h.call('POST', '/projects/demo/ship/7/merge', OWNER, {}, { key: PHONE_KEY })).status, 409)
})

test('F: a hold\'s `by` is the token\'s name, whatever the body says; the reason is kept', async (t) => {
  const h = await hub(); t.after(h.close)
  assert.equal((await h.call('POST', '/projects/demo/ship/7/hold', h.runner, { reason: 'a review is pending', by: 'The owner' })).status, 200)
  const card = (await h.call('GET', '/projects/demo/ship', OWNER)).body.pulls[0]
  assert.equal(card.hold.by, 'bench runner')
  assert.equal(card.line, 'Waiting on a hold: bench runner, a review is pending')
})

test('F: another\'s hold comes off only with the phone\'s key; the token that put it may take it off', async (t) => {
  const h = await hub(); t.after(h.close)
  await h.call('POST', '/projects/demo/ship/7/hold', h.runner, { reason: 'reviewing' })
  assert.equal((await h.call('POST', '/projects/demo/ship/7/unhold', h.runner2)).status, 403)
  const owner = await h.call('POST', '/projects/demo/ship/7/unhold', OWNER)
  assert.equal(owner.status, 403)
  assert.match(owner.body.error, /phone's own key/)
  assert.equal((await h.call('POST', '/projects/demo/ship/7/unhold', h.runner)).status, 200)
  await h.call('POST', '/projects/demo/ship/7/hold', h.runner, { reason: 'reviewing' })
  assert.equal((await h.call('POST', '/projects/demo/ship/7/unhold', OWNER, undefined, { key: PHONE_KEY })).status, 200)
})

test('G: a broken holds file stops only Ship, said plainly; the rest of the API serves', async (t) => {
  const file = join(mkdtempSync(join(DIR, 'broken-')), 'ship-holds.json')
  writeFileSync(file, '{ not json')
  const h = await hub({ holdsFile: file }); t.after(h.close)
  const r = await h.call('GET', '/projects/demo/ship', OWNER)
  assert.equal(r.status, 503)
  assert.match(r.body.error, /ship-holds\.json/)
  assert.equal((await h.call('GET', '/projects/demo/requests', OWNER)).status, 200)
})

test('H: "ship it" needs the phone\'s own key beside the owner\'s token', async (t) => {
  const h = await hub(); t.after(h.close)
  await h.call('POST', '/projects/demo/requests', OWNER, { words: 'Add a thing' })
  const no = await h.call('POST', '/projects/demo/requests/1/ship', OWNER)
  assert.equal(no.status, 403)
  assert.match(no.body.error, /phone's own key/)
  assert.notEqual((await h.call('POST', '/projects/demo/requests/1/ship', OWNER, undefined, { key: PHONE_KEY })).status, 403)
})
