// What the runner reads on its own machine (job 2i; moved out of bin/runner.mjs for A2 so each read is tested): the
// sessions working in its worktrees (/proc), a session's log, and what git and GitHub say about a request's branch.
// `run(cwd, cmd, args, timeout)` → { code, out, err } runs a command; the real one is `exec`.
//
// A2, unknown is not none (the lessons of the system this generalises: a failed lookup read as "nothing there" rebuilt
// a pushed request, forgot running sessions and started a second beside one): every read here either worked — and may
// then say "nothing there" — or throws, saying what failed and what the command wrote to stderr, so the decision that
// needed it is not taken this time and is tried again.
import { execFile, spawnSync } from 'node:child_process'
import { closeSync, existsSync, fstatSync, openSync, readFileSync, readSync, readdirSync, readlinkSync, realpathSync, statSync } from 'node:fs'
import { join } from 'node:path'
import { prBodyFile, prCommentFile } from './session.mjs'
import { requestsPulled } from './requests.mjs'
import { madeInReflog } from './afterSession.mjs'

/** Runs `cmd` in `cwd`: { code (null when it did not run or was killed), out, err }. */
export function exec(cwd, cmd, args, timeout = 60_000) {
  const r = spawnSync(cmd, args, { cwd, encoding: 'utf8', timeout, stdio: ['ignore', 'pipe', 'pipe'] })
  return { code: r.status, out: (r.stdout ?? '').trim(), err: (r.stderr ?? '').trim() || (r.error ? r.error.message : '') }
}

/**
 * exec without blocking the runner's loop (review: du and git on each worktree, run one after another, held it longer
 * than systemd's watchdog waits). Resolves { code (null when it did not run or was killed), out, err }; never rejects.
 */
export function execAsync(cwd, cmd, args, timeout = 60_000, env = process.env) {
  return new Promise((resolve) => execFile(cmd, args, { cwd, env, encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 }, (e, out, err) => {
    const code = !e ? 0 : Number.isSafeInteger(e.code) && !e.killed ? e.code : null
    resolve({ code, out: String(out ?? '').trim(), err: String(err ?? '').trim() || (e && code === null ? e.message : '') })
  }))
}

/** The command's output when it worked; else a throw naming it, its exit, and the first lines of its stderr. */
export function need(r, what) {
  if (r.code === 0) return r.out
  const err = String(r.err ?? '').trim().split('\n').slice(0, 3).join(' / ').slice(0, 400)
  throw new Error(`${what} failed (${r.code === null || r.code === undefined ? 'it did not finish' : `exit ${r.code}`})${err ? `: ${err}` : ''}`)
}
const jsonOf = (text, what) => { try { return JSON.parse(text) } catch { throw new Error(`${what} answered something that is not JSON: ${String(text).slice(0, 120)}`) } }

const TICKS = 100
/** When this machine started (ms), from /proc/stat — null when it cannot be read. */
export const bootMsOf = (proc = '/proc') => { try { return Number(/^btime (\d+)$/m.exec(readFileSync(join(proc, 'stat'), 'utf8'))[1]) * 1000 } catch { return null } }

/**
 * Per worktree under `root`, whether any process works in it: [{ project, n, pid (its group), ageMin }]. Throws when
 * the processes cannot be listed at all; one that ends while it is read is gone.
 */
