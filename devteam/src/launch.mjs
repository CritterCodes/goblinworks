// Starting a build session (job 2f): the project's runner settings, the request's worktree, and the session itself.
//
// Settings live in the project, in `.goblinworks/runner.json` as committed on main (read as the harness reads its own), chosen by the project's user (DECISIONS 41, 2026-12-10:
// "Let the user pick what permission they want to run it in"):
//   { "permissionMode": "bypassPermissions", "model": "opus", "base": "main",
//     "identity": { "name": "…", "email": "…" }, "readyList": true }
// permissionMode is required — there is no silent default; a project that names none is not built. model is optional
// (Claude Code's own default when absent). base is the branch builds start from (default main). identity is who build
// sessions commit as (DECISIONS 52: a project's deploys — Vercel, say — may refuse commits from another address); left
// out, the project's own git config on this machine, then the machine's. readyList: also build the project's ready list
// (docs/READY.md on main), not only filed requests (default false: nothing is built that nobody asked for).
// A5: "models" maps a job kind to a model ({ "ready": "sonnet" }; runnerRules.mjs kindOf, modelFor), "model" being the
// default for the rest; "fallbackModel" is tried once for a session that failed before any output (fallbackModelFor).
//
// A session runs detached, in its own process group, writing straight to its log: it outlives a restart of the runner,
// which adopts it again (runnerRules.mjs `sessionsOnRestart`) — nothing pipes into a runner that is gone.
import { execFile, execFileSync, spawn, spawnSync } from 'node:child_process'
import { chmodSync, closeSync, copyFileSync, existsSync, mkdirSync, openSync, readdirSync, readFileSync, readlinkSync, realpathSync, statSync, writeSync } from 'node:fs'
import { dirname, isAbsolute, join, resolve } from 'node:path'
import { harnessOf } from '../../harness/src/installed.mjs'
import { STREAM_ARGS } from './stream.mjs'
import { recordGroup } from './groups.mjs'
import { RESERVED_ENV } from './session.mjs'
import { MAIN_REFS } from '../../harness/src/config.mjs'

export const PERMISSION_MODES = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan']
const MODEL = /^[A-Za-z0-9][\w.:@/\[\]-]{0,199}$/ // any provider's id: Vertex's claude-sonnet-4-5@20250929, Bedrock's ARNs; never a leading - (an option)
const KIND = /^[a-z][a-z0-9-]{0,31}$/ // a job kind (runnerRules.mjs kindOf)
const BRANCH = /^(?!.*\.\.)(?!.*\/\/)(?!\/)(?!.*\/$)(?!.*\.lock$)[\w./-]{1,100}$/

/**
 * A file as the last commit on the project's main has it — the harness's rule for its settings (harness/src/config.mjs):
 * origin's main when the project has a remote named origin (never a local main a session can move), else the local
 * main. { text, ref } or { problem }; { missing, ref } when main has no such file.
 */
export function fromMain(repo, path) {
  let listed
  try { listed = git(repo, 'for-each-ref', '--format=%(refname) %(objectname)', ...MAIN_REFS) } catch (e) { return { problem: `git could not read ${repo} (${String(e.stderr || e.message).trim().split('\n')[0]})`, unread: true } }
  const refs = new Map(listed.split('\n').filter(Boolean).map((l) => l.split(' ')))
  const ref = MAIN_REFS.find((r) => refs.get(r))
  if (!ref) return { problem: `${repo} has no main branch yet (${MAIN_REFS.join(', ')}).` }
  let origin
  try { origin = hasOrigin(repo) } catch (e) { return { problem: e.message, unread: true } }
  // the runner fetches origin itself (bin/runner.mjs fetchSoon): not fetched yet is a read to try again (A7 review)
  if (ref.startsWith('refs/heads/') && origin) return { problem: `${repo} has a remote (origin) whose main is not fetched here: run \`git fetch origin && git remote set-head origin -a\` in it.`, unread: true }
  // listed or not: a read that worked (A2: `cat-file -e` failing for any reason had read as "no such file")
  let entry
  try { entry = git(repo, 'ls-tree', '--name-only', ref, '--', path) } catch (e) { return { problem: `${path} on ${ref} could not be read (${String(e.stderr || e.message).trim().split('\n')[0]})`, unread: true } }
  if (entry === '') return { missing: true, ref }
  try { return { text: git(repo, 'cat-file', 'blob', `${ref}:${path}`), ref } } catch (e) { return { problem: `${path} on ${ref} could not be read (${String(e.stderr || e.message).trim().split('\n')[0]})`, unread: true } }
}

