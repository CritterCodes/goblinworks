// One runner per machine (A3). Two runners on one machine each believe their sessions are the only ones: each adopts,
// hands back and claims as if alone. So a runner takes the machine's runner turn before anything else — the harness's
// heavy-turn code (harness/src/heavyTurn.mjs), a turn file in its state folder (runnerTurnFile) — and holds it while it
// runs, beating every minute. A second runner waits, for as long as it takes, and says so once. The turn is taken over
// from a holder that is gone (as any turn), or one still running but silent past RUNNER_SILENT_MS: a runner whose loop
// is blocked so hard that even its own 45-minute stall check did not come round; it is stopped (SIGTERM, then SIGKILL),
// and its sessions, detached, outlive it and are adopted.
import { join } from 'node:path'
import { beat, takeTurn, turnFile } from '../../harness/src/heavyTurn.mjs'

/** The runner's turn file: in its own state folder, so two runners sharing a state folder can never both hold it. */
export const runnerTurnFile = (stateDir) => join(stateDir, 'runner-turn.json')

/** A holder silent this long is hung (past the runner's own stall exit, runnerRules.mjs STALL_MIN = 45). */
export const RUNNER_SILENT_MS = 50 * 60_000

/**
 * Waits for this machine's runner turn and takes it; returns how to give it back. Options: file (default the "runner"
 * turn), say, silentMs, beatEveryMs (a minute), everyMs (how often a waiter looks, 5 s), graceMs (SIGTERM to SIGKILL).
 */
export async function takeRunnerTurn({ file = turnFile('runner'), say = () => {}, silentMs = RUNNER_SILENT_MS, beatEveryMs = 60_000, everyMs = 5_000, graceMs = 15_000 } = {}) {
  // env {}: the turn's own variable stays out of this process's environment, so it never reaches a build session
  const give = await takeTurn('the Goblinworks runner', { file, env: {}, waitMs: Infinity, everyMs, silentMs, graceMs, say, why: 'one runner per machine' })
  const t = setInterval(() => { try { beat(file) } catch (e) { say(`the runner's turn could not be beaten (${e.message})`) } }, beatEveryMs)
  t.unref?.()
  return () => { clearInterval(t); give() }
}
