// Job 2f: starting a build session — the project's settings (DECISIONS 41), its worktree, the session.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, existsSync, chmodSync, realpathSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { runnerSettings, worktreeFor, startSession, sessionArgs, gitIdentity, unsavedIn, endMarker, copyEnvFiles, runSetup, insideRunner, hasOrigin, unsavedInAsync, stopSetups, allowSetups, processIn, repositoryOf } from '../src/launch.mjs'

const TOP = realpathSync(mkdtempSync(join(tmpdir(), 'gw-launch-')))
after(() => rmSync(TOP, { recursive: true, force: true }))
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', XDG_CONFIG_HOME: join(TOP, 'xdg') }
process.env.GIT_CONFIG_GLOBAL = '/dev/null'; process.env.GIT_CONFIG_NOSYSTEM = '1'
const git = (d, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d, env: ENV, encoding: 'utf8' }).trim()
let n = 0
function repo() {
  const d = join(TOP, `p${n++}`); mkdirSync(d)
  git(d, 'init', '-q', '-b', 'main'); writeFileSync(join(d, 'a.txt'), 'a'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'one')
  return d
}
// the settings as main has them (review 1: never the working folder): written and committed on main
const settingsIn = (d, v) => { mkdirSync(join(d, '.goblinworks'), { recursive: true }); writeFileSync(join(d, '.goblinworks', 'runner.json'), typeof v === 'string' ? v : JSON.stringify(v)); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'settings', '--allow-empty') }

test('settings: the project\'s user picks the permission mode; no silent default', () => {
  const d = repo()
  assert.match(runnerSettings(d).problem, /no \.goblinworks\/runner\.json on main/)
  settingsIn(d, '{oops'); assert.match(runnerSettings(d).problem, /not valid JSON/)
  settingsIn(d, {}); assert.match(runnerSettings(d).problem, /permissionMode/)
  settingsIn(d, { permissionMode: 'yolo' }); assert.match(runnerSettings(d).problem, /permissionMode/)
  settingsIn(d, { permissionMode: 'plan', model: 'a b' }); assert.match(runnerSettings(d).problem, /model/)
  settingsIn(d, { permissionMode: 'plan', base: '../x' }); assert.match(runnerSettings(d).problem, /base/)
  settingsIn(d, { permissionMode: 'acceptEdits' })
  const A6_NONE = { repository: null, setup: null, envFiles: [], check: null, env: {}, deny: [] }
  assert.deepEqual(runnerSettings(d).settings, { permissionMode: 'acceptEdits', model: null, models: {}, fallbackModel: null, base: 'main', identity: null, readyList: false, ...A6_NONE })
  settingsIn(d, { permissionMode: 'bypassPermissions', model: 'opus', base: 'develop' })
  assert.deepEqual(runnerSettings(d).settings, { permissionMode: 'bypassPermissions', model: 'opus', models: {}, fallbackModel: null, base: 'develop', identity: null, readyList: false, ...A6_NONE })
  // A4: always streamed
  assert.deepEqual(sessionArgs('go', runnerSettings(d).settings), ['-p', 'go', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions', '--model', 'opus'])
  assert.deepEqual(sessionArgs('go', { permissionMode: 'plan', model: null }), ['-p', 'go', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'plan'])
})

test('a worktree from the local base; built again, it keeps its branch; a dirty leftover is left for a person', () => {
  const d = repo(), root = join(TOP, 'wt0')
  const w = worktreeFor({ repo: d, n: 3, branch: 'work/2026-12-10-request-3', base: 'main', root })
  assert.equal(w.from, 'main'); assert.equal(w.guarded, false)
  assert.equal(git(w.dir, 'branch', '--show-current'), 'work/2026-12-10-request-3')
  writeFileSync(join(w.dir, 'b.txt'), 'b'); git(w.dir, 'add', '-A'); git(w.dir, 'commit', '-qm', 'work')
  const again = worktreeFor({ repo: d, n: 3, branch: 'work/2026-12-10-request-3', base: 'main', root })
  assert.equal(again.from, 'work/2026-12-10-request-3'); assert.ok(existsSync(join(again.dir, 'b.txt')))
  writeFileSync(join(again.dir, 'c.txt'), 'unsaved')
  assert.throws(() => worktreeFor({ repo: d, n: 3, branch: 'work/2026-12-10-request-3', base: 'main', root }), /uncommitted changes; a person looks/)
  assert.ok(existsSync(join(again.dir, 'c.txt')))
  assert.throws(() => worktreeFor({ repo: d, n: 4, branch: 'work/x', base: 'nope', root }), /base nope is not/)
  mkdirSync(join(root, 'request-5')); writeFileSync(join(root, 'request-5', 'x'), 'x')
  assert.throws(() => worktreeFor({ repo: d, n: 5, branch: 'work/y', base: 'main', root }), /not a worktree of this project/)
})

test('with a remote, the base is origin\'s, fetched first', () => {
  const origin = repo(), d = join(TOP, `clone${n++}`)
  execFileSync('git', ['clone', '-q', origin, d], { env: ENV })
  writeFileSync(join(origin, 'new.txt'), 'n'); git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'two')
  const w = worktreeFor({ repo: d, n: 1, branch: 'work/z', base: 'main', root: join(TOP, 'wt1') })
  assert.equal(w.from, 'origin/main'); assert.ok(existsSync(join(w.dir, 'new.txt')))
})

test('a project under the harness gets it in the worktree, or no worktree', () => {
  const d = repo()
  const fake = join(TOP, 'fakeharness', 'bin'); mkdirSync(fake, { recursive: true })
  writeFileSync(join(fake, 'guard.mjs'), '')
  writeFileSync(join(fake, 'install-hooks.mjs'), `import { writeFileSync, mkdirSync } from 'node:fs'; const d = process.argv[2]; if (d.endsWith('request-2')) { console.error('cannot'); process.exit(1) } mkdirSync(d + '/.claude', { recursive: true }); writeFileSync(d + '/.claude/settings.local.json', '{}')`)
  mkdirSync(join(d, '.claude')); writeFileSync(join(d, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: process.execPath, args: [join(fake, 'guard.mjs'), '--goblinworks-harness'] }] }] } }))
  const root = join(TOP, 'wt2')
  const w = worktreeFor({ repo: d, n: 1, branch: 'work/g1', base: 'main', root })
  assert.equal(w.guarded, true); assert.ok(existsSync(join(w.dir, '.claude', 'settings.local.json')))
  assert.throws(() => worktreeFor({ repo: d, n: 2, branch: 'work/g2', base: 'main', root }), /cannot\); no session starts there unguarded/)
  assert.equal(existsSync(join(root, 'request-2')), false)
})

