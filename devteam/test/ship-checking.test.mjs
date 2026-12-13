// Ship polish (DECISIONS 80, the owner's screenshot 2026-12-13): GitHub's mergeable UNKNOWN ("GitHub working out whether
// it merges") is transient. It is said as a grey "Checking…", not an amber "Waiting on"; it is still not safe (Merge
// refuses it without "anyway"); and the hub reads that pull request again once, ~10 s later, so the card settles.
// Once per pull request head, never a loop. GitHub here is a fake. Tests first.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { Ship, ShipHolds, verdict, card } from '../src/ship.mjs'

const OID = 'c0ffee0123456789c0ffee0123456789c0ffee01'
const run = (name, conclusion) => ({ __typename: 'CheckRun', name, status: 'COMPLETED', conclusion })
const pr = (over = {}) => ({
  number: 7, title: 'Add the Ship section', url: 'https://github.com/example/demo/pull/7', author: { login: 'builder-bot' },
  body: '', headRefName: 'b', headRefOid: OID, baseRefName: 'main', isDraft: false, isCrossRepository: false,
  mergeable: 'MERGEABLE', mergeStateStatus: 'CLEAN', reviewDecision: '', statusCheckRollup: [run('test', 'SUCCESS')], labels: [],
  updatedAt: '2026-12-13T02:46:44Z', state: 'OPEN', ...over,
})

test('only GitHub still working it out: "Checking…", not safe, checking', () => {
  const v = verdict(pr({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }), null)
  assert.equal(v.safe, false)
  assert.equal(v.checking, true)
  assert.equal(v.line, 'Checking…')
  assert.deepEqual(v.waitingOn.map((w) => w.kind), ['mergeable-unknown'])
  const c = card(pr({ mergeable: 'UNKNOWN' }), null)
  assert.equal(c.checking, true); assert.equal(c.line, 'Checking…'); assert.equal(c.safe, false)
})

test('something else waits too: the amber line says only that; checking is still told', () => {
  const v = verdict(pr({ mergeable: 'UNKNOWN', statusCheckRollup: [run('GitGuardian Security Checks', 'FAILURE')] }), null)
  assert.equal(v.safe, false)
  assert.equal(v.checking, true)
  assert.equal(v.line, 'Waiting on checks red: GitGuardian Security Checks')
})

test('mergeable or conflicting: not checking', () => {
  assert.equal(verdict(pr(), null).checking, false)
  assert.equal(verdict(pr({ mergeable: 'CONFLICTING' }), null).checking, false)
})

/** A fake gh: `pulls` as listed; `views` the answers a later `pr view` gives, in turn. */
function fakeGh(pulls, views = []) {
  const calls = []
  const gh = async (args) => {
    calls.push(args)
    const [a, b] = args
    if (a === 'api') return 'builder-bot\n'
    if (a === 'pr' && b === 'list') return JSON.stringify(pulls)
    if (a === 'pr' && b === 'view') return JSON.stringify(views.length ? views.shift() : pulls.find((p) => String(p.number) === args[2]))
    if (a === 'repo' && b === 'view') return JSON.stringify({ mergeCommitAllowed: true })
    throw new Error(`unexpected gh ${args.join(' ')}`)
  }
  return { gh, calls }
}
function laterBox() {
  const jobs = []
  return { later: (fn, ms) => jobs.push({ fn, ms }), jobs, async runAll() { const j = jobs.splice(0); for (const x of j) await x.fn() } }
}

test('the hub reads an UNKNOWN pull request again once, ~10 s later, and the card settles', async () => {
  const gh = fakeGh([pr({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' }), pr({ number: 8 })], [pr({ mergeable: 'MERGEABLE' })])
  const box = laterBox()
  const ship = new Ship({ gh: gh.gh, holds: new ShipHolds(), now: () => 0, later: box.later })
  const first = await ship.list('demo', '/somewhere/demo')
  assert.equal(first[0].line, 'Checking…')
  assert.equal(box.jobs.length, 1, 'one re-read, for #7 only')
  assert.ok(box.jobs[0].ms >= 8_000 && box.jobs[0].ms <= 15_000)
  await box.runAll()
  assert.deepEqual(gh.calls.filter((a) => a[1] === 'view').map((a) => a[2]), ['7'])
  const again = await ship.list('demo', '/somewhere/demo')
  assert.equal(again[0].number, 7); assert.equal(again[0].safe, true); assert.equal(again[0].line, 'Safe to merge')
  assert.equal(again[1].number, 8)
  assert.equal(box.jobs.length, 0)
})

test('still UNKNOWN after the re-read: stays "Checking…", and it is not read again (once, not a loop)', async () => {
  const unknown = pr({ mergeable: 'UNKNOWN', mergeStateStatus: 'UNKNOWN' })
  const gh = fakeGh([unknown], [unknown])
  const box = laterBox()
  let t = 0
  const ship = new Ship({ gh: gh.gh, holds: new ShipHolds(), now: () => t, later: box.later })
  await ship.list('demo', '/d')
  await box.runAll()
  assert.equal((await ship.list('demo', '/d'))[0].line, 'Checking…')
  t += 60_000 // the cache gone: the list read afresh from GitHub, still UNKNOWN, same head
  assert.equal((await ship.list('demo', '/d'))[0].line, 'Checking…')
  assert.equal(box.jobs.length, 0, 'the same head is never re-read twice')
  assert.equal(gh.calls.filter((a) => a[1] === 'view').length, 1)
})

test('a re-read that fails is quiet: the card stays as it was', async () => {
  const box = laterBox()
  let listed = false
  const gh = async (args) => {
    if (args[0] === 'api') return ''
    if (args[1] === 'list' && !listed) { listed = true; return JSON.stringify([pr({ mergeable: 'UNKNOWN' })]) }
    throw new Error('gh: network down')
  }
  const ship = new Ship({ gh, holds: new ShipHolds(), now: () => 0, later: box.later })
  await ship.list('demo', '/d')
  await box.runAll()
  assert.equal((await ship.list('demo', '/d'))[0].line, 'Checking…')
})

test('Merge on a card still checking is refused, in plain words, unless anyway', async () => {
  const gh = fakeGh([pr({ mergeable: 'UNKNOWN' })])
  const ship = new Ship({ gh: gh.gh, holds: new ShipHolds(), now: () => 0, later: () => {} })
  await assert.rejects(ship.merge('demo', '/d', 7), (e) => e.code === 'conflict' && /Not safe to merge: waiting on GitHub working out whether it merges/.test(e.message))
})