/**
 * A7 re-review: the repository gh is aimed at, from `runnerSettings(repo)`'s answer: its "repository", or null when it
 * names none (the checkout's own remote is the project's). Settings not read throw — gh would then read the checkout's
 * remote, maybe another repository, and a sweep on its list would close requests its pull requests never named.
 */
export function repositoryOf(got) {
  if (got?.problem || !got?.settings) throw new Error(`the project's settings were not read (${got?.problem ?? 'no answer'}): which repository its pull requests are in is not known`)
  return got.settings.repository ?? null
}

/**
 * The project's runner settings, from `.goblinworks/runner.json` on main (review 1, 2026-12-10: never the working folder,
 * which a session can edit): { settings } or { problem } (said plainly; the runner builds nothing for it).
 */
export function runnerSettings(repo) {
  const file = '.goblinworks/runner.json'
  const got = fromMain(repo, file)
  if (got.problem) return { problem: got.problem, ...(got.unread ? { unread: true } : {}) }
  if (got.missing) return { problem: `There is no ${file} on main (${got.ref}): the project's user picks how its build sessions run (at least "permissionMode": one of ${PERMISSION_MODES.join(', ')}), and commits it.` }
  let v
  try { v = JSON.parse(got.text.replace(/^\ufeff/, '')) } catch (e) { return { problem: `${file} on main is not valid JSON (${e.message}).` } }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { problem: `${file} must hold one JSON object.` }
  if (!PERMISSION_MODES.includes(v.permissionMode)) return { problem: `${file}: "permissionMode" must be one of ${PERMISSION_MODES.join(', ')} — the project's user picks it.` }
  if (v.model !== undefined && (typeof v.model !== 'string' || !MODEL.test(v.model))) return { problem: `${file}: "model" is a model's name or alias (e.g. opus).` }
  // A5: a model per job kind ({ "ready": "sonnet" }), the default above for the rest, a fallback tried only before any output
  if (v.models !== undefined && (!v.models || typeof v.models !== 'object' || Array.isArray(v.models) || Object.entries(v.models).some(([k, m]) => !KIND.test(k) || typeof m !== 'string' || !MODEL.test(m)))) return { problem: `${file}: "models" maps a job kind (lower-case: build, ready, …) to a model's name or alias, e.g. { "ready": "sonnet" }.` }
  if (v.fallbackModel !== undefined && v.fallbackModel !== null && (typeof v.fallbackModel !== 'string' || !MODEL.test(v.fallbackModel))) return { problem: `${file}: "fallbackModel" is a model's name or alias.` }
  if (v.base !== undefined && (typeof v.base !== 'string' || !BRANCH.test(v.base))) return { problem: `${file}: "base" is a branch name.` }
  if (v.identity !== undefined && v.identity !== null && !identityOk(v.identity)) return { problem: `${file}: "identity" is { "name": "…", "email": "…" } — who build sessions commit as (one line each, an email address).` }
  if (v.readyList !== undefined && typeof v.readyList !== 'boolean') return { problem: `${file}: "readyList" is true or false.` }
  // A6: what sessions get is the project's to say, and nothing else
  if (v.repository !== undefined && v.repository !== null && (typeof v.repository !== 'string' || !REPOSITORY.test(v.repository))) return { problem: `${file}: "repository" is the GitHub repository, owner/name.` }
  const setup = typeof v.setup === 'string' ? { command: v.setup } : v.setup
  if (setup !== undefined && setup !== null && (typeof setup !== 'object' || Array.isArray(setup) || !COMMAND_OK(setup.command) || (setup.minutes !== undefined && (!Number.isSafeInteger(setup.minutes) || setup.minutes < 1 || setup.minutes > SETUP_MAX_MIN)))) return { problem: `${file}: "setup" is the command that readies a new worktree (one line), or { "command": "…", "minutes": 1 to ${SETUP_MAX_MIN} } (default ${SETUP_MIN}).` }
  if (v.envFiles !== undefined && (!Array.isArray(v.envFiles) || v.envFiles.length > 20 || !v.envFiles.every(envFileOk))) return { problem: `${file}: "envFiles" lists the git-ignored files copied from the project's folder into each worktree, each a path inside the project (e.g. ".env.local"), at most 20.` }
  if (v.check !== undefined && v.check !== null && !COMMAND_OK(v.check)) return { problem: `${file}: "check" is the command a session checks its change with, one line.` }
  // A10: Claude Code permission rules the project denies its sessions (`--disallowedTools`; they hold in every mode,
  // bypassPermissions included): Edit(<path>) keeps every file tool off a path; Bash(<prefix>:*) is a speed bump only
  if (v.deny !== undefined && (!Array.isArray(v.deny) || v.deny.length > 100 || !v.deny.every(DENY_OK))) return { problem: `${file}: "deny" lists Claude Code permission rules the project's sessions are refused, e.g. ["Edit(~/.config/**)", "Bash(systemctl:*)"] — each a tool's name, optionally with its rule in brackets, one line, at most 300 characters; at most 100.` }
  if (v.env !== undefined && !envOk(v.env)) return { problem: `${file}: "env" is { "*": { "NAME": "value" }, "<job kind>": { … } } — names in capitals, values text; never a name the runner sets (${RUNNER_NAMES}). It is on main for anyone to read: no secrets (those go in envFiles).` }
  return { settings: { permissionMode: v.permissionMode, model: v.model ?? null, models: { ...(v.models ?? {}) }, fallbackModel: v.fallbackModel ?? null, base: v.base ?? 'main', identity: v.identity ? { name: v.identity.name.trim(), email: v.identity.email.trim() } : null, readyList: v.readyList === true,
    repository: v.repository ?? null, setup: setup ? { command: setup.command.trim(), minutes: setup.minutes ?? SETUP_MIN } : null, envFiles: [...(v.envFiles ?? [])], check: typeof v.check === 'string' ? v.check.trim() : null, env: structuredClone(v.env ?? {}), deny: [...(v.deny ?? [])] } }
}