test('the session: detached, in its worktree, its mode and model, everything it says in its log', async () => {
  const bin = join(TOP, 'fake-claude'); writeFileSync(bin, '#!/bin/sh\necho "args: $*"\necho "cwd: $(pwd)"\necho "req: $GOBLIN_REQUEST_ID"\necho oops >&2\nexit 3\n'); chmodSync(bin, 0o755)
  const cwd = repo(), log = join(TOP, 'session.log')
  const child = startSession({ cwd, prompt: 'build it', settings: { permissionMode: 'acceptEdits', model: 'sonnet' }, env: { PATH: process.env.PATH, GOBLIN_REQUEST_ID: 'req_0123456789ab' }, log, bin })
  const code = await new Promise((r) => child.on('close', r))
  assert.equal(code, 3)
  const out = readFileSync(log, 'utf8')
  assert.match(out, /args: -p build it --output-format stream-json --verbose --permission-mode acceptEdits --model sonnet/)
  assert.match(out, new RegExp(`cwd: ${cwd}`)); assert.match(out, /req: req_0123456789ab/); assert.match(out, /oops/)
})

test('DECISIONS 52: the identity builds commit with — the project\'s setting, else its own git config; none is said', () => {
  const d = repo()
  settingsIn(d, { permissionMode: 'plan', identity: { name: 'Pat Example', email: 'pat@example.com' }, readyList: true })
  const s = runnerSettings(d).settings
  assert.deepEqual(s.identity, { name: 'Pat Example', email: 'pat@example.com' }); assert.equal(s.readyList, true)
  for (const bad of [{ name: 'x' }, { name: '', email: 'a@b.c' }, { name: 'x', email: 'not an email' }, { name: 'x\ny', email: 'a@b.c' }, { name: 'x', email: 'a@b.c>' }, 'pat'])
    { settingsIn(d, { permissionMode: 'plan', identity: bad }); assert.match(runnerSettings(d).problem, /"identity"/) }
  settingsIn(d, { permissionMode: 'plan', readyList: 'yes' }); assert.match(runnerSettings(d).problem, /"readyList"/)
  // the setting wins over everything
  assert.deepEqual(gitIdentity(d, { identity: { name: 'Pat Example', email: 'pat@example.com' } }), { name: 'Pat Example', email: 'pat@example.com', from: 'runner.json' })
  // else the project's own git config (its folder's, then the machine's)
  git(d, 'config', 'user.name', 'Local Name'); git(d, 'config', 'user.email', 'local@example.com')
  assert.deepEqual(gitIdentity(d, { identity: null }), { name: 'Local Name', email: 'local@example.com', from: 'git config' })
  // none at all: said, never a made-up one a host would refuse
  git(d, 'config', '--unset', 'user.email')
  assert.match(gitIdentity(d, { identity: null }, { ...ENV, EMAIL: '' }).problem, /no git identity/)
})

