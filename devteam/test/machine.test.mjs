// A2, unknown is not none: every read the runner makes on its machine — git, GitHub, /proc, a log, a saved body — says
// "unknown" (it throws, with what the command said) when it fails, and only a read that worked may say "nothing there".
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sessionDeps, liveSessions, tail, logAt, bytesOf, githubToken, latestLog, bytesOfAsync, execAsync, pullsNaming, pullState, pullsOfRequest } from '../src/machine.mjs'

const TOP = mkdtempSync(join(tmpdir(), 'gw-machine-'))
after(() => rmSync(TOP, { recursive: true, force: true }))
const job = { id: 'req_000000000001', n: 1, branch: 'work/2026-12-12-request-1', base: 'main', words: 'x' }
/** A stand-in for commands: `answers[cmd + ' ' + first arg]` → { code, out, err }. */
const runOf = (answers) => (cwd, cmd, args) => answers[`${cmd} ${args[0]}`] ?? answers[cmd] ?? { code: 0, out: '', err: '' }
const deps = (answers, o = {}) => sessionDeps({ repo: TOP, project: 'demo', job, log: o.log ?? null, stateDir: o.stateDir ?? TOP, run: runOf(answers) })
const FAIL = { code: 128, out: '', err: 'fatal: unable to access origin: Could not resolve host' }
const GH_FAIL = { code: 1, out: '', err: 'HTTP 502: Bad Gateway (https://api.github.com/graphql)' }

test('A2: a failed git ls-remote is unknown — never "not pushed" (a pushed request was rebuilt)', async () => {
  await assert.rejects(deps({ 'git ls-remote': FAIL }).pushedSha(), /ls-remote.*Could not resolve host/s)
  assert.equal(await deps({ 'git ls-remote': { code: 0, out: '', err: '' } }).pushedSha(), null) // read, and not there
  assert.equal(await deps({ 'git ls-remote': { code: 0, out: 'abc123\trefs/heads/x', err: '' } }).pushedSha(), 'abc123')
})

test('A2: a failed gh call is unknown, said with what gh said; an empty list is none', async () => {
  const d = deps({ 'gh pr': GH_FAIL })
  await assert.rejects(d.pullCount(), /gh pr list.*502/s)
  await assert.rejects(d.newestPull(), /gh pr list.*502/s)
  await assert.rejects(deps({ 'gh pr': { code: 0, out: 'not json', err: '' } }).pullCount(), /gh pr list/)
  const ok = deps({ 'gh pr': { code: 0, out: '[]', err: '' } })
  assert.equal(await ok.pullCount(), 0); assert.equal(await ok.newestPull(), null)
  await assert.rejects(d.openPull({ branch: job.branch, base: 'main', title: 't', body: 'SECRET-BODY' }), (e) => /gh pr create.*502/s.test(e.message) && !/SECRET-BODY/.test(e.message))
})

test('A2: a saved body or a log that cannot be read is unknown; one that is not there is none', async () => {
  const stateDir = join(TOP, 'state1')
  assert.equal(await deps({}, { stateDir }).savedBody(), null)
  mkdirSync(join(stateDir, 'bodies', 'demo', 'pr-body-request-1.md'), { recursive: true }) // a folder where the body should be
  await assert.rejects(deps({}, { stateDir }).savedBody(), /body/)
  assert.equal(tail(null), '')
  const dir = join(TOP, 'a-folder'); mkdirSync(dir)
  assert.throws(() => tail(dir), /log/)
  await assert.rejects(deps({}, { log: dir }).tail(), /log/)
  assert.equal(logAt(join(TOP, 'nothing.log')), null) // unknown: never "silent since 1970"
})

test('A2: /proc that cannot be listed is unknown — never "no session runs here"', () => {
  assert.throws(() => liveSessions(join(TOP, 'wt'), { proc: join(TOP, 'no-proc'), bootMs: 0 }), /no-proc/)
  const proc = join(TOP, 'proc'), root = join(TOP, 'wt')
  mkdirSync(join(root, 'demo', 'request-5'), { recursive: true }); mkdirSync(join(proc, '4242'), { recursive: true })
  symlinkSync(join(root, 'demo', 'request-5'), join(proc, '4242', 'cwd'))
  writeFileSync(join(proc, '4242', 'stat'), `4242 (claude) S 1 4242 4242 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 100 0 0`)
  assert.deepEqual(liveSessions(root, { proc, bootMs: 0, now: 0 }).map((s) => [s.project, s.n, s.pid]), [['demo', 5, 4242]])
})

