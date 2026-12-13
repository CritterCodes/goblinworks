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
import { afterSession, madeInReflog } from '../src/afterSession.mjs'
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

test('review 1: every pull request named is counted; the fix word must be right before it, not negated; quotes of every kind passed over', () => {
  // two named: which to fix is not known
  assert.deepEqual(pullFixed('Fix PR #13 and PR #14'), { many: [13, 14] })
  assert.deepEqual(pullFixed('Fixes for PR #13. Background: PR #12 did the first half'), { many: [12, 13] })
  // a pull request named, but not as the one fixed
  for (const w of ['Fix the crash that PR #13 introduced', 'This fixes a regression from PR #13', 'Do not branch from #13\'s head', 'Don\'t fix PR #13; build search', 'Never put fixes on PR #13']) assert.equal(pullFixed(w), null, w)
  // single quotes, backticks and > blockquotes are quotations too
  for (const w of ["Explain 'fixes for PR #13' in the docs", 'Explain `fixes for PR #13` in the docs', 'Add search.\n> Review fixes for PR #13\nthat was the old request', '```\nfixes for PR #13\n```']) assert.equal(pullFixed(w), null, JSON.stringify(w))
  // an apostrophe is not a quotation mark
  assert.deepEqual(pullFixed("The reviewer's fixes for PR #13, on #13's branch"), { pull: 13 })
  assert.deepEqual(pullFixed('Review fixes for PR #18; don\'t open a new one'), { pull: 18 })
  // request 12's own words: the quoted examples in them are passed over
  assert.deepEqual(pullFixed('Review 1 fixes for PR #18 (DECISIONS 85: review fixes go onto the same pull request). Branch from #18\'s head (work/2026-12-13-request-11) and open a PR that replaces #18 (#18 isn\'t merged, so the old way applies this once). Must-fix 2: "Fix PR #13 and PR #14" picks 13 and drops 14; "Fix the crash that PR #13 introduced", "This fixes a regression from PR #13" and "Do not branch from #13\'s head" all pick #13. Fix: count every PR #N / #N\'s in unquoted text (fixes for/on/to PR #N).'), { pull: 18 })
})

