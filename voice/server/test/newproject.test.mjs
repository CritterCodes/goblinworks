import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, existsSync, readFileSync, mkdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { projectName, parseRepoUrl, makeProject, importRepo, sessionNameFor } from '../src/newproject.mjs'

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8' }).trim()
const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }

test('project names: letters, digits, dot, dash, underscore; nothing that climbs out of the folder', () => {
  assert.equal(projectName('  my-app '), 'my-app')
  for (const bad of ['', '..', '../x', 'a/b', '-x', '.hidden', 'x'.repeat(65), 'a b']) assert.throws(() => projectName(bad), /name/)
})

test('repo addresses: the GitHub forms BARF took, plus owner/repo; anything else is refused', () => {
  for (const u of ['git@github.com:CritterCodes/barf-app.git', 'https://github.com/CritterCodes/barf-app', 'https://github.com/CritterCodes/barf-app.git', 'CritterCodes/barf-app'])
    assert.deepEqual(parseRepoUrl(u), { owner: 'CritterCodes', repo: 'barf-app', url: 'git@github.com:CritterCodes/barf-app.git' })
  for (const bad of ['', 'https://evil.example/x/y', 'git@github.com:a/b;rm -rf ~', 'file:///etc', '--upload-pack=x/y']) assert.throws(() => parseRepoUrl(bad), /GitHub/)
})

test('a new project: folder, git, README, .gitignore, first commit (no GitHub unless asked)', async () => {
  const root = mkdtempSync(join(tmpdir(), 'np-'))
  const r = await makeProject({ name: 'gizmo', root, github: false, env })
  assert.equal(r.dir, join(root, 'gizmo'))
  assert.match(readFileSync(join(r.dir, 'README.md'), 'utf8'), /# gizmo/)
  assert.match(readFileSync(join(r.dir, '.gitignore'), 'utf8'), /node_modules/)
  assert.equal(git(r.dir, 'log', '--format=%s'), 'Start gizmo')
  assert.equal(r.github, null)
})

test('a folder that is already there is refused, not overwritten', async () => {
  const root = mkdtempSync(join(tmpdir(), 'np-')); mkdirSync(join(root, 'taken'))
  await assert.rejects(makeProject({ name: 'taken', root, github: false, env }), /already/)
})

test('importing clones into <root>/<repo>, and says clearly when it fails', async () => {
  const root = mkdtempSync(join(tmpdir(), 'np-')), src = mkdtempSync(join(tmpdir(), 'src-'))
  git(src, 'init', '-q', '-b', 'main'); execFileSync('git', ['commit', '-q', '--allow-empty', '-m', 'one'], { cwd: src, env })
  const r = await importRepo({ url: 'CritterCodes/thing', root, cloneFrom: src, env })
  assert.equal(r.dir, join(root, 'thing')); assert.ok(existsSync(join(r.dir, '.git')))
  await assert.rejects(importRepo({ url: 'CritterCodes/thing', root, cloneFrom: src, env }), /already/)
  await assert.rejects(importRepo({ url: 'CritterCodes/nope', root, cloneFrom: join(src, 'missing'), env }), /couldn't clone/i)
  assert.equal(existsSync(join(root, 'nope')), false)                       // nothing half-made left behind
})

test('the session for a new project gets a valid, unused name', () => {
  assert.equal(sessionNameFor('My_Big.App', []), 'my-big-app')
  assert.equal(sessionNameFor('gizmo', ['gizmo', 'gizmo-2']), 'gizmo-3')
  assert.equal(sessionNameFor('x'.repeat(40), []).length, 24)
})
