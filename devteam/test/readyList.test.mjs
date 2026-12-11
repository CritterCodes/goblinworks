// S1e: the runner's jobs from a project's ready list (docs/READY.md on main) — which rows, in order, and which wait on an
// open question.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readyRows, readyKey, readyWords, readReady } from '../src/readyList.mjs'

const TOP = realpathSync(mkdtempSync(join(tmpdir(), 'gw-ready-')))
after(() => rmSync(TOP, { recursive: true, force: true }))
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' }
const git = (d, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d, env: ENV, encoding: 'utf8' }).trim()

const READY = `# Ready

**Kind:** plan

| # | Job | Goal | Decided | State |
|---|---|---|---|---|
| R1 | **Docs kit** | g | DECISIONS 46 | built 2026-12-10 (five reviews) |
| R6 | **Storage** first | g | DECISIONS 48 | ready |
| R3 | **The MCP**; needs Q5 answered | g | DECISIONS 46 | ready |
| R4 | **The page** | g | DECISIONS 46 | held (on the app) |
| R5 | **The runner**, mentions Q9 (closed) | g | DECISIONS 46 | Ready |
| R 7 | a bad id | g | x | ready |
`
const QUESTIONS = [{ id: 'Q5', state: 'open' }, { id: 'Q2', state: 'parked' }]

test('the rows in state ready, in the table\'s order, each keyed by its row and its words; open questions it names', () => {
  const r = readyRows(READY, QUESTIONS)
  assert.deepEqual(r.rows.map((x) => x.id), ['R6', 'R3', 'R5'])
  assert.deepEqual(r.rows.map((x) => x.needs), [[], ['Q5'], []]) // Q9 is not open: nothing waits on it
  assert.equal(r.rows[0].openKey, 'ready:R6'); assert.match(r.rows[0].key, /^ready:R6:[0-9a-f]{12}$/)
  assert.match(r.problems[0].message, /R 7/)
  // the key follows the row's words: an edit is a new key, the state cell is not part of it
  const k = readyKey({ id: 'R6', job: '**Storage** first', goal: 'g', decided: 'DECISIONS 48' })
  assert.equal(k, r.rows[0].key)
  assert.notEqual(readyKey({ id: 'R6', job: '**Storage** first, edited', goal: 'g', decided: 'DECISIONS 48' }), k)
  assert.equal(readyRows(READY.replace('| ready |', '| ready (again) |'), QUESTIONS).rows[0].key, k)
  // a parked question counts as open
  assert.deepEqual(readyRows(READY.replace('needs Q5', 'needs Q2'), QUESTIONS).rows[1].needs, ['Q2'])
})

test('the words a row is filed with: the row, where it is, its goal and what decided it', () => {
  const [row] = readyRows(READY, QUESTIONS).rows
  const w = readyWords(row, 'docs/READY.md', '0123456789abcdef')
  assert.match(w, /^Ready-list job R6 \(docs\/READY\.md on main at 0123456789ab\): \*\*Storage\*\* first/)
  assert.match(w, /Goal: g/); assert.match(w, /Decided: DECISIONS 48/)
})

test('read from main as committed — never the working folder; the docs settings move the files', async () => {
  const d = join(TOP, 'p'); mkdirSync(join(d, 'docs'), { recursive: true })
  git(d, 'init', '-q', '-b', 'main')
  writeFileSync(join(d, 'docs', 'READY.md'), READY)
  writeFileSync(join(d, 'docs', 'OPEN-QUESTIONS.md'), '# Open questions\n\n**Kind:** register\n\n## Open\n\n| # | Question | Kind | Status | Defined in |\n|---|---|---|---|---|\n| Q5 | **Who?** | owner | asked | x |\n')
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'docs')
  writeFileSync(join(d, 'docs', 'READY.md'), READY.replace('| R6 | **Storage** first | g | DECISIONS 48 | ready |', '| R6 | x | g | y | built |')) // not committed
  const got = await readReady(d)
  assert.equal(got.file, 'docs/READY.md'); assert.match(got.commit, /^[0-9a-f]{40}$/)
  assert.deepEqual(got.rows.map((x) => [x.id, x.needs]), [['R6', []], ['R3', ['Q5']], ['R5', []]])
  // the project names its own place for the ready list
  mkdirSync(join(d, '.goblinworks')); writeFileSync(join(d, '.goblinworks', 'docs.json'), JSON.stringify({ ready: 'plan/JOBS.md' }))
  mkdirSync(join(d, 'plan')); writeFileSync(join(d, 'plan', 'JOBS.md'), READY.replace('R6', 'J1'))
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'move')
  const moved = await readReady(d)
  assert.equal(moved.file, 'plan/JOBS.md'); assert.equal(moved.rows[0].id, 'J1')
  // no ready list on main: none to build, said
  git(d, 'rm', '-q', 'plan/JOBS.md'); git(d, 'commit', '-qm', 'gone')
  assert.match((await readReady(d)).problem, /no ready list/)
  // a folder where the list should be: said as it is
  mkdirSync(join(d, 'plan', 'JOBS.md'), { recursive: true }); writeFileSync(join(d, 'plan', 'JOBS.md', 'x'), 'x'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'folder')
  assert.match((await readReady(d)).problem, /a folder/)
})

