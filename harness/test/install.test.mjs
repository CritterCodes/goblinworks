// Job 1d: the installer puts the guard and the session summary into a project's .claude/settings.local.json (per
// machine: the hooks name this machine's paths), merged with what is there, never twice, removable.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, existsSync, realpathSync, symlinkSync, lstatSync, cpSync, rmSync, statSync, readdirSync } from 'node:fs'
import { after } from 'node:test'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const HARNESS = realpathSync(join(dirname(fileURLToPath(import.meta.url)), '..'))
const BIN = join(HARNESS, 'bin', 'install-hooks.mjs')
// git with no machine-wide ignores, so the installer's own exclude is what is tested
const TOP = realpathSync(mkdtempSync(join(tmpdir(), 'inst-')))
after(() => { spawnSync('chmod', ['-R', 'u+w', TOP]); rmSync(TOP, { recursive: true, force: true }) }) // the stable copies are read-only
mkdirSync(join(TOP, 'xdg'))
const ENV = { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1', XDG_CONFIG_HOME: join(TOP, 'xdg') }
let n = 0
const project = (name = `p${n++}`) => { const d = join(TOP, name); mkdirSync(d); execFileSync('git', ['init', '-q', d], { env: ENV }); return d }
const install = (d, ...args) => spawnSync(process.execPath, [BIN, d, ...args], { encoding: 'utf8', env: ENV })
const git = (d, ...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@t', ...a], { cwd: d, env: ENV, encoding: 'utf8' })
const settings = d => JSON.parse(readFileSync(join(d, '.claude', 'settings.local.json'), 'utf8'))

test('install merges the two hooks into what is there, blocking on failure, with time limits', () => {
  const d = project(); mkdirSync(join(d, '.claude'))
  const mine = { permissions: { allow: ['Bash(ls:*)'] }, hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'echo mine' }] }] } }
  writeFileSync(join(d, '.claude', 'settings.local.json'), JSON.stringify(mine))
  const r = install(d); assert.equal(r.status, 0, r.stderr)
  const s = settings(d)
  assert.deepEqual(s.permissions, mine.permissions)
  assert.deepEqual(s.hooks.PreToolUse[0], mine.hooks.PreToolUse[0])                     // theirs kept, first
  const guard = s.hooks.PreToolUse[1]
  assert.match(guard.matcher, /^Bash\|/); assert.match(guard.matcher, /Write/); assert.match(guard.matcher, /Edit/)
  assert.deepEqual(guard.hooks, [{ type: 'command', command: process.execPath, args: [join(HARNESS, 'bin', 'guard.mjs'), '--goblinworks-harness'], timeout: 10, onFailure: 'block' }])
  assert.deepEqual(s.hooks.SessionStart, [{ hooks: [{ type: 'command', command: process.execPath, args: [join(HARNESS, 'bin', 'session-start.mjs'), '--goblinworks-harness'], timeout: 10 }] }])
})

test('install twice changes nothing; uninstall takes out only the harness hooks', () => {
  const d = project(); mkdirSync(join(d, '.claude'))
  writeFileSync(join(d, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'echo mine' }] }] } }))
  install(d); const once = readFileSync(join(d, '.claude', 'settings.local.json'), 'utf8')
  install(d); assert.equal(readFileSync(join(d, '.claude', 'settings.local.json'), 'utf8'), once)
  const u = install(d, '--uninstall'); assert.equal(u.status, 0, u.stderr)
  assert.deepEqual(settings(d), { hooks: { PreToolUse: [{ matcher: 'Edit', hooks: [{ type: 'command', command: 'echo mine' }] }] } })
  const e = project(); install(e); install(e, '--uninstall')
  assert.ok(!existsSync(join(e, '.claude', 'settings.local.json')))                       // it made the file: it goes
})

test('an older install from another harness folder is replaced, not doubled', () => {
  const d = project(); mkdirSync(join(d, '.claude'))
  const old = { type: 'command', command: '/usr/bin/node', args: ['/old/place/harness/bin/guard.mjs'], timeout: 10, onFailure: 'block' }
  writeFileSync(join(d, '.claude', 'settings.local.json'), JSON.stringify({ hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [old] }] } }))
  install(d)
  const all = settings(d).hooks.PreToolUse.flatMap(e => e.hooks)
  assert.equal(all.length, 1); assert.equal(all[0].args[0], join(HARNESS, 'bin', 'guard.mjs'))
})

