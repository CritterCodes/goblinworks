// The session-start hook end to end: what a new session is told about where it stands. It never blocks a start,
// never claims a clean state it could not read, and runs the project's status command only once trusted here.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, rmSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'session-start.mjs')
const TMP = realpathSync(mkdtempSync(join(tmpdir(), 'gw-ss-')))
after(() => rmSync(TMP, { recursive: true, force: true }))
let n = 0
const dir = p => { const d = join(TMP, `${p}${n++}`); mkdirSync(d); return d }
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
function repo(branch = 'work/2026-12-10-x', settings) {
  const d = dir('r')
  git(d, 'init', '-q', '-b', 'main'); git(d, 'config', 'user.email', 't@t'); git(d, 'config', 'user.name', 't')
  if (settings !== undefined) { mkdirSync(join(d, '.goblinworks')); writeFileSync(join(d, '.goblinworks', 'harness.json'), typeof settings === 'string' ? settings : JSON.stringify(settings)) }
  writeFileSync(join(d, 'a.txt'), 'a\n'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'Start the project')
  if (branch !== 'main') git(d, 'checkout', '-qb', branch)
  return d
}
/** A trust file that trusts `command` in `root`. */
function trusted(root, command) { const f = join(dir('t'), 'trust.json'); writeFileSync(f, JSON.stringify([{ project: join(root, '.git'), command }])); return f }
function start(cwd, env = {}, input) {
  const r = spawnSync(process.execPath, [BIN], {
    input: input ?? JSON.stringify({ hook_event_name: 'SessionStart', source: 'startup', cwd }), encoding: 'utf8', timeout: 30000,
    env: { ...process.env, GOBLIN_HARNESS_TRUST_FILE: join(TMP, 'none.json'), ...env },
  })
  assert.equal(r.status, 0, r.stderr)
  const o = JSON.parse(r.stdout)
  assert.equal(o.hookSpecificOutput.hookEventName, 'SessionStart')
  return o.hookSpecificOutput.additionalContext
}
/** A PATH whose git sleeps (or fails) for the given subcommand and is real git otherwise. */
function fakeGit(sub, behaviour) {
  const d = dir('bin'), real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(d, 'git'), `#!/bin/sh\nfor a in "$@"; do case "$a" in ${sub}) ${behaviour};; esac; done\nexec ${real} "$@"\n`)
  chmodSync(join(d, 'git'), 0o755)
  return `${d}:${process.env.PATH}`
}

test('where the session stands: project, branch, changes, recent commits with dates, the rules', () => {
  const d = repo()
  writeFileSync(join(d, 'a.txt'), 'b\n'); writeFileSync(join(d, 'é ü.txt'), 'n\n')
  const t = start(d)
  assert.match(t, /work\/2026-12-10-x/)
  assert.match(t, /2 uncommitted/); assert.match(t, /a\.txt/); assert.match(t, /é ü\.txt/)       // names as written
  assert.match(t, /Start the project \(\d{4}-\d\d-\d\d\)/)
  assert.match(t, /No push to main/); assert.match(t, /merge queue/); assert.match(t, /"ship it"/)
})