export function liveSessions(root, { proc = '/proc', bootMs = bootMsOf(proc), now = Date.now() } = {}) {
  try { root = realpathSync(root) } catch { /* not there yet: as given */ } // A7 re-review: /proc gives resolved paths
  const out = new Map()
  let pids = []
  try { pids = readdirSync(proc).filter((x) => /^\d+$/.test(x)) } catch (e) { throw new Error(`${proc} cannot be listed (${e.code ?? e.message}): which sessions run here is not known`) }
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

/** The last `bytes` of `file`, as text: '' when there is no such file; a throw when it is there but cannot be read. */
export function tail(file, bytes = 64 * 1024) { // A4: a streamed log's last event (its result) alone can be several KB
  if (!file) return ''
  let fd
  try { fd = openSync(file, 'r') } catch (e) { if (e.code === 'ENOENT') return ''; throw new Error(`the session's log ${file} cannot be read (${e.code ?? e.message})`) }
  try { const size = fstatSync(fd).size; const b = Buffer.alloc(Math.min(bytes, size)); readSync(fd, b, 0, b.length, size - b.length); return b.toString('utf8') } catch (e) { throw new Error(`the session's log ${file} cannot be read (${e.code ?? e.message})`) } finally { closeSync(fd) }
}

/**
 * A session's whole log as text, for its token counts (A4) — its last `max` bytes when it is bigger (the end, which holds
 * the result's own count). '' when there is no such file; a throw when it is there but cannot be read.
 */
export const logText = (file, max = 32 * 1024 ** 2) => tail(file, max)

/** When `file` was last written (ms) — null when that is not known (no file named, or it cannot be read). */
export const logAt = (file) => { try { return file ? statSync(file).mtimeMs : null } catch { return null } }

/** The newest log of request `n` in `project`, under `stateDir`/logs — null when there is none; a throw when the folder cannot be listed. */
export const latestLog = (stateDir, project, n) => {
  const d = join(stateDir, 'logs', project)
  let names
  try { names = readdirSync(d) } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`${d} cannot be listed (${e.code ?? e.message})`) }
  const f = names.filter((x) => x.startsWith(`request-${n}-`)).sort().at(-1)
  return f ? join(d, f) : null
}

/** The size of folder `dir` in bytes (du) — null when du could not say. */
export const bytesOf = (dir, run = exec) => sizeOf(run(dir, 'du', ['-sb', '.'], 120_000))
/** bytesOf, without blocking the loop. */
export const bytesOfAsync = async (dir, run = execAsync) => sizeOf(await run(dir, 'du', ['-sb', '.'], 120_000))
const sizeOf = (r) => { const b = r.code === 0 ? Number(r.out.split(/\s/)[0]) : NaN; return Number.isSafeInteger(b) && b >= 0 ? b : null }

/**
 * A6: the GitHub sign-in a session gets, checked at each start: the first of GOBLIN_RUNNER_GH_TOKEN, GH_TOKEN,
 * GITHUB_TOKEN, then what `gh auth token` keeps, that GitHub takes (`gh api user`). A stale one is passed over (the
 * session gets only the one that works, as GH_TOKEN). { token, from, login } — or { problem } saying what each answered
 * (never a token's value) and its `kind` — none (nothing set), refused (GitHub said no), unreachable (anything else) —
 * when none works. `run(cmd, args, env)` → { code, out, err }, or a promise of it (tests: a stand-in); the real one
 * never blocks the runner's loop.
 */
export async function githubToken({ env = process.env, run = (cmd, args, e) => execAsync(undefined, cmd, args, 20_000, e) } = {}) {
  const base = Object.fromEntries(Object.entries(env).filter(([k]) => !/^(GH_TOKEN|GITHUB_TOKEN|GH_ENTERPRISE_TOKEN|GITHUB_ENTERPRISE_TOKEN|GH_REPO|GH_HOST)$/.test(k)))
  const said = []
  const tries = ['GOBLIN_RUNNER_GH_TOKEN', 'GH_TOKEN', 'GITHUB_TOKEN'].filter((k) => typeof env[k] === 'string' && env[k].trim()).map((k) => [k, () => env[k].trim()])
  tries.push(['gh auth token', async () => { const r = await run('gh', ['auth', 'token'], base); if (r.code !== 0 || !r.out.trim()) throw new Error(firstLine(r.err) || 'gh keeps no token'); return r.out.trim() }])
  const seen = new Set()
  let asked = 0, refused = 0
  for (const [from, get] of tries) {
    let token
    try { token = await get() } catch (e) { said.push(`${from}: ${e.message}`); continue }
    if (seen.has(token)) continue
    seen.add(token)
    const r = await run('gh', ['api', 'user', '--jq', '.login'], { ...base, GH_TOKEN: token })
    if (r.code === 0) return { token, from, login: r.out.trim() || null }
    asked++
    if (/\b40[13]\b|Bad credentials/i.test(r.err)) refused++
    said.push(`${from}: ${firstLine(r.err) || `exit ${r.code}`}`)
  }
  return { kind: !asked ? 'none' : refused ? 'refused' : 'unreachable', problem: `No GitHub sign-in works (${said.join('; ') || 'none is set: GOBLIN_RUNNER_GH_TOKEN, GH_TOKEN, GITHUB_TOKEN or gh auth login'}). Sessions start without one: they cannot push or open pull requests until one works.` }
}
const firstLine = (s) => String(s ?? '').trim().split('\n')[0].slice(0, 200)

