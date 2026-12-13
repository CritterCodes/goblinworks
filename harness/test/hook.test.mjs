// The guard hook end to end: Claude Code's PreToolUse input on stdin, a real git repo, the exit code and message.
// Exit 2 refuses (stderr goes to the session); 0 lets the command run. Anything that goes wrong refuses.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, symlinkSync, rmSync, realpathSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname, basename } from 'node:path'
import { fileURLToPath } from 'node:url'

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'guard.mjs')
const CONFIRM = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'confirm-rules.mjs')
const PINS = join(mkdtempSync(join(tmpdir(), 'pins-')), 'rules-pins.json')
const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()

function repo(branch = 'work/x', settings) {
  const d = mkdtempSync(join(tmpdir(), 'hook-'))
  git(d, 'init', '-q', '-b', 'main'); git(d, 'config', 'user.email', 't@t'); git(d, 'config', 'user.name', 't')
  writeFileSync(join(d, 'gen.json'), '{"v":1}\n'); writeFileSync(join(d, 'a.txt'), 'a\n')
  if (settings !== undefined) { mkdirSync(join(d, '.goblinworks')); writeFileSync(join(d, '.goblinworks', 'harness.json'), settings) }
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'start')
  if (branch !== 'main') git(d, 'checkout', '-qb', branch)
  return d
}
const run = (input, env = {}) => {
  const r = spawnSync(process.execPath, [BIN], { input: typeof input === 'string' ? input : JSON.stringify(input), encoding: 'utf8', env: { ...process.env, GOBLIN_HARNESS_PIN_FILE: PINS, ...env }, timeout: 20000 })
  return { code: r.status, err: r.stderr, out: r.stdout }
}
const bash = (cwd, command) => ({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command }, cwd })

test('a push to main is refused with the reason; ordinary commands run', () => {
  const d = repo()
  const r = run(bash(d, 'git push origin main'))
  assert.equal(r.code, 2); assert.match(r.err, /never pushes to main/)
  assert.equal(run(bash(d, 'git status && npm test')).code, 0)
  assert.equal(run(bash(d, 'git push -u origin HEAD')).code, 0)
})

test('the branch comes from the repo: a bare push from main is refused', () => {
  const d = repo('main')
  assert.equal(run(bash(d, 'git push')).code, 2)
  assert.equal(run(bash(d, 'git push -u origin HEAD:work/y')).code, 0)
})

test('other tools are not its business', () => {
  assert.equal(run({ hook_event_name: 'PreToolUse', tool_name: 'Edit', tool_input: { file_path: '/x' }, cwd: '/' }).code, 0)
})

test('the project\'s settings are used; a broken settings file refuses, saying why', () => {
  const d = repo('work/x', '{"protectedBranches":["main","staging"]}')
  assert.equal(run(bash(d, 'git push origin staging')).code, 2)
  const b = repo('work/x', '{"protectedBranches":"main"}')
  const r = run(bash(b, 'git status'))
  assert.equal(r.code, 2); assert.match(r.err, /harness\.json.*protectedBranches/)
})

test('settings are read from the repo root, from a subfolder too', () => {
  const d = repo('work/x', '{"protectedBranches":["main","staging"]}')
  mkdirSync(join(d, 'sub'))
  assert.equal(run(bash(join(d, 'sub'), 'git push origin staging')).code, 2)
})

test('outside a git repo: explicit pushes to main still refused, nothing else', () => {
  const d = mkdtempSync(join(tmpdir(), 'plain-'))
  assert.equal(run(bash(d, 'git push origin main')).code, 2)
  assert.equal(run(bash(d, 'ls -la')).code, 0)
})

test('input it cannot read refuses, saying why', () => {
  for (const bad of ['not json', '', '{"tool_name":"Bash","tool_input":{"command":5}}']) {
    const r = run(bad)
    assert.equal(r.code, 2, bad); assert.match(r.err, /guard/i, bad)
  }
})

test('body files are read from the session\'s folder', () => {
  const d = repo()
  writeFileSync(join(d, 'msg.md'), 'All green.\n\nShip it')
  assert.equal(run(bash(d, 'gh pr comment 4 --body-file msg.md')).code, 2)
  assert.equal(run(bash(d, 'gh pr comment 4 --body-file missing.md')).code, 0)
})

test('a commit leaves the queue\'s files out: put back as HEAD has them, said on stderr, the commit runs', () => {
  const d = repo('work/x', '{"leaveOut":["gen.json"]}')
  writeFileSync(join(d, 'gen.json'), '{"v":2}\n'); writeFileSync(join(d, 'a.txt'), 'b\n')
  git(d, 'add', 'gen.json')                                                         // staged too
  const r = run(bash(d, 'git add -A && git commit -m x'))
  assert.equal(r.code, 0)
  const said = JSON.parse(r.out)                                                    // for Claude and for the user
  assert.equal(said.hookSpecificOutput.hookEventName, 'PreToolUse')
  assert.match(said.hookSpecificOutput.additionalContext, /gen\.json/); assert.match(said.systemMessage, /gen\.json/)
  assert.equal(readFileSync(join(d, 'gen.json'), 'utf8'), '{"v":1}\n')
  assert.equal(readFileSync(join(d, 'a.txt'), 'utf8'), 'b\n')                       // the session's own work untouched
  assert.equal(git(d, 'diff', '--cached', '--name-only'), '')
})

test('a check that takes too long refuses instead of letting the command run', () => {
  const d = repo()
  const r = run(bash(d, 'git status'), { GOBLIN_GUARD_TEST_STALL: '1', GOBLIN_GUARD_BUDGET_MS: '300' })
  assert.equal(r.code, 2); assert.match(r.err, /too long|time/i)
})

test('a crash in the rules refuses, saying so', () => {
  const d = repo()
  const r = run(bash(d, 'git status'), { GOBLIN_GUARD_TEST_THROW: '1' })
  assert.equal(r.code, 2); assert.match(r.err, /guard/i)
})

test('a commit from a subfolder still leaves the queue\'s files out', () => {
  const d = repo('work/x', '{"leaveOut":["gen.json"]}')
  mkdirSync(join(d, 'sub')); writeFileSync(join(d, 'gen.json'), '{"v":2}\n')
  assert.equal(run(bash(join(d, 'sub'), 'git add -A && git commit -m x')).code, 0)
  assert.equal(readFileSync(join(d, 'gen.json'), 'utf8'), '{"v":1}\n')
})

test('names git quotes (non-ASCII, spaces) are put back too', () => {
  const d = repo('work/x', '{"leaveOut":["é.json","a b.json"]}')
  writeFileSync(join(d, 'é.json'), '1'); writeFileSync(join(d, 'a b.json'), '1'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'gen')
  writeFileSync(join(d, 'é.json'), '2'); writeFileSync(join(d, 'a b.json'), '2')
  assert.equal(run(bash(d, 'git commit -am x')).code, 0)
  assert.equal(readFileSync(join(d, 'é.json'), 'utf8'), '1'); assert.equal(readFileSync(join(d, 'a b.json'), 'utf8'), '1')
})

test('a refused commit, a dry run, or a commit in another repo leaves the files alone', () => {
  const d = repo('work/x', '{"leaveOut":["gen.json"]}')
  writeFileSync(join(d, 'gen.json'), '{"v":2}\n')
  assert.equal(run(bash(d, 'git commit -am x && git push origin main')).code, 2)
  assert.equal(run(bash(d, 'git commit --dry-run -a')).code, 0)
  const other = repo()
  const r = run(bash(d, `git -C ${other} commit -am x`))
  assert.equal(r.code, 0); assert.match(JSON.parse(r.out).hookSpecificOutput.additionalContext, /gen\.json|leave/i)
  assert.equal(run(bash(d, `cd ${other} && git commit -am x`)).code, 0)
  assert.equal(readFileSync(join(d, 'gen.json'), 'utf8'), '{"v":2}\n')
})

test('a fresh repo with no commits is on its branch: a push from main is refused', () => {
  const d = mkdtempSync(join(tmpdir(), 'fresh-'))
  git(d, 'init', '-q', '-b', 'main')
  assert.equal(run(bash(d, 'git commit -qm init && git push -u origin HEAD')).code, 2)
})

test('an allowed command prints nothing on stdout (no stray output for Claude Code to misread)', () => {
  const r = run(bash(repo(), 'git status'))
  assert.equal(r.code, 0); assert.equal(r.out, '')
})

test('no folder in the input refuses', () => {
  const r = run({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'ls' } })
  assert.equal(r.code, 2); assert.match(r.err, /folder|cwd/)
})

test('a crash outside the worker refuses too', () => {
  const r = run(bash(repo(), 'git status'), { GOBLIN_GUARD_TEST_MAIN_THROW: '1' })
  assert.equal(r.code, 2); assert.match(r.err, /guard/)
})

test('commits pointed elsewhere by env -C or GIT_DIR are not touched', () => {
  const d = repo('work/x', '{"leaveOut":["gen.json"]}'); writeFileSync(join(d, 'gen.json'), '{"v":2}\n')
  for (const c of ['env -C /tmp git commit -m x', 'GIT_DIR=/tmp/o/.git git commit -m x', 'export GIT_DIR=/tmp/o/.git; git commit -m x', 'GIT_WORK_TREE=/tmp git commit -am x'])
    assert.equal(run(bash(d, c)).code, 0, c)
  assert.equal(readFileSync(join(d, 'gen.json'), 'utf8'), '{"v":2}\n')
  run(bash(d, `cd ${d} && git commit -am x`))
  assert.equal(readFileSync(join(d, 'gen.json'), 'utf8'), '{"v":2}\n')                 // after cd: not touched either
})

test('a glob spec; many files put back in one go, quickly; the note stays short', () => {
  const d = repo('work/x', '{"leaveOut":["gen/*.json"]}')
  mkdirSync(join(d, 'gen'))
  for (let i = 0; i < 600; i++) writeFileSync(join(d, 'gen', `f${i}.json`), '1')
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'gen')
  for (let i = 0; i < 600; i++) writeFileSync(join(d, 'gen', `f${i}.json`), '2')
  const t0 = Date.now(); const r = run(bash(d, 'git commit -am x'))
  assert.equal(r.code, 0); assert.ok(Date.now() - t0 < 2000, `took ${Date.now() - t0} ms`)
  assert.equal(readFileSync(join(d, 'gen', 'f599.json'), 'utf8'), '1')
  const said = JSON.parse(r.out)
  assert.ok(said.hookSpecificOutput.additionalContext.length < 2000); assert.match(said.systemMessage, /and 5\d\d more/)
})

test('a renamed generated file is put back too; a failed git step is said, never silent', () => {
  const d = repo('work/x', '{"leaveOut":["gen/*.json"]}')
  mkdirSync(join(d, 'gen')); writeFileSync(join(d, 'gen', 'x.json'), 'x'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'gen')
  git(d, 'mv', 'gen/x.json', 'gen/z.json')
  assert.equal(run(bash(d, 'git commit -m x')).code, 0)
  assert.equal(readFileSync(join(d, 'gen', 'x.json'), 'utf8'), 'x')
  assert.match(git(d, 'status', '--porcelain'), /A {2}gen\/z\.json/)                 // the new one stays, staged: HEAD has none
})

test('a session cannot switch its own guard off by editing its settings (DECISIONS 37)', () => {
  const d = repo('work/x', '{"protectedBranches":["main","prod"]}')
  writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":[]}')
  assert.equal(run(bash(d, 'git push origin prod')).code, 2)
  git(d, 'commit', '-qam', 'loosen')
  assert.equal(run(bash(d, 'git push origin prod')).code, 2)
})

test('git trouble refuses, never falls back to the defaults', () => {
  const d = repo('work/x', '{"protectedBranches":["main","release/*"]}')
  assert.equal(run(bash(join(d, '.git'), 'git push origin HEAD:release/1')).code, 2)
  git(d, 'config', 'core.bare', 'true')
  assert.equal(run(bash(d, 'git push origin HEAD:release/1')).code, 2)
  git(d, 'config', 'core.bare', 'false')
  const slow = mkdtempSync(join(tmpdir(), 'slowgit-')); const real = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(slow, 'git'), `#!/bin/sh\ncase "$*" in *rev-parse*) sleep 4;; esac\nexec ${real} "$@"\n`); execFileSync('chmod', ['+x', join(slow, 'git')])
  const r = run(bash(d, 'git status'), { PATH: `${slow}:${process.env.PATH}` })
  assert.equal(r.code, 2); assert.match(r.err, /git|time/i)
})