test('on a protected branch, by name or pattern, it says to make a branch first', () => {
  assert.match(start(repo('main')), /on main.*git switch -c work\//s)
  assert.match(start(repo('release/1.0', { protectedBranches: ['main', 'release/*'] })), /on release\/1\.0/)
})

test('detached, fresh, many changes', () => {
  const d = repo(); git(d, 'checkout', '-q', '--detach')
  assert.match(start(d), /detached/i)
  const f = dir('f'); git(f, 'init', '-q', '-b', 'work/x')
  const t = start(f); assert.match(t, /No commits yet/); assert.equal(t.match(/No commits yet/g).length, 1)
  const m = repo(); for (let i = 0; i < 20; i++) writeFileSync(join(m, `n${i}.txt`), 'x')
  assert.match(start(m), /20 uncommitted[\s\S]*and 5 more/)
})

test('upstream: not pushed yet, gone, ahead and behind', () => {
  const origin = dir('o'); git(origin, 'init', '-q', '--bare', '-b', 'main')
  const d = repo('work/y'); git(d, 'remote', 'add', 'origin', origin)
  assert.match(start(d), /not pushed yet/i)
  git(d, 'push', '-q', '-u', 'origin', 'work/y')
  writeFileSync(join(d, 'b.txt'), 'b'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'two')
  assert.match(start(d), /1 ahead, 0 behind/)
  git(d, 'push', '-q', 'origin', '--delete', 'work/y'); git(d, 'fetch', '-q', '--prune')
  assert.match(start(d), /upstream.*gone/i)
})

test('a git step that fails or hangs is said, never read as a clean state; the hook still ends in time', () => {
  const d = repo()
  writeFileSync(join(d, 'a.txt'), 'changed\n')
  const failing = start(d, { PATH: fakeGit('status', 'exit 1') })
  assert.doesNotMatch(failing, /Nothing uncommitted/); assert.match(failing, /could not read/i)
  const t0 = Date.now()
  const hung = start(d, { PATH: fakeGit('status|log|symbolic-ref', 'sleep 20'), GOBLIN_SESSION_BUDGET_MS: '1500' })
  assert.ok(Date.now() - t0 < 6000, `took ${Date.now() - t0} ms`)
  assert.doesNotMatch(hung, /Nothing uncommitted/); assert.match(hung, /too long|could not read/i)
  assert.match(hung, /project/)                                                       // what it had is kept
})

test('the status command runs only once trusted on this machine, in the root; untrusted it is named, not run', () => {
  const d = repo('work/x', { statusCommand: 'pwd; touch ran' })
  mkdirSync(join(d, 'sub'))
  const untrusted = start(join(d, 'sub'))
  assert.match(untrusted, /not (yet )?trusted/); assert.ok(!existsSync(join(d, 'ran')))
  const t = start(join(d, 'sub'), { GOBLIN_HARNESS_TRUST_FILE: trusted(d, 'pwd; touch ran') })
  assert.ok(t.split('\n').includes(d)); assert.ok(existsSync(join(d, 'ran')))
  const changed = start(d, { GOBLIN_HARNESS_TRUST_FILE: trusted(d, 'pwd') })           // the command changed since trusted
  assert.match(changed, /not (yet )?trusted/)
})

test('a failing, slow or noisy status command is said; it is stopped with the hook; it never sees CLAUDE_ENV_FILE', () => {
  const run = (cmd, env = {}) => { const d = repo('work/x', { statusCommand: cmd }); return [d, start(d, { GOBLIN_HARNESS_TRUST_FILE: trusted(d, cmd), ...env })] }
  assert.match(run('exit 3')[1], /status command.*failed \(exit 3\)/i)
  const t0 = Date.now()
  const [slow, out] = run('sleep 3; touch late', { GOBLIN_SESSION_BUDGET_MS: '1200' })
  assert.match(out, /too long/i); assert.ok(Date.now() - t0 < 6000)
  spawnSync('sleep', ['3.5']); assert.ok(!existsSync(join(slow, 'late')), 'the status command outlived the hook')
  const big = run('yes é | head -c 50000')[1]
  assert.ok(big.length < 9000, String(big.length)); assert.match(big, /cut/); assert.doesNotMatch(big, /�/)
  assert.match(run('echo "env:${CLAUDE_ENV_FILE:-none}"', { CLAUDE_ENV_FILE: '/tmp/x' })[1], /env:none/)
  const secret = run('printf "\\033[31mred\\033[0m DATABASE_URL=postgres://u:pw@h/db"')[1]
  assert.doesNotMatch(secret, /pw@|\u001b/); assert.match(secret, /red/); assert.match(secret, /postgres:\/\/\[hidden\]@h\/db/)
})

test('a broken settings file is said loudly: the guard refuses every command until it is fixed', () => {
  const t = start(repo('work/x', '{"protectedBranches":"main"}'))
  assert.match(t, /harness\.json/); assert.match(t, /refuse/i)
})

test('the left-out files: the session is told its edits to them are undone', () => {
  assert.match(start(repo('work/x', { leaveOut: ['gen.json'] })), /gen\.json.*undone/s)
})

test('outside a git repo: the default rules, whatever a settings file in the folder says (DECISIONS 37)', () => {
  const d = dir('plain'); mkdirSync(join(d, '.goblinworks')); writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":["trunk"]}')
  const t = start(d); assert.match(t, /not a git (repo|checkout)/i); assert.match(t, /default rules/); assert.match(t, /No push to main/); assert.doesNotMatch(t, /trunk/)
})

test('the rules come from main: a session\'s edit to its settings is said not to count yet', () => {
  const d = repo('work/x', { protectedBranches: ['main', 'prod'] })
  writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":[]}')
  const t = start(d); assert.match(t, /main or prod/); assert.match(t, /your copy here differs and counts only once merged/)
})

test('unreadable input: a clean start with one JSON answer', () => {
  for (const bad of ['not json', '']) {
    const r = spawnSync(process.execPath, [BIN], { input: bad, encoding: 'utf8' })
    assert.equal(r.status, 0); assert.match(JSON.parse(r.stdout).hookSpecificOutput.additionalContext, /could not be read/)
  }
})

test('a worktree is named after its project, not its folder', () => {
  const d = repo(); const wt = join(TMP, `wt-${n++}`); git(d, 'worktree', 'add', '-q', '-b', 'work/wt', wt)
  assert.match(start(wt), new RegExp(`project ${d.split('/').pop()}`))
})

test('long one-line output is masked fast; more secret shapes are hidden', () => {
  const run = (cmd, env = {}) => { const d = repo('work/x', { statusCommand: cmd }); return start(d, { GOBLIN_HARNESS_TRUST_FILE: trusted(d, cmd), ...env }) }
  const t0 = Date.now()
  run('head -c 20000000 /dev/zero | tr "\\0" x', { GOBLIN_SESSION_BUDGET_MS: '1500' })
  assert.ok(Date.now() - t0 < 4000, `took ${Date.now() - t0} ms`)
  const s = run('echo "https://ghp_abc123@github.com/x postgres://u:p@ss@h/db x?password=hunter2&y=1"')
  assert.doesNotMatch(s, /ghp_abc123|p@ss|hunter2/); assert.match(s, /y=1/)
})

test('a status command\'s background children are stopped when it ends; the trust file is checked and explained', () => {
  const cmd = "nohup sh -c 'sleep 2; touch bg-alive' >/dev/null 2>&1 & echo quick"
  const d = repo('work/x', { statusCommand: cmd })
  start(d, { GOBLIN_HARNESS_TRUST_FILE: trusted(d, cmd) })
  spawnSync('sleep', ['2.5']); assert.ok(!existsSync(join(d, 'bg-alive')), 'a background child outlived the hook')
  const e = repo('work/x', { statusCommand: 'echo hi' })
  const bad = join(dir('t'), 'trust.json'); writeFileSync(bad, '{"project":"x","command":"y"}')
  assert.match(start(e, { GOBLIN_HARNESS_TRUST_FILE: bad }), /trust file .*not valid/i)
  const msg = start(e, { GOBLIN_HARNESS_TRUST_FILE: join(TMP, 'absent.json') })
  assert.match(msg, /a person, never a session/); assert.match(msg, /bin\/trust\.mjs/)            // the trust command, not a file to edit
})

test('a trusted root written through a symlink still matches', async () => {
  const { symlinkSync } = await import('node:fs')
  const d = repo('work/x', { statusCommand: 'echo trusted-ok' }); const link = join(TMP, `link${n++}`); symlinkSync(d, link)
  assert.match(start(d, { GOBLIN_HARNESS_TRUST_FILE: trusted(link, 'echo trusted-ok') }), /trusted-ok/)
})

test('a settings file that is not a small regular file is never read; on main it is refused', async () => {
  const { symlinkSync, rmSync: rm } = await import('node:fs')
  const d = repo('work/x', {}); rm(join(d, '.goblinworks', 'harness.json')); symlinkSync('/dev/zero', join(d, '.goblinworks', 'harness.json'))
  const t0 = Date.now(); const t = start(d)                                           // a working copy: not read for the rules
  assert.ok(Date.now() - t0 < 3000); assert.match(t, /No push to main/)
  const linked = repo('main', {}); rm(join(linked, '.goblinworks', 'harness.json')); symlinkSync('/dev/zero', join(linked, '.goblinworks', 'harness.json'))
  git(linked, 'add', '-A'); git(linked, 'commit', '-qm', 'link'); git(linked, 'checkout', '-qb', 'work/x')
  assert.match(start(linked), /outside the project/)                                  // committed on main: refused
  const big = repo('work/x', '{"statusCommand":"' + 'x'.repeat(100000) + '"}')
  assert.match(start(big), /too big/)
})

test('during a rebase it says so, instead of advising a new branch', () => {
  const d = repo(); writeFileSync(join(d, 'a.txt'), 'one\n'); git(d, 'commit', '-qam', 'one')
  git(d, 'checkout', '-qb', 'other', 'HEAD~1'); writeFileSync(join(d, 'a.txt'), 'two\n'); git(d, 'commit', '-qam', 'two')
  spawnSync('git', ['rebase', 'work/2026-12-10-x'], { cwd: d })                     // stops on the conflict
  const t = start(d); assert.match(t, /rebase/i); assert.doesNotMatch(t, /Make a branch before committing/)
})

test('symlinked trust and settings files that point at real files are read', async () => {
  const { symlinkSync, renameSync } = await import('node:fs')
  const d = repo('work/x', { statusCommand: 'echo linked-ok', protectedBranches: ['main', 'prod'] })
  mkdirSync(join(d, 'config')); renameSync(join(d, '.goblinworks', 'harness.json'), join(d, 'config', 'harness.json'))
  symlinkSync('../config/harness.json', join(d, '.goblinworks', 'harness.json'))
  const real = trusted(d, 'echo linked-ok'), link = join(dir('t'), 'trust.json'); symlinkSync(real, link)
  const t = start(d, { GOBLIN_HARNESS_TRUST_FILE: link })
  assert.match(t, /main or prod/); assert.match(t, /linked-ok/)
})

test('common credential shapes in status output are hidden', () => {
  const cmd = 'printf "password=a1\\nGITHUB_TOKEN=ghp_x2 DATABASE_PASSWORD=b3 API_KEY=c4\\nAuthorization: Bearer d5aaaaaaaaaaaaaaaaaa\\nhttps://u:pa/ss@host\\nsort=name\\n"'
  const d = repo('work/x', { statusCommand: cmd })
  const t = start(d, { GOBLIN_HARNESS_TRUST_FILE: trusted(d, cmd) }).split('The project\'s status')[1]
  for (const leak of ['a1', 'ghp_x2', 'b3', 'c4', 'd5', 'pa/ss']) assert.ok(!t.includes(leak), leak)
  assert.match(t, /sort=name/)
})

test('a cherry-pick in progress is said', () => {
  const d = repo(); writeFileSync(join(d, 'a.txt'), 'one\n'); git(d, 'commit', '-qam', 'one')
  git(d, 'checkout', '-qb', 'other', 'HEAD~1'); writeFileSync(join(d, 'a.txt'), 'two\n'); git(d, 'commit', '-qam', 'two')
  spawnSync('git', ['cherry-pick', 'work/2026-12-10-x'], { cwd: d })
  assert.match(start(d), /cherry-pick is in progress/)
})

test('an untrusted command is shown with secrets hidden, and trusted with the trust command; plain words are not hidden', () => {
  const d = repo('work/x', { statusCommand: 'npm run status -- --token=$CI_TOKEN' })
  const t = start(d); assert.match(t, /bin\/trust\.mjs/)
  const cmd = 'echo "Basic tests: 12 passed https://www.npmjs.com/package/@types/node OLDPWD=/home/x"'
  const e = repo('work/x', { statusCommand: cmd })
  const out = start(e, { GOBLIN_HARNESS_TRUST_FILE: trusted(e, cmd) }).split("The project's status")[1]
  assert.match(out, /Basic tests: 12 passed/); assert.match(out, /package\/@types\/node/); assert.match(out, /OLDPWD=\/home\/x/)
})

test('settings: CRLF is not a difference; "not on main yet" said plainly; slow git is not called broken; the deadline holds', () => {
  const d = repo('work/x', '{"protectedBranches":["main","prod"]}\r\n')
  writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":["main","prod"]}\n')
  assert.doesNotMatch(start(d), /differs/)
  const e = repo('work/x'); mkdirSync(join(e, '.goblinworks')); writeFileSync(join(e, '.goblinworks', 'harness.json'), '{"protectedBranches":["main","prod"]}')
  assert.match(start(e), /the guard uses its default rules \(no settings on main\); your .goblinworks\/harness\.json is not on main yet/)
  const t0 = Date.now()
  const slow = start(repo('work/x', '{}'), { PATH: fakeGit('for-each-ref', 'sleep 6'), GOBLIN_SESSION_BUDGET_MS: '4000' })
  assert.ok(Date.now() - t0 < 7000, `took ${Date.now() - t0} ms`); assert.match(slow, /could not be read/); assert.doesNotMatch(slow, /broken/)
})

test('the summary finds the repo as the guard does: inside .git it is no "not a git checkout"', () => {
  const d = repo('work/x', '{"protectedBranches":["main","prod"]}')
  const t = start(join(d, '.git')); assert.doesNotMatch(t, /not a git checkout/); assert.match(t, /main or prod/)
  const e = repo('work/x'); mkdirSync(join(e, '.goblinworks')); writeFileSync(join(e, '.goblinworks', 'harness.json'), '{}')
  assert.match(start(e), /default rules \(no settings on main\)/); assert.doesNotMatch(start(e), /defaults \(/)
})

test('the summary says when the guard\'s rules are locked waiting for a person', () => {
  const pins = join(TMP, 'pins.json')
  const d = repo('main', '{"protectedBranches":["main","prod"]}')
  writeFileSync(pins, JSON.stringify({ [realpathSync(join(d, '.git'))]: 'aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa' }))
  const t = start(d, { GOBLIN_HARNESS_PIN_FILE: pins })
  assert.match(t, /changed since a person last confirmed/); assert.match(t, /confirm-rules/)
  assert.equal(readFileSync(pins, 'utf8').includes('aaaa'), true)                     // the summary never pins
})

test('trust is per project: a worktree of a trusted project runs its status command too (DECISIONS 38)', () => {
  const d = repo('work/x', { statusCommand: 'echo wt-ok' })
  const wt = join(TMP, `wt${Date.now()}`); execFileSync('git', ['-C', d, 'worktree', 'add', '-q', '-b', 'work/y', wt])
  assert.match(start(wt, { GOBLIN_HARNESS_TRUST_FILE: trusted(d, 'echo wt-ok') }), /wt-ok/)
})

test('docs kit: a project that keeps a register is told its open questions, its ready jobs and any docs problems (S1a)', () => {
  const d = repo()
  assert.doesNotMatch(start(d), /open question/)                      // no register: nothing said
  mkdirSync(join(d, 'docs'))
  writeFileSync(join(d, 'docs', 'GOAL-A.md'), '# A\n**Kind:** plan\n**Status:** approved 2026-12-11\n')
  writeFileSync(join(d, 'docs', 'OPEN-QUESTIONS.md'), '# Q\n**Kind:** register\n\n## Open\n| # | Question | Kind | Status | Defined in |\n|---|---|---|---|---|\n| Q1 | **Licence?** | owner | open | [a](GOAL-A.md) |\n| Q2 | **Name?** | owner | open | [a](GOAL-A.md) |\n')
  writeFileSync(join(d, 'docs', 'CLOSED-QUESTIONS.md'), '# C\n**Kind:** register\n\n| # | Question | Closed | Answer |\n|---|---|---|---|\n')
  writeFileSync(join(d, 'docs', 'READY.md'), '# R\n**Kind:** plan\n\n| # | Job | Goal | Decided | State |\n|---|---|---|---|---|\n| R1 | Kit | [a](GOAL-A.md) | DECISIONS 46 | ready |\n')
  const t = start(d)
  assert.match(t, /2 open questions.*never answer one yourself.*docs\/OPEN-QUESTIONS\.md/s)
  assert.match(t, /1 job ready/); assert.doesNotMatch(t, /docs check finds/)
  writeFileSync(join(d, 'docs', 'NOTES.md'), '# no kind\n')
  assert.match(start(d), /docs check finds 1 problem.*docs\.mjs check/s)
})

// R7: the summary judges "the rules changed" with the guard's own check (DECISIONS 54), so it never says the guard
// refuses everything when the guard does not, nor the other way round
const GUARD = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'guard.mjs')
const guard = (cwd, pins, command = 'git status') => spawnSync(process.execPath, [GUARD], {
  input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd }), encoding: 'utf8', timeout: 20000,
  env: { ...process.env, GOBLIN_HARNESS_PIN_FILE: pins },
}).status
const pinned = (d, blob) => { const f = join(dir('p'), 'pins.json'); writeFileSync(f, JSON.stringify({ [realpathSync(join(d, '.git'))]: blob })); return f }