test('review 2 nits: a quotation leaves a word behind, not a space; the common wordings of a fix are read', () => {
  assert.equal(pullFixed('Fix "the" PR #13 introduced'), null)
  assert.equal(pullFixed("Fix 'the' PR #13 introduced"), null)
  assert.equal(pullFixed('Fix `x` PR #13 introduced'), null)
  assert.deepEqual(pullFixed('Fix the review comments on PR #13'), { pull: 13 })
  assert.deepEqual(pullFixed('fixes for #13'), { pull: 13 })
  assert.deepEqual(pullFixed('Review fixes on pull request #13, please'), { pull: 13 })
  // still nothing: no fix word before it, or one negated
  for (const w of ['Fix the crash that PR #13 introduced', 'This fixes a regression from PR #13', 'Fix the login bug (#12 in the tracker)', 'Don\'t fix the comments on PR #13']) assert.equal(pullFixed(w), null, w)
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
  // review 1 nit: GitHub's own text is cut short before it reaches the note and the prompt
  const long = fixPlan({ pull: 13, pr: { ...pr, state: 'X'.repeat(5000) }, base: 'main' }).fallback
  assert.ok(long.length < 120, long); assert.doesNotMatch(fixPlan({ pull: 13, pr: { ...pr, state: 'A\nB' }, base: 'main' }).fallback, /\n/)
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

test('review 1: the prompt of a fix says what to do when the push is rejected, and posts the comment only once the push is seen', () => {
  const p = buildPrompt(r, { ...o, fix: { pull: 13, branch: 'work/2026-12-13-request-7' } })
  assert.match(p, /rejected/)
  assert.match(p, /git fetch origin work\/2026-12-13-request-7/)
  assert.match(p, /rebase or merge onto origin\/work\/2026-12-13-request-7/)
  assert.match(p, /[Nn]ever force/)
  assert.match(p, /git ls-remote origin refs\/heads\/work\/2026-12-13-request-7/)
  assert.ok(p.indexOf('git ls-remote origin') < p.indexOf('gh pr comment 13'), 'the push seen before the comment')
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
  const sent = [], opened = [], held = []
  return {
    sent, opened, held,
    hub: {
      report: async (id, body) => { sent.push({ id, body }); return { status: o.status ?? 200 } },
      // review 2: a Ship hold on the pull request after a fix push (the hub's POST …/ship/<n>/hold)
      hold: async (n, reason) => { held.push({ pull: n, reason }); if (o.holdFails) throw new Error('hub down'); return { status: o.holdStatus ?? 200 } },
    },
    tail: async () => o.tail ?? 'Done.',
    pushedSha: async () => o.sha ?? null,
    // review 1: the session's own branch, and whether one commit is in another's history
    localSha: async () => (o.local === undefined ? o.sha ?? null : o.local),
    isAncestor: async (a, b) => (o.ancestor ? o.ancestor(a, b) : a === b || a === 'aaa111'),
    // review 2: the commits the session itself made (its reflogs); by default the one its branch is at
    madeCommits: async () => o.made ?? [o.local === undefined ? o.sha : o.local].filter(Boolean),
    pullComments: async (n) => o.comments ?? [`Fixed: x\n\nRequest: ${JOB.id}`],
    savedComment: async () => o.savedComment ?? null,
    postComment: async (n, body) => { opened.push({ comment: n, body }); return true },
    pullCount: async () => { throw new Error('a fix never counts its own branch\'s pull requests') },
    newestPull: async () => { throw new Error('not asked') },
    savedBody: async () => 'Request: req_0a1b2c3d4e5f',
    openPull: async (x) => { opened.push(x); return { number: 99 } },
    pullState: async (n) => (o.pullState ? o.pullState(n) : { number: n, state: 'OPEN', headRefOid: o.sha ?? null }),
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

test('review 1: origin\'s head moved by someone else is never the session\'s push — handed back, never ready on another\'s commit', async () => {
  // a stranger's commit (a second fix request, the owner): not in the session's history
  const d = deps({ sha: 'ccc333', local: 'bbb222' })
  const out = await afterSession(JOB, 0, d)
  assert.equal(out.did, 'handedBack'); assert.equal(d.sent.some((x) => x.body.state === 'ready'), false)
  // pushed back behind where it began (forced): not the session's work either
  const b = deps({ sha: 'zzz000', local: 'bbb222', ancestor: (a, c) => a === c || (a === 'zzz000' && c === 'bbb222') })
  assert.equal((await afterSession(JOB, 0, b)).did, 'handedBack')
  // no local branch to compare with: not known to be its own
  assert.equal((await afterSession(JOB, 0, deps({ sha: 'bbb222', local: null }))).did, 'handedBack')
  // its own push, with more committed after it: ready on what it pushed
  const m = deps({ sha: 'bbb222', local: 'ddd444', made: ['bbb222', 'ddd444'], ancestor: (a, c) => a === c || a === 'aaa111' || (a === 'bbb222' && c === 'ddd444') })
  const mo = await afterSession(JOB, 0, m)
  assert.equal(mo.did, 'ready'); assert.equal(m.sent[0].body.commit, 'bbb222')
})

test('review 1: merged meanwhile — ready only when what it pushed is the head that merged; else a person looks', async () => {
  const d = deps({ sha: 'bbb222', pullState: (n) => ({ number: n, state: 'MERGED', headRefOid: 'bbb222' }) })
  assert.equal((await afterSession(JOB, 0, d)).did, 'ready')
  // merged without it (its branch deleted, then made again by the push, with no pull request)
  const e = deps({ sha: 'bbb222', pullState: (n) => ({ number: n, state: 'MERGED', headRefOid: 'aaa111' }) })
  const out = await afterSession(JOB, 0, e)
  assert.equal(out.did, 'mergedWithout'); assert.deepEqual(e.sent[0].body.stop, { for: 'owner', why: 'other' })
  assert.match(e.sent[0].body.words, /merged/); assert.equal(e.sent.some((x) => x.body.state === 'ready'), false)
  // the merged head not said: not known, a person looks
  const f = deps({ sha: 'bbb222', pullState: (n) => ({ number: n, state: 'MERGED' }) })
  assert.equal((await afterSession(JOB, 0, f)).did, 'mergedWithout')
})

test('review 1: pushed but no comment on the pull request — the runner posts it (the session\'s saved one, else its own), then ready', async () => {
  const saved = `Fixed the race.\n\nRequest: ${JOB.id}\n`
  const d = deps({ sha: 'bbb222', comments: ['LGTM', 'Request: req_ffffffffffff'], savedComment: saved })
  assert.equal((await afterSession(JOB, 0, d)).did, 'ready')
  assert.deepEqual(d.opened, [{ comment: 13, body: saved }])
  const e = deps({ sha: 'bbb222', comments: [], savedComment: 'no request line here' })
  assert.equal((await afterSession(JOB, 0, e)).did, 'ready')
  assert.equal(e.opened.length, 1); assert.equal(e.opened[0].comment, 13)
  assert.match(e.opened[0].body, /bbb222/); assert.match(e.opened[0].body, new RegExp(`^Request: ${JOB.id}$`, 'm'))
  // its own comment there: nothing posted
  const f = deps({ sha: 'bbb222' })
  await afterSession(JOB, 0, f); assert.equal(f.opened.length, 0)
})

test('review 2 must-fix: a session that made no commit of its own but fast-forwarded to the owner\'s newer push is never ready', async () => {
  // the owner pushed ccc333 meanwhile; the session ran `git pull origin <head>` and committed nothing: from ⊂ sha ⊂ local holds
  const d = deps({ sha: 'ccc333', local: 'ccc333', made: [] })
  const out = await afterSession(JOB, 0, d)
  assert.equal(out.did, 'handedBack'); assert.equal(d.sent.some((x) => x.body.state === 'ready'), false)
  assert.equal(d.opened.length, 0); assert.equal(d.held.length, 0) // no comment, no hold for work it never did
  // a commit of its own, but not among what was pushed (made after, never pushed): not its push either
  const e = deps({ sha: 'ccc333', local: 'ddd444', made: ['ddd444'], ancestor: (a, c) => a === c || a === 'aaa111' || (a === 'ccc333' && c === 'ddd444') })
  assert.equal((await afterSession(JOB, 0, e)).did, 'handedBack')
  // where it began is not a commit it made
  assert.equal((await afterSession(JOB, 0, deps({ sha: 'ccc333', local: 'ccc333', made: ['aaa111'] }))).did, 'handedBack')
  // its own commit pushed, the owner's on top fetched after: ready (it did push its fixes)
  const f = deps({ sha: 'ccc333', local: 'ccc333', made: ['bbb222'], ancestor: (a, c) => a === c || a === 'aaa111' || (a === 'bbb222' && c === 'ccc333') })
  assert.equal((await afterSession(JOB, 0, f)).did, 'ready')
})

test('review 2 nit: a push from a detached HEAD is the session\'s own — ready, not handed back', async () => {
  // its branch never moved (aaa111); it committed ddd444 on a detached HEAD and pushed that
  const d = deps({ sha: 'ddd444', local: 'aaa111', made: ['ddd444'] })
  const out = await afterSession(JOB, 0, d)
  assert.equal(out.did, 'ready'); assert.equal(d.sent.at(-1).body.commit, 'ddd444')
})

test('review 2: pushed, then the pull request merged and GitHub deleted its branch — ready on the merged head, not re-run', async () => {
  const merged = (head) => (n) => ({ number: n, state: 'MERGED', headRefOid: head })
  const d = deps({ sha: null, local: 'bbb222', pullState: merged('bbb222') })
  const out = await afterSession(JOB, 0, d)
  assert.equal(out.did, 'ready'); assert.equal(d.sent.at(-1).body.commit, 'bbb222'); assert.equal(d.held.length, 0) // merged: nothing to hold
  // merged at where it began, or at a head that is not its own: handed back as before
  assert.equal((await afterSession(JOB, 0, deps({ sha: null, local: 'bbb222', pullState: merged('aaa111') }))).did, 'handedBack')
  assert.equal((await afterSession(JOB, 0, deps({ sha: null, local: 'bbb222', made: ['bbb222'], pullState: merged('ccc333') }))).did, 'handedBack')
  assert.equal((await afterSession(JOB, 0, deps({ sha: null, local: 'bbb222', pullState: merged(null) }))).did, 'handedBack')
  // still open with no branch: nothing pushed that is known
  assert.equal((await afterSession(JOB, 0, deps({ sha: null, local: 'bbb222', pullState: (n) => ({ number: n, state: 'OPEN', headRefOid: 'bbb222' }) }))).did, 'handedBack')
})

test('review 2: after a fix push the runner puts a Ship hold on the pull request; a hub without holds is skipped and said', async () => {
  const d = deps({ sha: 'bbb222' })
  assert.equal((await afterSession(JOB, 0, d)).did, 'ready')
  assert.deepEqual(d.held, [{ pull: 13, reason: 'new commits from request 11, waiting for review' }])
  assert.match(d.sent.at(-1).body.words, /hold/i)
  // the session said ready itself (the hub answers 409): the hold is put all the same
  const s = deps({ sha: 'bbb222', status: 409 })
  assert.equal((await afterSession(JOB, 0, s)).did, 'left'); assert.equal(s.held.length, 1)
  // the hub has no Ship holds yet (404): skipped quietly, and said in the request's note
  const e = deps({ sha: 'bbb222', holdStatus: 404 })
  const out = await afterSession(JOB, 0, e)
  assert.equal(out.did, 'ready'); assert.equal(out.hold, 'none')
  assert.match(e.sent.at(-1).body.words, /no Ship holds/)
  // a hold the hub failed to put: not ready on a guess — thrown, the runner tries again next pass
  await assert.rejects(afterSession(JOB, 0, deps({ sha: 'bbb222', holdFails: true })), /hub down/)
  await assert.rejects(afterSession(JOB, 0, deps({ sha: 'bbb222', holdStatus: 500 })), /500/)
  // nothing pushed of its own: no hold
  const n = deps({ sha: 'ccc333', local: 'ccc333', made: [] })
  await afterSession(JOB, 0, n); assert.equal(n.held.length, 0)
})

test('review 2: the commits a session made, read from its reflog — a fast-forward, a reset or a checkout made none', () => {
  const H = (c) => c.repeat(40)
  const log = [
    `${H('a')}\tbranch: Created from origin/work/x`,
    `${H('b')}\tpull -q origin work/x: Fast-forward`,
    `${H('c')}\tcommit: mine`,
    `${H('d')}\tcommit (amend): mine, again`,
    `${H('e')}\tpull --rebase origin work/x (start): checkout ${H('b')}`,
    `${H('f')}\tpull --rebase origin work/x (pick): mine`,
    `${H('f')}\tpull --rebase origin work/x (finish): returning to refs/heads/work/y`,
    `${H('1')}\tpull --rebase origin work/x (finish): refs/heads/work/y onto ${H('1')}`, // a rebase that only fast-forwarded
    `${H('2')}\trebase (finish): refs/heads/work/y onto ${H('9')}`,
    `${H('3')}\tmerge origin/work/x: Merge made by the 'ort' strategy.`,
    `${H('4')}\tmerge origin/work/x: Fast-forward`,
    `${H('5')}\treset: moving to origin/work/x`,
    `${H('6')}\tcheckout: moving from work/y to ${H('6')}`,
    `${H('7')}\tcherry-pick: a fix`,
    `${H('8')}\tcommit: Fast-forward the cache`,
    'not a line',
  ].join('\n')
  assert.deepEqual(madeInReflog(log).sort(), [H('c'), H('d'), H('f'), H('2'), H('3'), H('7'), H('8')].sort())
  assert.deepEqual(madeInReflog(''), [])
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
  assert.deepEqual(await d.pullState(13), { number: 13, state: 'MERGED', headRefOid: null })
})

test('review 1: the reads that tell the session\'s own push — its local branch, history, comments on the pull request', async () => {
  const calls = []
  const answers = {
    'git rev-parse': { code: 0, out: 'ddd444\n', err: '' },
    'gh pr view': { code: 0, out: JSON.stringify({ number: 13, state: 'MERGED', headRefOid: 'bbb222', comments: [{ body: 'a' }, { body: 'Request: x' }] }), err: '' },
  }
  const anc = { code: 0 }
  const run = (cwd, cmd, args) => { calls.push([cmd, ...args]); if (cmd === 'git' && args[0] === 'merge-base') return { code: anc.code, out: '', err: anc.err ?? '' }; if (cmd === 'git' && args[0] === 'cat-file') return { code: anc.missing === args[2] ? 128 : 0, out: '', err: '' }; return answers[`${cmd} ${args[0]} ${args[1]}`] ?? answers[`${cmd} ${args[0]}`] ?? { code: 0, out: '', err: '' } }
  const d = sessionDeps({ repo: TOP, project: 'demo', job: JOB, log: null, stateDir: TOP, run, repository: 'owner/project' })
  assert.equal(await d.localSha(), 'ddd444')
  assert.deepEqual(calls.at(-1), ['git', 'rev-parse', '--verify', '-q', 'refs/heads/work/2026-12-13-request-11^{commit}'])
  assert.equal(await d.isAncestor('bbb222', 'ddd444'), true)
  assert.deepEqual(calls.at(-1), ['git', 'merge-base', '--is-ancestor', 'bbb222', 'ddd444'])
  anc.code = 1; assert.equal(await d.isAncestor('ccc333', 'ddd444'), false)
  anc.code = 128; anc.missing = 'ccc333^{commit}'; assert.equal(await d.isAncestor('ccc333', 'ddd444'), false) // a commit this checkout never had: not its own
  anc.missing = null; anc.err = 'fatal: something else'; await assert.rejects(d.isAncestor('ccc333', 'ddd444'), /merge-base/) // not known: a throw
  assert.deepEqual(await d.pullState(13), { number: 13, state: 'MERGED', headRefOid: 'bbb222' })
  assert.deepEqual(await d.pullComments(13), ['a', 'Request: x'])
  await d.postComment(13, 'hello')
  assert.deepEqual(calls.at(-1), ['gh', 'pr', 'comment', '13', '--body', 'hello', '--repo', 'owner/project'])
  assert.equal(await d.savedComment(), null)
  mkdirSync(join(TOP, 'bodies', 'demo'), { recursive: true }); writeFileSync(join(TOP, 'bodies', 'demo', prCommentFile(11)), 'saved words')
  assert.equal(await d.savedComment(), 'saved words')
})

const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
process.env.GIT_CONFIG_GLOBAL = '/dev/null'; process.env.GIT_CONFIG_NOSYSTEM = '1'
const git = (d, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d, env: ENV, encoding: 'utf8' }).trim()

test('review 2: madeCommits reads the session\'s branch and its worktree\'s HEAD — a detached commit counts, the owner\'s pulled one does not', () => {
  const origin = join(TOP, 'origin-made'); mkdirSync(origin)
  git(origin, 'init', '-q', '-b', 'trunk'); git(origin, 'commit', '-q', '--allow-empty', '-m', 'base')
  git(origin, 'switch', '-q', '-c', 'work/pr'); git(origin, 'commit', '-q', '--allow-empty', '-m', 'the pull request'); git(origin, 'switch', '-q', 'trunk')
  const repo = join(TOP, 'clone-made'); execFileSync('git', ['clone', '-q', origin, repo], { env: ENV })
  const root = join(TOP, 'wt-made')
  const w = worktreeFor({ repo, n: 21, branch: 'work/2026-12-13-request-21', base: 'trunk', root, onto: 'work/pr' })
  git(origin, 'switch', '-q', 'work/pr'); git(origin, 'commit', '-q', '--allow-empty', '-m', 'the owner'); const owner = git(origin, 'rev-parse', 'HEAD'); git(origin, 'switch', '-q', 'trunk')
  git(w.dir, 'pull', '-q', '--ff-only', 'origin', 'work/pr')
  const job = { ...JOB, n: 21, branch: 'work/2026-12-13-request-21', fixes: { pull: 13, branch: 'work/pr', from: w.head, dir: w.dir } }
  const d = () => sessionDeps({ repo, project: 'demo', job, log: null, stateDir: TOP })
  return (async () => {
    assert.deepEqual(await d().madeCommits(), []) // only a fast-forward to the owner's push
    assert.equal(git(w.dir, 'rev-parse', 'HEAD'), owner)
    git(w.dir, 'commit', '-q', '--allow-empty', '-m', 'mine'); const mine = git(w.dir, 'rev-parse', 'HEAD')
    git(w.dir, 'checkout', '-q', '--detach'); git(w.dir, 'commit', '-q', '--allow-empty', '-m', 'detached'); const det = git(w.dir, 'rev-parse', 'HEAD')
    assert.deepEqual((await d().madeCommits()).sort(), [mine, det].sort())
    // its worktree gone: the branch's own reflog still tells
    assert.deepEqual(await sessionDeps({ repo, project: 'demo', job: { ...job, fixes: { ...job.fixes, dir: join(TOP, 'gone') } }, log: null, stateDir: TOP }).madeCommits(), [mine])
    // no such branch: none
    assert.deepEqual(await sessionDeps({ repo, project: 'demo', job: { ...job, branch: 'work/none', fixes: { ...job.fixes, dir: null } }, log: null, stateDir: TOP }).madeCommits(), [])
  })()
})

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
