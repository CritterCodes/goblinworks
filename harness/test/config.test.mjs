import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, symlinkSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { loadConfig, DEFAULTS, CONFIG_PATH } from '../src/config.mjs'

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
/** A repo whose main has `text` as its settings file (none when undefined); the session then works on a branch. */
const project = (text, { link } = {}) => {
  const d = mkdtempSync(join(tmpdir(), 'cfg-'))
  git(d, 'init', '-q', '-b', 'main'); git(d, 'config', 'user.email', 't@t'); git(d, 'config', 'user.name', 't')
  writeFileSync(join(d, 'README'), 'x')
  if (text !== undefined || link) { mkdirSync(join(d, '.goblinworks')); if (link) symlinkSync(link, join(d, CONFIG_PATH)); else writeFileSync(join(d, CONFIG_PATH), text) }
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'start'); git(d, 'checkout', '-qb', 'work/x')
  return d
}

test('no settings file: the defaults, as a copy nobody can change', () => {
  const c = loadConfig(project())
  assert.deepEqual(c, { ...DEFAULTS })
  c.protectedBranches.push('x')
  assert.deepEqual(loadConfig(project()).protectedBranches, ['main'])
  assert.throws(() => DEFAULTS.protectedBranches.push('y'))
})

test('a project\'s own settings over the defaults', () => {
  const c = loadConfig(project('{"protectedBranches":["main","staging"],"sessionsMayMerge":true,"statusCommand":"npm run status"}'))
  assert.deepEqual(c.protectedBranches, ['main', 'staging']); assert.equal(c.sessionsMayMerge, true)
  assert.equal(c.statusCommand, 'npm run status'); assert.deepEqual(c.ownerPhrases, DEFAULTS.ownerPhrases)
})

test('broken, unknown or wrongly typed settings are refused, saying which', () => {
  const bad = {
    '{"protectedBranches":': /not valid JSON/, 'null': /object/, '"x"': /object/, '[1]': /object/,
    '{"protectBranches":["main"]}': /unknown setting protectBranches/,
    '{"protectedBranches":"main"}': /protectedBranches.*list/, '{"protectedBranches":null}': /protectedBranches.*list/,
    '{"protectedBranches":[""]}': /protectedBranches.*list/, '{"ownerPhrases":[null]}': /ownerPhrases.*list/,
    '{"ownerPhrases":"ship it"}': /ownerPhrases.*list/, '{"sessionsMayMerge":"false"}': /sessionsMayMerge.*true or false/,
    '{"leaveOut":"a"}': /leaveOut.*list/, '{"statusCommand":5}': /statusCommand.*text/,
  }
  for (const [text, err] of Object.entries(bad)) assert.throws(() => loadConfig(project(text)), err, text)
})

test('an empty protected list is allowed (a project that wants no push rule says so)', () => {
  assert.deepEqual(loadConfig(project('{"protectedBranches":[]}')).protectedBranches, [])
})

test('names every object has are not settings', () => {
  for (const k of ['constructor', 'toString', 'hasOwnProperty', '__proto__'])
    assert.throws(() => loadConfig(project(`{"${k}":"x"}`)), /unknown setting/, k)
})

test('a leaveOut that covers the whole project is refused (it would undo all of a session\'s work)', () => {
  for (const spec of ['.', '*', ':/', '**', './', '/', ':(top)'])
    assert.throws(() => loadConfig(project(JSON.stringify({ leaveOut: [spec] }))), /whole project/, spec)
  assert.deepEqual(loadConfig(project('{"leaveOut":["gen/*.json"]}')).leaveOut, ['gen/*.json'])
})

test('a leaveOut that excludes, or matches everything through pathspec magic, is refused too', () => {
  for (const spec of [':(exclude)x', ':!x', ':^x', ':(glob)**', ':(top,glob)**', ':(icase)*', '?*', ':(attr:x)y', '::', ':/:', 'gen/..', 'sub/../*', '../x'])
    assert.throws(() => loadConfig(project(JSON.stringify({ leaveOut: [spec] }))), /whole project|not allowed/, spec)
  for (const spec of [':(top)gen/x.json', ':(glob)gen/**/*.json', ':(literal)a*b.json'])
    assert.deepEqual(loadConfig(project(JSON.stringify({ leaveOut: [spec] }))).leaveOut, [spec], spec)
})