test('a project that gains a remote whose rules are the same as the pin: no "refuses" line, as the guard runs (R7)', () => {
  const d = repo('work/x'), pins = pinned(d, 'none')                      // no settings: the pin is "none"
  const up = repo('main')                                                  // origin's main: no settings either
  git(d, 'remote', 'add', 'origin', up); git(d, 'fetch', '-q', 'origin'); git(d, 'remote', 'set-head', 'origin', '-a')
  assert.equal(guard(d, pins), 0)
  const t = start(d, { GOBLIN_HARNESS_PIN_FILE: pins })
  assert.doesNotMatch(t, /refuses every shell command/); assert.doesNotMatch(t, /changed since a person last confirmed/)
  // origin a new, empty repository (its main not fetched): the rules pinned here hold, and nothing is refused either
  const e = repo('work/x', '{"protectedBranches":["main","prod"]}')
  const p2 = pinned(e, git(e, 'rev-parse', 'main:.goblinworks/harness.json'))
  const bare = dir('bare'); git(bare, 'init', '-q', '--bare'); git(e, 'remote', 'add', 'origin', bare)
  assert.equal(guard(e, p2), 0)
  const u = start(e, { GOBLIN_HARNESS_PIN_FILE: p2 })
  assert.doesNotMatch(u, /refuses every shell command/); assert.match(u, /main or prod/)
})

