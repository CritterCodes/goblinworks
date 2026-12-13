// The runner under systemd's watchdog (devteam/systemd/goblinworks-runner.service: WatchdogSec, NotifyAccess=all). The
// runner sends a keepalive (`systemd-notify WATCHDOG=1`, the sd_notify protocol) at a third of the watchdog's time while
// its loop comes round. A runner whose event loop is stuck (a call that never returns and blocks it) sends none, and
// systemd restarts it; one whose loop has not come round in STALL_MIN minutes stops sending and exits on its own (bin/runner.mjs).
// Sessions never inherit the watchdog's settings (session.mjs sessionEnv), so none can keep a hung runner alive.
import { execFile } from 'node:child_process'
import { runnerStalled } from './runnerRules.mjs'

/** How often to send the keepalive (ms), or null when this process is not under a systemd watchdog meant for it. */
export function watchdogEveryMs(env = process.env, pid = process.pid) {
  if (!env.NOTIFY_SOCKET) return null
  const usec = Number(env.WATCHDOG_USEC)
  if (!Number.isSafeInteger(usec) || usec <= 0) return null
  if (env.WATCHDOG_PID !== undefined && env.WATCHDOG_PID !== '' && Number(env.WATCHDOG_PID) !== pid) return null
  return Math.max(1000, Math.floor(usec / 1000 / 3))
}

const notify = (cmd, args) => new Promise((resolve, reject) => execFile(cmd, args, { timeout: 10_000 }, (e) => (e ? reject(e) : resolve())))

/**
 * One keepalive, when the loop is not stalled (`loopAt`: when it last came round, ms; null before it starts — waiting
 * for the machine's runner turn is not a stall). Returns whether it was sent; a failure is said through `log`, never thrown.
 */
export async function keepAlive({ loopAt, now = Date.now(), run = notify, log = () => {} }) {
  if (loopAt !== null && runnerStalled(loopAt, now)) return false
  try { await run('systemd-notify', ['WATCHDOG=1']); return true } catch (e) { log(`the watchdog's keepalive was not sent (${e.message})`); return false }
}
