// The owner's words on their way to a session, kept until its bridge says they went in (a `delivered` receipt), and
// kept on disk, so a hub restart does not forget them (critic items 2 and 10, 2026-12-11). Written atomically.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'

export class Outbox {
  constructor({ file = null } = {}) {
    this.file = file
    this.items = {}                         // session name → [{ id, text, files? }]
    if (file) {
      try {
        const saved = JSON.parse(readFileSync(file, 'utf8'))
        if (saved && typeof saved === 'object') for (const [k, v] of Object.entries(saved)) if (Array.isArray(v) && v.length) this.items[k] = v
      } catch {}
    }
  }

  add(name, d) {
    const q = this.items[name] ||= []
    if (d.id && q.some(x => x.id === d.id)) return
    q.push(d)
    this.save()
  }

  done(name, id) {
    const q = this.items[name]
    if (!q) return
    const left = q.filter(x => x.id !== id)
    if (left.length === q.length) return
    if (left.length) this.items[name] = left; else delete this.items[name]
    this.save()
  }

  clear(name) { if (this.items[name]) { delete this.items[name]; this.save() } }
  of(name) { return [...(this.items[name] || [])] }
  has(name) { return !!this.items[name]?.length }

  save() {
    if (!this.file) return
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.items), { mode: 0o600 })
    renameSync(tmp, this.file)
  }
}