test('a settings link on main that points at nothing is refused, never read as "no settings"', () => {
  assert.throws(() => loadConfig(project(undefined, { link: '../missing.json' })), /points to nothing/)
})

// DECISIONS 37: the rules come from the last commit on main, never the session's working folder.
test('a session\'s edit to its settings does nothing until it is on main', () => {
  const d = project('{"protectedBranches":["main","prod"]}')
  writeFileSync(join(d, CONFIG_PATH), '{"protectedBranches":[]}')                       // edited in the working folder
  assert.deepEqual(loadConfig(d).protectedBranches, ['main', 'prod'])
  git(d, 'commit', '-qam', 'loosen')                                                     // committed on the work branch
  assert.deepEqual(loadConfig(d).protectedBranches, ['main', 'prod'])
  rmSync(join(d, CONFIG_PATH)); assert.deepEqual(loadConfig(d).protectedBranches, ['main', 'prod'])
  assert.match(loadConfig(d).source, /^main$/)
})

test('settings only on a work branch, or no main yet, or no git: the safe defaults', () => {
  const d = project(); mkdirSync(join(d, '.goblinworks')); writeFileSync(join(d, CONFIG_PATH), '{"protectedBranches":[]}')
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'mine')
  assert.deepEqual(loadConfig(d).protectedBranches, ['main'])
  const fresh = mkdtempSync(join(tmpdir(), 'cfg-')); git(fresh, 'init', '-q', '-b', 'main')
  mkdirSync(join(fresh, '.goblinworks')); writeFileSync(join(fresh, CONFIG_PATH), '{"protectedBranches":[]}')
  assert.deepEqual(loadConfig(fresh).protectedBranches, ['main']); assert.match(loadConfig(fresh).source, /defaults/)
  assert.deepEqual(loadConfig(mkdtempSync(join(tmpdir(), 'cfg-'))).protectedBranches, ['main'])
  assert.deepEqual(loadConfig(null).protectedBranches, ['main'])
})

test('the remote\'s main wins over a local main; the remote\'s default branch is followed', () => {
  const origin = project('{"protectedBranches":["main","prod"]}')
  git(origin, 'checkout', '-q', 'main')
  const d = mkdtempSync(join(tmpdir(), 'cfg-')); execFileSync('git', ['clone', '-q', origin, d])
  git(d, 'config', 'user.email', 't@t'); git(d, 'config', 'user.name', 't')
  writeFileSync(join(d, CONFIG_PATH), '{"protectedBranches":[]}'); git(d, 'commit', '-qam', 'local main loosened')
  assert.deepEqual(loadConfig(d).protectedBranches, ['main', 'prod']); assert.match(loadConfig(d).source, /origin/)
  const t = project('{"protectedBranches":["trunk"]}'); git(t, 'checkout', '-q', 'main'); git(t, 'branch', '-qm', 'main', 'trunk')
  const c = mkdtempSync(join(tmpdir(), 'cfg-')); execFileSync('git', ['clone', '-q', t, c])
  assert.deepEqual(loadConfig(c).protectedBranches, ['trunk'])                         // origin/HEAD -> origin/trunk
})

test('a settings link on main is followed inside the commit; one out of the project is refused', () => {
  const d = mkdtempSync(join(tmpdir(), 'cfg-'))
  git(d, 'init', '-q', '-b', 'main'); git(d, 'config', 'user.email', 't@t'); git(d, 'config', 'user.name', 't')
  mkdirSync(join(d, 'config')); writeFileSync(join(d, 'config', 'harness.json'), '{"protectedBranches":["main","prod"]}')
  mkdirSync(join(d, '.goblinworks')); symlinkSync('../config/harness.json', join(d, CONFIG_PATH))
  git(d, 'add', '-A'); git(d, 'commit', '-qm', 'start')
  assert.deepEqual(loadConfig(d).protectedBranches, ['main', 'prod'])
  assert.throws(() => loadConfig(project(undefined, { link: '/etc/passwd' })), /outside the project/)
  assert.throws(() => loadConfig(project(undefined, { link: '../../x.json' })), /outside the project/)
})

