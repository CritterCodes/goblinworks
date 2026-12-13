// Where the hub keeps the dev team's files (job 2c): beside the voice hub's own state, in devteam/ — the secret for
// session tokens, the projects that take requests, and the plain-files storage (store/) when no database is set. The
// token book and each project's requests file are where earlier versions kept them: imported into the storage once (S1f).
import { join, dirname } from 'node:path'
import { mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { readState, writeState } from '../../harness/src/state.mjs'
import { validProject } from './tokens.mjs'

export function hubFiles(env = process.env) {
  const state = env.GOBLIN_VOICE_STATE_DIR || join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'goblinworks-voice')
  const dir = join(state, 'devteam')
  return { dir, tokens: join(dir, 'tokens.json'), secret: join(dir, 'secret'), projects: join(dir, 'projects.json'), requests: (p) => join(dir, 'projects', p, 'requests.json'), answers: (p) => join(dir, 'projects', p, 'answers.json') }
}

/** The projects that take requests: [{ name, dir }]. A broken list throws (said, never read as empty). */
export function readProjects(file) {
  const r = readState(file)
  if (r.state === 'missing') return []
  if (r.state === 'broken' || !Array.isArray(r.value?.projects)) throw Object.assign(new Error(`${file} is broken; look at it`), { code: 'broken' })
  return r.value.projects.filter((p) => p && validProject(p.name))
}

export function addProject(file, { name, dir = null }) {
  if (!validProject(name)) throw new Error('A project name: lowercase letters, digits and dashes, up to 48.')
  const ps = readProjects(file)
  if (ps.some((p) => p.name === name)) return false
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  writeState(file, { projects: [...ps, { name, dir }] }, 2)
  return true
}