test('review 1: git-ignored files count as work to lose, except what is made again (dependencies, the harness hooks)', () => {
  const d = repo(), root = join(TOP, 'wt-ign')
  writeFileSync(join(d, '.gitignore'), 'notes.txt\nnode_modules/\n.claude/settings.local.json\n'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'ignore')
  const w = worktreeFor({ repo: d, n: 1, branch: 'work/i1', base: 'main', root })
  mkdirSync(join(w.dir, 'node_modules', 'x'), { recursive: true }); writeFileSync(join(w.dir, 'node_modules', 'x', 'i.js'), '')
  mkdirSync(join(w.dir, '.claude')); writeFileSync(join(w.dir, '.claude', 'settings.local.json'), '{}')
  assert.equal(unsavedIn(w.dir), '')
  writeFileSync(join(w.dir, 'notes.txt'), 'the only copy')
  assert.match(unsavedIn(w.dir), /git-ignored files \(notes.txt\)/)
  assert.throws(() => worktreeFor({ repo: d, n: 1, branch: 'work/i1', base: 'main', root }), /git-ignored files/)
  assert.ok(existsSync(join(w.dir, 'notes.txt')))
  assert.match(unsavedIn(w.dir, { pushed: true }), /git-ignored/)
  rmSync(join(w.dir, 'notes.txt'))
  assert.match(unsavedIn(w.dir, { pushed: true }), /commits not pushed/) // no remote: its commits are nowhere else
})

test('S1e review 1: runner.json is read from main as committed — origin\'s when there is one — never the working folder', () => {
  const d = repo()
  settingsIn(d, { permissionMode: 'plan' })
  writeFileSync(join(d, '.goblinworks', 'runner.json'), JSON.stringify({ permissionMode: 'bypassPermissions' })) // not committed
  assert.equal(runnerSettings(d).settings.permissionMode, 'plan')
  git(d, 'checkout', '-qb', 'side'); settingsIn(d, { permissionMode: 'dontAsk' }) // on a branch, not main
  assert.equal(runnerSettings(d).settings.permissionMode, 'plan')
  git(d, 'checkout', '-q', 'main') // origin/HEAD of a clone follows the branch checked out there
  const c = join(TOP, `clone${n++}`)
  execFileSync('git', ['clone', '-q', '-b', 'main', d, c], { env: ENV })
  git(c, 'checkout', '-q', 'main'); settingsIn(c, { permissionMode: 'acceptEdits' }) // the clone's local main: not origin's
  assert.equal(runnerSettings(c).settings.permissionMode, 'plan')
  const bare = join(TOP, `noorigin${n++}`); execFileSync('git', ['clone', '-q', '-b', 'main', d, bare], { env: ENV })
  git(bare, 'update-ref', '-d', 'refs/remotes/origin/main'); try { git(bare, 'update-ref', '-d', 'refs/remotes/origin/HEAD') } catch {}
  assert.match(runnerSettings(bare).problem, /remote \(origin\) whose main is not fetched/)
})