test('a settings file that is not valid JSON is left alone, and the install refused', () => {
  const d = project(); mkdirSync(join(d, '.claude')); writeFileSync(join(d, '.claude', 'settings.local.json'), '{ nope')
  const r = install(d); assert.notEqual(r.status, 0); assert.match(r.stderr, /not valid JSON/)
  assert.equal(readFileSync(join(d, '.claude', 'settings.local.json'), 'utf8'), '{ nope')
})

test('the per-machine settings file is kept out of git', () => {
  const d = project(); install(d)
  assert.equal(spawnSync('git', ['check-ignore', '-q', '.claude/settings.local.json'], { cwd: d, env: ENV }).status, 0)
  assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: d, encoding: 'utf8', env: ENV }).stdout, '')
  install(d); install(d, '--uninstall'); install(d)
  assert.equal(readFileSync(join(d, '.git', 'info', 'exclude'), 'utf8').match(/settings\.local\.json/g).length, 1)   // written once
})

test('a folder that is not a git project is refused', () => {
  const d = join(TOP, 'plain'); mkdirSync(d)
  assert.notEqual(install(d).status, 0)
})

test('review 1: a harness folder of any name; uninstall says when nothing was there', () => {
  const kit = join(TOP, 'kit-copy'); cpSync(HARNESS, kit, { recursive: true, filter: f => !f.includes('node_modules') })
  const d = project(), other = join(kit, 'bin', 'install-hooks.mjs')
  const run = (...a) => spawnSync(process.execPath, [other, d, ...a], { encoding: 'utf8', env: ENV })
  run(); run()
  assert.equal(settings(d).hooks.PreToolUse.flatMap(e => e.hooks).length, 1)
  install(d)                                                                                // this copy replaces that one
  assert.equal(settings(d).hooks.PreToolUse.flatMap(e => e.hooks).length, 1)
  assert.equal(install(d, '--uninstall').status, 0); assert.ok(!existsSync(join(d, '.claude', 'settings.local.json')))
  const r = install(d, '--uninstall'); assert.equal(r.status, 0); assert.match(r.stdout, /no harness hooks/i)
})

test('review 1: a linked settings file is written through the link; a tracked one is refused; odd hook values are refused', () => {
  const d = project(); mkdirSync(join(d, '.claude')); const target = join(TOP, 'dot-local.json'); writeFileSync(target, '{"permissions":{}}')
  symlinkSync(target, join(d, '.claude', 'settings.local.json'))
  assert.equal(install(d).status, 0)
  assert.ok(lstatSync(join(d, '.claude', 'settings.local.json')).isSymbolicLink())
  assert.ok(JSON.parse(readFileSync(target, 'utf8')).hooks.PreToolUse)
  const t = project(); mkdirSync(join(t, '.claude')); writeFileSync(join(t, '.claude', 'settings.local.json'), '{}')
  git(t, 'add', '-f', '.claude/settings.local.json'); git(t, 'commit', '-qm', 'x')
  const r = install(t); assert.notEqual(r.status, 0); assert.match(r.stderr, /tracked/); assert.equal(readFileSync(join(t, '.claude', 'settings.local.json'), 'utf8'), '{}')
  for (const odd of ['{"hooks":{"PreToolUse":"x"}}', '{"hooks":{"PreToolUse":{}}}', '{"hooks":{"SessionStart":null}}']) {
    const o = project(); mkdirSync(join(o, '.claude')); writeFileSync(join(o, '.claude', 'settings.local.json'), odd)
    const q = install(o); assert.notEqual(q.status, 0, odd); assert.doesNotMatch(q.stderr, /TypeError|at .*\.mjs/, odd)
    assert.equal(readFileSync(join(o, '.claude', 'settings.local.json'), 'utf8'), odd)
  }
  const bom = project(); mkdirSync(join(bom, '.claude')); writeFileSync(join(bom, '.claude', 'settings.local.json'), '\uFEFF{}')
  assert.equal(install(bom).status, 0)
})

test('review 1: a worktree and a path with spaces', () => {
  const d = project('with space'); git(d, 'commit', '-q', '--allow-empty', '-m', 'i')
  const wt = join(TOP, 'wt one'); git(d, 'worktree', 'add', '-q', '-b', 'w', wt)
  assert.equal(install(wt).status, 0)
  assert.ok(existsSync(join(wt, '.claude', 'settings.local.json')))
  assert.match(readFileSync(join(d, '.git', 'info', 'exclude'), 'utf8'), /settings\.local\.json/)
  assert.equal(spawnSync('git', ['status', '--porcelain'], { cwd: wt, encoding: 'utf8', env: ENV }).stdout, '')
})