const REPOSITORY = /^[A-Za-z0-9][\w.-]{0,99}\/[\w.-]{1,100}$/
export const SETUP_MIN = 20, SETUP_MAX_MIN = 40 // a setup's limit: under the runner's 45-minute stall (runnerRules.mjs STALL_MIN)
const DENY_OK = (r) => typeof r === 'string' && r.length <= 300 && /^[A-Z][A-Za-z0-9_]*(?:\([^\x00-\x1f\x7f]+\))?$/.test(r) // a tool, and its rule in brackets
const COMMAND_OK = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= 1000 && !/[\x00-\x1f\x7f]/.test(s)
const envFileOk = (f) => typeof f === 'string' && f.length > 0 && f.length <= 200 && !f.startsWith('/') && !/[\x00-\x1f\\]/.test(f) && f.split('/').every((p) => p !== '' && p !== '.' && p !== '..') && f.split('/')[0] !== '.git'
/** Names a project's env may not set: the runner's own, and those that would aim git, gh or the session elsewhere. */
// RESERVED_ENV (session.mjs): names a project's env may not set — the runner's own, and those that aim git, gh or the session elsewhere
const RUNNER_NAMES = 'GOBLIN_*, GIT_*, GH_*, GITHUB_*, CLAUDE*, ANTHROPIC_*, PATH, HOME, USER, SHELL, EMAIL'
const ENV_NAME = /^[A-Z_][A-Z0-9_]{0,63}$/
const envOk = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && Object.entries(v).every(([kind, vars]) => (kind === '*' || KIND.test(kind)) && !!vars && typeof vars === 'object' && !Array.isArray(vars)
  && Object.entries(vars).every(([k, x]) => ENV_NAME.test(k) && !RESERVED_ENV.test(k) && typeof x === 'string' && x.length <= 2000 && !x.includes('\0')))

