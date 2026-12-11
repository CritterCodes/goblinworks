// State files written whole or not at all.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { writeState, readState } from '../src/state.mjs'

test('written whole, read back; missing is missing; broken is said, never read as empty', () => {
  const d = mkdtempSync(join(tmpdir(), 'st-')), f = join(d, 'deep', 'q.json')
  assert.deepEqual(readState(f), { state: 'missing' })
  writeState(f, { a: 1 })
  assert.deepEqual(readState(f), { state: 'ok', value: { a: 1 } })
  assert.deepEqual(readdirSync(join(d, 'deep')), ['q.json'])                    // no temp file left
  writeFileSync(f, '{"a":')
  const r = readState(f)
  assert.equal(r.state, 'broken'); assert.match(r.why, /not whole JSON/)
})

test('a failed write leaves the old file and no temp file', () => {
  const d = mkdtempSync(join(tmpdir(), 'st-')), f = join(d, 'q.json')
  writeState(f, { a: 1 })
  const loop = {}; loop.self = loop
  assert.throws(() => writeState(f, loop))
  assert.deepEqual(readState(f), { state: 'ok', value: { a: 1 } })
  assert.deepEqual(readdirSync(d), ['q.json'])
})

test('a private state file stays private', async () => {
  const { chmodSync, statSync } = await import('node:fs')
  const d = mkdtempSync(join(tmpdir(), 'st-')), f = join(d, 'q.json')
  writeState(f, 1); chmodSync(f, 0o600); writeState(f, 2)
  assert.equal(statSync(f).mode & 0o777, 0o600)
})

test('the mode is kept exactly, whatever the umask', async () => {
  const { chmodSync, statSync } = await import('node:fs')
  const d = mkdtempSync(join(tmpdir(), 'st-')), f = join(d, 'q.json')
  writeState(f, 1); chmodSync(f, 0o664); writeState(f, 2)
  assert.equal(statSync(f).mode & 0o777, 0o664)
})