test('S1e review 2: the hub fetches origin itself (at most once a minute) and re-reads origin\'s default branch, so a moved origin/HEAD does not stay', async () => {
  const up = join(TOP, 'up'); mkdirSync(join(up, 'docs'), { recursive: true })
  git(up, 'init', '-q', '-b', 'main')
  writeFileSync(join(up, 'docs', 'READY.md'), READY)
  writeFileSync(join(up, 'docs', 'OPEN-QUESTIONS.md'), '# Open questions\n\n**Kind:** register\n\n## Open\n\n| # | Question | Kind | Status | Defined in |\n|---|---|---|---|---|\n')
  git(up, 'add', '-A'); git(up, 'commit', '-qm', 'docs')
  const d = join(TOP, 'down'); execFileSync('git', ['clone', '-q', up, d], { env: ENV })
  assert.equal((await readReady(d, { fetchEvery: 0, waitFetchMs: 10_000 })).rows[0].id, 'R6')
  writeFileSync(join(up, 'docs', 'READY.md'), READY.replace('R6', 'R60')); git(up, 'commit', '-qam', 'edit')
  // nobody fetched by hand: the read fetched
  assert.equal((await readReady(d, { fetchEvery: 0, waitFetchMs: 10_000 })).rows[0].id, 'R60')
  // a session moves origin/HEAD to a branch of its own: the next fetch puts it back
  git(d, 'branch', 'mine', 'origin/main~1'); git(d, 'update-ref', 'refs/remotes/origin/mine', 'mine'); git(d, 'symbolic-ref', 'refs/remotes/origin/HEAD', 'refs/remotes/origin/mine')
  assert.equal((await readReady(d, { fetchEvery: 0, waitFetchMs: 10_000 })).rows[0].id, 'R60')
  // origin out of reach: the last fetched main, and said once
  git(d, 'config', 'remote.origin.url', join(TOP, 'nowhere'))
  const { fetchOrigin } = await import('../src/board.mjs')
  const f = await fetchOrigin(d, { every: 0 })
  assert.equal(f.ok, false); assert.match(f.problem, /fetch/)
  assert.equal((await readReady(d, { fetchEvery: 0, waitFetchMs: 10_000 })).rows[0].id, 'R60')
})

