// One git worktree per voice session (owner 2026-12-09, DECISIONS 25): sessions in the same project never edit the
// same files. Each gets <root>/<name> on branch voice/<name>, started from what the project has checked out; the
// session brings its work back itself (rebase, then a fast-forward of the project's branch).
import { execFileSync, execFile } from 'node:child_process'
import { dirname, join } from 'node:path'
import { mkdirSync, readFileSync } from 'node:fs'

const git = (cwd, ...args) => execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] }).trim()
/** execFile as a promise; a failure carries the command's stderr, as execFileSync's does. */
const run = (bin, args, opts = {}) => new Promise((resolve, reject) => execFile(bin, args, { encoding: 'utf8', ...opts }, (err, out, stderr) => {
  if (err) { err.stderr = stderr; reject(err) } else resolve(out)
}))
const gitAsync = async (cwd, ...args) => (await run('git', args, { cwd })).trim()

/** The top of the git repository `dir` is in, or null when it is not in one. */
export function gitRoot(dir) {
  try { return git(dir, 'rev-parse', '--show-toplevel') } catch { return null }
}

export { harnessOf } from '../../../harness/src/installed.mjs'
import { harnessOf } from '../../../harness/src/installed.mjs'

/**
 * Make the session's worktree: { dir, branch, base, guarded }. A project under the harness keeps its sessions under it
 * (job 1f): the same harness is installed into the worktree, or — when that fails — the worktree is taken away again
 * and this throws, so no session starts there unguarded.
 */
export async function addWorktree(repo, name, root) {
  // async (item 4, 2026-12-11): git and the harness installer (up to 30 s) ran on the hub's event loop, so phones and
  // bridges stalled while a session was made.
  const base = await gitAsync(repo, 'branch', '--show-current') || 'HEAD'
  const branch = `voice/${name}`
  const dir = join(root, name)
  const harness = harnessOf(repo)
  mkdirSync(root, { recursive: true })
  await gitAsync(repo, 'worktree', 'add', '-q', '-b', branch, dir, base)
  if (harness) {
    try { await run(harness.node, [harness.installer, dir], { timeout: 30_000 }) } catch (e) {
      try { await gitAsync(repo, 'worktree', 'remove', '--force', dir) } catch { /* left for a person */ }
      try { await gitAsync(repo, 'branch', '-D', branch) } catch { /* left for a person */ }
      throw new Error(`The project is under the Goblinworks harness, but it could not be installed in the session's worktree (${String(e.stderr || e.message).trim().split('\n')[0]}); no session starts there unguarded.`)
    }
  }
  return { dir, branch, base, guarded: !!harness }
}

/**
 * Remove a session's worktree and branch when nothing would be lost: no uncommitted changes and every commit
 * already in its base branch. Otherwise leave both and say why.
 */
export function removeWorktree(repo, { dir, branch, base }) {
  try {
    if (git(dir, 'status', '--porcelain')) return { removed: false, reason: `${dir} has uncommitted changes` }
    if (git(repo, 'rev-list', '--count', `${base}..${branch}`) !== '0') return { removed: false, reason: `${branch} is not merged into ${base}` }
    git(repo, 'worktree', 'remove', dir)
    git(repo, 'branch', '-d', branch)
    return { removed: true }
  } catch (e) {
    return { removed: false, reason: String(e.stderr || e.message).trim() }
  }
}

/** What the session is told about its worktree, added to its system prompt. */
export function worktreeNote({ dir, branch, base }, project) {
  return `You work in your own git worktree, ${dir}, on branch ${branch}, so other sessions in ${project} never ` +
    `edit the same files as you. Commit there. When a piece of work is done and its tests pass, bring it into ` +
    `${base}: \`git rebase ${base}\` in your worktree, then \`git -C ${project} merge --ff-only ${branch}\`. ` +
    `If that fast-forward is refused, rebase again; never force it and never touch ${project}'s own uncommitted files.`
}
