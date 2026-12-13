// A10: the project's own check runs inside a build session, whose environment carries that session's GOBLIN_REQUEST_ID,
// GOBLIN_HUB_URL and GOBLIN_HUB_TOKEN (session.mjs sessionEnv). Tests must not read them: a test that takes the
// environment it runs in as its own fails every Goblinworks build's check (found by the first self-build, R7).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { dirname, join } from 'node:path'
import { fileURLToPath } from 'node:url'

const HERE = dirname(fileURLToPath(import.meta.url))
// the runner of these tests tells its children to report to it (NODE_TEST_CONTEXT): this child runs a suite of its own
const outside = () => { const e = { ...process.env }; delete e.NODE_TEST_CONTEXT; return e }
const SESSION = { GOBLIN_REQUEST_ID: 'req_0123456789ab', GOBLIN_HUB_URL: 'http://127.0.0.1:9/projects/demo', GOBLIN_HUB_TOKEN: 'gws_not-a-real-token' }

test('A10: the report tests pass inside a build session\'s environment', () => {
  const r = spawnSync(process.execPath, ['--test', join(HERE, 'report.test.mjs')], { env: { ...outside(), ...SESSION }, encoding: 'utf8', timeout: 120_000 })
  assert.equal(r.status, 0, (r.stdout + r.stderr).split('\n').filter((l) => /^not ok|error:|expected|actual/.test(l.trim())).slice(0, 8).join('\n'))
})