test('a project that gains a remote whose rules are looser than the pin: the summary says the guard refuses, as it does (R7)', () => {
  const d = repo('work/x', '{"protectedBranches":["main","prod"]}')
  const pins = pinned(d, git(d, 'rev-parse', 'main:.goblinworks/harness.json'))
  const loose = repo('main', '{"protectedBranches":[]}')
  git(d, 'remote', 'add', 'origin', loose); git(d, 'fetch', '-q', 'origin'); git(d, 'remote', 'set-head', 'origin', '-a')
  assert.equal(guard(d, pins), 2)
  const t = start(d, { GOBLIN_HARNESS_PIN_FILE: pins })
  assert.match(t, /refuses every shell command/); assert.match(t, /confirm-rules/)
  // its own main loosened while origin's main is not fetched: refused too, and said
  const e = repo('work/x', '{"protectedBranches":["main","prod"]}')
  const p2 = pinned(e, git(e, 'rev-parse', 'main:.goblinworks/harness.json'))
  git(e, 'checkout', '-q', 'main'); writeFileSync(join(e, '.goblinworks', 'harness.json'), '{"protectedBranches":[]}')
  git(e, 'commit', '-qam', 'Loosen'); git(e, 'checkout', '-q', 'work/x')
  const bare = dir('bare'); git(bare, 'init', '-q', '--bare'); git(e, 'remote', 'add', 'origin', bare)
  assert.equal(guard(e, p2), 2)
  assert.match(start(e, { GOBLIN_HARNESS_PIN_FILE: p2 }), /refuses every shell command/)
  assert.equal(readFileSync(p2, 'utf8').includes(git(e, 'rev-parse', 'main:.goblinworks/harness.json')), false)   // never pins
})