/** The env a job of `kind` gets from the project's settings: everyone's ("*"), then its kind's over it. */
export const jobEnvOf = (settings, kind) => ({ ...(settings?.env?.['*'] ?? {}), ...(Object.hasOwn(settings?.env ?? {}, kind) ? settings.env[kind] : {}) })

/** Whether `dir` is the runner's own checkout `runnerRoot`, or inside it (a session there is refused: A6). */
export function insideRunner(dir, runnerRoot) {
  if (!runnerRoot) return false
  const real = (p) => { try { return realpathSync(p) } catch { return resolve(p) } }
  const d = real(dir), r = real(runnerRoot)
  return d === r || d.startsWith(`${r}/`)
}
const refuseRunner = (cwd, runnerRoot) => { if (insideRunner(cwd, runnerRoot)) throw new Error(`${cwd} is in the runner's own checkout (${runnerRoot}): no session or setup runs there.`) }

/**
 * A6: the env files the project lists, copied from its folder (`repo`) into the worktree `dir` (mode 600), each at the
 * same path — only these. One that is not in the project's folder, or that git tracks (it is in the worktree already,
 * and a copy would change it), throws: the job stops and says which.
 */
export function copyEnvFiles({ repo, dir, files }) {
  for (const f of files ?? []) {
    if (!envFileOk(f)) throw new Error(`${f} is not a path inside the project.`)
    const from = join(repo, f), to = join(dir, f)
    let st
    try { st = statSync(from) } catch (e) { throw new Error(e.code === 'ENOENT' ? `${f} is not in ${repo} on this machine (it is listed in envFiles)` : `${f} in ${repo} cannot be read (${e.code ?? e.message})`) }
    if (!st.isFile()) throw new Error(`${f} in ${repo} is not a file.`)
    if (gitOk(dir, 'ls-files', '--error-unmatch', '--', f)) throw new Error(`${f} is tracked by git: only files git ignores are copied (envFiles).`)
    // review: one git does not ignore could be committed and pushed by the session — add it to the project's .gitignore
    if (!gitOk(dir, 'check-ignore', '-q', '--', f)) throw new Error(`${f} is not ignored by git in the project (its .gitignore): a session could commit and push it, so it is not copied (envFiles)`)
    mkdirSync(dirname(to), { recursive: true })
    copyFileSync(from, to)
    chmodSync(to, 0o600)
  }
}

/**
 * A6: the project's setup command (`sh -c`), in the worktree `cwd`, with `env`, its output added to `log`, stopped (its
 * whole process group) after `minutes` (`limitMs` in tests). Resolves { ok: true, code: 0 } or { ok: false, code,
 * timedOut?, words } — words to tell the request. A setup in the runner's own checkout is refused.
 */
const setups = new Map() // the setups under way: child → stop(), for stopSetups()

let refusing = false // A7 re-review: the runner is stopping — no setup starts after its first stop

/**
 * Stops every setup under way (the runner stopping or exiting): each one's whole process group, at once; with
 * `refuseNew`, any that would start later is not started. Returns how many were stopped.
 */
export function stopSetups({ refuseNew = false } = {}) {
  if (refuseNew) refusing = true
  const n = setups.size
  for (const stop of [...setups.values()]) stop()
  return n
}

/** Setups may start again (tests). */
export function allowSetups() { refusing = false }