test('A2: a hooks file that cannot be read or is not JSON is unknown — no worktree, never a session unguarded', () => {
  for (const [name, make] of [['folder', (f) => mkdirSync(f)], ['broken', (f) => writeFileSync(f, '{ "hooks": ')]]) {
    const d = repo()
    mkdirSync(join(d, '.claude')); make(join(d, '.claude', 'settings.local.json'))
    const root = join(TOP, `wt-a2-${name}`)
    assert.throws(() => worktreeFor({ repo: d, n: 1, branch: `work/a2-${name}`, base: 'main', root }), /settings\.local\.json.*no session starts there unguarded/s, name)
    assert.equal(existsSync(join(root, 'request-1')), false, name)
    assert.equal(git(d, 'branch', '--list', `work/a2-${name}`), '', name) // nothing made
  }
  const none = repo() // no hooks file at all: not under the harness — known, and not guarded
  assert.equal(worktreeFor({ repo: none, n: 1, branch: 'work/a2-none', base: 'main', root: join(TOP, 'wt-a2-none') }).guarded, false)
})

test('review: whether a project has an origin — only git saying the key is absent (exit 1, nothing out) is none', () => {
  const r = (code, out = '', err = '') => () => ({ code, out, err })
  assert.equal(hasOrigin('/x', r(0, 'git@example.invalid:a/b.git')), true)
  assert.equal(hasOrigin('/x', r(1, '')), false)
  assert.throws(() => hasOrigin('/x', r(128, '', 'fatal: bad config line 3')), /remote.*bad config line 3/)
  assert.throws(() => hasOrigin('/x', r(1, 'odd')), /remote/)
  const d = repo() // the real git: none here, then one
  assert.equal(hasOrigin(d), false)
  git(d, 'remote', 'add', 'origin', 'https://example.invalid/a.git')
  assert.equal(hasOrigin(d), true)
})

test('A2: a settings file main has that git cannot read is a problem said, never "there is none"', () => {
  const d = repo()
  settingsIn(d, { permissionMode: 'plan' })
  const blob = git(d, 'rev-parse', 'main:.goblinworks/runner.json')
  rmSync(join(d, '.git', 'objects', blob.slice(0, 2), blob.slice(2)), { force: true }) // the file's object lost
  const got = runnerSettings(d)
  assert.equal(got.settings, undefined)
  assert.doesNotMatch(got.problem, /There is no \.goblinworks\/runner\.json/)
  assert.match(got.problem, /could not be read/)
})

test('A5: a model per job kind, a default, and a fallback — each a model\'s name, kinds named plainly', () => {
  const d = repo()
  settingsIn(d, { permissionMode: 'plan', model: 'opus', models: { ready: 'sonnet', records: 'haiku' }, fallbackModel: 'sonnet' })
  const s = runnerSettings(d).settings
  assert.deepEqual(s.models, { ready: 'sonnet', records: 'haiku' }); assert.equal(s.model, 'opus'); assert.equal(s.fallbackModel, 'sonnet')
  for (const bad of [{ models: 'opus' }, { models: ['opus'] }, { models: { Build: 'opus' } }, { models: { build: 'a b' } }, { models: { build: 7 } }, { fallbackModel: 'a b' }, { fallbackModel: 3 }])
    { settingsIn(d, { permissionMode: 'plan', ...bad }); assert.match(runnerSettings(d).problem, /"models"|"fallbackModel"/, JSON.stringify(bad)) }
})

