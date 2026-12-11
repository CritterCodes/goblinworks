// Starting a build session (job 2f): the project's runner settings, the request's worktree, and the session itself.
//
// Settings live in the project, in `.goblinworks/runner.json`, chosen by the project's user (DECISIONS 41, 2026-12-10:
// "Let the user pick what permission they want to run it in"):
//   { "permissionMode": "bypassPermissions", "model": "opus", "base": "main" }
// permissionMode is required — there is no silent default; a project that names none is not built. model is optional
// (Claude Code's own default when absent). base is the branch builds start from (default main).
//
// A session runs detached, in its own process group, writing straight to its log: it outlives a restart of the runner,
// which adopts it again (runnerRules.mjs `sessionsOnRestart`) — nothing pipes into a runner that is gone.
import { execFileSync, spawn } from 'node:child_process'
import { closeSync, existsSync, mkdirSync, openSync, readFileSync } from 'node:fs'
import { join } from 'node:path'
import { harnessOf } from '../../harness/src/installed.mjs'

export const PERMISSION_MODES = ['acceptEdits', 'auto', 'bypassPermissions', 'manual', 'dontAsk', 'plan']
const MODEL = /^[A-Za-z0-9][\w.:\[\]-]{0,79}$/
const BRANCH = /^(?!.*\.\.)(?!.*\/\/)(?!\/)(?!.*\/$)(?!.*\.lock$)[\w./-]{1,100}$/

/** The project's runner settings: { settings } or { problem } (said plainly; the runner builds nothing for it). */
export function runnerSettings(repo) {
  const file = join(repo, '.goblinworks', 'runner.json')
  let v
  try { v = JSON.parse(readFileSync(file, 'utf8').replace(/^﻿/, '')) } catch (e) {
    return { problem: e.code === 'ENOENT'
      ? `${file} is missing: the project's user picks how its build sessions run (at least "permissionMode": one of ${PERMISSION_MODES.join(', ')}).`
      : `${file} is not valid JSON (${e.message}).` }
  }
  if (!v || typeof v !== 'object' || Array.isArray(v)) return { problem: `${file} must hold one JSON object.` }
  if (!PERMISSION_MODES.includes(v.permissionMode)) return { problem: `${file}: "permissionMode" must be one of ${PERMISSION_MODES.join(', ')} — the project's user picks it.` }
  if (v.model !== undefined && (typeof v.model !== 'string' || !MODEL.test(v.model))) return { problem: `${file}: "model" is a model's name or alias (e.g. opus).` }
  if (v.base !== undefined && (typeof v.base !== 'string' || !BRANCH.test(v.base))) return { problem: `${file}: "base" is a branch name.` }
  return { settings: { permissionMode: v.permissionMode, model: v.model ?? null, base: v.base ?? 'main' } }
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
  mkdirSync(root, { recursive: true })
  gitOk(repo, 'worktree', 'prune')
  if (existsSync(dir)) {
    let dirty = 'it is not a worktree of this project'
    try { dirty = git(dir, 'status', '--porcelain') ? 'it has uncommitted changes' : '' } catch { /* not a worktree */ }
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
  const harness = harnessOf(repo)
  if (harness) {
    try { execFileSync(harness.node, [harness.installer, dir], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: 30_000 }) } catch (e) {
      gitOk(repo, 'worktree', 'remove', '--force', dir)
      throw new Error(`The project is under the Goblinworks harness, but it could not be installed in ${dir} (${String(e.stderr || e.message).trim().split('\n')[0]}); no session starts there unguarded.`)
    }
  }
  return { dir, branch, from, guarded: !!harness }
}

/** The command line a build session starts with. */
export const sessionArgs = (prompt, settings) => ['-p', prompt, '--permission-mode', settings.permissionMode, ...(settings.model ? ['--model', settings.model] : [])]

/**
 * Starts the session: `claude` (or `bin`) in `cwd`, detached, its output appended to `log`. `env`: the session's
 * environment (session.mjs `sessionEnv`). Returns the child; its 'close' says how it ended.
 */
export function startSession({ cwd, prompt, settings, env, log, bin = 'claude' }) {
  const fd = openSync(log, 'a', 0o600)
  try {
    return spawn(bin, sessionArgs(prompt, settings), { cwd, env, stdio: ['ignore', fd, fd], detached: true })
  } finally { closeSync(fd) }
}
