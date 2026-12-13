// A2: which harness a project is under, from its hooks file — a file that is not there means none; one that cannot be
// read, or is not JSON, is unknown (a throw), never "not under the harness" (a session would start unguarded).
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { harnessOf } from '../src/installed.mjs'

const TOP = mkdtempSync(join(tmpdir(), 'gw-installed-'))
after(() => rmSync(TOP, { recursive: true, force: true }))
let n = 0
const project = (hooks) => { const d = join(TOP, `p${n++}`); mkdirSync(join(d, '.claude'), { recursive: true }); if (hooks !== undefined) hooks(join(d, '.claude', 'settings.local.json')); return d }

test('A2: no hooks file is none; an unreadable or broken one is unknown, said', () => {
  assert.equal(harnessOf(project()), null)
  assert.equal(harnessOf(project((f) => writeFileSync(f, '{"hooks":{}}'))), null)
  assert.throws(() => harnessOf(project((f) => mkdirSync(f))), /settings\.local\.json.*cannot be read/)
  assert.throws(() => harnessOf(project((f) => writeFileSync(f, '{ nope'))), /settings\.local\.json.*not valid JSON/)
  assert.equal(harnessOf(project((f) => writeFileSync(f, ''))), null) // review: empty is none, like no file
  assert.equal(harnessOf(project((f) => writeFileSync(f, ' \n'))), null)
  const notDir = join(TOP, `p${n++}`); mkdirSync(notDir); writeFileSync(join(notDir, '.claude'), 'a file') // ENOTDIR: unknown
  assert.throws(() => harnessOf(notDir), /cannot be read \(ENOTDIR\)/)
  const ok = project((f) => writeFileSync(f, JSON.stringify({ hooks: { PreToolUse: [{ hooks: [{ command: '/usr/bin/node', args: ['/opt/h/bin/guard.mjs', '--goblinworks-harness'] }] }] } })))
  assert.deepEqual(harnessOf(ok), { node: '/usr/bin/node', installer: '/opt/h/bin/install-hooks.mjs' })
})
