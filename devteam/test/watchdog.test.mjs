// The runner's systemd watchdog: a hung runner (its event loop stuck) stops sending keepalives, and systemd restarts it.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { watchdogEveryMs, keepAlive } from '../src/watchdog.mjs'
import { sessionEnv } from '../src/session.mjs'
import { STALL_MIN } from '../src/runnerRules.mjs'

test('the keepalive is sent only under a systemd watchdog meant for this process, at a third of its time', () => {
  const env = { NOTIFY_SOCKET: '/run/user/1000/systemd/notify', WATCHDOG_USEC: '600000000', WATCHDOG_PID: '4242' }
  assert.equal(watchdogEveryMs(env, 4242), 200_000)
  assert.equal(watchdogEveryMs({ ...env, WATCHDOG_PID: undefined }, 4242), 200_000) // no pid named: ours
  assert.equal(watchdogEveryMs(env, 999), null) // another process's (a session that inherited it)
  assert.equal(watchdogEveryMs({ ...env, NOTIFY_SOCKET: undefined }, 4242), null)
  assert.equal(watchdogEveryMs({ ...env, WATCHDOG_USEC: 'soon' }, 4242), null)
  assert.equal(watchdogEveryMs({}, 4242), null)
})

test('a keepalive only while the loop comes round: a runner stalled past its limit is left for systemd to restart', async () => {
  const sent = []
  const run = async (cmd, args) => { sent.push([cmd, ...args]) }
  const t = Date.parse('2026-12-12T12:00:00Z')
  assert.equal(await keepAlive({ loopAt: t - 60_000, now: t, run }), true)
  assert.deepEqual(sent, [['systemd-notify', 'WATCHDOG=1']])
  assert.equal(await keepAlive({ loopAt: t - (STALL_MIN + 1) * 60_000, now: t, run }), false)
  assert.equal(sent.length, 1)
  assert.equal(await keepAlive({ loopAt: null, now: t, run }), true) // before the loop starts (waiting for the machine's runner turn)
  // a keepalive that could not be sent is said, never thrown
  assert.equal(await keepAlive({ loopAt: t, now: t, run: async () => { throw new Error('systemd-notify: not found') } }), false)
})

test('sessions never inherit the runner\'s watchdog: they cannot keep a hung runner alive', () => {
  const env = sessionEnv({ PATH: '/bin', NOTIFY_SOCKET: '/run/x', WATCHDOG_USEC: '1', WATCHDOG_PID: '2' })
  assert.deepEqual(env, { PATH: '/bin' })
})

test('the unit file asks for the watchdog and lets the runner\'s keepalive through', () => {
  const unit = readFileSync(new URL('../systemd/goblinworks-runner.service', import.meta.url), 'utf8')
  assert.match(unit, /^WatchdogSec=\d+/m)
  assert.match(unit, /^NotifyAccess=all$/m)
  const sec = Number(/^WatchdogSec=(\d+)/m.exec(unit)[1])
  assert.ok(sec >= 300 && sec < STALL_MIN * 60, 'long enough for a slow pass, shorter than the stall exit')
})