test('S1e review 3: a fetch keeps the project\'s own ssh command (a deploy key), made non-interactive; stopped whole when it times out, and said so', async () => {
  const { fetchOrigin } = await import('../src/board.mjs')
  const saved = process.env.GIT_SSH_COMMAND
  delete process.env.GIT_SSH_COMMAND
  const d = join(TOP, 'ssh'); mkdirSync(d)
  git(d, 'init', '-q', '-b', 'main'); git(d, 'remote', 'add', 'origin', 'ssh://nobody@example.invalid/x.git')
  const mark = join(TOP, 'ssh-used')
  git(d, 'config', 'core.sshCommand', `echo "$@" > ${mark}; false #`)
  const f = await fetchOrigin(d, { every: 0, timeoutMs: 15_000, log: () => {} })
  assert.equal(f.ok, false)
  const { readFileSync, existsSync } = await import('node:fs')
  assert.equal(existsSync(mark), true) // the project's own command ran
  // a transport that hangs: stopped with everything it started, and the problem says it timed out
  const tag = `sleep 41.${process.pid}`
  process.env.GIT_SSH_COMMAND = `${tag} #`
  const t0 = Date.now()
  const h = await fetchOrigin(d, { every: 0, timeoutMs: 1500, log: () => {} })
  assert.ok(Date.now() - t0 < 6000); assert.match(h.problem, /timed out/)
  await new Promise((r) => setTimeout(r, 300))
  assert.equal(execFileSync('bash', ['-c', `pgrep -f '^${tag}' || true`], { encoding: 'utf8' }).trim(), '')
  if (saved === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = saved
  void readFileSync
})

test('S1e review 3: the board never waits on a slow fetch — the last-fetched main at once, the fetch in the background', async () => {
  const saved = process.env.GIT_SSH_COMMAND
  process.env.GIT_SSH_COMMAND = 'sleep 4 #'
  const d = join(TOP, 'slow'); mkdirSync(join(d, 'docs'), { recursive: true })
  git(d, 'init', '-q', '-b', 'main')
  writeFileSync(join(d, 'docs', 'READY.md'), READY)
  writeFileSync(join(d, 'docs', 'OPEN-QUESTIONS.md'), '# Open questions\n\n**Kind:** register\n\n## Open\n\n| # | Question | Kind | Status | Defined in |\n|---|---|---|---|---|\n')
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'docs')
  git(d, 'remote', 'add', 'origin', 'ssh://nobody@example.invalid/x.git')
  git(d, 'update-ref', 'refs/remotes/origin/main', 'HEAD')
  let t0 = Date.now()
  assert.equal((await readReady(d, { fetchEvery: 0 })).rows[0].id, 'R6')
  assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`)
  t0 = Date.now() // a row check waits a little for the fetch, never long
  assert.equal((await readReady(d, { fetchEvery: 0, waitFetchMs: 500 })).rows[0].id, 'R6')
  assert.ok(Date.now() - t0 < 2500, `took ${Date.now() - t0} ms`)
  if (saved === undefined) delete process.env.GIT_SSH_COMMAND; else process.env.GIT_SSH_COMMAND = saved
})

test('S1e review 4 (pG): a row check reads the main just fetched — not the board cached, or read, before the fetch', async () => {
  const { readBoard } = await import('../src/board.mjs')
  const saved = process.env.GIT_SSH_COMMAND; delete process.env.GIT_SSH_COMMAND
  const work = join(TOP, 'g-work'), bare = join(TOP, 'g-origin.git'), hubDir = join(TOP, 'g-hub')
  mkdirSync(join(work, 'docs'), { recursive: true }); git(work, 'init', '-q', '-b', 'main')
  writeFileSync(join(work, 'docs', 'READY.md'), READY)
  writeFileSync(join(work, 'docs', 'OPEN-QUESTIONS.md'), '# Open questions\n\n**Kind:** register\n\n## Open\n\n| # | Question | Kind | Status | Defined in |\n|---|---|---|---|---|\n')
  git(work, 'add', '-A'); git(work, 'commit', '-qm', 'c1')
  execFileSync('git', ['clone', '-q', '--bare', work, bare], { env: ENV }); execFileSync('git', ['clone', '-q', bare, hubDir], { env: ENV })
  writeFileSync(join(work, 'docs', 'READY.md'), READY.replace('R6', 'R61')); git(work, 'commit', '-qam', 'c2'); git(work, 'push', '-q', bare, 'main')
  const c2 = git(work, 'rev-parse', 'HEAD')
  const first = await readBoard(hubDir, { fresh: 2000 }) // the filing's read: the main fetched last; the fetch begins
  assert.notEqual(first.commit, c2)
  const check = await readBoard(hubDir, { fresh: 2000, waitFetchMs: 10_000 })
  assert.equal(check.commit, c2)
  assert.equal((await readBoard(hubDir, { fresh: 2000 })).commit, c2) // the fetch dropped the cached board
  if (saved !== undefined) process.env.GIT_SSH_COMMAND = saved
})

test('S1e review 4 (pE): a fetch ends when git does — a transport\'s leftover holding its output never keeps it, or the next one, waiting', async () => {
  const { fetchOrigin } = await import('../src/board.mjs')
  const { chmodSync } = await import('node:fs')
  const saved = process.env.GIT_SSH_COMMAND; delete process.env.GIT_SSH_COMMAND
  const tag = `sleep 12.${process.pid}`
  for (const mode of ['hang', 'fail']) {
    const d = join(TOP, `e-${mode}`); mkdirSync(d)
    git(d, 'init', '-q', '-b', 'main'); git(d, 'remote', 'add', 'origin', 'ssh://nobody@example.invalid/x.git')
    const ssh = join(TOP, `e-ssh-${mode}.sh`)
    // 'fail': the leftover holds only stderr (git's own exits at once); 'hang': git itself never ends
    writeFileSync(ssh, `#!/bin/sh\n${mode === 'hang' ? `setsid ${tag} &\nexec sleep 100` : `setsid ${tag} >/dev/null </dev/null &\necho "fake: refused" >&2; exit 1`}\n`); chmodSync(ssh, 0o755)
    git(d, 'config', 'core.sshCommand', ssh)
    const t0 = Date.now()
    const r = await fetchOrigin(d, { every: 0, timeoutMs: 1500, log: () => {} })
    assert.ok(Date.now() - t0 < 5000, `${mode}: ${Date.now() - t0} ms`)
    if (mode === 'hang') assert.match(r.problem, /timed out/); else assert.doesNotMatch(r.problem, /timed out/)
    const again = await fetchOrigin(d, { every: 0, timeoutMs: 1500, log: () => {} }) // not stuck behind the first
    assert.equal(again.ok, false)
  }
  try { execFileSync('pkill', ['-f', tag]) } catch {}
  // a folder that is not a repository of its own (a subfolder of one) is not fetched
  const sub = join(TOP, 'e-hang', 'sub'); mkdirSync(sub)
  const n = await fetchOrigin(sub, { every: 0, timeoutMs: 1500, log: () => {} })
  assert.equal(n.fetched, false); assert.match(n.problem ?? '', /not a git repository of its own/)
  if (saved !== undefined) process.env.GIT_SSH_COMMAND = saved
})