test('A6: what sessions get is the project\'s to say — repository, setup and its limit, env files, the check, env per job', () => {
  const d = repo()
  settingsIn(d, { permissionMode: 'plan', repository: 'owner/project', setup: { command: 'npm ci', minutes: 15 }, envFiles: ['.env.local', 'apps/web/.env'], check: 'npm test', env: { '*': { NODE_ENV: 'test' }, ready: { DB_URI: 'mongodb://localhost/readonly' } } })
  const s = runnerSettings(d).settings
  assert.equal(s.repository, 'owner/project'); assert.deepEqual(s.setup, { command: 'npm ci', minutes: 15 })
  assert.deepEqual(s.envFiles, ['.env.local', 'apps/web/.env']); assert.equal(s.check, 'npm test')
  assert.deepEqual(s.env, { '*': { NODE_ENV: 'test' }, ready: { DB_URI: 'mongodb://localhost/readonly' } })
  settingsIn(d, { permissionMode: 'plan', setup: 'npm ci' }) // a command alone: 20 minutes
  assert.deepEqual(runnerSettings(d).settings.setup, { command: 'npm ci', minutes: 20 })
  for (const [bad, what] of [
    [{ repository: 'not a slug' }, 'repository'], [{ repository: 'a/b/c' }, 'repository'],
    [{ setup: { command: '' } }, 'setup'], [{ setup: { command: 'a\nb' } }, 'setup'], [{ setup: { command: 'x', minutes: 0 } }, 'setup'], [{ setup: { command: 'x', minutes: 41 } }, 'setup'], [{ setup: 7 }, 'setup'],
    [{ envFiles: '.env' }, 'envFiles'], [{ envFiles: ['../secrets'] }, 'envFiles'], [{ envFiles: ['/etc/passwd'] }, 'envFiles'], [{ envFiles: ['a/../../b'] }, 'envFiles'], [{ envFiles: [''] }, 'envFiles'], [{ envFiles: ['.git/config'] }, 'envFiles'],
    [{ check: 'a\nb' }, 'check'], [{ check: 3 }, 'check'],
    [{ env: { '*': { 'not a name': 'x' } } }, 'env'], [{ env: { '*': { GH_TOKEN: 'x' } } }, 'env'], [{ env: { '*': { GOBLIN_HUB_TOKEN: 'x' } } }, 'env'], [{ env: { '*': { GIT_DIR: 'x' } } }, 'env'], [{ env: { '*': { PATH: 'x' } } }, 'env'],
    [{ env: { '*': { A: 1 } } }, 'env'], [{ env: { Build: { A: 'x' } } }, 'env'], [{ env: ['x'] }, 'env'],
  ]) { settingsIn(d, { permissionMode: 'plan', ...bad }); assert.match(String(runnerSettings(d).problem), new RegExp(`"${what}"`), JSON.stringify(bad)) }
})

test('A6: a worktree gets exactly the env files listed — none by default; one missing or tracked stops it', () => {
  const d = repo()
  writeFileSync(join(d, '.gitignore'), '.env*\napps/web/.env\n'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'ignore')
  writeFileSync(join(d, '.env.local'), 'A=1\n'); writeFileSync(join(d, '.env.production'), 'PROD=secret\n')
  mkdirSync(join(d, 'apps', 'web'), { recursive: true }); writeFileSync(join(d, 'apps', 'web', '.env'), 'B=2\n')
  const w = worktreeFor({ repo: d, n: 1, branch: 'work/e1', base: 'main', root: join(TOP, 'wt-env') })
  const extra = () => git(w.dir, 'status', '--porcelain', '--ignored', '--untracked-files=all').split('\n').filter(Boolean).map((l) => l.slice(3)).sort()
  assert.deepEqual(extra(), []) // nothing by default
  copyEnvFiles({ repo: d, dir: w.dir, files: ['.env.local', 'apps/web/.env'] })
  assert.deepEqual(extra(), ['.env.local', 'apps/web/.env']) // exactly these: never .env.production
  assert.equal(readFileSync(join(w.dir, '.env.local'), 'utf8'), 'A=1\n')
  assert.equal(statSync(join(w.dir, '.env.local')).mode & 0o777, 0o600)
  // made again by the runner: a leftover with them is not "unsaved", and is built again
  assert.equal(unsavedIn(w.dir, { remade: ['.env.local', 'apps/web/.env'] }), '')
  assert.match(unsavedIn(w.dir), /git-ignored files/)
  assert.throws(() => copyEnvFiles({ repo: d, dir: w.dir, files: ['.env.missing'] }), /\.env\.missing is not in .* on this machine/)
  assert.throws(() => copyEnvFiles({ repo: d, dir: w.dir, files: ['a.txt'] }), /a\.txt is tracked by git/)
})

