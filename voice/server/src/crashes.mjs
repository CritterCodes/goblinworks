// The app's crash reports (2026-12-11: the app crashed on the owner's phone with no log and no adb). The phone writes a
// crash to its own files as it dies and sends it on its next connect as {type:'crash', ...}; the hub logs it, keeps it
// in its state folder (crashes/, one JSON file each), and answers {type:'crashSaved', id} so the phone deletes its copy.
// GET /crashes lists them, newest first.
import { existsSync, mkdirSync, readdirSync, readFileSync, writeFileSync, renameSync, rmSync } from 'node:fs'
import { join } from 'node:path'

/** Kept at most: the oldest go first. */
export const KEEP = 50
export const MAX_TRACE = 32_000

/** A crash frame from a phone, checked: {id, version, at, thread, trace} or null. */
export function parseCrash(j) {
  if (!j || typeof j !== 'object') return null
  const id = typeof j.id === 'string' && /^[\w-]{1,64}$/.test(j.id) ? j.id : null
  const trace = typeof j.trace === 'string' && j.trace.trim() ? j.trace.slice(0, MAX_TRACE) : null
  if (!id || !trace) return null
  const str = (v, n) => typeof v === 'string' ? v.slice(0, n) : null
  return { id, version: str(j.version, 40), at: str(j.at, 40), thread: str(j.thread, 120), trace }
}

export class CrashStore {
  constructor({ dir, now = Date.now, keep = KEEP } = {}) { Object.assign(this, { dir, now, keep }) }

  /** Keep a crash (the same id again overwrites it: the phone re-sends until it hears back). Its file name. */
  save(c) {
    mkdirSync(this.dir, { recursive: true })
    const file = join(this.dir, `${c.id}.json`)
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify({ ...c, received: new Date(this.now()).toISOString() }, null, 2))
    renameSync(tmp, file)
    this.prune()
    return file
  }

  /** Every crash kept, newest first (by when the phone says it happened, else when it came). */
  list() {
    if (!existsSync(this.dir)) return []
    const out = []
    for (const f of readdirSync(this.dir)) {
      if (!f.endsWith('.json')) continue
      try { out.push(JSON.parse(readFileSync(join(this.dir, f), 'utf8'))) } catch {}
    }
    const t = c => Date.parse(c.at) || Date.parse(c.received) || 0
    return out.sort((a, b) => t(b) - t(a))
  }

  prune() {
    const all = this.list()
    for (const c of all.slice(this.keep)) rmSync(join(this.dir, `${c.id}.json`), { force: true })
  }
}
