// Bolin's briefs (DECISIONS 76, 2026-12-13: Claude proposed a Briefs view on his tab, each kept in full and dated, 30
// days, the newest pinned on Today until opened, a short spoken version in the glasses, sent with a `brief` tool so the
// hub keeps it; the owner: "Yes."). Kept beside his day (src/chief-day.mjs), in the hub's state folder, the same way:
// 0600, a file that can't be read set aside. `opened` is the phones': one opened on one is opened on all.
import { randomUUID } from 'node:crypto'
import { readKept, writePrivate } from './chief-day.mjs'

export const BRIEF_KINDS = ['morning', 'evening', 'other']
export const BRIEF_KEEP_MS = 30 * 24 * 60 * 60_000
/** Two a day for 30 days, and room for others. */
export const BRIEF_MAX = 200
/** A whole brief, as markdown. */
export const BRIEF_TEXT_MAX = 20_000
/** At most this many in one answer to a phone (newest first; two a day for 30 days). */
export const BRIEF_PAGE = 60

export class ChiefBriefs {
  /** `file`: where they are kept (null: memory only, for tests). `log`: said once if the file can't be read. */
  constructor({ file = null, now = Date.now, keepMs = BRIEF_KEEP_MS, max = BRIEF_MAX, log = () => {} } = {}) {
    Object.assign(this, { file, now, keepMs, max })
    const j = readKept(file, now, log, "chief's briefs")
    // as written, oldest first; `src`: the tool call that sent it (a call sent again is kept once)
    this.briefs = (Array.isArray(j?.briefs) ? j.briefs : []).filter(b => b && typeof b.id === 'string' && Number.isFinite(b.at)
      && BRIEF_KINDS.includes(b.kind) && typeof b.text === 'string' && typeof b.spoken === 'string')
      .map(b => ({ ...b, opened: b.opened === true }))
    this.prune()
  }

  prune() {
    const from = this.now() - this.keepMs
    const before = this.briefs.length
    this.briefs = this.briefs.filter(b => b.at >= from)
    if (this.briefs.length > this.max) this.briefs = this.briefs.slice(-this.max)
    return this.briefs.length !== before
  }

  /** Keep one. Throws on an unknown kind or no text. `spoken`: as the hub shaped it for the ear. Returns it as phones get it. */
  add({ kind, spoken, text, src = null }) {
    if (!BRIEF_KINDS.includes(kind)) throw new Error(`kind is one of ${BRIEF_KINDS.join(', ')}`)
    const t = clean(text)
    if (!t) throw new Error('a brief needs its text')
    const b = { id: `b-${randomUUID().slice(0, 8)}`, at: this.now(), kind, spoken: clean(String(spoken ?? '')).replace(/\s+/g, ' ').trim(), text: t, opened: false,
      ...(typeof src === 'string' && src ? { src: src.slice(0, 80) } : {}) }
    this.briefs.push(b)
    this.prune()
    this.save()
    return wire(b)
  }

  /** The one a tool call sent (`src`), if kept. */
  bySrc(src) { const b = src ? this.briefs.find(x => x.src === src) : null; return b ? wire(b) : null }

  /** One in full, or null. */
  get(id) { const b = this.briefs.find(x => x.id === id); return b ? wire(b) : null }

  /** Mark one opened; null for an id not kept. */
  open(id) {
    const b = this.briefs.find(x => x.id === id)
    if (!b) return null
    if (!b.opened) { b.opened = true; this.save() }
    return wire(b)
  }

  /** Newest first. */
  list() {
    if (this.prune()) this.save()
    return this.briefs.map((b, i) => [b, i]).sort((a, c) => c[0].at - a[0].at || c[1] - a[1]).map(([b]) => wire(b))
  }

  save() { writePrivate(this.file, { briefs: this.briefs }) }
}

/** One in full: {id, at, kind, spoken, text, opened}. */
const wire = ({ id, at, kind, spoken, text, opened }) => ({ id, at, kind, spoken, text, opened })
/** In a phone's list: without its text (fetched when opened; review, 2026-12-13). */
export const listed = ({ id, at, kind, spoken, opened }) => ({ id, at, kind, spoken, opened })

/**
 * Markdown kept as written (newlines, tabs, indentation); other control characters, line and paragraph separators and
 * bidi overrides become spaces, zero-width characters go (nothing can hide or reorder text on his tab); capped.
 */
function clean(text) {
  if (typeof text !== 'string') return ''
  const t = text.replace(/\r\n?/g, '\n').replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[\u0000-\u0008\u000b-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]/g, ' ').replace(/^\n+|\s+$/g, '')
  if (!t.trim()) return ''
  return t.length > BRIEF_TEXT_MAX ? `${t.slice(0, BRIEF_TEXT_MAX - 1)}…` : t
}