test('A6: the repository from the project\'s settings: every gh call after a session names it', async () => {
  const calls = []
  const run = (cwd, cmd, args) => { calls.push([cmd, ...args]); return { code: 0, out: cmd === 'gh' && args.includes('list') ? '[]' : 'https://github.com/owner/project/pull/5', err: '' } }
  const d = sessionDeps({ repo: TOP, project: 'demo', job, log: null, stateDir: TOP, run, repository: 'owner/project' })
  await d.pullCount(); await d.openPull({ branch: job.branch, base: 'main', title: 't', body: 'b' })
  for (const c of calls.filter((x) => x[0] === 'gh')) assert.deepEqual(c.slice(-2), ['--repo', 'owner/project'], c.join(' '))
})

test('A6: the GitHub sign-in checked at each start — the first that works, stale ones passed over; a note when none works', async () => {
  const tried = []
  // a stand-in for gh: `gh api user` works for the token "good" only; `gh auth token` gives what gh keeps
  const run = (cmd, args, env) => {
    tried.push([args.join(' '), env.GH_TOKEN ?? null])
    if (args[0] === 'auth') return { code: 0, out: 'kept\n', err: '' }
    return env.GH_TOKEN === 'good' || env.GH_TOKEN === 'kept' ? { code: 0, out: 'someone', err: '' } : { code: 1, out: '', err: 'HTTP 401: Bad credentials' }
  }
  assert.deepEqual(await githubToken({ env: { GOBLIN_RUNNER_GH_TOKEN: 'stale', GH_TOKEN: 'good', GITHUB_TOKEN: 'other' }, run }), { token: 'good', from: 'GH_TOKEN', login: 'someone' })
  assert.deepEqual(tried.map((t) => t[1]), ['stale', 'good']) // in order, stopping at the first that works
  tried.length = 0
  assert.deepEqual(await githubToken({ env: { GITHUB_TOKEN: 'stale' }, run }), { token: 'kept', from: 'gh auth token', login: 'someone' })
  const none = await githubToken({ env: { GH_TOKEN: 'stale' }, run: (cmd, args, env) => (args[0] === 'auth' ? { code: 1, out: '', err: 'not logged in' } : { code: 1, out: '', err: 'HTTP 401: Bad credentials' }) })
  assert.equal(none.token, undefined)
  assert.match(none.problem, /No GitHub sign-in works.*GH_TOKEN: HTTP 401: Bad credentials.*gh auth token: not logged in/s)
  assert.doesNotMatch(none.problem, /stale/) // a token's value is never said
  assert.equal(none.kind, 'refused') // repeated alerts are keyed by this, not by the words
  assert.equal((await githubToken({ env: {}, run: () => ({ code: 1, out: '', err: 'not logged in' }) })).kind, 'none')
  assert.equal((await githubToken({ env: { GH_TOKEN: 't' }, run: (c, a) => (a[0] === 'auth' ? { code: 1, out: '', err: 'no' } : { code: 1, out: '', err: 'connect ETIMEDOUT' }) })).kind, 'unreachable')
})

test('review: a request\'s logs folder that cannot be listed is unknown; one not there is none', async () => {
  const stateDir = join(TOP, 'state-logs')
  assert.equal(latestLog(stateDir, 'demo', 1), null)
  mkdirSync(join(stateDir, 'logs'), { recursive: true }); writeFileSync(join(stateDir, 'logs', 'demo'), 'a file, not a folder')
  assert.throws(() => latestLog(stateDir, 'demo', 1), /logs\/demo.*cannot be listed/)
  await assert.rejects(deps({}, { stateDir }).tail(), /cannot be listed/)
})

test('A2: a folder du cannot measure has no size (null), never 0', () => {
  assert.equal(bytesOf(TOP, runOf({ du: { code: 1, out: '', err: 'du: cannot read' } })), null)
  assert.equal(bytesOf(TOP, runOf({ du: { code: 0, out: '4096\t.', err: '' } })), 4096)
})

test('A7 review: a pull request gh opened without saying its number throws, never "#NaN"', async () => {
  const d = sessionDeps({ repo: TOP, project: 'demo', job: { n: 1, branch: 'b' }, log: null, stateDir: TOP, run: () => ({ code: 0, out: 'created', err: '' }) })
  await assert.rejects(d.openPull({ branch: 'b', base: 'main', title: 't', body: 'x' }), /did not say which pull request/)
})