/**
 * A7: the requests the project's pull requests (any state) name (requests.mjs `requestsPulled`), read from GitHub in
 * `repo` (`repository`: owner/name, A6). Without `only`, every pull request (the sweep at start); with `only` ({ id,
 * branch }: a session just ended), those that mention its id and those on its branch. Throws when GitHub was not read,
 * or a list came back cut short at `limit` — one not read might name a request, and nothing is closed on a guess.
 */
export async function pullsNaming({ repo, repository = null, only = null, limit = 5000, run = execAsync }) {
  const asks = only ? [['--search', only.id], ...(only.branch ? [['--head', only.branch]] : [])] : [[]]
  const prs = []
  for (const a of asks) {
    const what = `gh pr list${a.length ? ` ${a.join(' ')}` : ''}`
    const r = await run(repo, 'gh', ['pr', 'list', '--state', 'all', '--limit', String(limit), ...a, '--json', 'body,headRefName,title', ...(repository ? ['--repo', repository] : [])], 120_000)
    const v = jsonOf(need(r, what), what)
    if (!Array.isArray(v)) throw new Error(`${what} answered something that is not a list`)
    if (v.length >= limit) throw Object.assign(new Error(`${what} came back cut short at ${limit}: a pull request not read might name a request`), { tooMany: true })
    prs.push(...v.map((p) => ({ body: p?.body ?? '', branch: p?.headRefName ?? '', title: p?.title ?? '' })))
  }
  return requestsPulled(prs)
}

// gh's words when a pull request number is not there: none, not unknown
const NO_SUCH_PULL = /Could not resolve to a PullRequest|no pull requests? found/i
/**
 * DECISIONS 85: pull request `pull` as GitHub has it, for a request that fixes it — { number, state (OPEN | MERGED |
 * CLOSED), headRefName, isCrossRepository, baseRefName }, or null when there is none. Not read: a throw (A2: unknown,
 * never "none" — a fix is never built into a new pull request on a failed look).
 */
export function pullHead({ repo, pull, repository = null, run = exec }) {
  if (!Number.isSafeInteger(pull) || pull < 1) throw new Error('Which pull request: its number.')
  const what = `gh pr view ${pull}`
  const r = run(repo, 'gh', ['pr', 'view', String(pull), '--json', 'number,state,headRefName,isCrossRepository,baseRefName', ...(repository ? ['--repo', repository] : [])])
  if (r.code !== 0 && NO_SUCH_PULL.test(String(r.err ?? ''))) return null
  const v = jsonOf(need(r, what), what)
  if (!v || typeof v !== 'object' || !Number.isSafeInteger(v.number)) throw new Error(`${what} answered something that is not a pull request`)
  return { number: v.number, state: String(v.state ?? '').toUpperCase(), headRefName: typeof v.headRefName === 'string' ? v.headRefName : null, isCrossRepository: v.isCrossRepository === true ? true : v.isCrossRepository === false ? false : null, baseRefName: typeof v.baseRefName === 'string' ? v.baseRefName : null }
}