test('A6: the setup command runs in the worktree with its time limit; a failure or a timeout is said, its output in the log', async () => {
  const cwd = repo(), log = join(TOP, 'setup.log')
  const ok = await runSetup({ cwd, command: 'echo installing; echo "$SETUP_SEEN"', minutes: 1, env: { PATH: process.env.PATH, SETUP_SEEN: 'env-ok' }, log })
  assert.deepEqual(ok, { ok: true, code: 0 })
  assert.match(readFileSync(log, 'utf8'), /installing\nenv-ok/)
  const bad = await runSetup({ cwd, command: 'echo nope >&2; exit 4', minutes: 1, env: { PATH: process.env.PATH }, log })
  assert.equal(bad.ok, false); assert.equal(bad.code, 4); assert.equal(bad.words, 'exit 4') // its lines stay in its log, never in the hub's text
  const slow = await runSetup({ cwd, command: 'sleep 30 & sleep 30; wait', minutes: 1, env: { PATH: process.env.PATH }, log, limitMs: 300 })
  assert.equal(slow.ok, false); assert.equal(slow.timedOut, true); assert.match(slow.words, /did not finish in/)
})

test('A7 review: a leftover worktree some process still works in is never cleared under it', async () => {
  const d = repo(), root = join(TOP, 'wt-busy')
  const w = worktreeFor({ repo: d, n: 1, branch: 'work/b1', base: 'main', root })
  const p = spawn('sleep', ['30'], { cwd: w.dir, stdio: 'ignore' })
  try {
    await new Promise((r) => setTimeout(r, 100))
    assert.throws(() => worktreeFor({ repo: d, n: 1, branch: 'work/b2', base: 'main', root }), /a process still works in it \(pid \d+\)/)
    assert.equal(existsSync(w.dir), true)
  } finally { p.kill('SIGKILL') }
  await new Promise((r) => setTimeout(r, 100))
  assert.equal(worktreeFor({ repo: d, n: 1, branch: 'work/b2', base: 'main', root }).dir, w.dir) // none now: cleared and made again
})

test('A7 review: settings that could not be read are a failed read (tried later), never the user\'s to fix', () => {
  const d = repo()
  git(d, 'remote', 'add', 'origin', join(TOP, 'nowhere.git')) // a remote whose main is not fetched yet
  const got = runnerSettings(d)
  assert.match(got.problem, /not fetched/); assert.equal(got.unread, true)
  const plain = repo()
  assert.equal(runnerSettings(plain).unread, undefined) // no runner.json on main: the user's
})

test('review: a listed env file git does not ignore stops the job — it could be committed and pushed', () => {
  const d = repo() // no .gitignore: .env.local is neither tracked nor ignored
  writeFileSync(join(d, '.env.local'), 'SECRET=1\n')
  const w = worktreeFor({ repo: d, n: 1, branch: 'work/r1', base: 'main', root: join(TOP, 'wt-r1') })
  assert.throws(() => copyEnvFiles({ repo: d, dir: w.dir, files: ['.env.local'] }), /\.env\.local is not ignored by git/)
  assert.equal(existsSync(join(w.dir, '.env.local')), false) // nothing copied
})

test('review: env files inside an ignored folder count as made again; another file in that folder does not', async () => {
  const d = repo()
  writeFileSync(join(d, '.gitignore'), 'apps/web/\n'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'ignore')
  mkdirSync(join(d, 'apps', 'web'), { recursive: true }); writeFileSync(join(d, 'apps', 'web', '.env'), 'B=2\n')
  const w = worktreeFor({ repo: d, n: 1, branch: 'work/r2', base: 'main', root: join(TOP, 'wt-r2') })
  copyEnvFiles({ repo: d, dir: w.dir, files: ['apps/web/.env'] })
  assert.equal(unsavedIn(w.dir, { remade: ['apps/web/.env'] }), '')
  assert.equal(await unsavedInAsync(w.dir, { remade: ['apps/web/.env'] }), '')
  writeFileSync(join(w.dir, 'apps', 'web', 'notes.txt'), 'the only copy')
  assert.match(unsavedIn(w.dir, { remade: ['apps/web/.env'] }), /git-ignored files/)
  assert.match(await unsavedInAsync(w.dir, { remade: ['apps/web/.env'] }), /git-ignored files/)
  assert.match(await unsavedInAsync(join(TOP, 'not-a-worktree')), /not a worktree/)
})

