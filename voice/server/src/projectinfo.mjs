// What the per-project dashboard shows about a project's folder (DECISIONS 27): its git state. More arrives as the
// dev team is ported (builds, the merge queue, the night shift). Read-only; git runs without a shell.
import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'

const git = (dir, ...args) => new Promise(resolve => execFile('git', ['-C', dir, ...args], { timeout: 10000 },
  (err, out) => resolve(err ? null : String(out).trim())))

/** owner/repo from a GitHub remote, as a web address; null for anything else. */
const githubOf = remote => {
  const m = remote?.match(/github\.com[:/]([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/)
  return m ? `https://github.com/${m[1]}/${m[2]}` : null
}

export async function projectInfo(dir, { commits = 8 } = {}) {
  if (!existsSync(dir)) throw new Error(`There is no folder ${dir}`)
  if ((await git(dir, 'rev-parse', '--is-inside-work-tree')) !== 'true')
    return { dir, git: false, branch: null, changes: 0, commits: [], github: null }
  const [branch, status, log, remote] = await Promise.all([
    git(dir, 'branch', '--show-current'),
    git(dir, 'status', '--porcelain'),
    git(dir, 'log', `-${commits}`, '--format=%h%x1f%s%x1f%cI'),
    git(dir, 'remote', 'get-url', 'origin'),
  ])
  return {
    dir, git: true, branch: branch || null,
    changes: status ? status.split('\n').filter(Boolean).length : 0,
    commits: (log || '').split('\n').filter(Boolean).map(l => { const [sha, subject, ts] = l.split('\x1f'); return { sha, subject, ts } }),
    github: githubOf(remote),
  }
}