export function runSetup({ cwd, command, minutes, env, log, runnerRoot = null, limitMs = null }) {
  try { refuseRunner(cwd, runnerRoot) } catch (e) { return Promise.reject(e) }
  if (refusing) return Promise.resolve({ ok: false, code: null, stopped: true, words: 'the runner was stopping' })
  const limit = limitMs ?? minutes * 60_000
  return new Promise((resolve) => {
    const fd = openSync(log, 'a', 0o600)
    let child
    try {
      writeSync(fd, `[goblinworks runner] setup: ${command}\n`)
      child = spawn('/bin/sh', ['-c', command], { cwd, env, stdio: ['ignore', fd, fd], detached: true })
    } catch (e) { closeSync(fd); resolve({ ok: false, code: null, words: `it did not start (${e.message})` }); return }
    closeSync(fd)
    let timedOut = false, stopped = false, killer = null
    const group = (sig) => { try { process.kill(-child.pid, sig) } catch { /* gone */ } }
    const timer = setTimeout(() => {
      timedOut = true
      group('SIGTERM')
      killer = setTimeout(() => group('SIGKILL'), 10_000)
    }, limit)
    setups.set(child, () => { stopped = true; group('SIGKILL') })
    const unrecord = recordGroup(child.pid, 'setup') // A9 re-review: a watchdog kill of a hung runner stops it too (groups.mjs)
    child.on('error', (e) => { clearTimeout(timer); setups.delete(child); unrecord(); resolve({ ok: false, code: null, words: `it did not start (${e.message})` }) })
    child.on('close', (code, signal) => {
      clearTimeout(timer); clearTimeout(killer); setups.delete(child)
      if (timedOut || stopped) group('SIGKILL') // what it left running in its group, too
      unrecord()
      if (!timedOut && !stopped && code === 0) { resolve({ ok: true, code: 0 }); return }
      // its own lines stay in its log, on this machine: they may hold what it printed of the project's secrets (review)
      const words = stopped ? 'the runner stopped while it ran' : timedOut ? `it did not finish in ${minutes} minute${minutes === 1 ? '' : 's'}` : `exit ${code ?? signal}`
      resolve({ ok: false, code: code ?? null, ...(timedOut ? { timedOut: true } : {}), ...(stopped ? { stopped: true } : {}), words })
    })
  })
}

const NAME_OK = (s) => typeof s === 'string' && s.trim().length > 0 && s.length <= 100 && !/[\x00-\x1f\x7f<>]/.test(s)
const EMAIL_OK = (s) => typeof s === 'string' && s.length <= 254 && /^[^\s@<>]+@[^\s@<>]+$/.test(s.trim())
const identityOk = (v) => !!v && typeof v === 'object' && !Array.isArray(v) && NAME_OK(v.name) && EMAIL_OK(v.email)

/**
 * Who a build session in `repo` commits as (DECISIONS 52): `settings.identity` when the project names one; else the
 * project's own git config as git reads it there (its folder's, then this machine's). { name, email, from } or
 * { problem } — never a made-up address a host would refuse. `env`: the environment git is run with (tests).
 */
export function gitIdentity(repo, settings, env = process.env) {
  if (settings?.identity) return { ...settings.identity, from: 'runner.json' }
  // A7 re-review: git saying the key is not set (exit 1, nothing written) is none; any other failure is not known
  const get = (k) => {
    const r = spawnSync('git', ['config', '--get', k], { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 10_000 })
    if (r.status === 0) return r.stdout.trim()
    if (r.status === 1 && !String(r.stdout).trim()) return ''
    throw new Error(`git could not read ${k} in ${repo} (${String(r.stderr || r.error?.message || `exit ${r.status}`).trim().split('\n')[0]})`)
  }
  let name, email
  try { name = get('user.name'); email = get('user.email') } catch (e) { return { problem: e.message, unread: true } }
  if (NAME_OK(name) && EMAIL_OK(email)) return { name, email, from: 'git config' }
  return { problem: `There is no git identity for its commits (user.name and user.email): set "identity" in the project's .goblinworks/runner.json, or \`git -C ${repo} config user.email …\` (and user.name) on this machine.` }
}

// Git-ignored paths made again by a command or by the runner, never anyone's only copy: everything else ignored counts.
const REMADE = /^(?:node_modules|\.venv|venv|__pycache__|\.pytest_cache|\.next|\.nuxt|\.turbo|\.cache|dist|build|out|target|coverage|\.gradle|\.vercel)(?:\/|$)|(?:^|\/)\.claude\/settings\.local\.json$|(?:^|\/)node_modules(?:\/|$)|\.pyc$/

/**
 * What would be lost if the worktree at `dir` were removed — '' when nothing: uncommitted changes, git-ignored files that
 * are not made again (review 1, 2026-12-10: ignored files had counted as nothing to lose), and with `pushed`, commits on
 * no remote. A folder git cannot read is said as such (it is never removed).
 */