/**
 * Request 41: pull request `pull`'s state as GitHub has it — OPEN, MERGED or CLOSED — or null when there is none. Not
 * read: a throw (a wait is never released on a failed look). Never blocks the runner's loop.
 */
export async function pullState({ repo, pull, repository = null, run = execAsync }) {
  if (!Number.isSafeInteger(pull) || pull < 1) throw new Error('Which pull request: its number.')
  const what = `gh pr view ${pull}`
  const r = await run(repo, 'gh', ['pr', 'view', String(pull), '--json', 'number,state', ...(repository ? ['--repo', repository] : [])], 60_000)
  if (r.code !== 0 && NO_SUCH_PULL.test(String(r.err ?? ''))) return null
  const v = jsonOf(need(r, what), what)
  if (!v || typeof v !== 'object' || v.number !== pull) throw new Error(`${what} answered something that is not that pull request`)
  return String(v.state ?? '').toUpperCase()
}

/**
 * Request 41: the pull requests (any state) that name request `id` by their body's own `Request: <id>` line (as
 * `requestsPulled` reads them) — [{ number, state }]. Not read: a throw.
 */
export async function pullsOfRequest({ repo, id, repository = null, run = execAsync }) {
  if (typeof id !== 'string' || !/^req_[0-9a-f]{12}$/.test(id)) throw new Error('Which request: its id.')
  const what = `gh pr list --search ${id}`
  const r = await run(repo, 'gh', ['pr', 'list', '--state', 'all', '--limit', '100', '--search', id, '--json', 'number,state,body', ...(repository ? ['--repo', repository] : [])], 60_000)
  const v = jsonOf(need(r, what), what)
  if (!Array.isArray(v)) throw new Error(`${what} answered something that is not a list`)
  const line = new RegExp(`^Request: ${id}\\s*$`, 'm')
  return v.filter((p) => Number.isSafeInteger(p?.number) && line.test(String(p?.body ?? ''))).map((p) => ({ number: p.number, state: String(p.state ?? '').toUpperCase() }))
}