test('S1e review 5 (pI): a row check fetches again when the last fetch is more than two seconds old', async () => {
  const { readBoard } = await import('../src/board.mjs')
  const saved = process.env.GIT_SSH_COMMAND; delete process.env.GIT_SSH_COMMAND
  const work = join(TOP, 'i-work'), bare = join(TOP, 'i-origin.git'), hubDir = join(TOP, 'i-hub')
  mkdirSync(join(work, 'docs'), { recursive: true }); git(work, 'init', '-q', '-b', 'main')
  writeFileSync(join(work, 'docs', 'READY.md'), READY)
  writeFileSync(join(work, 'docs', 'OPEN-QUESTIONS.md'), '# Open questions\n\n**Kind:** register\n\n## Open\n\n| # | Question | Kind | Status | Defined in |\n|---|---|---|---|---|\n')
  git(work, 'add', '-A'); git(work, 'commit', '-qm', 'c1')
  execFileSync('git', ['clone', '-q', '--bare', work, bare], { env: ENV }); execFileSync('git', ['clone', '-q', bare, hubDir], { env: ENV })
  await readBoard(hubDir, { fresh: 2000, waitFetchMs: 10_000 }) // a fetch now
  writeFileSync(join(work, 'docs', 'READY.md'), READY.replace('R6', 'R62')); git(work, 'commit', '-qam', 'c2'); git(work, 'push', '-q', bare, 'main')
  const c2 = git(work, 'rev-parse', 'HEAD')
  await new Promise((r) => setTimeout(r, 2500))
  assert.equal((await readBoard(hubDir, { fresh: 2000, waitFetchMs: 10_000 })).commit, c2)
  if (saved !== undefined) process.env.GIT_SSH_COMMAND = saved
})