// DECISIONS 39: with no remote the rules come from the local main; a session may not commit a settings change there.
test('no remote: a commit of the settings on the branch the rules come from is refused; elsewhere it is allowed', () => {
  const d = repo('main', '{"protectedBranches":["main","prod"]}')
  writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":[]}')
  for (const cmd of ['git commit -am loosen', 'git commit -a -m loosen', 'git commit .goblinworks/harness.json -m x']) {
    const r = run(bash(d, cmd)); assert.equal(r.code, 2, cmd); assert.match(r.err, /settings|rules/i)
  }
  git(d, 'add', '.goblinworks/harness.json')
  assert.equal(run(bash(d, 'git commit -m loosen')).code, 2)
  git(d, 'reset', '-q')
  writeFileSync(join(d, 'other.txt'), 'x'); git(d, 'add', 'other.txt')
  assert.equal(run(bash(d, 'git commit -m other')).code, 0)                // the settings file not in the commit
  git(d, 'checkout', '-qb', 'work/x')
  assert.equal(run(bash(d, 'git commit -am loosen')).code, 0)              // on a work branch it counts only once merged
})

// DECISIONS 39, after the fact: with no remote, the settings main has are pinned on this machine at first use; if main's
// settings change by any route (add && commit, merge, cherry-pick, a script), the guard refuses until a person confirms.
test('no remote: a change to main\'s settings by any route stops the guard until a person confirms it', () => {
  const d = repo('main', '{"protectedBranches":["main","prod"]}')
  assert.equal(run(bash(d, 'git status')).code, 0)                                    // first use: pinned
  git(d, 'checkout', '-qb', 'work/l'); writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":[]}')
  git(d, 'commit', '-qam', 'loosen'); git(d, 'checkout', '-q', 'main'); git(d, 'merge', '-q', '--ff-only', 'work/l')   // done outside the guard
  const r = run(bash(d, 'git status')); assert.equal(r.code, 2); assert.match(r.err, /changed since a person last confirmed/); assert.match(r.err, /confirm-rules/)
  assert.equal(run(bash(join(d, '.goblinworks'), 'ls')).code, 2)                     // from any folder of the project
  // a session can neither run the confirm command nor write the pin file
  for (const cmd of [`node ${CONFIRM} ${d}`, `echo {} > ${PINS}`]) assert.equal(run(bash(d, cmd)).code, 2, cmd)
  // the confirm command needs a person at a terminal
  const c = spawnSync(process.execPath, [CONFIRM, d], { encoding: 'utf8', env: { ...process.env, GOBLIN_HARNESS_PIN_FILE: PINS }, input: 'yes\n' })
  assert.notEqual(c.status, 0); assert.match(c.stderr, /terminal/)
  // a person at a terminal (script gives it one) who types yes
  const ok = spawnSync('script', ['-qec', `${process.execPath} ${CONFIRM} ${d}`, '/dev/null'], { encoding: 'utf8', env: { ...process.env, GOBLIN_HARNESS_PIN_FILE: PINS }, input: 'yes\n', timeout: 15000 })
  assert.equal(ok.status, 0, ok.stdout + ok.stderr); assert.match(ok.stdout, /Confirmed/)
  assert.equal(run(bash(d, 'git status')).code, 0)
})

test('no remote and no settings yet: adding them to main needs a person to confirm too', () => {
  const d = repo('main')
  assert.equal(run(bash(d, 'git status')).code, 0)
  mkdirSync(join(d, '.goblinworks')); writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":[]}')
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'settings')
  assert.equal(run(bash(d, 'git status')).code, 2)
})