test('review: a setup still running when the runner stops is stopped — its whole process group', async () => {
  const cwd = repo(), log = join(TOP, 'setup-stop.log'), pidFile = join(TOP, 'setup-stop.pid')
  const p = runSetup({ cwd, command: `sh -c 'echo $$ > ${pidFile}; sleep 30' & sleep 30; wait`, minutes: 1, env: { PATH: process.env.PATH }, log })
  await new Promise((r) => setTimeout(r, 300))
  const inner = Number(readFileSync(pidFile, 'utf8'))
  assert.equal(stopSetups(), 1)
  const got = await p
  assert.equal(got.ok, false); assert.equal(got.stopped, true); assert.match(got.words, /runner stopped/)
  await new Promise((r) => setTimeout(r, 200))
  assert.throws(() => process.kill(inner, 0)) // the grandchild is gone too
  assert.equal(stopSetups(), 0)
})

test('review: model names from any provider — Vertex\'s @, Bedrock\'s ids', () => {
  const d = repo()
  for (const m of ['claude-sonnet-4-5@20250929', 'us.anthropic.claude-opus-4-1-20250805-v1:0', 'opus[1m]']) {
    settingsIn(d, { permissionMode: 'plan', model: m, models: { ready: m }, fallbackModel: m })
    assert.equal(runnerSettings(d).settings.model, m, m)
  }
  settingsIn(d, { permissionMode: 'plan', model: 'a b' }); assert.match(runnerSettings(d).problem, /"model"/)
  settingsIn(d, { permissionMode: 'plan', model: '-p' }); assert.match(runnerSettings(d).problem, /"model"/) // never read as an option
})

