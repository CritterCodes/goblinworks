// Which Goblinworks harness a project has installed (job 1f): read from its .claude/settings.local.json, as
// bin/install-hooks.mjs writes it. Used to put the same harness into a worktree made for a session (the voice hub's
// sessions, the runner's builds), so no session runs there unguarded.
import { readFileSync } from 'node:fs'
import { dirname, join } from 'node:path'

/**
 * The Goblinworks harness the project's own checkout is under, from its hooks file (`.claude/settings.local.json`, kept
 * out of git, so a worktree starts without it): { node, installer } — or null when the project is not under it (no such
 * file, an empty one, or one with no harness hook in it). A file there that cannot be read, or is not JSON, throws (A2, 2026-12-12: it
 * had read as "not under the harness", and a session started unguarded).
 */
export function harnessOf(repo) {
  const file = join(repo, '.claude', 'settings.local.json')
  let text, hooks
  try { text = readFileSync(file, 'utf8') } catch (e) {
    if (e.code === 'ENOENT') return null
    throw new Error(`${file} cannot be read (${e.code ?? e.message}): whether the project is under the Goblinworks harness is not known, so no session starts there unguarded`)
  }
  if (text.replace(/^\uFEFF/, '').trim() === '') return null // empty: as no file
  try { hooks = JSON.parse(text.replace(/^\uFEFF/, ''))?.hooks } catch (e) {
    throw new Error(`${file} is not valid JSON (${e.message}): whether the project is under the Goblinworks harness is not known, so no session starts there unguarded`)
  }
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