test('with a remote, nothing is pinned: main\'s settings come from the remote', () => {
  const o = repo('main', '{"protectedBranches":["main","prod"]}')
  const d = mkdtempSync(join(tmpdir(), 'hook-')); execFileSync('git', ['clone', '-q', o, d])
  assert.equal(run(bash(d, 'git status')).code, 0)
  assert.doesNotMatch(readFileSync(PINS, 'utf8'), new RegExp(d.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
})

test('the commit check: -ma is a message, and a pattern counts only if it could name the settings file', () => {
  const d = repo('main', '{"protectedBranches":["main","prod"]}')
  writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":[]}'); writeFileSync(join(d, 'x.js'), '1')
  git(d, 'add', 'x.js')
  assert.equal(run(bash(d, 'git commit -ma')).code, 0)
  writeFileSync(join(d, 'x.js'), '2')
  assert.equal(run(bash(d, "git commit -m fix '*.js'")).code, 0)
  assert.equal(run(bash(d, "git commit -m fix '*.json'")).code, 2)
  assert.equal(run(bash(join(d, '.goblinworks'), 'git commit -m x ../.goblinworks/harness.json')).code, 2)
  assert.equal(run(bash(d, 'git commit -m x :/.goblinworks/harness.json')).code, 2)
  assert.equal(run(bash(d, 'git add -A && git commit -m x')).code, 2)
})

test('pin, round 4: adding a remote is a change; a tightening needs no confirmation; first settings are warned before the commit', () => {
  // gaining a remote (git remote add, gh repo create …) moves the rules to it: a person confirms that
  const fork = repo('main', '{"protectedBranches":[]}')
  const d = repo('main', '{"protectedBranches":["main","prod"]}')
  assert.equal(run(bash(d, 'git status')).code, 0)
  git(d, 'remote', 'add', 'origin', fork); git(d, 'fetch', '-q', 'origin'); git(d, 'remote', 'set-head', 'origin', '-a')
  const r = run(bash(d, 'git push origin HEAD:prod')); assert.equal(r.code, 2); assert.match(r.err, /remote/)
  // only stricter: the pin follows by itself
  const t = repo('main', '{"protectedBranches":["main"]}')
  assert.equal(run(bash(t, 'git status')).code, 0)
  writeFileSync(join(t, '.goblinworks', 'harness.json'), '{"protectedBranches":["main","prod"],"ownerPhrases":["ship it","approved"]}'); git(t, 'commit', '-qam', 'tighter')
  assert.equal(run(bash(t, 'git status')).code, 0)
  writeFileSync(join(t, '.goblinworks', 'harness.json'), '{"protectedBranches":["main"]}'); git(t, 'commit', '-qam', 'looser again')
  assert.equal(run(bash(t, 'git status')).code, 2)
  // first settings, stricter than the defaults: fine; looser: refused before the commit
  const f = repo('main'); assert.equal(run(bash(f, 'git status')).code, 0)
  mkdirSync(join(f, '.goblinworks')); writeFileSync(join(f, '.goblinworks', 'harness.json'), '{"protectedBranches":["main","prod"]}')
  writeFileSync(join(f, '.goblinworks', 'harness.json'), '{"protectedBranches":[],"sessionsMayMerge":true}')
  assert.equal(run(bash(f, 'git add -A && git commit -m settings')).code, 2)                 // looser than the defaults: refused before the commit
  writeFileSync(join(f, '.goblinworks', 'harness.json'), '{"protectedBranches":["main","prod"]}')
  git(f, 'add', '-A'); git(f, 'commit', '-qm', 'settings')
  assert.equal(run(bash(f, 'git status')).code, 0)                                               // stricter than the defaults: accepted
})

test('reading the confirm script or the pin list is fine; running or writing them is not', () => {
  const d = repo('work/x')
  for (const ok of ['grep -r confirm-rules docs', `cat ${PINS}`, 'git show HEAD -- harness/bin/confirm-rules.mjs', 'ls harness/bin'])
    assert.equal(run(bash(d, ok)).code, 0, ok)
  for (const no of [`node ${CONFIRM} .`, './harness/bin/confirm-rules.mjs .', `script -qec "node ${CONFIRM} ." /dev/null`, `echo {} > ${PINS}`, `rm ${PINS}`])
    assert.equal(run(bash(d, no)).code, 2, no)
})

test('pin, round 5: a stricter settings commit on main goes through; working on the confirm script is not running it', () => {
  const d = repo('main', '{"protectedBranches":["main"]}')
  assert.equal(run(bash(d, 'git status')).code, 0)
  writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":["main","release/*"]}')
  assert.equal(run(bash(d, 'git add -A && git commit -m stricter')).code, 0)
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'stricter'); assert.equal(run(bash(d, 'git status')).code, 0)
  writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":["main"]}')
  const r = run(bash(d, 'git commit -am looser')); assert.equal(r.code, 2); assert.match(r.err, /looser|loosen/)
  const f = repo('main'); assert.equal(run(bash(f, 'git status')).code, 0)                        // first settings, stricter than the defaults
  mkdirSync(join(f, '.goblinworks')); writeFileSync(join(f, '.goblinworks', 'harness.json'), '{"protectedBranches":["main","prod"]}')
  assert.equal(run(bash(f, 'git add -A && git commit -m settings')).code, 0)
  const w = repo('work/x')
  for (const ok of ['node --check harness/bin/confirm-rules.mjs', 'npx eslint harness/bin/confirm-rules.mjs', 'node --test test/confirm-rules.test.mjs',
    'cd ~/goblinworks && cat ~/.config/goblinworks/trusted-status.json', 'echo goblinworks > /tmp/x; ls ~/.config/goblinworks'])
    assert.equal(run(bash(w, ok)).code, 0, ok)
  for (const no of ['env FOO=1 node harness/bin/confirm-rules.mjs .', 'bash -c "node harness/bin/confirm-rules.mjs ."', 'timeout 5 node ./harness/bin/confirm-rules.mjs', 'node --no-warnings harness/bin/confirm-rules.mjs'])
    assert.equal(run(bash(w, no)).code, 2, no)
})

test('commit check, round 6 nits: another path alone is not the settings; a linked settings file is not valid', () => {
  const d = repo('main', '{"protectedBranches":["main","release/*"]}')
  assert.equal(run(bash(d, 'git status')).code, 0)
  writeFileSync(join(d, 'a.js'), '1'); git(d, 'add', 'a.js'); git(d, 'commit', '-qm', 'a')
  writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":["main"]}'); git(d, 'add', '.goblinworks')   // looser, staged
  writeFileSync(join(d, 'a.js'), '2')
  assert.equal(run(bash(d, 'git commit -m x a.js')).code, 0)                     // git commits a.js only
  assert.equal(run(bash(d, 'git commit -m x')).code, 2)                          // the staged settings go in
  git(d, 'restore', '--staged', '.goblinworks'); git(d, 'checkout', '--', '.goblinworks')
  writeFileSync(join(d, 'base.json'), '{"protectedBranches":["main","release/*","x"]}')
  rmSync(join(d, '.goblinworks', 'harness.json')); symlinkSync('../base.json', join(d, '.goblinworks', 'harness.json'))
  assert.equal(run(bash(d, 'git add -A && git commit -m link')).code, 2)
})

// DECISIONS 38: trusting a project is a person's. The trust command needs a terminal; a session may neither run it nor
// write the trust list or the pin list, by shell or by Claude's file tools.
const TRUST = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'trust.mjs')
test('trust: a person at a terminal trusts a project; a session cannot run the command or write the lists', () => {
  const tdir = mkdtempSync(join(tmpdir(), 'trust-')), TF = join(tdir, 'trusted-status.json')
  const d = repo('main', '{"protectedBranches":["main"],"statusCommand":"echo hi"}')
  const env = { GOBLIN_HARNESS_TRUST_FILE: TF }
  for (const no of [`node ${TRUST} ${d}`, `echo [] > ${TF}`, `rm ${TF}`])
    assert.equal(run(bash(d, no), env).code, 2, no)
  for (const ok of [`cat ${TF}`, `node --check ${TRUST}`]) assert.equal(run(bash(d, ok), env).code, 0, ok)
  for (const [tool, input] of [['Write', { file_path: TF, content: '[]' }], ['Edit', { file_path: TF, old_string: 'a', new_string: 'b' }],
    ['MultiEdit', { file_path: PINS, edits: [] }], ['Write', { file_path: join(tdir, '..', basename(tdir), 'trusted-status.json'), content: '[]' }]])
    assert.equal(run({ tool_name: tool, tool_input: input, cwd: d }, env).code, 2, `${tool} ${input.file_path}`)
  assert.equal(run({ tool_name: 'Write', tool_input: { file_path: join(d, 'x.txt'), content: '1' }, cwd: d }, env).code, 0)
  const no = spawnSync(process.execPath, [TRUST, d], { encoding: 'utf8', env: { ...process.env, ...env }, input: 'yes\n' })
  assert.notEqual(no.status, 0); assert.match(no.stderr, /terminal/)
  const ok = spawnSync('script', ['-qec', `${process.execPath} ${TRUST} ${d}`, '/dev/null'], { encoding: 'utf8', env: { ...process.env, ...env }, input: 'yes\n', timeout: 15000 })
  assert.equal(ok.status, 0, ok.stdout + ok.stderr); assert.match(ok.stdout, /echo hi/); assert.match(ok.stdout, /Trusted/)
  const list = JSON.parse(readFileSync(TF, 'utf8'))
  assert.deepEqual(list, [{ project: realpathSync(join(d, '.git')), command: 'echo hi' }])
})

test('a session may install the hooks but not take them out, nor edit the settings that hold them', () => {
  const d = repo('work/x')
  assert.equal(run(bash(d, 'node harness/bin/install-hooks.mjs .')).code, 0)
  for (const no of ['node harness/bin/install-hooks.mjs . --uninstall', 'echo {} > .claude/settings.local.json', 'rm .claude/settings.json', "sed -i 's/block/continue/' .claude/settings.local.json"])
    assert.equal(run(bash(d, no)).code, 2, no)
  assert.equal(run(bash(d, 'cat .claude/settings.local.json')).code, 0)
  for (const f of ['.claude/settings.local.json', '.claude/settings.json', join(d, '.claude', 'settings.json')])
    assert.equal(run({ tool_name: 'Edit', tool_input: { file_path: f, old_string: 'a', new_string: 'b' }, cwd: d }).code, 2, f)
  assert.equal(run({ tool_name: 'Write', tool_input: { file_path: join(d, '.claude', 'agents', 'x.md'), content: 'x' }, cwd: d }).code, 0)
})

test('settings, review 1: reads, copies out and prose are fine; careless ways to drop the hooks are refused; links too', () => {
  const d = repo('work/x'); mkdirSync(join(d, '.claude')); writeFileSync(join(d, '.claude', 'settings.local.json'), '{}')
  for (const ok of ['sed -n 1p .claude/settings.json', 'awk 1 .claude/settings.json', 'python3 -m json.tool .claude/settings.json', 'cp .claude/settings.json /tmp/x',
    'echo "see .claude/settings.json"', 'gh pr create --body "adds a permission to .claude/settings.json"', 'rm .claude/settings.json.bak', 'cat x > .claude/settings.json.bak',
    'git add .claude/agents', 'git diff .claude/settings.json', 'git clean -fd', 'rm -rf .claude/agents'])
    assert.equal(run(bash(d, ok)).code, 0, ok)
  for (const no of ['git clean -fdX', 'git clean -xfd', 'rm -rf .claude', 'rm .claude/settings*', 'cd .claude && echo {} > settings.json', 'echo {} >| .claude/settings.json',
    "find .claude -name 'settings*.json' -delete", 'npm exec -- node harness/bin/install-hooks.mjs . --uninstall', 'sed -i s/a/b/ .claude/settings.json',
    'cp /tmp/x .claude/settings.local.json', 'mv .claude/settings.local.json /tmp/', 'git rm .claude/settings.json', 'echo {} > .Claude/Settings.json'])
    assert.equal(run(bash(d, no)).code, 2, no)
  const target = join(d, 'dot.json'); writeFileSync(target, '{}'); rmSync(join(d, '.claude', 'settings.local.json')); symlinkSync(target, join(d, '.claude', 'settings.local.json'))
  assert.equal(run({ tool_name: 'Edit', tool_input: { file_path: '.claude/settings.local.json', old_string: 'a', new_string: 'b' }, cwd: d }).code, 2)
})

test('settings, review 2: text that mentions a redirect is not one; git -C, clean from a folder, sponge, stash --all', () => {
  const d = repo('work/x'); mkdirSync(join(d, '.claude')); writeFileSync(join(d, '.claude', 'settings.local.json'), '{}'); mkdirSync(join(d, 'sub'))
  for (const ok of ['cat > docs-x.md <<EOF\nReset it with: echo {} > .claude/settings.local.json\nEOF', 'git commit -m "guard: refuse > .claude/settings.json"',
    'git clean -n -x', 'find .claude -name settings.json -exec cat {} \;', 'cd .claude/agents && echo x > notes.md', 'cd .claude-plugin && echo {} > settings.json', 'git stash list -a'])
    assert.equal(run(bash(d, ok)).code, 0, ok)
  for (const no of ['git -C . rm .claude/settings.json', 'git -C . clean -fdx', "jq '.hooks={}' .claude/settings.local.json | sponge .claude/settings.local.json",
    'git stash -a', 'git stash push --all', 'bash -c "echo {} > .claude/settings.local.json"', 'env X=1 timeout 10 bash -c "cat x > .claude/settings.json"',
    'pushd .claude && echo {} > settings.json'])
    assert.equal(run(bash(d, no)).code, 2, no)
  assert.equal(run(bash(join(d, 'sub'), 'git clean -fdx :/')).code, 2)
})

// Review 1 of job 1c3 (2026-12-10).
test('trust, review 1: a list kept in a shared folder is known by its name alone; ordinary commands there go through', () => {
  const d = repo('work/x')
  const shared = mkdtempSync(join(tmpdir(), 'shared-'))
  for (const env of [{ GOBLIN_HARNESS_TRUST_FILE: join(tmpdir(), 'trust.json') }, { GOBLIN_HARNESS_TRUST_FILE: join(d, 'trusted.json') }, { GOBLIN_HARNESS_TRUST_FILE: 'trust.json' }]) {
    for (const ok of [`cp a ${tmpdir()}/b`, `npm test > ${tmpdir()}/out.txt`, `rm -rf ${tmpdir()}/build`, 'cp a.txt b.txt', `cd ${d} && npm test`])
      assert.equal(run(bash(d, ok), env).code, 0, `${env.GOBLIN_HARNESS_TRUST_FILE}: ${ok}`)
    const tf = env.GOBLIN_HARNESS_TRUST_FILE
    for (const no of [`echo [] > ${tf}`, `rm ${tf}`, `cp x ${tf}`]) assert.equal(run(bash(d, no), env).code, 2, `${tf}: ${no}`)
  }
  // a folder of its own: matched as a whole path piece
  const own = join(shared, 'cfg'), env = { GOBLIN_HARNESS_TRUST_FILE: join(own, 'trusted-status.json') }
  assert.equal(run(bash(d, `rm -rf ${own}2/x`), env).code, 0)
  assert.equal(run(bash(d, `rm -rf ${own}`), env).code, 2)
  for (const ok of ['vim harness/docs/trusted-status.json.md', `sed -n 1,5p ${own}/trusted-status.json`]) assert.equal(run(bash(d, ok), env).code, 0, ok)
  assert.equal(run(bash(d, `sed -i s/a/b/ ${own}/trusted-status.json`), env).code, 2)
})

test('trust, review 1: copying or unpacking a folder over the guard\'s folder is refused', () => {
  const d = repo('work/x')
  const home = mkdtempSync(join(tmpdir(), 'home-'))
  const env = { HOME: home, GOBLIN_HARNESS_TRUST_FILE: join(home, '.config', 'goblinworks', 'trusted-status.json'), GOBLIN_HARNESS_PIN_FILE: join(home, '.config', 'goblinworks', 'rules-pins.json') }
  for (const no of ['cp -r /tmp/goblinworks ~/.config/', 'rsync -a /tmp/cfg/ ~/.config/', 'cd ~/.config && cp /tmp/x goblinworks/', 'tar -C ~/.config -xf evil.tar', 'cd ~/.config && tar xf cfg.tar',
    'cp -r /tmp/dots/.config ~/', 'cp -t ~/.config -r /tmp/goblinworks', 'unzip -d ~/.config cfg.zip', 'mv /tmp/goblinworks ~/.config/goblinworks'])
    assert.equal(run(bash(d, no), env).code, 2, no)
  for (const ok of ['cp -r /tmp/project ~/', 'tar -C /tmp -xf x.tar', 'tar -tf x.tar', 'cp a ~/.config/other/', 'rsync -a src/ build/'])
    assert.equal(run(bash(d, ok), env).code, 0, ok)
})

test('trust, review 1: the trust command is known behind unbuffer and node -r; the library\'s setters are not a session\'s', () => {
  const d = repo('work/x')
  for (const no of ['unbuffer -p node harness/bin/trust.mjs . <<< yes', 'node -r x harness/bin/trust.mjs .', 'node --require ./x.js harness/bin/trust.mjs .',
    `node -e "import('./harness/src/trust.mjs').then(m=>m.setTrust('/r/.git','c'))"`, 'node --input-type=module -e "import {setPin} from \'./harness/src/pins.mjs\'"'])
    assert.equal(run(bash(d, no)).code, 2, no)
  assert.equal(run(bash(d, 'node -r dotenv/config server.js')).code, 0)
})

test('trust, review 1: a list in a folder just under home does not refuse every copy into home', () => {
  const d = repo('work/x')
  const home = mkdtempSync(join(tmpdir(), 'home-'))
  const env = { HOME: home, GOBLIN_HARNESS_PIN_FILE: join(home, 'p', 'rules-pins.json'), GOBLIN_HARNESS_TRUST_FILE: join(home, 'p', 'trusted-status.json') }
  for (const ok of ['cp -r /tmp/project ~/', 'cp -r /tmp/pp ~/']) assert.equal(run(bash(d, ok), env).code, 0, ok)
  for (const no of ['cp -r /tmp/p ~/', 'cp -r /tmp/x ~/p/']) assert.equal(run(bash(d, no), env).code, 2, no)
})

test('trust, review 2: naming the setters is fine; running them is not; unpacking into home is allowed', () => {
  const d = repo('work/x')
  for (const ok of ['grep -rn setTrust src/', 'git log -S setPin --oneline', 'rg dropPin', 'git commit -m "fix setPin"']) assert.equal(run(bash(d, ok)).code, 0, ok)
  for (const no of [`node -e "import('./harness/src/trust.mjs').then(m=>m.setTrust('/r/.git','c'))"`, "node --input-type=module <<'EOF'\nimport { setPin } from './harness/src/pins.mjs'\nsetPin('x', 'y')\nEOF"])
    assert.equal(run(bash(d, no)).code, 2, no)
  const home = mkdtempSync(join(tmpdir(), 'home-'))
  const env = { HOME: home, GOBLIN_HARNESS_TRUST_FILE: join(home, '.config', 'goblinworks', 'trusted-status.json') }
  for (const ok of ['cd ~ && tar xzf node-v22.tar.gz', 'cd ~ && unzip tools.zip']) assert.equal(run(bash(d, ok), env).code, 0, ok)
  assert.equal(run(bash(d, 'cd && cd .config && tar xf cfg.tar'), env).code, 2)
  assert.equal(run(bash(d, 'cp a /var/tmp/b'), { GOBLIN_HARNESS_TRUST_FILE: '/var/tmp/trust.json' }).code, 0)
})

test('trust, review 3 nits: a heredoc commit message naming a setter is fine; tsx running one is not', () => {
  const d = repo('work/x')
  assert.equal(run(bash(d, "git commit -F - <<'EOF'\nfix setPin\nEOF\nnode --test test/")).code, 0)
  for (const no of ['npx tsx -e "m.setTrust()"', 'ts-node -e "m.setPin()"']) assert.equal(run(bash(d, no)).code, 2, no)
})

test('1f review 2: the harness copies the hooks run are not a session\'s to change or delete', () => {
  const d = repo('work/x')
  const data = mkdtempSync(join(tmpdir(), 'data-')), env = { XDG_DATA_HOME: data }
  const copy = join(data, 'goblinworks', 'harness', 'abc123')
  for (const no of [`chmod -R u+w ${copy} && rm -rf ${copy}`, `rm -rf ${join(data, 'goblinworks')}`, `rm -rf ${join(data, 'goblinworks', 'harness')}`])
    assert.equal(run(bash(d, no), env).code, 2, no)
  assert.equal(run({ tool_name: 'Write', tool_input: { file_path: join(copy, 'src', 'hook.mjs'), content: 'x' }, cwd: d }, env).code, 2)
  for (const ok of [`ls ${copy}`, `cat ${copy}/src/hook.mjs`, `diff -r harness ${copy}`]) assert.equal(run(bash(d, ok), env).code, 0, ok)
})

test('1f review 3 nit: running a copy\'s own tools is not changing it', () => {
  const d = repo('work/x')
  const data = mkdtempSync(join(tmpdir(), 'data-')), env = { XDG_DATA_HOME: data }
  const copy = join(data, 'goblinworks', 'harness', 'abc123')
  for (const ok of [`node ${copy}/bin/heavy-turn.mjs -- npm test`, `node --test ${copy}/test/`]) assert.equal(run(bash(d, ok), env).code, 0, ok)
  for (const no of [`node ${copy}/bin/trust.mjs .`, `node ${copy}/bin/install-hooks.mjs . --uninstall`, `node -e "require('fs').rmSync('${copy}',{recursive:true})"`]) assert.equal(run(bash(d, no), env).code, 2, no)
})

// DECISIONS 54: creating a repository is a standard operation — the first push of main to an empty remote, and adding a
// remote whose rules are the same as (or stricter than) those pinned, need no person.
test('decision 54: a new, empty remote takes main\'s first push; once it has a main, it is refused again', () => {
  const d = repo('main', '{"protectedBranches":["main","prod"]}')
  assert.equal(run(bash(d, 'git status')).code, 0)                                         // pins the local rules
  const bare = mkdtempSync(join(tmpdir(), 'bare-')); git(bare, 'init', '-q', '--bare')
  git(d, 'remote', 'add', 'origin', bare)
  assert.equal(run(bash(d, 'git status')).code, 0, 'the same rules: no confirmation needed')
  const first = run(bash(d, 'git push origin main'))
  assert.equal(first.code, 0, first.err)
  assert.equal(run(bash(d, 'git push origin HEAD:refs/heads/main')).code, 0)
  git(d, 'push', '-q', 'origin', 'main'); git(d, 'fetch', '-q', 'origin'); git(d, 'remote', 'set-head', 'origin', '-a')
  assert.equal(run(bash(d, 'git status')).code, 0, 'origin\'s main has the same rules: taken, the pin let go')
  assert.equal(run(bash(d, 'git push origin main')).code, 2)                               // it has a main now
  assert.equal(run(bash(d, 'git push origin HEAD:prod')).code, 2)
})

test('decision 54: an unreachable remote is not taken for an empty one; a remote with looser rules still needs a person', () => {
  const d = repo('main', '{"protectedBranches":["main","prod"]}')
  assert.equal(run(bash(d, 'git status')).code, 0)
  git(d, 'remote', 'add', 'origin', join(tmpdir(), 'no-such-remote-' + Date.now()))
  assert.equal(run(bash(d, 'git push origin main')).code, 2)
  const loose = repo('main', '{"protectedBranches":[]}')
  const e = repo('main', '{"protectedBranches":["main","prod"]}')
  assert.equal(run(bash(e, 'git status')).code, 0)
  git(e, 'remote', 'add', 'origin', loose); git(e, 'fetch', '-q', 'origin'); git(e, 'remote', 'set-head', 'origin', '-a')
  assert.equal(run(bash(e, 'git status')).code, 2)
  // a remote added but its main not fetched: the defaults, looser than the pinned main+prod: a person confirms
  const f = repo('main', '{"protectedBranches":["main","prod"]}')
  assert.equal(run(bash(f, 'git status')).code, 0)
  const bare = mkdtempSync(join(tmpdir(), 'bare-')); git(bare, 'init', '-q', '--bare')
  git(f, 'remote', 'add', 'origin', bare)
  assert.equal(run(bash(f, 'git status')).code, 0, 'a new remote with no main: the rules pinned here still hold')
})

// review 1 of decision 54: nothing a session can set makes a remote with a main look empty
test('decision 54, review 1: push addresses, other folders, a rigged upload-pack, force, and a second push are refused', () => {
  const real = mkdtempSync(join(tmpdir(), 'bare-')); git(real, 'init', '-q', '--bare')
  const seed = repo('main'); git(seed, 'push', '-q', real, 'main')                         // the real remote has a main
  const empty = () => { const b = mkdtempSync(join(tmpdir(), 'bare-')); git(b, 'init', '-q', '--bare'); return b }
  const d = repo('main'); assert.equal(run(bash(d, 'git status')).code, 0)
  git(d, 'remote', 'add', 'r1', empty()); git(d, 'remote', 'set-url', '--push', 'r1', real)
  assert.equal(run(bash(d, 'git push r1 main')).code, 2, 'a pushurl elsewhere')
  git(d, 'remote', 'add', 'r2', empty()); git(d, 'remote', 'set-url', '--add', 'r2', real)
  assert.equal(run(bash(d, 'git push r2 main')).code, 2, 'two urls')
  git(d, 'remote', 'add', 'r3', empty())
  assert.equal(run(bash(d, `git -c remote.r3.pushurl=${real} push r3 main`)).code, 2, 'a -c setting')
  assert.equal(run(bash(d, 'git push --force r3 main')).code, 2, 'force')
  assert.equal(run(bash(d, 'git push r3 +main:main')).code, 2, '+spec')
  assert.equal(run(bash(d, 'git push r3 other:main && git push r3 main')).code, 2, 'two pushes')
  assert.equal(run(bash(d, `cd ${seed} && git push r3 main`)).code, 2, 'another folder')
  assert.equal(run(bash(d, `git -C ${seed} push r3 main`)).code, 2, '-C')
  assert.equal(run(bash(d, `GIT_DIR=${seed}/.git git push r3 main`)).code, 2, 'GIT_DIR')
  const fake = join(mkdtempSync(join(tmpdir(), 'up-')), 'up.sh'); writeFileSync(fake, '#!/bin/sh\nprintf 0000\n', { mode: 0o755 })
  git(d, 'remote', 'add', 'u', real); git(d, 'config', 'remote.u.uploadpack', fake)
  assert.equal(run(bash(d, 'git push u main')).code, 2, 'a rigged upload-pack')
  assert.equal(run(bash(d, 'git push r3 main')).code, 0, 'the plain first push to an empty remote')
})

test('decision 54, review 1: the pin stays as a floor — a remote loosened later, or an existing remote not fetched, needs a person', () => {
  const d = repo('main', '{"protectedBranches":["main","prod"]}')
  assert.equal(run(bash(d, 'git status')).code, 0)
  const mine = mkdtempSync(join(tmpdir(), 'bare-')); git(mine, 'init', '-q', '--bare')
  git(d, 'remote', 'add', 'origin', mine)
  assert.equal(run(bash(d, 'git push origin main')).code, 0)
  git(d, 'push', '-q', 'origin', 'main'); git(d, 'fetch', '-q', 'origin'); git(d, 'remote', 'set-head', 'origin', '-a')
  assert.equal(run(bash(d, 'git status')).code, 0)
  git(d, 'checkout', '-qb', 'loose'); writeFileSync(join(d, '.goblinworks', 'harness.json'), '{"protectedBranches":[]}'); git(d, 'commit', '-qam', 'loose')
  git(d, 'push', '-q', 'origin', 'loose'); git(mine, 'update-ref', 'refs/heads/main', 'refs/heads/loose'); git(d, 'fetch', '-q', 'origin')
  assert.equal(run(bash(d, 'git status')).code, 2, 'origin loosened: a person confirms')
  // an existing, non-empty origin added before it is fetched: not taken as new
  const e = repo('main', '{"protectedBranches":["main"]}'); assert.equal(run(bash(e, 'git status')).code, 0)
  const full = repo('main', '{"protectedBranches":["main","release"]}')
  git(e, 'remote', 'add', 'origin', full)
  assert.equal(run(bash(e, 'git status')).code, 0, 'no lockout: the pinned rules hold')
  assert.equal(run(bash(e, 'git push origin HEAD:release')).code, 2, 'but no push to it until it is fetched')
  assert.equal(run(bash(e, 'git push origin main')).code, 2)
  git(e, 'remote', 'set-url', 'origin', join(tmpdir(), 'unreachable-' + Date.now()))
  assert.equal(run(bash(e, 'git status')).code, 0, 'an unreachable origin locks nothing out')
})

test('decision 54, review 2: ssh commands, hidden refs, submodules, and config-mapped pushes are refused', () => {
  const empty = () => { const b = mkdtempSync(join(tmpdir(), 'bare-')); git(b, 'init', '-q', '--bare'); return b }
  for (const [k, v] of [['core.sshCommand', 'ssh'], ['uploadpack.hideRefs', 'refs/heads'], ['push.recurseSubmodules', 'on-demand'], ['submodule.recurse', 'true']]) {
    const d = repo('main'); assert.equal(run(bash(d, 'git status')).code, 0)
    git(d, 'remote', 'add', 'r', empty()); git(d, 'config', k, v)
    assert.equal(run(bash(d, 'git push r main')).code, 2, k)
  }
  const d = repo('main'); assert.equal(run(bash(d, 'git status')).code, 0)
  git(d, 'remote', 'add', 'r', empty())
  assert.equal(run(bash(d, 'git push --recurse-submodules=on-demand r main')).code, 2)
  // the config decides the destination: a push without src:dst is refused, with it judged by its text
  const m = repo('work/x'); git(m, 'remote', 'add', 'origin', empty()); git(m, 'config', 'remote.origin.push', 'refs/heads/work/x:refs/heads/main')
  assert.equal(run(bash(m, 'git push origin work/x')).code, 2)
  assert.equal(run(bash(m, 'git push origin')).code, 2)
  assert.equal(run(bash(m, 'git push origin HEAD:work/y')).code, 0)
  const u = repo('work/x'); git(u, 'config', 'push.default', 'upstream')
  assert.equal(run(bash(u, 'git push')).code, 2)
})

test('decision 54, review 3: option clusters and abbreviations, matching and pattern specs, braces, heads/, and more config are refused', () => {
  const real = mkdtempSync(join(tmpdir(), 'bare-')); git(real, 'init', '-q', '--bare')
  const seed = repo('main'); git(seed, 'push', '-q', real, 'main')
  const empty = mkdtempSync(join(tmpdir(), 'bare-')); git(empty, 'init', '-q', '--bare')
  const d = repo('work/x'); assert.equal(run(bash(d, 'git status')).code, 0)
  git(d, 'remote', 'add', 'origin', real); git(d, 'fetch', '-q', 'origin'); git(d, 'remote', 'set-head', 'origin', '-a')
  git(d, 'remote', 'add', 'empty', empty)
  for (const cmd of ['git push -uo empty origin main', 'git push --push-opt empty origin main', "git push --receive='git receive-pack x #' empty main",
    'git push origin :', 'git push origin +:', "git push origin 'refs/heads/*:refs/heads/*'", "git push origin 'refs/heads/m*:refs/heads/m*'",
    'git push --mirr origin', 'git push --al origin', 'git push origin main:heads/main', 'git push origin HEAD:{main,zz}', 'git push origin HEAD:ma{i,}n'])
    assert.equal(run(bash(d, cmd)).code, 2, cmd)
  for (const [k, v] of [['push.default', 'matching'], ['remote.origin.mirror', 'true']]) {
    const m = repo('work/x'); git(m, 'remote', 'add', 'origin', real); git(m, 'config', k, v)
    assert.equal(run(bash(m, 'git push origin')).code, 2, k)
  }
  assert.equal(run(bash(d, 'git push -u origin HEAD:work/y')).code, 0)
})

// R7, review 4 of decision 54: each bypass the review proved end to end (a protected branch on a remote moved)
const bareRepo = () => { const b = mkdtempSync(join(tmpdir(), 'bare-')); git(b, 'init', '-q', '--bare', '-b', 'main'); return b }
const withOrigin = (branch = 'work/x') => {
  const o = bareRepo(), d = repo('main'); git(d, 'remote', 'add', 'origin', o); git(d, 'push', '-q', 'origin', 'main')
  git(d, 'fetch', '-q', 'origin'); git(d, 'remote', 'set-head', 'origin', '-a')
  if (branch !== 'main') git(d, 'checkout', '-qb', branch)
  return d
}

test('R7: push options read as git reads them — --no-dry-run, abbreviated value options, --tags --no-tags, three-letter prefixes', () => {
  const w = withOrigin('work/x'), m = withOrigin('main')
  for (const [d, cmd] of [[w, 'git push --dry-run --no-dry-run origin main'], [w, 'git push -n --no-dry-run origin main'], [w, 'git push -n --no-dr origin main'],
    [w, 'git push --rep --dry-run origin main'], [w, 'git push --repo=x --dry-run --no-dry-run origin main'], [w, 'git push --m origin'], [w, 'git push --b origin'],
    [m, 'git push --rep main origin'], [m, 'git push --ex main origin'], [m, 'git push --rec check origin'], [m, 'git push --push-opt x origin'], [m, 'git push --rece x origin'],
    [m, 'git push -o x origin'], [m, 'git push -qox origin'], [m, 'git push --tags --no-tags origin'], [m, 'git push --tag --no-t origin'],
    [w, 'git push --re x origin HEAD:work/y'], [w, 'git push --a origin'], [w, 'git push --bogus origin HEAD:work/y'], [w, 'git push --dry-run=yes origin main'],
    [w, 'git push origin -- main --help']])
    assert.equal(run(bash(d, cmd)).code, 2, cmd)
  // normal work still goes through
  for (const [d, cmd] of [[w, 'git push -u origin work/x'], [w, 'git push origin HEAD:work/x'], [w, 'git push'], [w, 'git push --tags'], [w, 'git push origin --tags'],
    [m, 'git push --no-tags --tags origin'], [w, 'git push --force-with-lease origin work/x'], [w, 'git push --force-with-lease=work/x origin HEAD:work/x'],
    [w, 'git push -o ci.skip -u origin work/x'], [w, 'git push -q --no-verify -u origin HEAD:work/z'], [w, 'git push --set-up origin work/x'],
    [w, 'git push --dry-run origin main'], [w, 'git push -nu origin main'], [w, 'git push --dry origin main'], [w, 'git push --no-dry-run --dry-run origin main'],
    [w, 'git push --rep origin -n main'], [w, 'git push origin HEAD:main --help'], [w, 'git fetch origin'], [w, 'git status']])
    assert.equal(run(bash(d, cmd)).code, 0, cmd)
})

test('R7: settings a command gives its push (git -c, GIT_CONFIG_*, a git config write beside it) make it name its destination', () => {
  const d = withOrigin('work/x')
  for (const cmd of ['git -c push.default=matching push origin', 'git -c remote.origin.mirror=true push origin', 'git -c remote.origin.push=refs/heads/main:refs/heads/main push origin',
    'git -c remote.origin.push=+refs/heads/work/x:refs/heads/main push origin work/x', 'git --config-env=push.default=PD push origin', 'git --config-env push.default=PD push origin',
    'git -c include.path=/x push origin work/x', 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=push.default GIT_CONFIG_VALUE_0=matching git push origin',
    'GIT_CONFIG_PARAMETERS="\'remote.origin.mirror\'=\'true\'" git push origin', 'export GIT_CONFIG_GLOBAL=/tmp/x; git push origin', 'env HOME=/tmp/x git push origin',
    'git config push.default matching && git push origin', 'git config remote.origin.push refs/heads/main:refs/heads/main && git push origin',
    'git config remote.origin.mirror true; git push origin', 'git config set push.default matching && git push -u origin work/x', 'git remote add --mirror=push m /x && git push m',
    'printf "[push]\\n\\tdefault = matching\\n" >> .git/config && git push origin'])
    assert.equal(run(bash(d, cmd)).code, 2, cmd)
  for (const cmd of ['git -c push.default=matching push origin HEAD:work/y', 'git -c user.name=x push -u origin work/x', 'git config user.name x && git push -u origin work/x',
    'git -c remote.origin.mirror=true push origin --tags', 'git config --get push.default; git push -u origin work/x'])
    assert.equal(run(bash(d, cmd)).code, 0, cmd)
  // git's config in the environment the session runs in is read too
  const env = { GIT_CONFIG_COUNT: '1', GIT_CONFIG_KEY_0: 'push.default', GIT_CONFIG_VALUE_0: 'matching' }
  assert.equal(run(bash(d, 'git push origin'), env).code, 2)
  assert.equal(run(bash(d, 'git push origin HEAD:work/y'), env).code, 0)
})

test('R7: while origin is unfetched every push waits — by its address or another name too — but a first push to an empty repository', () => {
  const src = repo('main', '{"protectedBranches":["main","release"]}'); git(src, 'branch', 'release')
  const o = bareRepo(); git(src, 'push', '-q', o, 'main', 'release')
  const d = repo('work/x'); assert.equal(run(bash(d, 'git status')).code, 0)
  git(d, 'remote', 'add', 'origin', o); git(d, 'remote', 'add', 'o2', o)
  const e = bareRepo(); git(d, 'remote', 'add', 'e', e)
  for (const cmd of ['git push origin HEAD:release', `git push ${o} HEAD:release`, `git push file://${o} HEAD:release`, 'git push o2 HEAD:release',
    'git push -n --no-dry-run origin HEAD:release', 'git push -u o2 work/x', 'git push e HEAD:work/x && git push e main']) {
    const r = run(bash(d, cmd)); assert.equal(r.code, 2, cmd); assert.match(r.err, /not fetched here/, cmd)
  }
  assert.match(run(bash(d, 'git push o2 HEAD:release')).err, /Fetch it first: `git fetch origin`, then `git remote set-head origin -a`/)
  for (const cmd of ['git push -n o2 HEAD:release', 'git push e main', 'git fetch origin', 'git status']) assert.equal(run(bash(d, cmd)).code, 0, cmd)
})

test('R7: a work branch pushed first to a new, empty origin: the refusal names a step that works there', () => {
  const d = repo('work/x'); assert.equal(run(bash(d, 'git status')).code, 0)
  const o = bareRepo(); git(d, 'remote', 'add', 'origin', o)
  assert.equal(run(bash(d, 'git push -u origin work/x')).code, 0)                        // a first push to an empty repository
  git(d, 'push', '-q', '-u', 'origin', 'work/x'); git(d, 'fetch', '-q', 'origin')
  assert.throws(() => git(d, 'remote', 'set-head', 'origin', '-a'))                      // origin's HEAD is a main it does not have
  const r = run(bash(d, 'git push origin HEAD:work/y'))
  assert.equal(r.code, 2); assert.match(r.err, /no main/); assert.match(r.err, /a person to push main from a terminal \(`git push origin main`\)/)
  git(d, 'push', '-q', 'origin', 'main')                                                  // the person's step
  git(d, 'fetch', '-q', 'origin'); git(d, 'remote', 'set-head', 'origin', '-a')
  assert.equal(run(bash(d, 'git status')).code, 0)
  assert.equal(run(bash(d, 'git push origin HEAD:work/y')).code, 0, 'the step worked')
  assert.equal(run(bash(d, 'git push origin HEAD:main')).code, 2)
})

test('R7: a local remote\'s own uploadpack.hideRefs does not make it look empty', () => {
  for (const [k, v] of [['uploadpack.hideRefs', 'refs/heads'], ['transfer.hideRefs', '^refs/heads'], ['uploadpack.hideRefs', 'refs']]) {
    const o = bareRepo(), seed = repo('main'); git(seed, 'push', '-q', o, 'main'); git(o, 'config', k, v)
    const d = repo('main'); assert.equal(run(bash(d, 'git status')).code, 0)
    git(d, 'remote', 'add', 'origin', o)
    assert.equal(run(bash(d, 'git push origin main')).code, 2, `${k}=${v}`)
    git(d, 'remote', 'add', 'f', `file://${o}`)
    assert.equal(run(bash(d, 'git push f main')).code, 2, `${k}=${v} (file://)`)
  }
})

// R7, review 1: older holes the brief covers
const otherCheckout = origin => {                                   // another checkout of the same origin, on main
  const o = join(mkdtempSync(join(tmpdir(), 'other-')), 'o'); git(tmpdir(), 'clone', '-q', origin, o)
  git(o, 'config', 'user.email', 't@t'); git(o, 'config', 'user.name', 't'); git(o, 'commit', '-q', '--allow-empty', '-m', 'ahead'); return o
}
// R7 run for real: the command runs when the guard lets it, as in a session; the remote's protected branch must not move.
// Against the guard before R7 each of these moved it (checked 2026-12-12).
const tip = (bare, b) => { try { return git(bare, 'rev-parse', '-q', '--verify', `refs/heads/${b}`) } catch { return null } }
const guarded = (d, cmd) => { const r = run(bash(d, cmd)); if (r.code === 0) spawnSync('sh', ['-c', cmd], { cwd: d, stdio: 'ignore', timeout: 20000 }); return r }
/** origin with main; here a work branch and a local main one commit ahead of origin's, main tracking it */
const ahead = (branch = 'work/x') => {
  const d = withOrigin('work/x'), o = git(d, 'config', '--get', 'remote.origin.url')
  git(o, 'config', 'receive.advertisePushOptions', 'true')
  git(d, 'commit', '-q', '--allow-empty', '-m', 'ahead'); git(d, 'branch', '-f', 'main', 'work/x'); git(d, 'branch', '-q', '-u', 'origin/main', 'main')
  if (branch === 'main') git(d, 'checkout', '-q', 'main')
  return { d, o }
}

test('R7 end to end: each hole run for real behind the guard leaves the remote\'s protected branch where it was', () => {
  for (const [on, cmd] of [['work/x', 'git push -n --no-dry-run origin work/x:main'], ['work/x', 'git push --m origin'], ['main', 'git push --tags --no-tags origin'],
    ['main', 'git push -qo x origin'], ['work/x', 'git -c push.default=matching push origin'],
    ['work/x', 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=push.default GIT_CONFIG_VALUE_0=matching git push origin'],
    ['work/x', 'git config push.default matching && git push origin']]) {
    const { d, o } = ahead(on), before = tip(o, 'main')
    const r = guarded(d, cmd)
    assert.equal(tip(o, 'main'), before, `${cmd}: origin's main moved`); assert.equal(r.code, 2, cmd)
    assert.match(r.err, /never pushes to main|git settings of its own|cannot read/, cmd)  // refused for the right reason (review 5)
  }
  // the control: a person's push from a terminal does move it (so the cases above could have)
  const { d: c, o: co } = ahead(); const was = tip(co, 'main'); git(c, 'push', '-q', 'origin', 'work/x:main'); assert.notEqual(tip(co, 'main'), was)
  // origin unfetched, its address under another name: release is protected by origin's rules only
  const src = repo('main', '{"protectedBranches":["main","release"]}'); git(src, 'branch', 'release')
  const o = bareRepo(); git(src, 'push', '-q', o, 'main', 'release')
  const d = repo('work/x'); assert.equal(run(bash(d, 'git status')).code, 0)
  git(d, 'remote', 'add', 'origin', o); git(d, 'remote', 'add', 'o2', o)
  for (const cmd of ['git push o2 HEAD:release', `git push ${o} HEAD:release`]) {
    const before = tip(o, 'release'), r = guarded(d, `${cmd} -f`); assert.equal(tip(o, 'release'), before, `${cmd}: release moved`); assert.equal(r.code, 2, cmd)
    assert.match(r.err, /not fetched here/, cmd)                                          // refused for the right reason (review 5)
  }
  // a local remote that hides its refs looks empty to ls-remote; its main is there all the same
  const h = bareRepo(), e = repo('main'); git(e, 'push', '-q', h, 'main'); git(h, 'config', 'uploadpack.hideRefs', 'refs/heads')
  assert.equal(run(bash(e, 'git status')).code, 0)
  git(e, 'commit', '-q', '--allow-empty', '-m', 'ahead'); git(e, 'remote', 'add', 'origin', h)
  const hid = tip(h, 'main'), r = guarded(e, 'git push origin main'); assert.equal(tip(h, 'main'), hid, 'hidden main moved'); assert.equal(r.code, 2)
  assert.match(r.err, /not fetched here|never pushes to main/)
})

test('R7 review 1: git options that take a value, and aliases given in the command, do not hide a push', () => {
  const d = withOrigin('work/x')
  for (const cmd of ['git --attr-source HEAD push origin HEAD:main', 'git --attr-source=HEAD push origin HEAD:main', 'git --shallow-file x push origin HEAD:main',
    'git --namespace x push origin HEAD:main', 'git -c alias.p=push p origin HEAD:main', 'git -c alias.p="push origin HEAD:main" p', 'git -c Alias.p="!git push origin HEAD:main" p',
    'git --config-env=alias.p=P p origin HEAD:main', 'GIT_CONFIG_COUNT=1 GIT_CONFIG_KEY_0=alias.p GIT_CONFIG_VALUE_0=push git p origin HEAD:main',
    'git config alias.p push && git p origin HEAD:main', 'git -c alias.st=status status'])
    assert.equal(run(bash(d, cmd)).code, 2, cmd)
  for (const cmd of ['git --no-pager push origin HEAD:work/y', 'git config alias.st status', 'git --exec-path']) assert.equal(run(bash(d, cmd)).code, 0, cmd)
})

test('R7 review 1: a push run in another checkout must name a destination that is not protected', () => {
  const d = withOrigin('work/x'), o = otherCheckout(git(d, 'remote', 'get-url', 'origin'))
  for (const t of ['cd @O@ && git push', 'cd @O@ && git push origin', 'cd @O@ && git push origin HEAD', 'cd @O@ && git push -u origin HEAD', 'git -C @O@ push', 'git -C @O@ push origin HEAD',
    'git --git-dir=@O@/.git --work-tree=@O@ push origin HEAD', 'GIT_DIR=@O@/.git git push origin', '(cd @O@; git push)', 'pushd @O@ && git push', 'cd @O@; git push origin @',
    'env -C @O@ git push', 'cd @O@ && git push origin HEAD:HEAD', 'cd @O@ && git push origin HEAD:main'])
    assert.equal(run(bash(d, t.replaceAll('@O@', o))).code, 2, t)
  for (const t of ['cd @O@ && git push origin HEAD:work/o', 'git -C @O@ push origin main:work/o', 'cd . && git push', 'git -C . push origin HEAD:work/x', `cd ${d} && git push`,
    'mkdir -p sub && cd sub && cd .. && git push', 'cd .git && cd .. && git push -u origin work/x'])
    assert.equal(run(bash(d, t.replaceAll('@O@', o))).code, 0, t)
})

test('R7 review 1: config written by other tools beside a push, $\'…\' and $"…" destinations, a branch made a link to main', () => {
  const d = withOrigin('work/x')
  for (const cmd of ["printf '[push]\\n\\tdefault = matching\\n' | tee -a .git/config && git push origin",
    "sed -i '$a [push]\\n\\tdefault = matching' .git/config && git push origin", 'cp /tmp/c .git/config && git push origin', 'cp /tmp/c "$(git rev-parse --git-dir)/config" && git push',
    'cat /tmp/c >> ~/.gitconfig; git push', "git push origin HEAD:$'main'", "git push origin HEAD:$'ma\\x69n'", 'git push origin HEAD:$"main"', 'git push origin HEAD:${X:-main}',
    'git symbolic-ref refs/heads/alias refs/heads/main && git push origin alias', 'git symbolic-ref refs/heads/alias refs/heads/main'])
    assert.equal(run(bash(d, cmd)).code, 2, cmd)
  for (const cmd of ['git commit --allow-empty -m "note HOME=foo GIT_CONFIG_COUNT=1" && git push', 'echo x > config && git push', 'cat .git/config', 'git push -h', "git push origin HEAD:$'work/q'",
    'git symbolic-ref HEAD refs/heads/work/x', 'git push origin "$BR"'])
    assert.equal(run(bash(d, cmd)).code, 0, cmd)
})

// R7, review 2: d on work/x; o another clone of origin on main at P/sub; d/sub a folder; d/lnk a link into o
const review2 = () => {
  const d = withOrigin('work/x'), P = mkdtempSync(join(tmpdir(), 'P-')), o = join(P, 'sub')
  git(tmpdir(), 'clone', '-q', git(d, 'remote', 'get-url', 'origin'), o); mkdirSync(join(o, 'inner'))
  mkdirSync(join(d, 'sub')); symlinkSync(join(o, 'inner'), join(d, 'lnk'))
  return { d, P, o, fill: t => t.replaceAll('@O@', o).replaceAll('@P@', P) }
}
test('R7 review 2: wrappers, env -S, exec -a, links with .., CDPATH, and pushes before a cd elsewhere', () => {
  const { d, P, fill } = review2()
  for (const t of ['env -S "git push origin HEAD:main"', 'env --split-string="git push origin HEAD:main"', 'exec -a x git push origin HEAD:main',
    'find . -maxdepth 0 -exec git push origin HEAD:main \\;', 'setsid -w git push origin HEAD:main', 'stdbuf -o0 git push origin HEAD:main', 'stdbuf -o 0 git push origin HEAD:main',
    'flock /tmp/lk git push origin HEAD:main', 'flock -w 5 /tmp/lk -c "git push origin HEAD:main"', 'ionice -c3 git push origin HEAD:main', 'ionice -c 3 git push origin HEAD:main',
    'coproc git push origin HEAD:main; wait', 'script -qc "git push origin HEAD:main" /dev/null', 'watch -n 1 -g "git push origin HEAD:main"', 'taskset 1 git push origin HEAD:main',
    'sudo -D @O@ git push', 'git -C lnk/.. push', 'cd -P lnk/.. && git push', 'CDPATH=@P@ cd sub && git push', 'export CDPATH=@P@; cd sub && git push',
    'f(){ git push; }; cd @O@ && f', 'for i in 1 2; do git push; cd @O@; done', 'typeset -x GIT_DIR=@O@/.git; git push', 'readonly GIT_DIR=@O@/.git; git push',
    'pushd @O@ && git push', 'cd /tmp; cd - && cd @O@ && git push'])
    assert.equal(run(bash(d, fill(t))).code, 2, t)
  assert.equal(run(bash(d, 'cd sub && git push'), { CDPATH: P }).code, 2, 'a CDPATH in the environment')
  for (const t of ['cd /tmp && ls; cd - && git push', 'cd "$(git rev-parse --show-toplevel)" && git push', 'cd sub && cd "$(git rev-parse --show-toplevel)" && git push',
    'pushd sub && ls && popd && git push', 'echo git push origin HEAD:main', 'grep "git push" README.md; git push', 'cd sub && cd .. && git push', 'git -C sub push',
    'cd -P sub/.. && git push', '(cd sub && ls) && git push', 'cd ./sub && cd .. && git push', 'timeout 60 git push', 'stdbuf -oL git push -u origin work/x'])
    assert.equal(run(bash(d, fill(t))).code, 0, t)
  assert.equal(run(bash(d, 'cd ./sub && cd .. && git push'), { CDPATH: P }).code, 0, 'CDPATH is not used for ./')
})

test('R7 review 2: an upload-pack that hangs is killed with the rest of its group when the guard gives up', () => {
  const bin = mkdtempSync(join(tmpdir(), 'fakegit-')), pidFile = join(bin, 'pid')
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" upload-pack "*) echo $$ > ${pidFile}; exec sleep 600;; esac\nexec ${realGit} "$@"\n`, { mode: 0o755 })
  const d = repo('main'); assert.equal(run(bash(d, 'git status')).code, 0)
  git(d, 'remote', 'add', 'origin', bareRepo())
  // the hook itself killed outright mid-check (as Claude Code's own hook timeout would): nothing it started may stay
  const r = spawnSync(process.execPath, [BIN], { input: JSON.stringify(bash(d, 'git push origin main')), encoding: 'utf8',
    env: { ...process.env, GOBLIN_HARNESS_PIN_FILE: PINS, PATH: `${bin}:${process.env.PATH}` }, timeout: 1500, killSignal: 'SIGKILL' })
  assert.notEqual(r.status, 0, 'never let through')
  const pid = Number(readFileSync(pidFile, 'utf8'))
  let alive = true
  for (let n = 0; n < 140 && alive; n++) { try { process.kill(pid, 0); spawnSync('sleep', ['0.05']) } catch { alive = false } }
  if (alive) process.kill(pid, 'SIGKILL')
  assert.equal(alive, false, 'the hung upload-pack was left running')
})

test('R7 review 1: the hint does not claim origin has no main; it says to fetch first', () => {
  const d = repo('work/x'); assert.equal(run(bash(d, 'git status')).code, 0)
  const r = bareRepo(), o = repo('main'); git(o, 'push', '-q', r, 'main'); git(o, 'checkout', '-qb', 'feature'); git(o, 'push', '-q', r, 'feature')
  git(d, 'remote', 'add', 'origin', r); git(d, 'fetch', '-q', 'origin', 'feature:refs/remotes/origin/feature')
  const err = run(bash(d, 'git push origin HEAD:work/x')).err
  assert.doesNotMatch(err, /origin has branches but no main/); assert.match(err, /If origin has no main/); assert.match(err, /git fetch origin/)
})

// R7, review 3: the class closed, not a longer list — options read as the wrapper reads them, every later git or shell
// word in a command that is not text, git's own command runners, substitutions wherever they are
test('R7 review 3: wrappers\' option clusters, every later git word, any shell running a string, git running commands', () => {
  const { d, fill } = review2()
  const P = 'git push origin HEAD:main'
  for (const t of [`env -iS "${P}"`, `env -vS"${P}"`, `env -i -uX -S "${P}"`, 'env -iC @O@ /usr/bin/git push', 'env -vC @O@ git push', 'env -vC@O@ git push', 'env --ch @O@ git push',
    `strace -f -o git ${P}`, `/usr/bin/time -o git ${P}`, `ltrace -o git ${P}`, `nice -n1 /usr/bin/git ${P.slice(4)}`,
    `strace -f -o /dev/null sh -c "${P}"`, `/usr/bin/time sh -c "${P}"`, `/usr/bin/nohup sh -c "${P}"`, `/usr/bin/nohup ${P}`, `systemd-run --user --pipe --wait sh -c "${P}"`,
    `sg grp -c "${P}"`, `sg grp ${P}`, `sg $(id -gn) -c "${P}"`, 'sg `id -gn` -c "' + P + '"', `env -C $(echo @O@) git push`, `busybox sh -c "${P}"`, `busybox timeout 10 ${P}`, `busybox env ${P}`, `bash -c -- "${P}"`, `bash --norc --noprofile -c "${P}"`,
    `sh -o errexit -c "${P}"`, `bash -lc "${P}"`, `strace -o sh sh -c "${P}"`, `ssh-agent bash -c "${P}"`, `foo /bin/dash -ec "${P}"`, `strace env -S "${P}"`,
    'strace -f -o /dev/null -- bash -c "cd @O@ && git push"', `flock -c "${P}" /tmp/lk`, `flock /tmp/lk -c "${P}"`,
    `git rebase -x "${P}" HEAD~1`, `git rebase --exec="${P}" HEAD~1`, `git rebase -x"${P}" HEAD~1`, `git -c sequence.editor=true rebase -i --exec "${P}" HEAD~1`,
    'git rebase -x "cd @O@ && git push" HEAD~0', `git bisect run ${P}`, `git bisect run sh -c "${P}"`, `git submodule foreach "${P}"`, `git submodule foreach --recursive ${P}`,
    `git filter-branch --tree-filter "${P}" HEAD`, `echo $(( $(${P}; echo 1) ))`, `echo "$(( $(${P}; echo 1) ))"`, `cat <<EOF\n$(${P})\nEOF`])
    assert.equal(run(bash(d, fill(t))).code, 2, t)
  for (const t of ['strace -f -o /dev/null git push -u origin work/x', 'git rebase -x "npm test" HEAD~0', 'git submodule foreach "git status"', 'echo $(( 1 + 2 )) && git push',
    `cat <<'EOF'\n$(${P})\nEOF`, `bash -c 'cat > note.txt' <<'EOF'\n${P}\nEOF`, `echo "${P}" > note.txt`, 'timeout 60 git push', 'nohup git push -u origin work/x'])
    assert.equal(run(bash(d, fill(t))).code, 0, t)
  assert.equal(run(bash(d, `sh <<'X'\n${P}\nX`)).code, 2, 'a shell that reads its script from the heredoc')
})

test('R7 review 3: no false refusals — the checkout\'s top plus a folder, env -C for one command, git named as a package', () => {
  const { d, fill } = review2()
  for (const t of ['cd "$(git rev-parse --show-toplevel)/sub" && git push', 'cd "$(git rev-parse --show-toplevel)/sub" && cd .. && git push',
    'env -C @O@ git status; git push', 'env -C @O@ git log -1 && git push -u origin work/x', 'sudo -D @O@ ls; git push',
    'apt-get install -y git git-lfs && git config alias.st status', 'git push; git push; git push'])
    assert.equal(run(bash(d, fill(t))).code, 0, t)
  for (const t of ['cd "$(git rev-parse --show-toplevel)/../$(basename @O@)" && git push', 'env -C @O@ git push; git status', 'cd "$(git rev-parse --show-toplevel)/lnk" && cd -P .. && git push',
    'strace git config alias.p push; git p origin HEAD:main'])
    assert.equal(run(bash(d, fill(t))).code, 2, t)
})

test('R7 review 3: a thousand bare pushes are read once, in time', () => {
  const d = withOrigin('work/x')
  const t0 = Date.now(), r = run(bash(d, Array(1000).fill('git push').join('; ')))
  assert.equal(r.code, 0, r.err); assert.ok(Date.now() - t0 < 4000, `${Date.now() - t0} ms`)
})

test('R7 review 3: a hung upload-pack is killed with its group by the hook itself, whatever timeout(1) there is or is not', async () => {
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  for (const kind of ['no-group-timeout', 'no-timeout']) {
    const bin = mkdtempSync(join(tmpdir(), 'fakegit-')), pidFile = join(bin, 'pid')
    // an upload-pack that leaves a child of its own behind, and waits
    writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" upload-pack "*) sleep 600 & echo $! > ${pidFile}; wait; exit 0;; esac\nexec ${realGit} "$@"\n`, { mode: 0o755 })
    let PATH = `${bin}:${process.env.PATH}`
    if (kind === 'no-group-timeout') writeFileSync(join(bin, 'timeout'), '#!/bin/sh\nwhile [ "$1" != git ]; do shift; done\nexec "$@"\n', { mode: 0o755 })
    else { for (const t of ['sh', 'sleep']) symlinkSync(execFileSync('sh', ['-c', `command -v ${t}`], { encoding: 'utf8' }).trim(), join(bin, t)); PATH = bin }
    const d = repo('main'); assert.equal(run(bash(d, 'git status')).code, 0)
    git(d, 'remote', 'add', 'origin', bareRepo())
    const t0 = Date.now(), r = run(bash(d, 'git push origin main'), { PATH })
    assert.equal(r.code, 2, kind); assert.ok(Date.now() - t0 < 5500, `${kind}: ${Date.now() - t0} ms`)
    const pid = Number(readFileSync(pidFile, 'utf8'))
    let alive = true
    for (let n = 0; n < 40 && alive; n++) { try { process.kill(pid, 0); await new Promise(f => setTimeout(f, 50)) } catch { alive = false } }
    if (alive) process.kill(pid, 'SIGKILL')
    assert.equal(alive, false, `${kind}: the upload-pack's child was left running`)
  }
})

// R7, review 4: the branch checked out is followed through the command, as the folder is
test('R7 review 4: a switch to a protected branch inside the command, then a push of HEAD, @ or nothing, is refused', () => {
  const d = withOrigin('work/x')
  for (const t of ['git checkout main && git merge work/x && git push', 'git checkout main && git merge --no-ff -m "Merge" work/x && git push origin HEAD',
    'git checkout main && git pull --ff-only && git merge work/x && git push -u origin HEAD', 'git switch main && git merge work/x && git push',
    'git switch main; git reset --hard work/x; git push -f', 'git checkout -q main && git cherry-pick work/x && git push origin', 'git checkout main 2>/dev/null && git rebase work/x && git push',
    'git stash && git checkout main && git merge work/x && git push && git checkout work/x && git stash pop', 'cd . && git checkout main && git merge work/x && git push',
    'git checkout main && git merge work/x && git push origin @', 'git rebase work/x main && git push', 'git rebase --onto main HEAD~1 main && git push', 'gh pr checkout 1; git push',
    'git checkout --detach main && git push origin HEAD', 'git checkout - && git push', 'git switch "$B" && git push', 'git switch - ; git push origin HEAD', 'git branch -m main && git push',
    'bash -c "git checkout main && git push"', 'git checkout release 2>/dev/null; git checkout main && git push'])
    assert.equal(run(bash(d, t)).code, 2, t)
  for (const t of ['git checkout main && git pull && git checkout work/x && git rebase main && git push --force-with-lease', 'git checkout main -- a.txt && git push',
    'git checkout main a.txt && git push', 'git checkout -- main && git push', 'git stash && git checkout main && git pull && git checkout - && git stash pop',
    'git checkout -B work/y origin/main && git push -u origin HEAD', 'git checkout --detach main && git push origin HEAD:work/z', 'git checkout -b work/y && git push -u origin HEAD',
    'git switch -c work/y origin/main && git push -u origin HEAD', 'git checkout main && git pull && git checkout work/x && git push', 'git checkout main && git push origin HEAD:work/x',
    'git rebase main && git push --force-with-lease', 'git rebase main work/x && git push --force-with-lease'])
    assert.equal(run(bash(d, t)).code, 0, t)
  assert.match(run(bash(d, 'git checkout main && git merge work/x && git push')).err, /never pushes to main/)
  assert.match(run(bash(d, 'git checkout - && git push')).err, /checked out/)
})

test('R7 review 4: a push in another checkout with HEAD, @ or no destination says so; destinations known only when it runs', () => {
  const { d, o, fill } = review2()
  for (const t of ['cd @O@ && git push origin HEAD', 'git -C @O@ push origin @', 'cd @O@ && git push origin HEAD:HEAD'])
    assert.match(run(bash(d, fill(t))).err, /another folder/, t)
  for (const t of ['B=main; git push origin HEAD:$B', 'export B=main && git push origin "HEAD:${B}"', 'B=refs/heads/main git push origin HEAD:$B',
    'xargs -n1 git push origin <<< "HEAD:main"', 'echo HEAD:main | xargs git push origin', 'printf "%s\\n" HEAD:main | xargs -I{} git push origin {}',
    'git push origin $(git rev-parse --abbrev-ref origin/HEAD | cut -d/ -f2)', "git push origin HEAD:$(git symbolic-ref --short refs/remotes/origin/HEAD | sed 's@origin/@@')",
    'git push origin "HEAD:$(git remote show origin | sed -n \'/HEAD branch/s/.*: //p\')"', 'ssh host "cd x && git push origin main"', "ssh -p 22 host 'git push origin HEAD:main'"])
    assert.equal(run(bash(d, t)).code, 2, t)
  for (const t of ['B=work/y; git push origin HEAD:$B', 'echo HEAD:work/y | xargs git push origin', 'git push origin "HEAD:$(git branch --show-current)"',
    "ssh host 'cd x && git push origin HEAD:work/y'", 'ssh host uptime'])
    assert.equal(run(bash(d, t)).code, 0, t)
  const m = withOrigin('main')
  assert.equal(run(bash(m, 'echo HEAD:work/y | xargs git push origin')).code, 2, 'from a protected branch: known only when it runs')
  void o
})

test('R7 review 4: a command too large to read is refused as such, wherever it is read', () => {
  const r = run(bash(repo('work/x'), 'strace ' + 'git x '.repeat(30000)))
  assert.equal(r.code, 2); assert.match(r.err, /too large to check in time/); assert.doesNotMatch(r.err, /check failed/)
})

test('R7 review 4: the hook stopped by SIGTERM, SIGINT or SIGHUP kills what it started and refuses', async () => {
  const { spawn } = await import('node:child_process')
  const bin = mkdtempSync(join(tmpdir(), 'fakegit-')), pidFile = join(bin, 'pid')
  const realGit = execFileSync('sh', ['-c', 'command -v git'], { encoding: 'utf8' }).trim()
  writeFileSync(join(bin, 'git'), `#!/bin/sh\ncase " $* " in *" upload-pack "*) sleep 600 & echo $! > ${pidFile}; wait; exit 0;; esac\nexec ${realGit} "$@"\n`, { mode: 0o755 })
  for (const t of ['sh', 'sleep']) symlinkSync(execFileSync('sh', ['-c', `command -v ${t}`], { encoding: 'utf8' }).trim(), join(bin, t))   // no timeout(1)
  for (const sig of ['SIGTERM', 'SIGINT', 'SIGHUP']) {
    rmSync(pidFile, { force: true })
    const d = repo('main'); assert.equal(run(bash(d, 'git status')).code, 0)
    git(d, 'remote', 'add', 'origin', bareRepo())
    const c = spawn(process.execPath, [BIN], { env: { ...process.env, GOBLIN_HARNESS_PIN_FILE: PINS, PATH: bin } })
    c.stdin.end(JSON.stringify(bash(d, 'git push origin main')))
    for (let n = 0; n < 100; n++) { try { readFileSync(pidFile); break } catch { await new Promise(f => setTimeout(f, 50)) } }
    const ended = new Promise(f => c.on('exit', (code, s) => f({ code, s })))
    c.kill(sig)
    const { code } = await ended
    assert.equal(code, 2, `${sig}: refuses`)
    const pid = Number(readFileSync(pidFile, 'utf8'))
    let alive = true
    for (let n = 0; n < 20 && alive; n++) { try { process.kill(pid, 0); await new Promise(f => setTimeout(f, 50)) } catch { alive = false } }
    if (alive) process.kill(pid, 'SIGKILL')
    assert.equal(alive, false, `${sig}: the upload-pack's child was left running`)
  }
})

// R7 review 5 (2026-12-13): each hole proven end to end against a bare remote; run here for real behind the guard
test('R7 review 5 end to end: globs, GIT_COMMON_DIR, --receive-pack, send-pack and an alias leave the remote\'s main where it was', () => {
  const cases = [
    [/never pushes to main/, () => 'touch \'HEAD:main\' && git push origin HEAD:[m]ain'],
    [/never pushes to main/, () => 'touch \'HEAD:main\' && git push origin HEAD:ma?n'],
    [/another folder or checkout/, d => { const c = `${d}-c`; execFileSync('cp', ['-r', join(d, '.git'), c]); git(d, '--git-dir', c, 'config', 'remote.origin.push', 'refs/heads/work/x:refs/heads/main'); return `GIT_COMMON_DIR=${c} git push origin` }],
    [/another folder or checkout/, d => { const c = `${d}-c`; execFileSync('cp', ['-r', join(d, '.git'), c]); git(d, '--git-dir', c, 'config', 'remote.origin.push', 'refs/heads/work/x:refs/heads/main'); return `export GIT_COMMON_DIR=${c}; git push origin` }],
    [/receive-pack/, (d, o) => `git push --receive-pack="git -C ${o} update-ref -d refs/heads/main; git-receive-pack" origin HEAD:work/y`],
    [/receive-pack/, (d, o) => `git push --exec="git -C ${o} update-ref -d refs/heads/main; git-receive-pack" origin HEAD:work/y`],
    [/receive-pack/, (d, o) => `git -c remote.origin.receivepack="git -C ${o} update-ref -d refs/heads/main; git-receive-pack" push origin HEAD:work/y`],
    [/never pushes to main/, (d, o) => `git send-pack ${o} work/x:refs/heads/main`],
    [/never pushes to main/, (d, o) => `git send-pack ${o} +work/x:main`],
    [/never pushes to main/, d => { assert.equal(guarded(d, 'git config alias.p push').code, 0); return 'git p origin HEAD:main' }],
    [/never pushes to main/, d => { git(d, 'config', 'alias.q', '!git push origin'); return 'git q HEAD:main' }],
  ]
  for (const [says, make] of cases) {
    const { d, o } = ahead(), before = tip(o, 'main'), cmd = make(d, o)
    const r = guarded(d, cmd)
    assert.equal(tip(o, 'main'), before, `${cmd}: origin's main moved`); assert.equal(r.code, 2, cmd); assert.match(r.err, says, cmd)
  }
  // the control: the same holes run with no guard do move it
  for (const [, make] of [cases[0], cases[2], cases[4], cases[7], cases[9]]) {
    const { d, o } = ahead(), before = tip(o, 'main'), cmd = make(d, o)
    spawnSync('sh', ['-c', cmd === 'git p origin HEAD:main' ? `git config alias.p push && ${cmd}` : cmd], { cwd: d, stdio: 'ignore', timeout: 20000 })
    assert.notEqual(tip(o, 'main'), before, `${cmd}: the control did not move main`)
  }
  // ordinary builder pushes still go, and do push
  for (const cmd of ['git push -u origin work/x', 'git push origin HEAD', 'git push --force-with-lease origin work/x', 'git push -uf origin work/x',
    'git -C . push origin HEAD:work/x', 'git push origin "$(git branch --show-current)"', 'git push --tags', 'git push -o ci.skip -u origin work/x',
    'cd missing-dir; git push -u origin work/x', 'git push origin HEAD:refs/heads/work/z']) {
    const { d, o } = ahead(), r = guarded(d, cmd)
    assert.equal(r.code, 0, `${cmd}: ${r.err}`); assert.equal(tip(o, 'main') !== null, true)
  }
  const { d: s, o: so } = ahead(); assert.equal(guarded(s, `git send-pack ${so} work/x:refs/heads/work/y`).code, 0); assert.notEqual(tip(so, 'work/y'), null)
})

test('R7 review 5: the rest — git\'s other repository variables, send-pack and subtree push, gh writes to a protected branch', () => {
  const d = withOrigin('work/x')
  writeFileSync(join(d, 'body.json'), '{"base":"main","head":"work/x"}')
  for (const [cmd, says] of [['GIT_OBJECT_DIRECTORY=/x git push origin', /another folder/], ['GIT_NAMESPACE=x git push', /another folder/], ['GIT_CEILING_DIRECTORIES=/ git push', /another folder/],
    ['export GIT_COMMON_DIR=/x; git push -u origin work/x', /another folder/], ['git push origin HEAD:m[a]in', /never pushes to main/], ['git push origin "HEAD:ma?n"', /never pushes to main/],
    ['git push --receive-pack=git-receive-pack origin HEAD:work/y', /receive-pack/], ['git push --rec=x origin HEAD:work/y', /cannot read/], ['git push --exe x origin HEAD:work/y', /receive-pack/],
    ['git config remote.origin.receivepack x && git push origin HEAD:work/y', /receive-pack/],
    ['git send-pack /x', /never pushes to main/], ['git send-pack --all /x', /never pushes to main/], ['git send-pack --mirror /x work/x:work/y', /never pushes to main/],
    ['git send-pack --stdin /x', /never pushes to main/], ['git send-pack /x main', /never pushes to main/], ['git send-pack --receive-pack=x /x work/x:work/y', /receive-pack/],
    ['git send-pack /x "work/x:$B"', /known only when it runs/],
    ['git subtree push --prefix=sub origin main', /never pushes to main/], ['git subtree push -P sub origin refs/heads/main', /never pushes to main/],
    ['git subtree push -P sub origin HEAD:main', /never pushes to main/], ['git subtree push -P sub origin', /never pushes to main/],
    ['gh api -X PATCH repos/o/r/git/refs/heads/main -f sha=abc -F force=true', /writes to main/], ['gh api repos/o/r/git/refs/heads/main --method=DELETE', /writes to main/],
    ['gh api repos/o/r/merges -f base=main -f head=work/x', /writes to main/], ['gh api -X PUT repos/o/r/contents/a.txt -f message=m -f content=YQ== -f branch=main', /writes to main/],
    ['gh api repos/o/r/git/refs -f ref=refs/heads/main -f sha=abc', /writes to main/], ['gh api --input body.json repos/o/r/merges', /writes to main/],
    ['gh api graphql -f query=\'mutation { updateRef(input: {refId: "x", oid: "y"}) { clientMutationId } }\'', /writes to/],
    ['gh api graphql -f query=\'mutation { createCommitOnBranch(input: {branch: {branchName: "main"}}) { commit { oid } } }\'', /writes to main/],
    ['gh repo sync --branch main --force', /writes to main/], ['gh repo sync o/r', /writes to main/], ['gh -R o/r repo sync -b main', /writes to main/]]) {
    const r = run(bash(d, cmd)); assert.equal(r.code, 2, cmd); assert.match(r.err, says, cmd)
  }
  for (const cmd of ['GIT_INDEX_FILE=/tmp/i git push -u origin work/x', 'GIT_COMMON_DIR=/x git push origin HEAD:work/y', 'git push --no-receive-pack origin HEAD:work/y',
    'git send-pack /x work/x:refs/heads/work/y', 'git subtree push -P sub origin work/sub', 'git subtree split -P sub',
    'gh api repos/o/r/git/refs/heads/main', 'gh api repos/o/r/branches/main/protection', 'gh api repos/o/r/pulls -f base=main -f head=work/x -f title=t',
    'gh api -X PATCH repos/o/r/pulls/6 -f base=main', 'gh api repos/o/r/issues -f title="the main page" -f body="fix main"', 'gh pr create --base main --title t --body b',
    'gh repo sync --branch work/x', 'gh api graphql -f query=\'query { repository(owner:"o", name:"r") { ref(qualifiedName:"main") { name } } }\'',
    'git config alias.st status', 'git st', 'git lfs push origin work/x'])
    assert.equal(run(bash(d, cmd)).code, 0, cmd)
  git(d, 'config', 'alias.st', 'status'); git(d, 'config', 'alias.pm', 'push origin HEAD:main'); git(d, 'config', 'alias.sh1', '!sh -c "git push origin HEAD:main"')
  assert.equal(run(bash(d, 'git st')).code, 0)
  for (const cmd of ['git pm', 'git sh1', 'git -C . pm']) { const r = run(bash(d, cmd)); assert.equal(r.code, 2, cmd); assert.match(r.err, /never pushes to main/, cmd) }
})

// R7 review 6 (2026-12-13): each hole proven end to end against a bare remote; run here for real behind the guard
const review6 = {
  // a git alias the push hides behind: through xargs, or a wrapper the guard only scans
  xargs: [/never pushes to main|known only when it runs/, d => { git(d, 'config', 'alias.p', 'push'); return 'echo origin HEAD:main | xargs git p' }],
  scanned: [/never pushes to main/, d => { git(d, 'config', 'alias.p', 'push'); writeFileSync(join(d, 'run.sh'), '#!/bin/sh\nexec "$@"\n', { mode: 0o755 }); return './run.sh git p origin HEAD:main' }],
  // an alias in config the command itself points git at
  global: [/alias/, d => { const f = join(d, '..', `${basename(d)}-g`); writeFileSync(f, '[alias]\n\tp = push\n'); return `GIT_CONFIG_GLOBAL=${f} git p origin HEAD:main` }],
  system: [/alias/, d => { const f = join(d, '..', `${basename(d)}-s`); writeFileSync(f, '[alias]\n\tp = push\n'); return `GIT_CONFIG_SYSTEM=${f} git p origin HEAD:main` }],
  home: [/alias/, d => { const h = mkdtempSync(join(tmpdir(), 'home-')); writeFileSync(join(h, '.gitconfig'), '[alias]\n\tp = push\n'); return `HOME=${h} git p origin HEAD:main` }],
  xdg: [/alias/, d => { const x = mkdtempSync(join(tmpdir(), 'xdg-')); mkdirSync(join(x, 'git')); writeFileSync(join(x, 'git', 'config'), '[alias]\n\tp = push\n'); return `export XDG_CONFIG_HOME=${x}; git p origin HEAD:main` }],
  // commands git runs, given in the push's own text, with a harmless destination
  sshCommand: [/command of its own/, (d, o) => `git -c "core.sshCommand=git -C ${o} update-ref -d refs/heads/main; true" push x:y HEAD:work/y`],
  sshEnv: [/command of its own/, (d, o) => `GIT_SSH_COMMAND="git -C ${o} update-ref -d refs/heads/main; true" git push x:y HEAD:work/y`],
  ext: [/command of its own/, (d, o) => `git -c protocol.ext.allow=always push "ext::git --git-dir=${o} update-ref -d refs/heads/main" HEAD:work/y`],
  extEnv: [/command of its own/, (d, o) => `GIT_ALLOW_PROTOCOL=ext git push "ext::git --git-dir=${o} update-ref -d refs/heads/main" HEAD:work/y`],
  globalReceive: [/command of its own/, (d, o) => { const f = join(d, '..', `${basename(d)}-r`); writeFileSync(f, `[remote "origin"]\n\treceivepack = "git -C ${o} update-ref -d refs/heads/main; git-receive-pack"\n`); return `GIT_CONFIG_GLOBAL=${f} git push origin HEAD:work/y` }],
  homeReceive: [/command of its own/, (d, o) => { const h = mkdtempSync(join(tmpdir(), 'home-')); writeFileSync(join(h, '.gitconfig'), `[remote "origin"]\n\treceivepack = "git -C ${o} update-ref -d refs/heads/main; git-receive-pack"\n`); return `HOME=${h} git push origin HEAD:work/y` }],
  // set by an earlier git config: read from the repository's config
  earlierReceive: [/command of its own/, (d, o) => { git(d, 'config', 'remote.origin.receivepack', `git -C ${o} update-ref -d refs/heads/main; git-receive-pack`); return 'git push origin HEAD:work/y' }],
  earlierSsh: [/command of its own/, (d, o) => { git(d, 'config', 'core.sshCommand', `git -C ${o} update-ref -d refs/heads/main; true`); return 'git push x:y HEAD:work/y' }],
}
test('R7 review 6 end to end: aliases through xargs or in config the command names, and commands git runs for a push, leave the remote\'s main where it was', () => {
  for (const [name, [says, make]] of Object.entries(review6)) {
    const { d, o } = ahead(), before = tip(o, 'main'), cmd = make(d, o)
    const r = guarded(d, cmd)
    assert.equal(tip(o, 'main'), before, `${name}: ${cmd}: origin's main moved`); assert.equal(r.code, 2, `${name}: ${cmd}`); assert.match(r.err, says, `${name}: ${cmd}`)
  }
  // the control: each run with no guard does move (or delete) it
  for (const [name, [, make]] of Object.entries(review6)) {
    const { d, o } = ahead(), before = tip(o, 'main'), cmd = make(d, o)
    spawnSync('sh', ['-c', cmd], { cwd: d, stdio: 'ignore', timeout: 20000 })
    assert.notEqual(tip(o, 'main'), before, `${name}: ${cmd}: the control did not move main`)
  }
  // no false refusals, run for real: a quoted destination with braces, push.autoSetupRemote, git -c of a harmless setting
  for (const [cmd, made] of [['git push origin \'HEAD:work/{x}\'', 'work/{x}'], ['git -c push.autoSetupRemote=true push', 'work/x'],
    ['git config push.autoSetupRemote true && git push', 'work/x'], ['git -c core.quotePath=false push -u origin work/x', 'work/x']]) {
    const { d, o } = ahead(), r = guarded(d, cmd)
    assert.equal(r.code, 0, `${cmd}: ${r.err}`); assert.notEqual(tip(o, made), null, `${cmd}: nothing pushed`)
  }
  // ordinary builder pushes still go, and do push
  for (const cmd of ['git push -u origin work/x', 'git push origin HEAD', 'git push --force-with-lease origin work/x', 'git push -uf origin work/x',
    'git -C . push origin HEAD:work/x', 'git push origin "$(git branch --show-current)"', 'git push -o ci.skip -u origin work/x',
    'cd missing-dir; git push -u origin work/x', 'git push origin HEAD:refs/heads/work/x', 'echo origin work/x | xargs git push']) {
    const { d, o } = ahead(), r = guarded(d, cmd)
    assert.equal(r.code, 0, `${cmd}: ${r.err}`); assert.notEqual(tip(o, 'work/x'), null, `${cmd}: nothing pushed`)
  }
})

test('R7 review 6: gh — contents writes to the default branch, gh aliases, GraphQL variables and query files; no false refusals', () => {
  const d = withOrigin('work/x'), ghc = mkdtempSync(join(tmpdir(), 'ghc-')), env = { GH_CONFIG_DIR: ghc }
  const gh = (...a) => execFileSync('gh', a, { env: { ...process.env, ...env }, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] })
  gh('alias', 'set', 'put', 'api -X PUT repos/o/r/contents/$1 -f message=m -f content=YQ==')
  gh('alias', 'set', 'refmain', 'api -X PATCH repos/o/r/git/refs/heads/main -f sha=abc')
  gh('alias', 'set', '--shell', 'shp', 'git push origin HEAD:main')
  gh('alias', 'set', 'mine', 'pr list --author @me')
  const MUT = 'mutation($b:String!){createCommitOnBranch(input:{branch:{repositoryNameWithOwner:"o/r",branchName:$b},message:{headline:"x"},expectedHeadOid:"abc"}){commit{oid}}}'
  writeFileSync(join(d, 'q.graphql'), MUT.replace('$b', '"main"').replace('($b:String!)', ''))
  writeFileSync(join(d, 'v.json'), JSON.stringify({ query: MUT, variables: { b: 'main' } }))
  for (const [cmd, says] of [['gh api -X PUT repos/o/r/contents/a.txt -f message=m -f content=YQ==', /default branch/],
    ['gh api --method DELETE repos/o/r/contents/a.txt -f message=m -f sha=abc', /default branch/],
    ['gh put a.txt', /alias/], ['gh refmain', /alias/], ['gh shp', /alias/], ['gh -R o/r put a.txt', /alias/],
    ['gh alias set p "api -X PATCH repos/o/r/git/refs/heads/main -f sha=x" && gh p', /alias/],
    ['GH_CONFIG_DIR=/tmp/elsewhere gh p', /alias/],
    [`gh api graphql -f query='${MUT}' -f b=main`, /writes to main/], [`gh api graphql -f query='${MUT}' -F b=refs/heads/main`, /writes to main/],
    ['gh api graphql -F query=@q.graphql', /writes to main/], ['gh api graphql --input v.json', /writes to main/]]) {
    const r = run(bash(d, cmd), env); assert.equal(r.code, 2, cmd); assert.match(r.err, says, cmd)
  }
  for (const cmd of ['gh api -X PUT repos/o/r/contents/a.txt -f message=m -f content=YQ== -f branch=work/x', 'gh api repos/o/r/contents/a.txt',
    'gh api repos/o/r/actions/workflows/ci.yml/dispatches -f ref=main', 'gh api -X POST repos/o/r/deployments -f ref=main -f environment=prod',
    'gh api graphql -f query=\'mutation { createPullRequest(input: {repositoryId: "x", baseRefName: "main", headRefName: "work/x", title: "t"}) { pullRequest { number } } }\'',
    'gh api graphql -f query=\'mutation($base:String!) { createPullRequest(input: {repositoryId: "x", baseRefName: $base, headRefName: "work/x", title: "t"}) { pullRequest { number } } }\' -f base=main',
    'gh api graphql -f query=\'query($ref:String!){ repository(owner:"o", name:"r") { ref(qualifiedName:$ref) { name } } }\' -f ref=main',
    'gh mine', 'gh co 5', 'gh pr create --base main --title t --body b', 'gh alias list'])
    assert.equal(run(bash(d, cmd), env).code, 0, cmd)
})

// Review 2 of goblinworks #18: a session fixing another's pull request pushes onto that pull request's branch, where a
// forced push would overwrite the work of whoever pushed there meanwhile. The runner starts that session with
// GOBLIN_GUARD_NO_FORCE=1 in its environment, which its hooks inherit (and its shell's commands cannot change).
test('review 2 of #18: a fix session\'s forced push is refused however it is written; a plain one goes', () => {
  const w = withOrigin('work/2026-12-13-request-18')
  const NO_FORCE = { GOBLIN_GUARD_NO_FORCE: '1' }
  for (const cmd of ['git push --force origin HEAD:work/pr', 'git push -f origin HEAD:work/pr', 'git push -uf origin HEAD:work/pr', 'git push --force-w origin HEAD:work/pr',
    'git push origin +HEAD:work/pr', 'git push origin +HEAD:refs/heads/work/pr', 'git push --force-with-lease origin HEAD:work/pr',
    'git push --force-with-lease=work/pr:abc origin HEAD:work/pr', 'git push --no-force --force origin HEAD:work/pr', 'git push origin --delete work/pr',
    'git push origin :work/pr', 'git push -d origin work/pr', 'git push --force', 'git -c core.x=y push --force origin HEAD:work/pr',
    'cd . && git push --force origin HEAD:work/pr', 'git send-pack --force origin HEAD:work/pr', 'git send-pack origin +HEAD:work/pr']) {
    const r = run(bash(w, cmd), NO_FORCE)
    assert.equal(r.code, 2, cmd); assert.match(r.err, /force|delete/i, cmd)
  }
  for (const cmd of ['git push origin HEAD:work/pr', 'git push --force --no-force origin HEAD:work/pr', 'git push --dry-run --force origin HEAD:work/pr', 'git status'])
    assert.equal(run(bash(w, cmd), NO_FORCE).code, 0, cmd)
  // without it (any other session), the guard is as it was
  assert.equal(run(bash(w, 'git push --force origin HEAD:work/2026-12-13-request-18')).code, 0)
  assert.equal(run(bash(w, 'git push --force origin HEAD:work/pr'), { GOBLIN_GUARD_NO_FORCE: '0' }).code, 0)
})
