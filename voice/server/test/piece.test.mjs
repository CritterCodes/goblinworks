import { test } from 'node:test'
import assert from 'node:assert/strict'
import { startPiece } from '../src/piece.mjs'

// The dev team's piece failing to start leaves the voice hub running without it, said in one line of the log (S1f
// review 8, 2026-12-10): a bad setting of that piece included — never a stopped hub (under systemd: a restart loop).
test('a bad GOBLIN_TOKEN_IMPORT_HOLD_MINUTES turns the request API off in one log line; the hub goes on', async () => {
  const lines = []
  const { importHoldFromEnv } = await import('../../../devteam/src/tokens.mjs')
  const api = await startPiece(async () => { importHoldFromEnv({ GOBLIN_TOKEN_IMPORT_HOLD_MINUTES: '15m' }); return {} }, (m) => lines.push(m))
  assert.equal(api, null)
  assert.equal(lines.length, 1)
  assert.match(lines[0], /^request API off: GOBLIN_TOKEN_IMPORT_HOLD_MINUTES: whole minutes .*fix it in the hub's \.env/)
  assert.ok(!lines[0].includes('\n'))
})

test('any other start failure: one line too (its first), and a piece that starts is returned', async () => {
  const lines = []
  assert.equal(await startPiece(async () => { throw new Error('first\n    at somewhere') }, (m) => lines.push(m)), null)
  assert.deepEqual(lines, ['request API off: first'])
  const api = { ok: true }
  assert.equal(await startPiece(async () => api, (m) => lines.push(m)), api)
  assert.equal(lines.length, 1)
})
