// tmux matches a session name by prefix when there is no exact match: `-t gv-goblinworks` finds gv-goblinworks-2.
// So a session whose name starts with another's could be reported running, stopped or typed into by mistake
// (2026-12-10: "goblinworks" died, the launcher said "already running" because gv-goblinworks-2 was up).
// These tests run a real tmux on a private socket, so they never touch the live sessions.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, writeFileSync, chmodSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { tmuxDelivery } from '../src/delivery.mjs'

const LAUNCHER = resolve(dirname(fileURLToPath(import.meta.url)), '../bin/voice-session.sh')
const realTmux = spawnSync('bash', ['-c', 'command -v tmux || ls "$HOME/.local/bin/tmux"'], { encoding: 'utf8' }).stdout.trim()
const skip = !realTmux && 'tmux not installed'

let dir, tmux, env
before(() => {
  if (skip) return
  dir = mkdtempSync(join(tmpdir(), 'gv-tmux-'))
  tmux = join(dir, 'tmux')
  writeFileSync(tmux, `#!/bin/sh\nexec "${realTmux}" -L gv-test-${process.pid} "$@"\n`)
  chmodSync(tmux, 0o755)
  writeFileSync(join(dir, 'sessions.json'), JSON.stringify({ sessions: [
    { name: 'alpha', dir }, { name: 'alpha-2', dir },
  ] }))
  env = { ...process.env, GOBLIN_VOICE_TMUX: tmux, GOBLIN_VOICE_STATE_DIR: dir, GOBLIN_VOICE_ENV: join(dir, 'none') }
  // Only "alpha-2" is running.
  execFileSync(tmux, ['new-session', '-d', '-s', 'gv-alpha-2', 'sleep 600'])
})
after(() => {
  if (skip) return
  spawnSync(tmux, ['kill-server'])
  rmSync(dir, { recursive: true, force: true })
})

const launch = (...args) => spawnSync(LAUNCHER, args, { env, encoding: 'utf8' })

test('status of a stopped session is not confused with a running one whose name starts the same', { skip }, () => {
  const r = launch('status', 'alpha')
  assert.equal(r.status, 3, r.stdout + r.stderr)
  assert.match(r.stdout, /not running/)
})

test('stop leaves the other session alone', { skip }, () => {
  launch('stop', 'alpha')
  assert.equal(spawnSync(tmux, ['has-session', '-t', '=gv-alpha-2']).status, 0, 'gv-alpha-2 was killed')
})

test('tmux delivery never types into the other session', { skip }, async () => {
  const logs = []
  const deliver = tmuxDelivery({ tmuxBin: tmux, target: 'gv-alpha', enterDelayMs: 1, log: m => logs.push(m) })
  await deliver({ id: 'x', text: 'hello' })
  const pane = execFileSync(tmux, ['capture-pane', '-p', '-t', '=gv-alpha-2:'], { encoding: 'utf8' })
  assert.doesNotMatch(pane, /goblin-voice/)
  assert.equal(logs.length, 1, 'the failed delivery should be logged')
})
