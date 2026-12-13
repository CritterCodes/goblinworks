// DECISIONS 85 (owner, 2026-12-13): review fixes go onto the same pull request. A request whose words name the open pull
// request it fixes is built on that pull request's own branch and pushed there; it opens no new one. Closed, merged, or
// a branch the runner cannot push (a fork): built as before, and why is said.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, existsSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { pullFixed, fixPlan } from '../src/requests.mjs'
import { buildPrompt, prCommentFile } from '../src/session.mjs'
import { afterSession } from '../src/afterSession.mjs'
import { sessionDeps, pullHead } from '../src/machine.mjs'
import { worktreeFor } from '../src/launch.mjs'

const TOP = realpathSync(mkdtempSync(join(tmpdir(), 'gw-fixpull-')))
after(() => rmSync(TOP, { recursive: true, force: true }))

test('the pull request a request fixes, read from its words', () => {
  assert.deepEqual(pullFixed('Review 3 fixes for PR #13: the refresh race, junk limits'), { pull: 13 })
  assert.deepEqual(pullFixed('Fix the two should-fixes on pull request #7.'), { pull: 7 })
  assert.deepEqual(pullFixed('R8 review 2 — branch from #13\'s head and keep its commits.'), { pull: 13 })
  assert.deepEqual(pullFixed('Work on PR #21’s branch: the reviewer’s fixes'), { pull: 21 })
  assert.deepEqual(pullFixed('Fixes for PR #13; this is on #13\'s branch'), { pull: 13 }) // the same one twice is one
  // naming two is not knowing which: none chosen, and the numbers kept to say why
  assert.deepEqual(pullFixed('Fixes for PR #13 and on #14\'s head'), { many: [13, 14] })
  // no fix of a pull request: nothing
  for (const w of ['Add a dark mode', 'See PR #13 for the background, then build search', 'Fix the login bug (#12 in the tracker)', '', null]) assert.equal(pullFixed(w), null, String(w))
  // an example in quotation marks is a quotation, not a request to fix it (request 11's own words had two)
  assert.equal(pullFixed('a request that fixes an open pull request (its words name it, e.g. "fixes for PR #13" / “branch from #13\'s head”)'), null)
})

test('the plan: an open pull request on this repository\'s own branch gets the fixes; anything else falls back, saying why', () => {
  const pr = { number: 13, state: 'OPEN', headRefName: 'work/2026-12-13-request-7', isCrossRepository: false, baseRefName: 'main' }
  assert.deepEqual(fixPlan({ pull: 13, pr, base: 'main' }), { on: { pull: 13, branch: 'work/2026-12-13-request-7' } })
  assert.match(fixPlan({ pull: 13, pr: { ...pr, state: 'MERGED' }, base: 'main' }).fallback, /merged/)
  assert.match(fixPlan({ pull: 13, pr: { ...pr, state: 'CLOSED' }, base: 'main' }).fallback, /closed/)
  assert.match(fixPlan({ pull: 13, pr: { ...pr, isCrossRepository: true }, base: 'main' }).fallback, /fork/)
  // never a push to the base or to main, whatever a pull request's head says (the guard's rule kept)
  assert.match(fixPlan({ pull: 13, pr: { ...pr, headRefName: 'main' }, base: 'main' }).fallback, /never pushed to/)
  assert.match(fixPlan({ pull: 13, pr: { ...pr, headRefName: 'staging' }, base: 'staging' }).fallback, /never pushed to/)
  assert.match(fixPlan({ pull: 13, pr: { ...pr, headRefName: 'main' }, base: 'develop' }).fallback, /never pushed to/)
  assert.match(fixPlan({ pull: 13, pr: { ...pr, headRefName: '--upload-pack=x' }, base: 'main' }).fallback, /branch name/)
  assert.match(fixPlan({ pull: 13, pr: null, base: 'main' }).fallback, /not found/)
  assert.match(fixPlan({ pull: 13, pr: { ...pr, number: 12 }, base: 'main' }).fallback, /another/)
})

const r = { id: 'req_0a1b2c3d4e5f', n: 11, byName: 'a10-filer', words: 'Review fixes for PR #13' }
const o = { report: 'node /opt/gw/devteam/bin/report.mjs', bodyDir: '/home/u/state/bodies', today: new Date(Date.UTC(2026, 11, 13, 15)) }

