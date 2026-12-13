// Bolin's day (DECISIONS 74, 2026-12-13: Claude's option 2, "Bolin's day" on his tab — what he looked at, alerts handled
// and why he stayed quiet, asks, proposals, workshop builds; the owner: "yes to bolin upgrades"). One list of short entries, kept on disk in the hub's state folder: what the
// hub sees pass through for the chief is written down by itself (src/hub.mjs), and he adds what it can't see with his
// note_day tool. Newest first to the phones ({type:"chiefDay"}). The last 7 days, at most `max` entries.
import { readFileSync, writeFileSync, renameSync, mkdirSync, existsSync, chmodSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

/** What his note_day may say it is: looked into something, chose to stay quiet (and why), built something, anything else. */
export const NOTE_KINDS = ['looked', 'quiet', 'built', 'other']
/**
 * Every kind of entry, by where it came from. Written by the hub: `tell` (a session's line to him, whatever it says:
 * often the answer to his ask), `ask`, `nudge`, `proposal`, `outcome` (approved, declined, expired, undelivered), `reply`
 * (his answer to the owner, its first line), `brief` (one of his briefs, DECISIONS 76: its kind and spoken words). Then his own NOTE_KINDS (his watcher's alerts among them: they reach his
 * session on his machine, never the hub).
 */
export const DAY_KINDS = ['tell', 'ask', 'nudge', 'proposal', 'outcome', 'reply', 'brief', ...NOTE_KINDS]
export const DAY_KEEP_MS = 7 * 24 * 60 * 60_000
export const DAY_MAX = 1000
/** An entry's text: one line on the phone, the rest when tapped. */
export const DAY_TEXT_MAX = 1000
/** At most this many in one answer to a phone. */
export const DAY_PAGE = 500

export class ChiefDay {
  /** `file`: where it is kept (null: memory only, for tests). `log`: said once if the file can't be read. */
  constructor({ file = null, now = Date.now, keepMs = DAY_KEEP_MS, max = DAY_MAX, log = () => {} } = {}) {
    Object.assign(this, { file, now, keepMs, max })
    const j = readKept(file, now, log, "chief's day")
    // as written (oldest first, unless a clock moved)
    this.entries = (Array.isArray(j?.entries) ? j.entries : []).filter(e => e && typeof e.id === 'string' && Number.isFinite(e.at)
      && DAY_KINDS.includes(e.kind) && typeof e.text === 'string')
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
    // filtered, not cut at the first older one: a clock that moved leaves the file out of order (review, 2026-12-13)
    // newest first; within one millisecond, the one written later first
    return this.entries.map((e, i) => [e, i]).filter(([e]) => !Number.isFinite(since) || e.at >= since)
      .sort((a, b) => b[0].at - a[0].at || b[1] - a[1]).slice(0, DAY_PAGE).map(([e]) => e)
  }

  save() { writePrivate(this.file, { entries: this.entries }) }
}

/**
 * A JSON file of the hub's state folder, read (null: none, or `file` null). One that can't be read is set aside as
 * `<file>.corrupt-<time>`, never wiped, said once in the log (`what`: whose file), and null: start again (review, 2026-12-13).
 */
export function readKept(file, now, log, what) {
  if (!file || !existsSync(file)) return null
  try { return JSON.parse(readFileSync(file, 'utf8')) }
  catch (e) {
    const aside = `${file}.corrupt-${new Date(now()).toISOString().replace(/[:.]/g, '-')}`
    try { renameSync(file, aside); log(`${what}: ${file} is corrupt (${e.message}); kept as ${aside}, starting again`) }
    catch (e2) { log(`${what}: ${file} is corrupt (${e.message}) and could not be set aside (${e2.message})`) }
    return null
  }
}

/** Written whole and atomically, the owner's only (0600); a failure is never thrown. */
export function writePrivate(file, obj) {
  if (!file) return
  try {
    mkdirSync(dirname(file), { recursive: true })
    const tmp = `${file}.tmp`
    writeFileSync(tmp, JSON.stringify(obj), { mode: 0o600 })
    chmodSync(tmp, 0o600)   // a leftover tmp keeps its old mode otherwise
    renameSync(tmp, file)
  } catch {}
}

/**
 * Newlines kept (tap to expand); other control characters, line and paragraph separators and bidi overrides become
 * spaces, zero-width characters go (nothing can hide or reorder text on his tab); runs of spaces made one; capped.
 */
function clean(text) {
  if (typeof text !== 'string') return ''
  const t = text.replace(/\r\n?/g, '\n').replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[\u0000-\u0009\u000b-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, ' ').replace(/[ \t]+/g, ' ')
    .split('\n').map(l => l.trim()).join('\n').replace(/\n{3,}/g, '\n\n').trim()
  return t.length > DAY_TEXT_MAX ? `${t.slice(0, DAY_TEXT_MAX - 1)}…` : t
}
