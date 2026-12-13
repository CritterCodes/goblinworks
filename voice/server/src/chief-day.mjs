// Bolin's day (DECISIONS 74, 2026-12-13: Claude's option 2, "Bolin's day" on his tab — what he looked at, alerts handled
// and why he stayed quiet, asks, proposals, workshop builds; the owner: "yes to bolin upgrades"). One list of short entries, kept on disk in the hub's state folder: what the
// hub sees pass through for the chief is written down by itself (src/hub.mjs), and he adds what it can't see with his
// note_day tool. Newest first to the phones ({type:"chiefDay"}). The last 7 days, at most `max` entries.
import { readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

/** What his note_day may say it is: looked into something, chose to stay quiet (and why), built something, anything else. */
export const NOTE_KINDS = ['looked', 'quiet', 'built', 'other']
/**
 * Every kind of entry. Written by the hub: `alert` (a "[alert] …" line that reached him), `tell` (a session's line to
 * him: often the answer to his ask), `ask`, `nudge`, `proposal`, `outcome` (approved, declined, expired, undelivered),
 * `reply` (his answer to the owner, its first line). Then his own NOTE_KINDS.
 */
export const DAY_KINDS = ['alert', 'tell', 'ask', 'nudge', 'proposal', 'outcome', 'reply', ...NOTE_KINDS]
export const DAY_KEEP_MS = 7 * 24 * 60 * 60_000
export const DAY_MAX = 1000
/** An entry's text: one line on the phone, the rest when tapped. */
export const DAY_TEXT_MAX = 1000
/** At most this many in one answer to a phone. */
export const DAY_PAGE = 500

export class ChiefDay {
  /** `file`: where it is kept (null: memory only, for tests). */
  constructor({ file = null, now = Date.now, keepMs = DAY_KEEP_MS, max = DAY_MAX } = {}) {
    Object.assign(this, { file, now, keepMs, max })
    this.entries = []           // oldest first
    if (file) {
      try {
        const j = JSON.parse(readFileSync(file, 'utf8'))
        this.entries = (Array.isArray(j?.entries) ? j.entries : []).filter(e => e && typeof e.id === 'string' && Number.isFinite(e.at)
          && DAY_KINDS.includes(e.kind) && typeof e.text === 'string')
      } catch {}
    }
    this.prune()
  }

  prune() {
    const from = this.now() - this.keepMs
    const before = this.entries.length
    this.entries = this.entries.filter(e => e.at >= from)
    if (this.entries.length > this.max) this.entries = this.entries.slice(-this.max)
    return this.entries.length !== before
  }

  /** Write one down. Throws on an unknown kind or empty text. Returns the entry: {id, at, kind, text, session?}. */
  add({ kind, text, session = null }) {
    if (!DAY_KINDS.includes(kind)) throw new Error(`kind is one of ${NOTE_KINDS.join(', ')}`)
    const t = clean(text)
    if (!t) throw new Error('empty text')
    const e = { id: `d-${randomUUID().slice(0, 8)}`, at: this.now(), kind, text: t, ...(session ? { session: String(session) } : {}) }
    this.entries.push(e)
    this.prune()
    this.save()
    return e
  }

  /** Newest first; `since` (ms): only entries from then on. */
  list({ since = null } = {}) {
    if (this.prune()) this.save()
    const out = []
    for (let i = this.entries.length - 1; i >= 0 && out.length < DAY_PAGE; i--) {
      const e = this.entries[i]
      if (Number.isFinite(since) && e.at < since) break
      out.push(e)
    }
    return out
  }

  save() {
    if (!this.file) return
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      writeFileSync(tmp, JSON.stringify({ entries: this.entries }))
      renameSync(tmp, this.file)
    } catch {}
  }
}

/** Newlines kept (tap to expand), other control characters gone, runs of spaces made one; capped. */
function clean(text) {
  if (typeof text !== 'string') return ''
  const t = text.replace(/\r\n?/g, '\n').replace(/[\u0000-\u0009\u000b-\u001f\u007f]+/g, ' ').replace(/[ \t]+/g, ' ')
    .split('\n').map(l => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return t.length > DAY_TEXT_MAX ? `${t.slice(0, DAY_TEXT_MAX - 1)}…` : t
}