test('A6: a session or a setup in the runner\'s own checkout is refused', async () => {
  const runnerCheckout = repo()
  mkdirSync(join(runnerCheckout, 'sub'))
  for (const cwd of [runnerCheckout, join(runnerCheckout, 'sub')]) {
    assert.throws(() => startSession({ cwd, prompt: 'p', settings: { permissionMode: 'plan', model: null }, env: {}, log: join(TOP, 'x.log'), bin: '/bin/true', runnerRoot: runnerCheckout }), /the runner's own checkout/)
    await assert.rejects(runSetup({ cwd, command: 'true', minutes: 1, env: {}, log: join(TOP, 'x.log'), runnerRoot: runnerCheckout }), /the runner's own checkout/)
  }
  assert.equal(insideRunner(join(TOP, 'elsewhere'), runnerCheckout), false)
  assert.equal(insideRunner(`${runnerCheckout}-other`, runnerCheckout), false) // a name that only starts the same
})

test('A4: an end marker with the exit code — read after the runner was down, only when it is this session\'s', async () => {
  const bin = join(TOP, 'fake-claude-a4'); writeFileSync(bin, '#!/bin/sh\necho \'{"type":"system","subtype":"init","model":"m"}\'\nexit 7\n'); chmodSync(bin, 0o755)
  const cwd = repo(), log = join(TOP, 'a4.log'), marker = { file: `${log}.end`, nonce: '0123456789abcdef' }
  // started, and nobody listens for its end (the runner was down): the marker says how it ended
  const child = startSession({ cwd, prompt: 'p', settings: { permissionMode: 'plan', model: null }, env: { PATH: process.env.PATH }, log, bin, marker })
  await new Promise((r) => child.on('close', r))
  assert.deepEqual(endMarker(marker), { code: 7 })
  assert.match(readFileSync(log, 'utf8'), /"subtype":"init"/)
  assert.equal(endMarker({ file: marker.file, nonce: 'fedcba9876543210' }), null) // another session's (a stale file): not this one's end
  assert.equal(endMarker({ file: join(TOP, 'none.end'), nonce: marker.nonce }), null) // no marker: it has not ended, or was killed
  mkdirSync(join(TOP, 'dir.end'))
  assert.throws(() => endMarker({ file: join(TOP, 'dir.end'), nonce: marker.nonce }), /cannot be read/) // A2: unknown, never "none"
  // the session itself ended by a signal: the wrapper still writes its marker, 128 + the signal
  const sleeper = join(TOP, 'fake-claude-sleep'); writeFileSync(sleeper, '#!/bin/sh\nsleep 30\n'); chmodSync(sleeper, 0o755)
  const m2 = { file: join(TOP, 'a4b.end'), nonce: 'aaaaaaaaaaaaaaaa' }
  const c2 = startSession({ cwd, prompt: 'p', settings: { permissionMode: 'plan', model: null }, env: { PATH: process.env.PATH }, log: join(TOP, 'a4b.log'), bin: sleeper, marker: m2 })
  await new Promise((r) => setTimeout(r, 300))
  const kids = execFileSync('pgrep', ['-P', String(c2.pid)], { encoding: 'utf8' }).trim().split('\n').map(Number)
  for (const p of kids) process.kill(p, 'SIGTERM')
  await new Promise((r) => c2.on('close', r))
  assert.deepEqual(endMarker(m2), { code: 143 })
  assert.throws(() => startSession({ cwd, prompt: 'p', settings: { permissionMode: 'plan', model: null }, env: {}, log, bin, marker: { file: 'relative.end', nonce: 'x' } }), /marker/)
})

// ── A7 re-review (2026-12-12) ──

test('A7 re-review: the repository is never a guess — settings not read throw (gh would read the checkout\'s own remote)', () => {
  assert.equal(repositoryOf({ settings: { repository: 'owner/project' } }), 'owner/project')
  assert.equal(repositoryOf({ settings: { permissionMode: 'plan' } }), null) // none named: the checkout's remote is the project's
  assert.throws(() => repositoryOf({ problem: 'git could not read /p' }), /the project's settings were not read \(git could not read \/p\)/)
})

test('A7 re-review: a process in a leftover worktree counts only under eight hours old', async () => {
  const d = join(TOP, 'aged'); mkdirSync(d)
  const p = spawn('sleep', ['30'], { cwd: d, stdio: 'ignore' })
  try {
    await new Promise((r) => setTimeout(r, 100))
    assert.equal(processIn(d), p.pid)
    assert.equal(processIn(d, { now: Date.now() + 9 * 3_600_000 }), null) // a leftover dev server never blocks for good
  } finally { p.kill('SIGKILL') }
})

test('A7 re-review: once the runner is stopping, a setup that would start after is not started', async () => {
  const cwd = repo(), log = join(TOP, 'setup-late.log')
  stopSetups({ refuseNew: true })
  try {
    const got = await runSetup({ cwd, command: 'echo ran > ran.txt', minutes: 1, env: { PATH: process.env.PATH }, log })
    assert.equal(got.ok, false); assert.equal(got.stopped, true)
    assert.equal(existsSync(join(cwd, 'ran.txt')), false)
  } finally { allowSetups() }
})

test('A7 re-review: a git identity git could not read is unknown (tried later), never "none set"', () => {
  const d = repo()
  writeFileSync(join(d, '.git', 'config'), '[core\nbroken')
  const got = gitIdentity(d, { identity: null })
  assert.equal(got.unread, true); assert.match(got.problem, /could not read/)
})

test('A10: the project denies its sessions tools or paths ("deny", Claude Code rules) — passed as --disallowedTools, last', () => {
  const d = repo()
  settingsIn(d, { permissionMode: 'bypassPermissions', model: 'opus', deny: ['Edit(~/.config/goblinworks/**)', 'Read(~/goblinworks/.env)', 'Bash(systemctl:*)'] })
  const s = runnerSettings(d).settings
  assert.deepEqual(s.deny, ['Edit(~/.config/goblinworks/**)', 'Read(~/goblinworks/.env)', 'Bash(systemctl:*)'])
  assert.deepEqual(sessionArgs('go', s), ['-p', 'go', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'bypassPermissions', '--model', 'opus', '--disallowedTools', 'Edit(~/.config/goblinworks/**)', 'Read(~/goblinworks/.env)', 'Bash(systemctl:*)'])
  settingsIn(d, { permissionMode: 'plan' }); assert.deepEqual(runnerSettings(d).settings.deny, [])
  assert.deepEqual(sessionArgs('go', runnerSettings(d).settings), ['-p', 'go', '--output-format', 'stream-json', '--verbose', '--permission-mode', 'plan'])
  for (const deny of ['Edit(x)', [3], ['edit(x)'], ['Edit(a\nb)'], ['-Edit'], ['Edit(x'], Array(101).fill('Bash'), [`Edit(${'x'.repeat(400)})`]]) {
    settingsIn(d, { permissionMode: 'plan', deny }); assert.match(runnerSettings(d).problem, /"deny"/, JSON.stringify(deny).slice(0, 40))
  }
})
