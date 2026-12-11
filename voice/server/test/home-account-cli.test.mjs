// The command itself, against a fake cswap that keeps the signed-in account in a file.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, readFileSync, chmodSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const BIN = join(dirname(fileURLToPath(import.meta.url)), '..', 'bin', 'home-account.mjs')

function fakeCswap(active) {
  const dir = mkdtempSync(join(tmpdir(), 'cswap-'))
  writeFileSync(join(dir, 'active'), String(active))
  const script = join(dir, 'cswap')
  writeFileSync(script, `#!/bin/sh
A="$(cat ${dir}/active)"
case "$1" in
  list) echo "{\\"activeAccountNumber\\":$A,\\"accounts\\":[{\\"number\\":1,\\"email\\":\\"main@example.org\\"},{\\"number\\":2,\\"email\\":\\"backup@example.org\\"}]}" ;;
  switch) echo "$2" > ${dir}/active; echo "$2" >> ${dir}/switches ;;
esac
`)
  chmodSync(script, 0o755)
  return { script, dir, active: () => readFileSync(join(dir, 'active'), 'utf8').trim() }
}

const run = (env, ...args) => execFileSync('node', [BIN, ...args], {
  encoding: 'utf8', env: { ...process.env, GOBLIN_VOICE_ENV: '/nonexistent', ...env },
}).trim()

test('backup signed in: start switches to home, restore goes back', () => {
  const f = fakeCswap(2)
  const env = { GOBLIN_CSWAP: f.script, GOBLIN_VOICE_HOME_ACCOUNT: 'main@example.org', GOBLIN_VOICE_STATE_DIR: f.dir }
  assert.equal(run(env, 'start'), 'switched 1 2')
  assert.equal(f.active(), '1')
  run(env, 'restore', '1', '2')
  assert.equal(f.active(), '2')
})

test('home signed in, or no home account set: nothing switches', () => {
  const f = fakeCswap(1)
  assert.equal(run({ GOBLIN_CSWAP: f.script, GOBLIN_VOICE_HOME_ACCOUNT: '1', GOBLIN_VOICE_STATE_DIR: f.dir }, 'start'), 'none')
  const g = fakeCswap(2)
  assert.equal(run({ GOBLIN_CSWAP: g.script, GOBLIN_VOICE_HOME_ACCOUNT: '', GOBLIN_VOICE_STATE_DIR: g.dir }, 'start'), 'none')
  assert.equal(g.active(), '2')
})

test('no Claude Swap installed: nothing happens, nothing breaks', () => {
  const env = { GOBLIN_CSWAP: '/nonexistent/cswap', GOBLIN_VOICE_HOME_ACCOUNT: '1', GOBLIN_VOICE_STATE_DIR: mkdtempSync(join(tmpdir(), 'gv-')) }
  assert.equal(run(env, 'start'), 'none')
})