test('review 2: a dangling link gets its target made; uninstall works on a tracked file', () => {
  const d = project(); mkdirSync(join(d, '.claude')); const target = join(TOP, 'not-yet.json')
  symlinkSync(target, join(d, '.claude', 'settings.local.json'))
  assert.equal(install(d).status, 0)
  assert.ok(lstatSync(join(d, '.claude', 'settings.local.json')).isSymbolicLink()); assert.ok(JSON.parse(readFileSync(target, 'utf8')).hooks)
  const t = project(); install(t); git(t, 'add', '-f', '.claude/settings.local.json'); git(t, 'commit', '-qm', 'x')
  assert.equal(install(t, '--uninstall').status, 0); assert.deepEqual(settings(t), {})              // tracked: kept, emptied
})

// Review 1 of job 1f: a project whose sessions edit the harness runs it from a copy they do not edit.
test('--stable: the hooks run a read-only copy of the harness as committed on main, made once per commit', () => {
  const d = project()
  const env = { ...ENV, XDG_DATA_HOME: join(TOP, 'data') }
  const r = spawnSync(process.execPath, [BIN, d, '--stable'], { encoding: 'utf8', env })
  assert.equal(r.status, 0, r.stderr)
  const copy = /The hooks run the copy in (\S+)\./.exec(r.stdout)?.[1]
  assert.ok(copy && copy.startsWith(join(TOP, 'data', 'goblinworks', 'harness')), r.stdout)
  const hooks = JSON.parse(readFileSync(join(d, '.claude', 'settings.local.json'), 'utf8')).hooks
  assert.equal(hooks.PreToolUse[0].hooks[0].args[0], join(copy, 'bin', 'guard.mjs'))
  assert.equal(statSync(join(copy, 'src', 'guard.mjs')).mode & 0o222, 0) // nobody's to edit
  const again = spawnSync(process.execPath, [BIN, d, '--stable'], { encoding: 'utf8', env })
  assert.equal(again.status, 0); assert.match(again.stdout, new RegExp(copy.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')))
  assert.equal(JSON.parse(readFileSync(join(d, '.claude', 'settings.local.json'), 'utf8')).hooks.PreToolUse.length, 1)
  // the copy's guard works on its own
  const g = spawnSync(process.execPath, [join(copy, 'bin', 'guard.mjs')], { input: JSON.stringify({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: { command: 'git push origin HEAD:main' }, cwd: d }), encoding: 'utf8', env: { ...env, GOBLIN_HARNESS_PIN_FILE: join(TOP, 'pins.json') } })
  assert.equal(g.status, 2, g.stderr)
  assert.equal(spawnSync(process.execPath, [BIN, d, '--stable', '--uninstall'], { encoding: 'utf8', env }).status, 2)
})

test('--stable, review 2: the harness\'s own project is installed only from a stable copy; a failed copy leaves nothing', () => {
  const d = project()
  cpSync(HARNESS, join(d, 'harness'), { recursive: true, filter: (f) => !f.includes('/node_modules') })
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'harness', '-q'); git(d, 'branch', '-M', 'main')
  const env = { ...ENV, XDG_DATA_HOME: join(TOP, 'data2') }
  const own = join(d, 'harness', 'bin', 'install-hooks.mjs')
  const plain = spawnSync(process.execPath, [own, d], { encoding: 'utf8', env })
  assert.equal(plain.status, 1); assert.match(plain.stderr, /harness's own project: install with --stable/)
  const stable = spawnSync(process.execPath, [own, d, '--stable'], { encoding: 'utf8', env })
  assert.equal(stable.status, 0, stable.stderr)
  // a docs-only commit makes no new copy: copies are named for the harness's own files
  writeFileSync(join(d, 'NOTES.md'), 'x'); git(d, 'add', '-A'); git(d, 'commit', '-qm', 'docs')
  const again = spawnSync(process.execPath, [own, d, '--stable'], { encoding: 'utf8', env })
  assert.equal(/copy in (\S+)\./.exec(again.stdout)[1], /copy in (\S+)\./.exec(stable.stdout)[1])
  assert.deepEqual(readdirSync(join(TOP, 'data2', 'goblinworks', 'harness')).filter((f) => f.startsWith('.new-')), [])
})