export function unsavedIn(dir, { pushed = false, remade = [] } = {}) {
  let st
  try { st = git(dir, ...STATUS) } catch { return 'it is not a worktree git can read' }
  const words = unsavedOf(dir, st, remade)
  if (words || !pushed) return words
  let n
  try { n = git(dir, ...UNPUSHED) } catch { return 'its commits could not be counted' }
  return n !== '0' ? 'it has commits not pushed' : ''
}

/** unsavedIn without blocking the runner's loop (review: git on each worktree, one after another, held it for minutes). */
export async function unsavedInAsync(dir, { pushed = false, remade = [] } = {}) {
  const st = await gitAsync(dir, STATUS)
  if (st === null) return 'it is not a worktree git can read'
  const words = unsavedOf(dir, st, remade)
  if (words || !pushed) return words
  const n = await gitAsync(dir, UNPUSHED)
  if (n === null) return 'its commits could not be counted'
  return n !== '0' ? 'it has commits not pushed' : ''
}
const STATUS = ['status', '--porcelain', '--ignored=matching', '--untracked-files=all']
const UNPUSHED = ['rev-list', '--count', 'HEAD', '--not', '--remotes']
const gitAsync = (cwd, args) => new Promise((res) => execFile('git', args, { cwd, encoding: 'utf8', timeout: 120_000, maxBuffer: 32 * 1024 * 1024 }, (e, out) => res(e ? null : String(out).trim())))

function unsavedOf(dir, st, remade) {
  const lines = st.split('\n').filter(Boolean)
  if (lines.some((l) => !l.startsWith('!! '))) return 'it has uncommitted changes'
  // A6: the env files the runner copies in are made again too — also inside a folder git ignores whole (review)
  const ignored = lines.map((l) => l.slice(3).replace(/^"|"$/g, '')).filter((f) => !REMADE.test(f) && !remade.includes(f) && !(f.endsWith('/') && onlyRemade(dir, f, remade)))
  if (ignored.length) return `it holds git-ignored files (${ignored.slice(0, 3).join(', ')}${ignored.length > 3 ? ', …' : ''})`
  return ''
}

/** Whether an ignored folder `rel` (ending in /) holds only env files the runner copies in (at most a few hundred entries looked at). */
function onlyRemade(dir, rel, remade) {
  if (!remade.some((f) => f.startsWith(rel))) return false
  const todo = [rel]
  let seen = 0
  while (todo.length) {
    const d = todo.pop()
    let xs
    try { xs = readdirSync(join(dir, d), { withFileTypes: true }) } catch { return false }
    for (const x of xs) {
      if (++seen > 500) return false
      const f = `${d}${x.name}`
      if (x.isDirectory()) todo.push(`${f}/`)
      else if (!remade.includes(f)) return false
    }
  }
  return true
}

/**
 * Whether `repo` has a remote named origin: git saying the key is absent (exit 1, nothing written) is no; any other
 * failure throws. `run(cwd, args)` → { code, out, err } (tests).
 */
export function hasOrigin(repo, run = gitRun) {
  const r = run(repo, ['config', '--get', 'remote.origin.url'])
  if (r.code === 0 && r.out.trim()) return true
  if (r.code === 1 && !r.out.trim()) return false
  throw new Error(`git could not say whether ${repo} has a remote named origin (${r.code === null || r.code === undefined ? 'it did not finish' : `exit ${r.code}`}${String(r.err || r.out).trim() ? `: ${String(r.err || r.out).trim().split('\n')[0]}` : ''})`)
}
const gitRun = (cwd, args) => { const r = spawnSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }); return { code: r.status, out: r.stdout ?? '', err: (r.stderr ?? '') || (r.error?.message ?? '') } }

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }).trim()
const gitOk = (cwd, ...a) => { try { git(cwd, ...a); return true } catch { return false } }

/**
 * The request's worktree, `<root>/request-<n>`, on `branch`: its own branch again when it is still here (a request
 * built again keeps what its earlier session committed), else a new one from the base — origin's when the project has
 * that remote (fetched first), else the local branch. A leftover folder is cleared only when nothing in it would be
 * lost; otherwise this throws and a person looks. A project under the harness gets it in the worktree too, or no worktree.
 * `onto` (DECISIONS 85): a pull request's head branch — the new branch is made from origin's copy of it instead, and
 * `head` (the sha it began at) is returned too. Returns { dir, branch, from, guarded, head? }.
 */
