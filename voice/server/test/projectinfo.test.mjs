import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { projectInfo } from '../src/projectinfo.mjs'

const env = { ...process.env, GIT_AUTHOR_NAME: 't', GIT_AUTHOR_EMAIL: 't@t', GIT_COMMITTER_NAME: 't', GIT_COMMITTER_EMAIL: 't@t' }
const git = (dir, ...a) => execFileSync('git', a, { cwd: dir, env })

test('a git project: branch, changes, recent commits, GitHub link', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-'))
  git(dir, 'init', '-q', '-b', 'main')
  writeFileSync(join(dir, 'a'), '1'); git(dir, 'add', 'a'); git(dir, 'commit', '-q', '-m', 'First thing')
  writeFileSync(join(dir, 'b'), '2'); git(dir, 'add', 'b'); git(dir, 'commit', '-q', '-m', 'Second thing')
  git(dir, 'remote', 'add', 'origin', 'git@github.com:someone/thing.git')
  writeFileSync(join(dir, 'c'), 'new')
  const i = await projectInfo(dir)
  assert.equal(i.dir, dir)
  assert.equal(i.git, true)
  assert.equal(i.branch, 'main')
  assert.equal(i.changes, 1)
  assert.deepEqual(i.commits.map(c => c.subject), ['Second thing', 'First thing'])
  assert.match(i.commits[0].sha, /^[0-9a-f]{7,}$/)
  assert.ok(i.commits[0].ts)
  assert.equal(i.github, 'https://github.com/someone/thing')
})

test('a plain folder is not git; a missing one is an error', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'pi-'))
  assert.deepEqual(await projectInfo(dir), { dir, git: false, branch: null, changes: 0, commits: [], github: null })
  await assert.rejects(projectInfo(join(dir, 'nope')), /no folder/i)
})