test('the prompt of a fix: its own branch from the pull request\'s head, pushed there, no new pull request, a comment on it', () => {
  const p = buildPrompt(r, { ...o, fix: { pull: 13, branch: 'work/2026-12-13-request-7' } })
  assert.match(p, /fixes pull request #13/)
  assert.match(p, /work\/2026-12-13-request-11, made by the runner from #13's head branch, origin\/work\/2026-12-13-request-7/)
  assert.match(p, /git push origin HEAD:work\/2026-12-13-request-7/)
  assert.match(p, /Open no new pull request, and write no "replaces #13"/)
  assert.match(p, /gh pr view 13 --json state,mergedAt/)
  assert.match(p, /gh pr comment 13 --body-file \/home\/u\/state\/bodies\/pr-comment-request-11\.md/)
  assert.match(p, /"Request: req_0a1b2c3d4e5f"/)
  assert.match(p, /req_0a1b2c3d4e5f ready '[^']*pull request #13' <commit sha>/) // the ready words name it, so the request links to it
  assert.match(p, /Never push to main and never merge/)
  assert.doesNotMatch(p, /gh pr create/)
  assert.doesNotMatch(p, /git push -u origin work\/2026-12-13-request-11/)
  assert.equal(prCommentFile(11), 'pr-comment-request-11.md')
  assert.throws(() => buildPrompt(r, { ...o, fix: { pull: 13, branch: '--x' } }), /fix/)
  assert.throws(() => buildPrompt(r, { ...o, fix: { pull: 0, branch: 'work/x' } }), /fix/)
})

test('the prompt of a fix that falls back: built as before, with why, said in its body', () => {
  const p = buildPrompt(r, { ...o, fixFallback: { pulls: [13], why: 'it is merged' } })
  assert.match(p, /name #13 for its fixes, but the runner could not put them there: it is merged/)
  assert.match(p, /gh pr create --base main/)
  assert.match(p, /say so, and why, in its body/)
  assert.match(buildPrompt(r, { ...o, fixFallback: { pulls: [13, 14], why: 'they name more than one' } }), /name #13 and #14 for its fixes/)
  assert.throws(() => buildPrompt(r, { ...o, fixFallback: { pulls: [13], why: 'a\nb' } }), /fixFallback/)
})

const JOB = { id: 'req_0a1b2c3d4e5f', n: 11, branch: 'work/2026-12-13-request-11', base: 'main', words: 'Review fixes for PR #13', fixes: { pull: 13, branch: 'work/2026-12-13-request-7', from: 'aaa111' } }
function deps(o = {}) {
  const sent = [], opened = []
  return {
    sent, opened,
    hub: { report: async (id, body) => { sent.push({ id, body }); return { status: o.status ?? 200 } } },
    tail: async () => o.tail ?? 'Done.',
    pushedSha: async () => o.sha ?? null,
    pullCount: async () => { throw new Error('a fix never counts its own branch\'s pull requests') },
    newestPull: async () => { throw new Error('not asked') },
    savedBody: async () => 'Request: req_0a1b2c3d4e5f',
    openPull: async (x) => { opened.push(x); return { number: 99 } },
    pullState: async (n) => (o.pullState ? o.pullState(n) : { number: n, state: 'OPEN' }),
    pause: async () => {},
    now: () => new Date('2026-12-13T18:00:00Z'),
  }
}

test('a fix\'s end: pushed onto the pull request and not said — marked ready on it; never a new pull request', async () => {
  const d = deps({ sha: 'bbb222' })
  const out = await afterSession(JOB, 0, d)
  assert.equal(out.did, 'ready'); assert.equal(out.pull, 13)
  assert.equal(d.sent[0].body.state, 'ready'); assert.equal(d.sent[0].body.commit, 'bbb222')
  assert.match(d.sent[0].body.words, /pull request #13/)
  assert.equal(d.opened.length, 0)
})

test('a fix\'s end: nothing pushed past where it began — handed back, never ready on the old head', async () => {
  for (const sha of ['aaa111', null]) {
    const d = deps({ sha })
    const out = await afterSession(JOB, 0, d)
    assert.equal(out.did, 'handedBack', String(sha)); assert.equal(d.sent[0].body.stop.why, 'ended'); assert.equal(d.opened.length, 0)
  }
  // where it began not known (a record from before): never read as pushed
  const d = deps({ sha: 'bbb222' })
  assert.equal((await afterSession({ ...JOB, fixes: { ...JOB.fixes, from: null } }, 0, d)).did, 'handedBack')
})

test('a fix\'s end: its pull request closed meanwhile, or not readable — a person looks', async () => {
  const d = deps({ sha: 'bbb222', pullState: (n) => ({ number: n, state: 'CLOSED' }) })
  const out = await afterSession(JOB, 0, d)
  assert.equal(out.did, 'closedPull'); assert.deepEqual(d.sent[0].body.stop, { for: 'owner', why: 'other' })
  const e = deps({ sha: 'bbb222', pullState: () => null })
  assert.equal((await afterSession(JOB, 0, e)).did, 'cannot')
})

test('a fix\'s end on usage: pushed — ready on its pull request; not pushed — stopped for usage', async () => {
  const tail = "You've hit your 5-hour limit · resets 3pm (America/Chicago)"
  assert.equal((await afterSession(JOB, 1, deps({ tail, sha: 'bbb222' }))).did, 'ready')
  assert.equal((await afterSession(JOB, 1, deps({ tail, sha: 'aaa111' }))).did, 'usage')
})

const runOf = (answers, calls = []) => (cwd, cmd, args) => { calls.push([cmd, ...args]); return answers[`${cmd} ${args[0]} ${args[1]}`] ?? answers[`${cmd} ${args[0]}`] ?? { code: 0, out: '', err: '' } }

test('GitHub reads: the pull request\'s head, and a fix\'s pushed branch is the pull request\'s, not its own', async () => {
  const calls = []
  const view = { code: 0, out: JSON.stringify({ number: 13, state: 'OPEN', headRefName: 'work/x', isCrossRepository: false, baseRefName: 'main', extra: 1 }), err: '' }
  assert.deepEqual(pullHead({ repo: TOP, pull: 13, repository: 'owner/project', run: runOf({ 'gh pr view': view }, calls) }), { number: 13, state: 'OPEN', headRefName: 'work/x', isCrossRepository: false, baseRefName: 'main' })
  assert.deepEqual(calls[0].slice(-2), ['--repo', 'owner/project'])
  assert.equal(pullHead({ repo: TOP, pull: 13, run: runOf({ 'gh pr view': { code: 1, out: '', err: 'GraphQL: Could not resolve to a PullRequest with the number of 13.' } }) }), null) // not there: none
  assert.throws(() => pullHead({ repo: TOP, pull: 13, run: runOf({ 'gh pr view': { code: 1, out: '', err: 'HTTP 502: Bad Gateway' } }) }), /502/) // not read: unknown
  const lsCalls = []
  const d = sessionDeps({ repo: TOP, project: 'demo', job: JOB, log: null, stateDir: TOP, run: runOf({ 'git ls-remote': { code: 0, out: 'bbb222\trefs/heads/work/2026-12-13-request-7', err: '' }, 'gh pr view': { code: 0, out: '{"number":13,"state":"MERGED"}', err: '' } }, lsCalls) })
  assert.equal(await d.pushedSha(), 'bbb222')
  assert.deepEqual(lsCalls[0], ['git', 'ls-remote', 'origin', 'refs/heads/work/2026-12-13-request-7'])
  assert.deepEqual(await d.pullState(13), { number: 13, state: 'MERGED' })
})

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
process.env.GIT_CONFIG_GLOBAL = '/dev/null'; process.env.GIT_CONFIG_NOSYSTEM = '1'
const git = (d, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d, env: ENV, encoding: 'utf8' }).trim()

test('a fix\'s worktree: its own branch, made from the pull request\'s head on origin (fetched), where it began kept', () => {
  const origin = join(TOP, 'origin'); mkdirSync(origin)
  git(origin, 'init', '-q', '-b', 'main'); writeFileSync(join(origin, 'a.txt'), 'a'); git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'one')
  const d = join(TOP, 'clone'); execFileSync('git', ['clone', '-q', origin, d], { env: ENV })
  git(origin, 'switch', '-q', '-c', 'work/old-request-7'); writeFileSync(join(origin, 'pr.txt'), 'pr'); git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'the pull request')
  const head = git(origin, 'rev-parse', 'HEAD'); git(origin, 'switch', '-q', 'main')
  const root = join(TOP, 'wt')
  const w = worktreeFor({ repo: d, n: 11, branch: 'work/2026-12-13-request-11', base: 'main', root, onto: 'work/old-request-7' })
  assert.equal(w.from, 'origin/work/old-request-7'); assert.equal(w.head, head)
  assert.equal(git(w.dir, 'branch', '--show-current'), 'work/2026-12-13-request-11')
  assert.ok(existsSync(join(w.dir, 'pr.txt')))
  // a branch origin does not have: said as gone, so the runner falls back
  assert.throws(() => worktreeFor({ repo: d, n: 12, branch: 'work/2026-12-13-request-12', base: 'main', root, onto: 'work/deleted' }), (e) => e.gone === true && /no branch work\/deleted/.test(e.message))
  assert.equal(existsSync(join(root, 'request-12')), false)
  assert.throws(() => worktreeFor({ repo: d, n: 13, branch: 'work/a', base: 'main', root, onto: '--upload-pack=x' }), /branch name/i)
})