test('settings on main too big are refused', () => {
  assert.throws(() => loadConfig(project('{"statusCommand":"' + 'x'.repeat(100000) + '"}')), /too big/)
})

test('git failures are never read as "no settings"; git replace is ignored', async () => {
  const d = project('{"protectedBranches":["main","prod"]}')
  // a damaged tree: the .goblinworks tree object of main is gone
  const tree = git(d, 'rev-parse', 'main:.goblinworks')
  const { unlinkSync } = await import('node:fs')
  unlinkSync(join(d, '.git', 'objects', tree.slice(0, 2), tree.slice(2)))
  assert.throws(() => loadConfig(d), /could not|git/i)
  const r = project('{"protectedBranches":["main","prod"]}')
  writeFileSync(join(r, 'loose.json'), '{"protectedBranches":[]}\n'); git(r, 'add', 'loose.json'); git(r, 'commit', '-qm', 'loose')
  git(r, 'replace', git(r, 'rev-parse', `main:${CONFIG_PATH}`), git(r, 'rev-parse', 'HEAD:loose.json'))
  assert.deepEqual(loadConfig(r).protectedBranches, ['main', 'prod'])
})

test('found from inside .git and in a bare-flagged repo, not mistaken for "no git"', () => {
  const d = project('{"protectedBranches":["main","prod"]}')
  assert.deepEqual(loadConfig(join(d, '.git')).protectedBranches, ['main', 'prod'])
  assert.deepEqual(loadConfig(join(d, '.git', 'refs')).protectedBranches, ['main', 'prod'])
  git(d, 'config', 'core.bare', 'true')
  assert.deepEqual(loadConfig(d).protectedBranches, ['main', 'prod'])
})

test('a project whose main is called master, with a fetched remote but no origin/HEAD', () => {
  const origin = mkdtempSync(join(tmpdir(), 'cfg-'))
  git(origin, 'init', '-q', '-b', 'master'); git(origin, 'config', 'user.email', 't@t'); git(origin, 'config', 'user.name', 't')
  mkdirSync(join(origin, '.goblinworks')); writeFileSync(join(origin, CONFIG_PATH), '{"protectedBranches":["master"]}')
  git(origin, 'add', '-A'); git(origin, 'commit', '-qm', 'start')
  const d = mkdtempSync(join(tmpdir(), 'cfg-')); git(d, 'init', '-q', '-b', 'master'); git(d, 'remote', 'add', 'origin', origin); git(d, 'fetch', '-q', 'origin')
  assert.deepEqual(loadConfig(d).protectedBranches, ['master']); assert.equal(loadConfig(d).source, 'origin/master')
})

test('from a subfolder; a CRLF file reads the same', () => {
  const d = project('{"protectedBranches":["main","prod"]}\r\n'); mkdirSync(join(d, 'sub'))
  assert.deepEqual(loadConfig(join(d, 'sub')).protectedBranches, ['main', 'prod'])
})

test('a deadline bounds every git call', () => {
  assert.throws(() => loadConfig(project('{}'), { deadline: Date.now() - 1 }), /in time/)
})

test('with a remote named origin, a local main never supplies the rules', () => {
  const origin = project('{"protectedBranches":["main","prod"]}'); git(origin, 'checkout', '-q', 'main')
  const d = mkdtempSync(join(tmpdir(), 'cfg-')); execFileSync('git', ['clone', '-q', origin, d])
  git(d, 'config', 'user.email', 't@t'); git(d, 'config', 'user.name', 't')
  writeFileSync(join(d, CONFIG_PATH), '{"protectedBranches":[]}'); git(d, 'commit', '-qam', 'loosen on main')
  git(d, 'update-ref', '-d', 'refs/remotes/origin/main'); git(d, 'update-ref', '-d', 'refs/remotes/origin/HEAD')
  const c = loadConfig(d); assert.deepEqual(c.protectedBranches, ['main']); assert.match(c.source, /defaults .*fetch/)
})
