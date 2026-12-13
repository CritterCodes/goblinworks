// The process groups the runner starts of its own (A9 re-review): a project's setup command (launch.mjs runSetup) and
// a git fetch (board.mjs) each run in a group of their own, so killing the runner's group leaves them running. Each is
// recorded in <state>/groups/<pgid> while it runs (its leader's start time with it) and removed when it ends. When
// systemd's watchdog finds the runner hung, the launcher kills the recorded groups with it; a fresh runner, before it
// takes up worktrees, kills any left by a runner that died. A record whose pid is now another process (its start
// differs) is removed, never acted on. Nothing is recorded until the runner names the folder (the hub, which fetches
// too, records nothing). Node's own modules and procTree.mjs only: the launcher loads it.
import { mkdirSync, readFileSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { snapshot, statOf } from './procTree.mjs'

let folder = null
/** The runner's groups folder: <state>/groups. */
export const groupsDirOf = (stateDir) => join(stateDir, 'groups')
/** Names the folder groups are recorded in (null: none recorded). */
export function setGroupsDir(dir) { folder = dir }

/** Records the group `pgid` (its leader's pid) while it runs; returns the function that removes the record. Never throws. */
export function recordGroup(pgid, kind) {
  const dir = folder
  if (!dir || !Number.isSafeInteger(pgid) || pgid <= 0) return () => {}
  const file = join(dir, String(pgid))
  try {
    mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeFileSync(file, JSON.stringify({ kind, start: statOf(pgid)?.start ?? null }), { mode: 0o600 })
  } catch { return () => {} } // a record that could not be made: the group is still stopped by its own owner
  return () => { try { rmSync(file, { force: true }) } catch { /* gone */ } }
}

/**
 * Kills (SIGKILL) each group recorded in `dir` that is still the one recorded: its leader alive with the same start, or
 * its leader gone and members of its group still running. Every record is removed. Returns how many groups were killed.
 */
export function killRecordedGroups(dir) {
  let names = []
  try { names = readdirSync(dir).filter((x) => /^\d+$/.test(x)) } catch { return 0 }
  let procs = null
  let killed = 0
  for (const name of names) {
    const file = join(dir, name), pgid = Number(name)
    let rec = null
    try { rec = JSON.parse(readFileSync(file, 'utf8')) } catch { /* unreadable: its leader is checked as for no start */ }
    let mine = false
    try {
      const leader = statOf(pgid)
      if (leader) mine = !!rec?.start && leader.start === rec.start && leader.pgrp === pgid
      else { procs ??= snapshot(); mine = procs.some((p) => p.pgrp === pgid) }
    } catch { mine = false } // not readable: never a guess at someone else's group
    if (mine) { try { process.kill(-pgid, 'SIGKILL'); killed++ } catch { /* gone meanwhile */ } }
    try { rmSync(file, { force: true }) } catch { /* left */ }
  }
  return killed
}