test('S1e review 5: a fetch that meets a ref lock (another fetch of the same folder) is tried once more, and is not origin out of reach', async () => {
  const { fetchOrigin } = await import('../src/board.mjs')
  const saved = process.env.GIT_SSH_COMMAND; delete process.env.GIT_SSH_COMMAND
  const work = join(TOP, 'l-work'), bare = join(TOP, 'l-origin.git'), d = join(TOP, 'l-hub')
  git(work.replace(/l-work$/, ''), 'init', '-q', '-b', 'main', work)
  writeFileSync(join(work, 'a'), '1'); git(work, 'add', '-A'); git(work, 'commit', '-qm', 'c1')
  execFileSync('git', ['clone', '-q', '--bare', work, bare], { env: ENV }); execFileSync('git', ['clone', '-q', bare, d], { env: ENV })
  writeFileSync(join(work, 'a'), '2'); git(work, 'commit', '-qam', 'c2'); git(work, 'push', '-q', bare, 'main')
  const lock = join(d, '.git', 'refs', 'remotes', 'origin', 'main.lock')
  writeFileSync(lock, '')
  const said = []
  const f = await fetchOrigin(d, { every: 0, timeoutMs: 15_000, log: (m) => said.push(m) })
  assert.equal(f.ok, false); assert.equal(f.busy, true); assert.equal(said.length, 0) // not "out of reach"
  rmSync(lock)
  await new Promise((r) => setTimeout(r, 2200)) // review 6: tried again in about two seconds, not on the very next read
  const g2 = await fetchOrigin(d, { every: 60_000, timeoutMs: 15_000, log: (m) => said.push(m) }) // not held off a minute
  assert.equal(g2.ok, true); assert.equal(said.length, 0)
  if (saved !== undefined) process.env.GIT_SSH_COMMAND = saved
})

test('S1e review 6 (pM): a lock that does not go away is "busy" once, then a failure said once — never a fetch on every read', async () => {
  const { fetchOrigin } = await import('../src/board.mjs')
  const saved = process.env.GIT_SSH_COMMAND; delete process.env.GIT_SSH_COMMAND
  const work = join(TOP, 'm-work'), bare = join(TOP, 'm-origin.git'), d = join(TOP, 'm-hub')
  mkdirSync(work); git(work, 'init', '-q', '-b', 'main')
  writeFileSync(join(work, 'a'), '1'); git(work, 'add', '-A'); git(work, 'commit', '-qm', 'c1'); git(work, 'branch', 'foo')
  execFileSync('git', ['clone', '-q', '--bare', work, bare], { env: ENV }); execFileSync('git', ['clone', '-q', bare, d], { env: ENV })
  writeFileSync(join(work, 'a'), '2'); git(work, 'commit', '-qam', 'c2'); git(work, 'push', '-q', bare, 'main')
  writeFileSync(join(d, '.git', 'refs', 'remotes', 'origin', 'main.lock'), '') // left by a git that was killed
  const said = []
  const first = await fetchOrigin(d, { every: 60_000, timeoutMs: 15_000, log: (m) => said.push(m) })
  assert.equal(first.busy, true); assert.equal(said.length, 0)
  const soon = await fetchOrigin(d, { every: 60_000, timeoutMs: 15_000, log: (m) => said.push(m) })
  assert.equal(soon.fetched, false); assert.equal(soon.busy, true) // held off about 2 s, not fetched on the next read
  await new Promise((r) => setTimeout(r, 2200))
  const second = await fetchOrigin(d, { every: 60_000, timeoutMs: 15_000, log: (m) => said.push(m) })
  assert.equal(second.ok, false); assert.equal(second.busy, undefined); assert.equal(said.length, 1); assert.match(said[0], /lock/)
  const later = await fetchOrigin(d, { every: 60_000, timeoutMs: 15_000, log: (m) => said.push(m) })
  assert.equal(later.fetched, false); assert.equal(said.length, 1) // the normal pace: once a minute
  // a branch-name clash (origin deleted foo and made foo/bar): said as a clash, not busy
  rmSync(join(d, '.git', 'refs', 'remotes', 'origin', 'main.lock'))
  git(work, 'branch', '-D', 'foo'); git(work, 'branch', 'foo/bar'); execFileSync('git', ['-C', bare, 'branch', '-D', 'foo'], { env: ENV }); git(work, 'push', '-q', bare, 'foo/bar')
  const said2 = []
  const clash = await fetchOrigin(d, { every: 0, timeoutMs: 15_000, log: (m) => said2.push(m) })
  assert.equal(clash.ok, false); assert.equal(clash.busy, undefined); assert.match(clash.problem, /branch-name clash/); assert.match(clash.problem, /git remote prune origin/)
  if (saved !== undefined) process.env.GIT_SSH_COMMAND = saved
})
