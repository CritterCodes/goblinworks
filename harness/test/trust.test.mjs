// Job 1c3: the trust list itself (DECISIONS 38).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { spawnSync } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { isTrusted, setTrust } from '../src/trust.mjs'

const dir = mkdtempSync(join(tmpdir(), 'trustlist-'))

test('trust is per project and per command: another project with the same command is not trusted', () => {
  const f = join(dir, 'a.json')
  setTrust('/repos/a/.git', 'npm run status', f)
  assert.equal(isTrusted('/repos/a/.git', 'npm run status', f).trusted, true)
  assert.equal(isTrusted('/repos/b/.git', 'npm run status', f).trusted, false)
  assert.equal(isTrusted('/repos/a/.git', 'npm run status2', f).trusted, false)
})

test('a new trust replaces the project\'s earlier one and keeps the others', () => {
  const f = join(dir, 'b.json')
  setTrust('/repos/a/.git', 'one', f); setTrust('/repos/b/.git', 'x', f); setTrust('/repos/a/.git', 'two', f)
  assert.deepEqual(JSON.parse(readFileSync(f, 'utf8')), [{ project: '/repos/b/.git', command: 'x' }, { project: '/repos/a/.git', command: 'two' }])
  assert.equal(isTrusted('/repos/a/.git', 'one', f).trusted, false)
})

test('a relative entry written by hand counts for no project', () => {
  const f = join(dir, 'c.json')
  writeFileSync(f, JSON.stringify([{ project: '.git', command: 'c' }]))
  assert.equal(isTrusted(join(process.cwd(), '.git'), 'c', f).trusted, false)
})

test('the trust command without a terminal writes nothing; a broken list is said in one line', () => {
  const f = join(dir, 'd.json')
  const TRUST = fileURLToPath(new URL('../bin/trust.mjs', import.meta.url))
  const r = spawnSync(process.execPath, [TRUST, '.'], { encoding: 'utf8', input: 'yes\n', env: { ...process.env, GOBLIN_HARNESS_TRUST_FILE: f }, timeout: 15000 })
  assert.equal(r.status, 2); assert.equal(existsSync(f), false)
  writeFileSync(f, '{broken')
  assert.throws(() => setTrust('/repos/a/.git', 'c', f), /not valid/)
  assert.match(isTrusted('/repos/a/.git', 'c', f).problem, /not valid/)
})
