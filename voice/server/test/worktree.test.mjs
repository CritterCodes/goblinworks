import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { gitRoot, addWorktree, removeWorktree } from '../src/worktree.mjs'

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
function repo() {
  const d = mkdtempSync(join(tmpdir(), 'wt-repo-'))
  git(d, 'init', '-q', '-b', 'main'); git(d, 'config', 'user.email', 't@t'); git(d, 'config', 'user.name', 't')
  writeFileSync(join(d, 'a.txt'), 'a\n'); git(d, 'add', '.'); git(d, 'commit', '-qm', 'one')
  return d
}

test('a git folder gets its own worktree on its own branch; a plain folder gets none', async () => {
  const d = repo(), root = mkdtempSync(join(tmpdir(), 'wt-root-'))
  assert.equal(gitRoot(d), d)
  assert.equal(gitRoot(mkdtempSync(join(tmpdir(), 'plain-'))), null)
  const making = addWorktree(d, 'fixer', root)
  assert.ok(making instanceof Promise, 'git and the harness installer run off the hub\'s event loop (item 4, 2026-12-11)')
  const w = await making
  assert.equal(w.branch, 'voice/fixer')
  assert.equal(w.base, 'main')
  assert.ok(existsSync(join(w.dir, 'a.txt')))
  assert.equal(git(w.dir, 'branch', '--show-current'), 'voice/fixer')
  assert.equal(git(d, 'branch', '--show-current'), 'main')        // the main checkout is untouched
})

test('removing: a clean, merged worktree goes with its branch; unmerged work is kept', async () => {
  const d = repo(), root = mkdtempSync(join(tmpdir(), 'wt-root-'))
  const clean = await addWorktree(d, 'clean', root)
  assert.equal(removeWorktree(d, clean).removed, true)
  assert.equal(existsSync(clean.dir), false)
  assert.equal(git(d, 'branch', '--list', 'voice/clean'), '')

  const busy = await addWorktree(d, 'busy', root)
  writeFileSync(join(busy.dir, 'b.txt'), 'b\n'); git(busy.dir, 'add', '.'); git(busy.dir, 'commit', '-qm', 'two')
  const r = removeWorktree(d, busy)
  assert.equal(r.removed, false)
  assert.match(r.reason, /not merged/)
  assert.ok(existsSync(busy.dir))
})

// Job 1f (2026-12-10): a project under the harness keeps its voice sessions under it. The hooks file is not tracked, so a
// new worktree would start without the guard: the hub installs the same harness into it, or makes no worktree at all.
const HARNESS_BIN = join(import.meta.dirname, '..', '..', '..', 'harness', 'bin')
test('a worktree of a project under the harness gets the harness too; if it cannot, there is no worktree', async () => {
  const { mkdirSync, readFileSync } = await import('node:fs')
  const d = repo(), root = mkdtempSync(join(tmpdir(), 'wt-root-'))
  execFileSync(process.execPath, [join(HARNESS_BIN, 'install-hooks.mjs'), d], { encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'xdg-')) } })
  const w = await addWorktree(d, 'guarded', root)
  assert.equal(w.guarded, true)
  const hooks = JSON.parse(readFileSync(join(w.dir, '.claude', 'settings.local.json'), 'utf8')).hooks
  assert.ok(hooks.PreToolUse[0].hooks[0].args.includes('--goblinworks-harness'))
  // kept out of git, as in the main checkout — by the project's own exclude, not this machine's global ignores
  assert.equal(execFileSync('git', ['status', '--porcelain'], { cwd: w.dir, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', XDG_CONFIG_HOME: mkdtempSync(join(tmpdir(), 'xdg-')) } }).trim(), '')

  const plain = await addWorktree(repo(), 'plain', root)
  assert.equal(plain.guarded, false)

  const broken = repo()
  mkdirSync(join(broken, '.claude'))
  writeFileSync(join(broken, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: process.execPath, args: ['/nowhere/harness/bin/guard.mjs', '--goblinworks-harness'] }] }] } }))
  await assert.rejects(addWorktree(broken, 'unguarded', root), /harness/)
  assert.equal(existsSync(join(root, 'unguarded')), false)
  assert.equal(git(broken, 'branch', '--list', 'voice/unguarded'), '')
})

test('an install of the first shape (unmarked) is known too', async () => {
  const { mkdirSync } = await import('node:fs')
  const { harnessOf } = await import('../src/worktree.mjs')
  const d = repo(); mkdirSync(join(d, '.claude'))
  writeFileSync(join(d, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ type: 'command', command: '/usr/bin/node', args: ['/opt/x/harness/bin/guard.mjs'] }] }] } }))
  assert.deepEqual(harnessOf(d), { node: '/usr/bin/node', installer: '/opt/x/harness/bin/install-hooks.mjs' })
  assert.equal(harnessOf(repo()), null)
})