/**
 * A7 review: a process whose working folder is `dir` or under it (/proc), or null — the first found. Processes that
 * cannot be read are passed over (another user's); /proc not listed throws (not known is not none).
 */
export function processIn(dir, { proc = '/proc', maxMin = 8 * 60, now = Date.now() } = {}) {
  let real; try { real = realpathSync(dir) } catch { return null }
  let boot = null; try { boot = Number(/^btime (\d+)$/m.exec(readFileSync(join(proc, 'stat'), 'utf8'))[1]) * 1000 } catch { /* its age not known: it counts */ }
  let pids
  try { pids = readdirSync(proc).filter((x) => /^\d+$/.test(x)) } catch (e) { throw new Error(`${proc} cannot be listed (${e.code ?? e.message}): whether a process works in ${dir} is not known`) }
  for (const pid of pids) {
    let cwd; try { cwd = readlinkSync(join(proc, pid, 'cwd')) } catch { continue }
    if (!(cwd === real || cwd.startsWith(`${real}/`))) continue
    // A7 re-review: one older than any session (eight hours: a leftover dev server, a watcher) never blocks for good
    if (boot) { try { const st = readFileSync(join(proc, pid, 'stat'), 'utf8'); const start = Number(st.slice(st.lastIndexOf(')') + 2).split(' ')[19]); if ((now - (boot + (start / 100) * 1000)) / 60_000 > maxMin) continue } catch { /* gone, or not read: it counts */ } }
    return Number(pid)
  }
  return null
}

