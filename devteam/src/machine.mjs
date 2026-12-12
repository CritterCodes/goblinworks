// What the runner reads on its own machine (job 2i; moved out of bin/runner.mjs for A2 so each read is tested): the
// sessions working in its worktrees (/proc), a session's log, and what git and GitHub say about a request's branch.
// `run(cwd, cmd, args, timeout)` → { code, out, err } runs a command; the real one is `exec`.
import { spawnSync } from 'node:child_process'
import { closeSync, fstatSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { prBodyFile } from './session.mjs'

/** Runs `cmd` in `cwd`: { code (null when it did not run or was killed), out, err }. */
export function exec(cwd, cmd, args, timeout = 60_000) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] })
  return { code: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() || (r.error ? r.error.message : '') }
}

const TICKS = 100
/** When this machine started (ms), from /proc/stat — null when it cannot be read. */
export const bootMsOf = (proc = '/proc') => { try { return Number(/^btime (\d+)$/m.exec(readFileSync(join(proc, 'stat'), 'utf8'))[1]) * 1000 } catch { return null } }

/** Per worktree under `root`, whether any process works in it: [{ project, n, pid (its group), ageMin }]. */
export function liveSessions(root, { proc = '/proc', bootMs = bootMsOf(proc), now = Date.now() } = {}) {
  const out = new Map()
  let pids = []
  try { pids = readdirSync(proc).filter((x) => /^\d+$/.test(x)) } catch { return [] }
  for (const pid of pids) {
    let cwd
    try { cwd = readlinkSync(join(proc, pid, 'cwd')) } catch { continue }
    if (!cwd.startsWith(`${root}/`)) continue
    const m = /^([a-z0-9-]+)\/request-(\d+)(?:\/|$)/.exec(cwd.slice(root.length + 1))
    if (!m) continue
    let stat; try { stat = readFileSync(join(proc, pid, 'stat'), 'utf8') } catch { continue }
    const f = stat.slice(stat.lastIndexOf(')') + 2).split(' ') // fields from the 3rd: state, ppid, pgrp, …, starttime is the 22nd
    const pgrp = Number(f[2]), start = Number(f[19])
    const key = `${m[1]}/${m[2]}`
    if (out.has(key) && out.get(key).pid === pgrp) continue
    const ageMin = bootMs ? (now - (bootMs + (start / TICKS) * 1000)) / 60_000 : 0
    if (!out.has(key) || pgrp === Number(pid)) out.set(key, { project: m[1], n: Number(m[2]), pid: pgrp, ageMin })
  }
  return [...out.values()]
}

/** The last `bytes` of `file`, as text. */
export function tail(file, bytes = 8192) {
  if (!file) return ''
  try { const fd = openSync(file, 'r'); try { const size = fstatSync(fd).size; const b = Buffer.alloc(Math.min(bytes, size)); readSync(fd, b, 0, b.length, size - b.length); return b.toString('utf8') } finally { closeSync(fd) } } catch { return '' }
}

/** When `file` was last written (ms). */
export const logAt = (file) => { try { return file ? statSync(file).mtimeMs : 0 } catch { return 0 } }

/** The newest log of request `n` in `project`, under `stateDir`/logs. */
export const latestLog = (stateDir, project, n) => { const d = join(stateDir, 'logs', project); try { const f = readdirSync(d).filter((x) => x.startsWith(`request-${n}-`)).sort().at(-1); return f ? join(d, f) : null } catch { return null } }

/** The size of folder `dir` in bytes (du). */
export const bytesOf = (dir, run = exec) => { const r = run(dir, 'du', ['-sb', '.'], 120_000); return Number((r.code === 0 ? r.out : '0').split(/\s/)[0]) || 0 }

/** afterSession's reads and GitHub calls for `job` of `project`, whose checkout is `repo` (afterSession.mjs `deps`, less hub, pause and now). */
export function sessionDeps({ repo, project, job, log, stateDir, run = exec }) {
  const out = (cwd, cmd, args, timeout) => { const r = run(cwd, cmd, args, timeout); return r.code === 0 ? r.out : null }
  return {
    tail: async () => tail(log ?? latestLog(stateDir, project, job.n)),
    pushedSha: async () => (out(repo, 'git', ['ls-remote', 'origin', `refs/heads/${job.branch}`]) ?? '').split(/\s/)[0] || null,
    pullCount: async () => { const o = out(repo, 'gh', ['pr', 'list', '--head', job.branch, '--state', 'all', '--json', 'number']); try { return o === null ? null : JSON.parse(o).length } catch { return null } },
    newestPull: async () => { const o = out(repo, 'gh', ['pr', 'list', '--head', job.branch, '--state', 'all', '--limit', '1', '--json', 'number,state']); try { const [p] = JSON.parse(o); return p && Number.isSafeInteger(p.number) ? { number: p.number, state: String(p.state).toUpperCase() } : null } catch { return null } },
    savedBody: async () => { try { return readFileSync(join(stateDir, 'bodies', project, prBodyFile(job.n)), 'utf8') } catch { return null } },
    openPull: async ({ branch, base, title, body }) => {
      const r = run(repo, 'gh', ['pr', 'create', '--head', branch, '--base', base, '--title', title, '--body', body])
      if (r.code !== 0) throw new Error(`Command failed: gh pr create\n${r.err}`)
      const url = r.out.split('\n').at(-1)
      return { number: Number(/\/pull\/(\d+)/.exec(url)?.[1]), url }
    },
  }
}
