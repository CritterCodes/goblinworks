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
import { execFileSync, spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync, realpathSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { harnessOf } from '../../harness/src/installed.mjs'
import { STREAM_ARGS } from './stream.mjs'
import { MAIN_REFS } from '../../harness/src/config.mjs'

export const PERMISSION_MODES = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan']
const MODEL = /^[A-Za-z0-9][\w.:\[\]-]{0,79}$/
const KIND = /^[a-z][a-z0-9-]{0,31}$/ // a job kind (runnerRules.mjs kindOf)
const BRANCH = /^(?!.*\.\.)(?!.*\/\/)(?!\/)(?!.*\/$)(?!.*\.lock$)[\w./-]{1,100}$/

/**
 * A file as the last commit on the project's main has it — the harness's rule for its settings (harness/src/config.mjs):
 * origin's main when the project has a remote named origin (never a local main a session can move), else the local
 * main. { text, ref } or { problem }; { missing, ref } when main has no such file.
 */
export function fromMain(repo, path) {
  let listed
  try { listed = git(repo, 'for-each-ref', '--format=%(refname) %(objectname)', ...MAIN_REFS) } catch (e) { return { problem: `git could not read ${repo} (${String(e.stderr || e.message).trim().split('\n')[0]})` } }
  const refs = new Map(listed.split('\n').filter(Boolean).map((l) => l.split(' ')))
  const ref = MAIN_REFS.find((r) => refs.get(r))
  if (!ref) return { problem: `${repo} has no main branch yet (${MAIN_REFS.join(', ')}).` }
  if (ref.startsWith('refs/heads/') && gitOk(repo, 'config', '--get', 'remote.origin.url')) return { problem: `${repo} has a remote (origin) whose main is not fetched here: run \`git fetch origin && git remote set-head origin -a\` in it.` }
  // listed or not: a read that worked (A2: `cat-file -e` failing for any reason had read as "no such file")
  let entry
  try { entry = git(repo, 'ls-tree', '--name-only', ref, '--', path) } catch (e) { return { problem: `${path} on ${ref} could not be read (${String(e.stderr || e.message).trim().split('\n')[0]})` } }
  if (entry === '') return { missing: true, ref }
  try { return { text: git(repo, 'cat-file', 'blob', `${ref}:${path}`), ref } } catch (e) { return { problem: `${path} on ${ref} could not be read (${String(e.stderr || e.message).trim().split('\n')[0]})` } }
}

/**
 * The project's runner settings, from `.goblinworks/runner.json` on main (review 1, 2026-12-10: never the working folder,
 * which a session can edit): { settings } or { problem } (said plainly; the runner builds nothing for it).
 */
export function runnerSettings(repo) {
  const file = '.goblinworks/runner.json'
  const got = fromMain(repo, file)
  if (got.problem) return { problem: got.problem }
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
  return { settings: { permissionMode: v.permissionMode, model: v.model ?? null, models: { ...(v.models ?? {}) }, fallbackModel: v.fallbackModel ?? null, base: v.base ?? 'main', identity: v.identity ? { name: v.identity.name.trim(), email: v.identity.email.trim() } : null, readyList: v.readyList === true } }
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
  const get = (k) => { try { return execFileSync('git', ['config', '--get', k], { cwd: repo, env, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 10_000 }).trim() } catch { return '' } }
  const name = get('user.name'), email = get('user.email')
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
export function unsavedIn(dir, { pushed = false } = {}) {
  let st
  try { st = git(dir, 'status', '--porcelain', '--ignored=matching', '--untracked-files=all') } catch { return 'it is not a worktree git can read' }
  const lines = st.split('\n').filter(Boolean)
  if (lines.some((l) => !l.startsWith('!! '))) return 'it has uncommitted changes'
  const ignored = lines.map((l) => l.slice(3).replace(/^"|"$/g, '')).filter((f) => !REMADE.test(f))
  if (ignored.length) return `it holds git-ignored files (${ignored.slice(0, 3).join(', ')}${ignored.length > 3 ? ', …' : ''})`
  if (pushed) {
    let n
    try { n = git(dir, 'rev-list', '--count', 'HEAD', '--not', '--remotes') } catch { return 'its commits could not be counted' }
    if (n !== '0') return 'it has commits not pushed'
  }
  return ''
}

const git = (cwd, ...a) => execFileSync('git', a, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 120_000 }).trim()
const gitOk = (cwd, ...a) => { try { git(cwd, ...a); return true } catch { return false } }

/**
 * The request's worktree, `<root>/request-<n>`, on `branch`: its own branch again when it is still here (a request
 * built again keeps what its earlier session committed), else a new one from the base — origin's when the project has
 * that remote (fetched first), else the local branch. A leftover folder is cleared only when nothing in it would be
 * lost; otherwise this throws and a person looks. A project under the harness gets it in the worktree too, or no worktree.
 * Returns { dir, branch, from, guarded }.
 */
export function worktreeFor({ repo, n, branch, base, root }) {
  if (!Number.isSafeInteger(n) || n < 1) throw new Error('Which request: its number.')
  if (!BRANCH.test(branch) || !BRANCH.test(base)) throw new Error('A branch name.')
  const dir = join(root, `request-${n}`)
  const harness = harnessOf(repo) // before anything is made: a hooks file not read stops here (A2), never a worktree unguarded
  mkdirSync(root, { recursive: true })
  gitOk(repo, 'worktree', 'prune')
  if (existsSync(dir)) {
    let dirty = 'it is not a worktree of this project'
    try { if (realpathSync(git(dir, 'rev-parse', '--show-toplevel')) === realpathSync(dir)) dirty = unsavedIn(dir) } catch { /* not a worktree */ }
    if (dirty) throw new Error(`${dir} is left from before and ${dirty}; a person looks at it (nothing was removed).`)
    git(repo, 'worktree', 'remove', '--force', dir)
  }
  let from
  if (gitOk(repo, 'rev-parse', '--verify', '-q', `refs/heads/${branch}`)) {
    from = branch
    git(repo, 'worktree', 'add', '-q', dir, branch)
  } else {
    const remote = gitOk(repo, 'remote', 'get-url', 'origin')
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
  return { dir, branch, from, guarded: !!harness }
}

/** The command line a build session starts with: its output streamed (A4, stream.mjs). */
export const sessionArgs = (prompt, settings) => ['-p', prompt, ...STREAM_ARGS, '--permission-mode', settings.permissionMode, ...(settings.model ? ['--model', settings.model] : [])]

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
export function startSession({ cwd, prompt, settings, env, log, bin = 'claude', marker = null }) {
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