export function worktreeFor({ repo, n, branch, base, root, envFiles = [], onto = null }) {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('Which request: its number.')
  if (!BRANCH.test(branch) || !BRANCH.test(base)) throw new Error('A branch name.')
  if (onto !== null && (typeof onto !== 'string' || !BRANCH.test(onto))) throw new Error('A branch name for the pull request\'s head.')
  const dir = join(root, `request-${n}`)
  const harness = harnessOf(repo) // before anything is made: a hooks file not read stops here (A2), never a worktree unguarded
  mkdirSync(root, { recursive: true })
  gitOk(repo, 'worktree', 'prune')
  if (existsSync(dir)) {
    const busy = processIn(dir)
    if (busy) throw Object.assign(new Error(`${dir} is left from before and a process still works in it (pid ${busy}): it may be the request's earlier session; nothing was removed, and it is tried again once that has ended.`), { busy: true })
    let dirty = 'it is not a worktree of this project'
    try { if (realpathSync(git(dir, 'rev-parse', '--show-toplevel')) === realpathSync(dir)) dirty = unsavedIn(dir, { remade: envFiles }) } catch { /* not a worktree */ }
    if (dirty) throw new Error(`${dir} is left from before and ${dirty}; a person looks at it (nothing was removed).`)
    git(repo, 'worktree', 'remove', '--force', dir)
  }
  // DECISIONS 85: a fix starts from the pull request's head as origin has it now (fetched before anything is made), on a
  // branch of its own — the head may be checked out in the earlier request's worktree. Gone from origin: `gone`, so the
  // runner falls back; not fetched for another reason: a throw like any other (tried again, never a new pull request)
  let head = null
  if (onto) {
    if (!hasOrigin(repo)) throw new Error(`The project has no remote named origin, so the pull request's branch ${onto} cannot be fetched.`)
    const f = gitRun(repo, ['fetch', '-q', 'origin', `+refs/heads/${onto}:refs/remotes/origin/${onto}`])
    if (f.code !== 0) {
      const l = gitRun(repo, ['ls-remote', '--exit-code', 'origin', `refs/heads/${onto}`])
      if (l.code === 2) throw Object.assign(new Error(`origin has no branch ${onto} (deleted?)`), { gone: true })
      throw new Error(`git could not fetch the pull request's branch ${onto} from origin (${String(f.err || f.out).trim().split('\n')[0] || `exit ${f.code}`})`)
    }
    head = git(repo, 'rev-parse', '--verify', `refs/remotes/origin/${onto}^{commit}`)
  }
  let from
  if (gitOk(repo, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`)) {
    from = branch
    git(repo, 'worktree', 'add', '-q', dir, branch)
  } else if (onto) {
    from = `origin/${onto}`
    git(repo, 'worktree', 'add', '-q', '--no-track', '-b', branch, dir, from)
  } else {
    const remote = hasOrigin(repo) // not known: a throw, and no worktree (review: a failed read had meant "no remote")
    if (remote) git(repo, 'fetch', '-q', 'origin', base)
    from = remote ? `origin/${base}` : base
    if (!gitOk(repo, 'rev-parse', '--verify', '-q', `${from}^{commit}`)) throw new Error(`The base ${from} is not in ${repo}.`)
    git(repo, 'worktree', 'add', '-q', '--no-track', '-b', branch, dir, from)
  }
  if (harness) {
    try { execFileSync(harness.node, [harness.installer, dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }) } catch (e) {
      gitOk(repo, 'worktree', 'remove', '--force', dir)
      throw new Error(`The project is under the Goblinworks harness, but it could not be installed in ${dir} (${String(e.stderr || e.message).trim().split('\n')[0]}); no session starts there unguarded.`)
    }
  }
  return { dir, branch, from, guarded: !!harness, ...(onto ? { head } : {}) }
}

/** The command line a build session starts with: its output streamed (A4, stream.mjs). */
export const sessionArgs = (prompt, settings) => ['-p', prompt, ...STREAM_ARGS, '--permission-mode', settings.permissionMode, ...(settings.model ? ['--model', settings.model] : []), ...(settings.deny?.length ? ['--disallowedTools', ...settings.deny] : [])] // A10: last, the flag takes every value after it

// A4, the end marker: the session runs under a small shell that, when it ends, writes "<nonce> <exit code>" to the marker
// file (written whole, then renamed into place). A runner that was down when the session ended reads it and reports
// the real result; the nonce, kept in the runner's state, tells this session's marker from a stale one. A session killed
// with its whole process group (the runner's own stop) leaves none: its end is then not known, and said so.
const WRAP = 'm=$1; k=$2; shift 2; "$@"; c=$?; printf \'%s %s\\n\' "$k" "$c" > "$m.tmp" && mv -f "$m.tmp" "$m"; exit $c'
const NONCE = /^[0-9a-f]{16}$/

/**
 * Starts the session: `claude` (or `bin`) in `cwd`, detached, its output appended to `log`. `env`: the session's
 * environment (session.mjs `sessionEnv`). `marker`: { file (absolute), nonce (16 hex) } — where its end is written.
 * Returns the child (the wrapping shell, the leader of the session's process group); its 'close' says how it ended.
 */
export function startSession({ cwd, prompt, settings, env, log, bin = 'claude', marker = null, runnerRoot = null }) {
  refuseRunner(cwd, runnerRoot) // A6: never a session in the runner's own checkout
  if (marker !== null && (typeof marker?.file !== 'string' || !isAbsolute(marker.file) || !NONCE.test(marker.nonce ?? ''))) throw new Error('The end marker: { file: an absolute path, nonce: 16 hex digits }.')
  const fd = openSync(log, 'a', 0o600)
  try {
    if (!marker) return spawn(bin, sessionArgs(prompt, settings), { cwd, env, stdio: ['ignore', fd, fd], detached: true })
    return spawn('/bin/sh', ['-c', WRAP, 'goblinworks-session', marker.file, marker.nonce, bin, ...sessionArgs(prompt, settings)], { cwd, env, stdio: ['ignore', fd, fd], detached: true })
  } finally { closeSync(fd) }
}

/**
 * How a session ended, from its end marker: { code } when the marker is there and is this session's (its nonce); null
 * when there is none (it has not ended, or it was killed with its group) or it is another's. A marker that is there but
 * cannot be read throws (A2: unknown, never "none").
 */
export function endMarker(marker) {
  if (!marker?.file) return null
  let text
  try { text = readFileSync(marker.file, 'utf8') } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`the session's end marker ${marker.file} cannot be read (${e.code ?? e.message})`) }
  const m = /^([0-9a-f]{16}) (\d{1,3})\s*$/.exec(text)
  if (!m || m[1] !== marker.nonce) return null
  return { code: Number(m[2]) }
}
