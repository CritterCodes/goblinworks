// The list of voice sessions, kept in the state folder: name, project folder, and which is active.
import { readFileSync, writeFileSync, mkdirSync, renameSync, existsSync } from 'node:fs'
import { dirname, join } from 'node:path'

export const NAME = /^[a-z0-9][a-z0-9-]{0,23}$/

export function validName(name) {
  return typeof name === 'string' && NAME.test(name)
}

export class Registry {
  constructor(file) {
    this.file = file
    this.sessions = []
    this.active = null
    this.previous = null
    try {
      const d = JSON.parse(readFileSync(file, 'utf8'))
      this.sessions = Array.isArray(d.sessions) ? d.sessions.filter(s => validName(s.name) && s.dir) : []
      this.active = d.active ?? null
      this.previous = d.previous ?? null
    } catch {}
    if (this.active && !this.get(this.active)) this.active = null
    if (!this.active && this.sessions[0]) this.active = this.sessions[0].name
  }

  get names() { return this.sessions.map(s => s.name) }
  get(name) { return this.sessions.find(s => s.name === name) || null }

  add({ name, dir, from = null, worktree = null }) {
    if (!validName(name)) throw new Error('A session name is 1–24 lowercase letters, digits or dashes')
    if (this.get(name)) throw new Error(`There is already a session called ${name}`)
    if (!dir || !existsSync(dir)) throw new Error(`No such folder: ${dir}`)
    const s = { name, dir, from, created: new Date().toISOString() }
    if (worktree) s.worktree = worktree
    this.sessions.push(s)
    if (!this.active) this.active = name
    this.save()
    return s
  }

  remove(name) {
    this.sessions = this.sessions.filter(s => s.name !== name)
    if (this.previous === name) this.previous = null
    if (this.active === name) this.active = this.previous || this.sessions[0]?.name || null
    this.save()
  }

  /** Make `name` active; returns false if there is no such session. */
  switchTo(name) {
    if (!this.get(name)) return false
    if (name !== this.active) { this.previous = this.active; this.active = name }
    this.save()
    return true
  }

  save() {
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify({ sessions: this.sessions, active: this.active, previous: this.previous }, null, 2))
    renameSync(tmp, this.file)
  }
}

/** Where the session's Claude runs: its own worktree, or the project folder. */
export const workdirOf = s => s.worktree?.dir || s.dir

export const sessionStateDir = (stateDir, name) => join(stateDir, 'sessions', name)