test('A7: the pull requests that name requests, read from GitHub — every one for the sweep, the request\'s own at its end; never a guess', async () => {
  const asked = []
  const answer = (list) => async (cwd, cmd, args) => { asked.push(args); return { code: 0, out: JSON.stringify(list), err: '' } }
  const prs = [{ body: 'Request: req_0123456789ab', headRefName: 'x', title: 't' }, { body: '', headRefName: 'work/2026-12-10-request-7', title: 't' }]
  assert.deepEqual(await pullsNaming({ repo: TOP, repository: 'owner/project', run: answer(prs) }), { ids: ['req_0123456789ab'], ns: [7] })
  assert.deepEqual(asked[0], ['pr', 'list', '--state', 'all', '--limit', '5000', '--json', 'body,headRefName,title', '--repo', 'owner/project'])
  asked.length = 0
  await pullsNaming({ repo: TOP, only: { id: 'req_0123456789ab', branch: 'work/2026-12-10-request-7' }, run: answer([]) })
  assert.deepEqual(asked.map((a) => a.slice(6, 8)), [['--search', 'req_0123456789ab'], ['--head', 'work/2026-12-10-request-7']])
  await assert.rejects(pullsNaming({ repo: TOP, run: async () => ({ code: 1, out: '', err: 'HTTP 502' }) }), /gh pr list.*HTTP 502/)
  await assert.rejects(pullsNaming({ repo: TOP, run: async () => ({ code: 0, out: 'nope', err: '' }) }), /not JSON/)
  await assert.rejects(pullsNaming({ repo: TOP, limit: 2, run: answer(prs) }), /cut short/) // one not read might name a request
})

test('review: the disk clean-up\'s slow reads do not block the runner — du and git run without stopping its loop', async () => {
  let ticks = 0
  const t = setInterval(() => { ticks++ }, 1)
  const r = await execAsync(TOP, 'sh', ['-c', 'sleep 0.2; echo done'])
  clearInterval(t)
  assert.deepEqual(r, { code: 0, out: 'done', err: '' })
  assert.ok(ticks > 5, `the loop ran meanwhile (${ticks} ticks)`)
  assert.deepEqual(await execAsync(TOP, 'sh', ['-c', 'echo no >&2; exit 3']), { code: 3, out: '', err: 'no' })
  assert.equal((await execAsync(TOP, '/nonexistent/cmd', [])).code, null)
  assert.ok(Number.isSafeInteger(await bytesOfAsync(TOP)))
  assert.equal(await bytesOfAsync(join(TOP, 'not-there')), null)
})

test('A7 re-review: the worktrees\' root is resolved, as /proc gives resolved paths', () => {
  const proc = join(TOP, 'proc-r'), real = join(TOP, 'real-state', 'worktrees'), link = join(TOP, 'linked-state')
  mkdirSync(join(real, 'demo', 'request-6'), { recursive: true }); mkdirSync(join(proc, '4343'), { recursive: true })
  symlinkSync(join(TOP, 'real-state'), link)
  symlinkSync(join(real, 'demo', 'request-6'), join(proc, '4343', 'cwd'))
  writeFileSync(join(proc, '4343', 'stat'), `4343 (claude) S 1 4343 4343 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 100 0 0`)
  assert.deepEqual(liveSessions(join(link, 'worktrees'), { proc, bootMs: 0, now: 0 }).map((s) => [s.project, s.n]), [['demo', 6]])
})

test('request 41: a waited pull request\'s state, and the pull requests naming a request by its Request line, read from GitHub', async () => {
  const asked = []
  const answer = (v, code = 0, err = '') => async (cwd, cmd, args) => { asked.push(args); return { code, out: JSON.stringify(v), err } }
  assert.equal(await pullState({ repo: TOP, pull: 40, repository: 'owner/project', run: answer({ number: 40, state: 'merged' }) }), 'MERGED')
  assert.deepEqual(asked.at(-1), ['pr', 'view', '40', '--json', 'number,state', '--repo', 'owner/project'])
  assert.equal(await pullState({ repo: TOP, pull: 41, run: answer(null, 1, 'GraphQL: Could not resolve to a PullRequest') }), null)
  await assert.rejects(pullState({ repo: TOP, pull: 42, run: answer(null, 1, 'HTTP 502') }), /HTTP 502/) // not read: never "none"
  await assert.rejects(pullState({ repo: TOP, pull: 43, run: answer({ number: 7, state: 'MERGED' }) }), /not that pull request/)
  const prs = [{ number: 47, state: 'MERGED', body: 'Fixes it.\n\nRequest: req_0123456789ab\n' }, { number: 48, state: 'OPEN', body: 'Mentions req_0123456789ab in a sentence.' }]
  assert.deepEqual(await pullsOfRequest({ repo: TOP, id: 'req_0123456789ab', run: answer(prs) }), [{ number: 47, state: 'MERGED' }])
  assert.deepEqual(asked.at(-1).slice(0, 7), ['pr', 'list', '--state', 'all', '--limit', '100', '--search'])
  await assert.rejects(pullsOfRequest({ repo: TOP, id: 'nope', run: answer([]) }), /its id/)
})
