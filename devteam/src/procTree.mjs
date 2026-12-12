// Stopping a build session and everything under it (S1e review 1: a hung session was stopped by its process group
// only, and a tool command that had made a group of its own — a dev server, a watcher — kept running).
//
// How (Claude's choice, 2026-12-10): walk the processes by parent id in /proc from the session, keep each one's start
// time, and signal each process group in that tree; before SIGTERM and again before SIGKILL, signal only what is still
// the same process (its pid and start time). Chosen over running each session under `systemd-run --user --scope`: that
// needs a systemd user session on every machine, while /proc is on any Linux, and sessions stay plain detached children
// that a restarted runner adopts as before. Known limit: a process that double-forks away from the tree before the walk
// is not found (its parent is no longer in the tree).
import { readFileSync, readdirSync } from 'node:fs'

/**
 * pid → its start (clock ticks since boot, as text), its parent, its process group — null when there is no such process.
 * A process that is there but cannot be read throws (A2: read as gone, an adopted session was taken for ended).
 */
export function statOf(pid, { proc = '/proc' } = {}) {
  let st
  try { st = readFileSync(`${proc}/${pid}/stat`, 'utf8') } catch (e) {
    if (e.code === 'ENOENT' || e.code === 'ESRCH') return null
    throw new Error(`${proc}/${pid}/stat cannot be read (${e.code ?? e.message})`)
  }
  const f = st.slice(st.lastIndexOf(')') + 2).split(' ') // from the 3rd field: state, ppid, pgrp, …, starttime the 22nd
  return { pid: Number(pid), ppid: Number(f[1]), pgrp: Number(f[2]), start: f[19] ?? null }
}
/** When `pid` started, or null when it is gone: with the pid, it names one process. Throws when that is not known. */
export const startOf = (pid, o) => (Number.isSafeInteger(pid) && pid > 0 ? statOf(pid, o)?.start ?? null : null)

/** Every process now: [{ pid, ppid, pgrp, start }]. Throws when the processes cannot be listed; one that cannot be read is left out. */
export function snapshot({ proc = '/proc' } = {}) {
  let pids = []
  try { pids = readdirSync(proc).filter((x) => /^\d+$/.test(x)) } catch (e) { throw new Error(`${proc} cannot be listed (${e.code ?? e.message})`) }
  return pids.map((p) => { try { return statOf(p, { proc }) } catch { return null } }).filter(Boolean)
}

/** The processes in the tree under `pid` (it included), from `procs` — none unless `pid` is still the process that started at `start`. */
export function treeOf(pid, start, procs) {
  const root = procs.find((p) => p.pid === pid)
  if (!root || !start || root.start !== start) return []
  const kids = new Map()
  for (const p of procs) { if (!kids.has(p.ppid)) kids.set(p.ppid, []); kids.get(p.ppid).push(p) }
  const out = [], seen = new Set()
  for (let todo = [root]; todo.length;) {
    const p = todo.pop()
    if (seen.has(p.pid)) continue
    seen.add(p.pid); out.push(p)
    todo.push(...(kids.get(p.pid) ?? []))
  }
  return out
}

/**
 * Stops the session `pid` (started at `start`) and its tree: SIGTERM, then after `graceMs` SIGKILL. A group is signalled
 * whole only when its leader is in the tree; a tree member in another group is signalled alone. Each signal goes only to
 * what is still the same process. Returns { stopped: how many processes were found }.
 */
export async function stopTree(pid, start, { graceMs = 15_000, read = snapshot, kill = (p, s) => process.kill(p, s) } = {}) {
  const tree = treeOf(pid, start, read())
  if (!tree.length) return { stopped: 0 }
  const inTree = new Set(tree.map((p) => p.pid))
  const signal = (sig) => {
    const done = new Set()
    for (const p of tree) {
      const same = (pid, start) => { try { return startOf(pid) === start } catch { return false } } // not known: not signalled
      if (!same(p.pid, p.start)) continue // gone, or another process now
      const whole = inTree.has(p.pgrp) && same(p.pgrp, tree.find((x) => x.pid === p.pgrp)?.start)
      const target = whole ? -p.pgrp : p.pid
      if (done.has(target)) continue
      done.add(target)
      try { kill(target, sig) } catch { /* gone meanwhile */ }
    }
  }
  signal('SIGTERM')
  await new Promise((r) => setTimeout(r, graceMs))
  signal('SIGKILL')
  return { stopped: tree.length }
}
