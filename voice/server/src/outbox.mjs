// The owner's words on their way to a session, kept until its bridge says they went in (a `delivered` receipt), and
// kept on disk, so a hub restart does not forget them (critic items 2 and 10, 2026-12-11). Written atomically.
// Each item: { id, text, files?, at (when said), tries (sends to a bridge with receipts), sent (when last sent) }.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'
import { marked } from './delivery.mjs'

/** What a bridge is sent: the words, not the outbox's own bookkeeping. */
export const payload = d => ({ id: d.id, text: d.text, ...(d.files ? { files: d.files } : {}), ...(d.call ? { call: true } : {}),
  ...(marked(d.kind) ? { kind: d.kind, from: d.from } : {}) })   // a session's line (tell_bolin, ask_session, …) or an approved proposal

export class Outbox {
  constructor({ file = null } = {}) {
    this.file = file
    this.items = {}                         // session name → [item]
    if (file) {
      try {
        const saved = JSON.parse(readFileSync(file, 'utf8'))
        const now = Date.now()
        if (saved && typeof saved === 'object') for (const [k, v] of Object.entries(saved))
          if (Array.isArray(v) && v.length) this.items[k] = v.map(d => ({ tries: 0, sent: 0, ...d, at: Number(d.at) || now }))
      } catch {}
    }
  }

  add(name, d) {
    const q = this.items[name] ||= []
    if (d.id && q.some(x => x.id === d.id)) return
    q.push({ tries: 0, sent: 0, at: Date.now(), ...d })
    this.save()
  }

  /** Change an item's bookkeeping ({ tries, sent }). */
  update(name, id, patch) {
    const d = this.items[name]?.find(x => x.id === id)
    if (d) { Object.assign(d, patch); this.save() }
  }

  /** Take out the items `pred` picks; returns how many. */
  removeWhere(name, pred) {
    const q = this.items[name]
    if (!q) return 0
    const left = q.filter(x => !pred(x))
    const n = q.length - left.length
    if (!n) return 0
    if (left.length) this.items[name] = left; else delete this.items[name]
    this.save()
    return n
  }

  done(name, id) { return this.removeWhere(name, x => x.id === id) > 0 }
  clear(name) { if (this.items[name]) { delete this.items[name]; this.save() } }
  of(name) { return [...(this.items[name] || [])] }
  has(name) { return !!this.items[name]?.length }
  names() { return Object.keys(this.items) }

  save() {
    if (!this.file) return
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(this.items), { mode: 0o600 })
    renameSync(tmp, this.file)
  }
}

/**
 * Say ids the hub has handled (words or a command), kept on disk so a phone re-sending one after a hub restart does not
 * run it again (a replayed "go back" switched his session; test drive, 2026-12-11). The newest `max` only; written
 * atomically, like the outbox.
 */
export class SeenIds {
  constructor({ file = null, max = 500 } = {}) {
    this.file = file
    this.max = max
    this.ids = new Set()
    if (file) try { for (const id of JSON.parse(readFileSync(file, 'utf8')).slice(-max)) if (typeof id === 'string') this.ids.add(id) } catch {}
  }

  has(id) { return this.ids.has(id) }

  add(id) {
    if (!id || this.ids.has(id)) return
    this.ids.add(id)
    while (this.ids.size > this.max) this.ids.delete(this.ids.values().next().value)
    if (!this.file) return
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify([...this.ids]), { mode: 0o600 })
    renameSync(tmp, this.file)
  }
}

/**
 * Prompts open in each session (src/hub.mjs), kept on disk beside the outbox so a hub restart neither forgets one nor
 * sends the words held behind it into its dialog (test drive round 4, 2026-12-11). Re-checked against the pane after a
 * start. Written atomically.
 */
export class SavedPrompts {
  constructor({ file = null } = {}) { this.file = file }

  /** session name → [prompt], as last saved ({} when none or unreadable). */
  load() {
    if (!this.file) return {}
    try {
      const saved = JSON.parse(readFileSync(this.file, 'utf8'))
      return saved && typeof saved === 'object' && !Array.isArray(saved) ? saved : {}
    } catch { return {} }
  }

  save(bySession) {
    if (!this.file) return
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify(bySession), { mode: 0o600 })
    renameSync(tmp, this.file)
  }
}