/** afterSession's reads and GitHub calls for `job` of `project`, whose checkout is `repo` (afterSession.mjs `deps`, less hub, pause and now). `repository`: owner/name from the project's settings (A6), named on every gh call. */
export function sessionDeps({ repo, project, job, log, stateDir, run = exec, repository = null }) {
  const gh = (args, what) => need(run(repo, 'gh', [...args, ...(repository ? ['--repo', repository] : [])]), what)
  // DECISIONS 85: pull request n's fields, or null when there is none (not read: a throw)
  const viewPull = (n, fields) => { const what = `gh pr view ${n}`; const r = run(repo, 'gh', ['pr', 'view', String(n), '--json', fields, ...(repository ? ['--repo', repository] : [])]); if (r.code !== 0 && NO_SUCH_PULL.test(String(r.err ?? ''))) return null; const v = jsonOf(need(r, what), what); return v && typeof v === 'object' ? v : null }
  const list = (more) => { const what = `gh pr list --head ${job.branch}`; const v = jsonOf(gh(['pr', 'list', '--head', job.branch, '--state', 'all', ...more], what), what); if (!Array.isArray(v)) throw new Error(`${what} answered something that is not a list`); return v }
  return {
    // the named log, else the newest for the request; none at all is nothing to read (an orphan's), a log not readable is unknown
    tail: async () => { const f = log ?? latestLog(stateDir, project, job.n); const t = tail(f); return t === '' && log && !existsSync(log) ? tail(latestLog(stateDir, project, job.n)) : t },
    // DECISIONS 85: a fix pushes to the pull request's branch, not its own
    pushedSha: async () => { const b = job.fixes?.branch ?? job.branch; return need(run(repo, 'git', ['ls-remote', 'origin', `refs/heads/${b}`]), `git ls-remote origin ${b}`).split(/\s/)[0] || null },
    pullState: async (n) => { const v = viewPull(n, 'number,state,headRefOid'); return v && Number.isSafeInteger(v.number) ? { number: v.number, state: String(v.state).toUpperCase(), headRefOid: typeof v.headRefOid === 'string' && v.headRefOid ? v.headRefOid : null } : null },
    // review 1 of #18: whether origin's head is the session's own push — its own branch, and git's history
    localSha: async () => { const r = run(repo, 'git', ['rev-parse', '--verify', '-q', `refs/heads/${job.branch}^{commit}`]); if (r.code === 1 && !String(r.err ?? '').trim()) return null; return need(r, `git rev-parse ${job.branch}`).trim() || null },
    // review 2 of #18: the commits the session made itself — its branch's reflog (here, in the project's checkout) and its
    // worktree HEAD's (a detached HEAD's commits are only there); the worktree gone, the branch's alone. Not read: a throw
    madeCommits: async () => {
      const read = (cwd, ref) => {
        if (run(cwd, 'git', ['rev-parse', '--verify', '-q', `${ref}^{commit}`]).code !== 0) return ''
        return need(run(cwd, 'git', ['reflog', 'show', '--no-abbrev', '--format=%H%x09%gs', ref, '--']), `git reflog ${ref}`)
      }
      const dir = job.fixes?.dir
      const texts = [read(repo, `refs/heads/${job.branch}`), ...(typeof dir === 'string' && dir && existsSync(dir) ? [read(dir, 'HEAD')] : [])]
      return [...new Set(texts.flatMap((t) => madeInReflog(t)))]
    },
    isAncestor: async (a, b) => {
      const r = run(repo, 'git', ['merge-base', '--is-ancestor', a, b])
      if (r.code === 0) return true
      if (r.code === 1) return false
      // a commit this checkout never had (someone else's push, not fetched) is not the session's own
      for (const c of [a, b]) if (run(repo, 'git', ['cat-file', '-e', `${c}^{commit}`]).code !== 0) return false
      throw new Error(`git merge-base --is-ancestor ${a} ${b} failed (${String(r.err || r.out || `exit ${r.code}`).trim().split('\n')[0]})`)
    },
    pullComments: async (n) => { const v = viewPull(n, 'number,comments'); if (!v || !Array.isArray(v.comments)) throw new Error(`gh pr view ${n} did not list its comments`); return v.comments.map((c) => String(c?.body ?? '')) },
    savedComment: async () => {
      const f = join(stateDir, 'bodies', project, prCommentFile(job.n))
      try { return readFileSync(f, 'utf8') } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`the pull request comment the session saved, ${f}, cannot be read (${e.code ?? e.message})`) }
    },
    postComment: async (n, body) => { gh(['pr', 'comment', String(n), '--body', body], `gh pr comment ${n}`); return true },
    pullCount: async () => list(['--json', 'number']).length,
    newestPull: async () => { const [p] = list(['--limit', '1', '--json', 'number,state']); return p && Number.isSafeInteger(p.number) ? { number: p.number, state: String(p.state).toUpperCase() } : null },
    savedBody: async () => {
      const f = join(stateDir, 'bodies', project, prBodyFile(job.n))
      try { return readFileSync(f, 'utf8') } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`the pull request body the session saved, ${f}, cannot be read (${e.code ?? e.message})`) }
    },
    openPull: async ({ branch, base, title, body }) => {
      const url = gh(['pr', 'create', '--head', branch, '--base', base, '--title', title, '--body', body], `gh pr create --head ${branch} --base ${base}`).split('\n').at(-1)
      const number = Number(/\/pull\/(\d+)/.exec(url)?.[1])
      if (!Number.isSafeInteger(number)) throw new Error(`gh pr create --head ${branch} did not say which pull request it opened (${String(url).slice(0, 120)}); a person looks before another is opened`)
      return { number, url }
    },
  }
}
