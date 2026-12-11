// Which Goblinworks harness a project has installed (job 1f): read from its .claude/settings.local.json, as
// bin/install-hooks.mjs writes it. Used to put the same harness into a worktree made for a session (the voice hub's
// sessions, the runner's builds), so no session runs there unguarded.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * The Goblinworks harness the project's own checkout is under, from its hooks file (`.claude/settings.local.json`, kept
 * out of git, so a worktree starts without it): { node, installer } — or null when the project is not under it.
 */
export function harnessOf(repo) {
  let hooks
  try { hooks = JSON.parse(readFileSync(join(repo, '.claude', 'settings.local.json'), 'utf8').replace(/^\uFEFF/, '')).hooks } catch { return null }
  for (const group of Array.isArray(hooks?.PreToolUse) ? hooks.PreToolUse : []) {
    for (const h of Array.isArray(group?.hooks) ? group.hooks : []) {
      const args = Array.isArray(h?.args) ? h.args : []
      // marked, or the unmarked shape of the first installs (one argument, …/harness/bin/guard.mjs) — as install-hooks reads them
      const marked = args.includes('--goblinworks-harness') && typeof args[0] === 'string' && /\/guard\.mjs$/.test(args[0])
      const old = args.length === 1 && typeof args[0] === 'string' && /(^|\/)harness\/bin\/guard\.mjs$/.test(args[0])
      if ((marked || old) && typeof h.command === 'string')
        return { node: h.command, installer: join(dirname(args[0]), 'install-hooks.mjs') }
    }
  }
  return null
}

