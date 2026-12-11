// DECISIONS 38: a project's status command runs at session start only once a person has trusted it on this machine.
// The list lives outside the repo (GOBLIN_HARNESS_TRUST_FILE, default ~/.config/goblinworks/trusted-status.json): a JSON
// list of { project, command }, `project` being the project's own git folder (shared by its worktrees, so a trust
// covers every working copy of it). The command's text must match exactly; its code lives in the repo, so trusting it
// trusts the project. A person adds an entry with bin/trust.mjs, at a terminal; the guard stops sessions writing it.
import { realpathSync } from 'node:fs'
import { isAbsolute, join } from 'node:path'
import { homedir } from 'node:os'
import { readSmall } from './config.mjs'
import { writeState } from './state.mjs'

export const trustFile = () => process.env.GOBLIN_HARNESS_TRUST_FILE || join(homedir(), '.config', 'goblinworks', 'trusted-status.json')
const real = p => { try { return realpathSync(p) } catch { return p } }

function readList(file) {
  let list
  try { list = JSON.parse(readSmall(file)) } catch (e) {
    if (e.code === 'ENOENT') return []
    throw new Error(`The trust file ${file} is not valid (${e.message}); nothing in it counts until it is fixed.`)
  }
  if (!Array.isArray(list)) throw new Error(`The trust file ${file} is not valid (it must be a JSON list: [{"project": …, "command": …}]); nothing in it counts.`)
  return list
}

/** { trusted } for `command` in the project whose git folder is `project`, or { trusted: false, problem }. */
export function isTrusted(project, command, file = trustFile()) {
  let list
  try { list = readList(file) } catch (e) { return { trusted: false, problem: e.message } }
  // only absolute entries count: a relative one would be read against wherever the summary runs, so any project
  return { trusted: list.some(t => t && typeof t.project === 'string' && isAbsolute(t.project) && real(t.project) === real(project) && t.command === command) }
}

/** A person's trust: `command` for `project`, in place of any earlier entry for that project. */
export function setTrust(project, command, file = trustFile()) {
  const key = real(project)
  writeState(file, [...readList(file).filter(t => !(t && typeof t.project === 'string' && real(t.project) === key)), { project: key, command }], 2)
}
