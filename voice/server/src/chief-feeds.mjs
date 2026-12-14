// The chief's project feeds (DECISIONS 87, item 4: the chief's own small project as a Goblinworks project; the owner,
// 2026-12-13: "dashboard needs to be in goblinworks somewhere"). The chief writes a compact JSON feed for each of his
// projects (hourly, with PUT /chief/feeds/<name>, src/http.mjs); the hub keeps the latest of each in its state folder
// beside his day and briefs (0600, a file that can't be read set aside), and the phones show it on his tab.
// Data only: a JSON object, its strings cleaned of tags and control characters and capped, its lists capped, its
// numbers finite, its depth and keys limited. Nothing from him is ever rendered as HTML.
import { readKept, writePrivate } from './chief-day.mjs'

/** A feed's name, as in its path: lowercase letters, digits and dashes, starting with a letter or digit, at most 40. */
export const FEED_NAME = /^[a-z0-9][a-z0-9-]{0,39}$/
/** At most this many feeds kept at once (one already kept may always change). */
export const FEEDS_MAX = 8
/** A feed's body, in bytes. */
export const FEED_MAX_BYTES = 32 * 1024
/** Longer strings are cut to this. */
export const FEED_STRING_MAX = 300
/** Longer lists are cut to this (products, say). */
export const FEED_ARRAY_MAX = 50
/** Keys per object, a key's length, and how deep objects and lists may nest. */
export const FEED_KEYS_MAX = 50
export const FEED_KEY_MAX = 60
export const FEED_DEPTH_MAX = 5
/** The display title (the body's `title`, else made from the name). */
export const FEED_TITLE_MAX = 60
/** A feed's own `updatedAt` is kept only from this long before the hub got it … */
export const FEED_PAST_MAX_MS = 30 * 24 * 3600_000
/** … to this long after (a clock a little ahead); else it is when the hub got it (review 1 of #25, 2026-12-13). */
export const FEED_AHEAD_MAX_MS = 5 * 60_000

/** `own` (ms) if within the window around `receivedAt`, else `receivedAt`. */
export function updatedAtOf(own, receivedAt) {
  return Number.isFinite(own) && own >= receivedAt - FEED_PAST_MAX_MS && own <= receivedAt + FEED_AHEAD_MAX_MS ? own : receivedAt
}

const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])

/** An error with an HTTP status for src/http.mjs. */
function fail(status, message) { return Object.assign(new Error(message), { status }) }

/** "goblin-goods" → "Goblin Goods". */
export function titleOf(name) {
  return String(name).split('-').filter(Boolean).map(w => w[0].toUpperCase() + w.slice(1)).join(' ')
}

/**
 * A string as data: tags (`<b>`, `</script>`, `<!-- -->`) removed, control characters, line and paragraph separators and
 * bidi overrides made spaces, zero-width characters gone, runs of spaces made one, trimmed, capped at `max` characters
 * (code points: a cut never splits a pair). A "<" left before a letter or "/" gets a space after it, so "<<b>script>" keeps no "<script>".
 * Returns [text, cut].
 */
function cleanString(s, max = FEED_STRING_MAX) {
  const t = s.replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/<\/?[a-zA-Z!][^<>]*>/g, ' ').replace(/<(?=[a-zA-Z!\/])/g, '< ').replace(/\s+/g, ' ').trim()
  const chars = [...t]
  return chars.length > max ? [chars.slice(0, max).join(''), true] : [t, false]
}

/**
 * Throws (status 400) on anything that is not plain data; else a copy with strings cleaned and strings and lists cut,
 * each cut path pushed to `trimmed` ("products", "bet.name").
 */
function cleanValue(v, path, depth, trimmed) {
  if (v === null || typeof v === 'boolean') return v
  if (typeof v === 'number') {
    if (!Number.isFinite(v)) throw fail(400, `${path || 'a value'}: numbers must be finite`)
    return v
  }
  if (typeof v === 'string') {
    const [t, cut] = cleanString(v)
    if (cut) trimmed.push(path)
    return t
  }
  if (depth >= FEED_DEPTH_MAX) throw fail(400, `${path}: too deep (at most ${FEED_DEPTH_MAX} levels)`)
  if (Array.isArray(v)) {
    if (v.length > FEED_ARRAY_MAX) trimmed.push(path)
    return v.slice(0, FEED_ARRAY_MAX).map((x, i) => cleanValue(x, `${path}[${i}]`, depth + 1, trimmed))
  }
  if (typeof v === 'object') return cleanObject(v, path, depth, trimmed)
  throw fail(400, `${path}: not JSON data`)
}

function cleanObject(o, path, depth, trimmed) {
  const keys = Object.keys(o)
  if (keys.length > FEED_KEYS_MAX) throw fail(400, `${path || 'the feed'}: at most ${FEED_KEYS_MAX} keys`)
  const out = {}
  for (const raw of keys) {
    // cleaned like a string (bidi overrides and zero-width characters out: review 1 of #25), then checked
    const k = raw.length > FEED_KEY_MAX || /[\u0000-\u001f<>]/.test(raw) ? '' : cleanString(raw, FEED_KEY_MAX)[0]
    if (!k || BAD_KEYS.has(k) || Object.hasOwn(out, k)) throw fail(400, `${path ? `${path}: ` : ''}bad key "${[...k || raw].slice(0, 20).join('')}"`)
    out[k] = cleanValue(o[raw], path ? `${path}.${k}` : k, depth + 1, trimmed)
  }
  return out
}

/**
 * The feed `body` (parsed JSON) for feed `name`: {title, data, trimmed}. `title`: the body's, cleaned (else from the
 * name); `data`: the rest, as data; `trimmed`: the paths of strings and lists that were cut. Throws (status 400) when it
 * is not a JSON object of plain data.
 */
export function cleanFeed(name, body) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail(400, 'the feed must be a JSON object')
  const trimmed = []
  const { title, ...rest } = body
  const data = cleanObject(rest, '', 0, trimmed)
  const t = typeof title === 'string' ? cleanString(title, FEED_TITLE_MAX)[0] : ''
  return { title: t || titleOf(name), data, trimmed }
}

export class ChiefFeeds {
  /** `file`: where they are kept (null: memory only, for tests). `log`: said once if the file can't be read. */
  constructor({ file = null, now = Date.now, log = () => {} } = {}) {
    Object.assign(this, { file, now })
    const j = readKept(file, now, log, "chief's feeds")
    this.feeds = new Map()
    for (const f of Array.isArray(j?.feeds) ? j.feeds : []) {
      if (f && typeof f.name === 'string' && FEED_NAME.test(f.name) && typeof f.title === 'string' && Number.isFinite(f.receivedAt)
        && f.data && typeof f.data === 'object' && !Array.isArray(f.data) && this.feeds.size < FEEDS_MAX) {
        this.feeds.set(f.name, { name: f.name, title: f.title, updatedAt: updatedAtOf(f.updatedAt, f.receivedAt), receivedAt: f.receivedAt, data: f.data })
      }
    }
  }

  /**
   * Keep feed `name` (replacing the one before). Throws status 400 (a bad name or body) or 409 (FEEDS_MAX kept and this
   * is a new one). Returns it as phones get it: {name, title, updatedAt (ms: the feed's own `updatedAt` when from 30 days
   * before it came to 5 minutes after, else when it came), receivedAt (ms), data}, with `trimmed` beside it.
   */
  put(name, body) {
    if (typeof name !== 'string' || !FEED_NAME.test(name)) throw fail(400, 'a feed\'s name is lowercase letters, digits and dashes (at most 40), starting with a letter or digit')
    const { title, data, trimmed } = cleanFeed(name, body)
    if (!this.feeds.has(name) && this.feeds.size >= FEEDS_MAX) throw fail(409, `at most ${FEEDS_MAX} feeds: the owner may delete one`)
    const at = this.now()
    const own = typeof data.updatedAt === 'string' ? Date.parse(data.updatedAt) : Number.isFinite(data.updatedAt) ? data.updatedAt : NaN
    const feed = { name, title, updatedAt: updatedAtOf(own, at), receivedAt: at, data }
    this.feeds.set(name, feed)
    this.save()
    return { feed, trimmed }
  }

  /** Each feed's name, title and times, by name. */
  list() { return this.all().map(({ name, title, updatedAt, receivedAt }) => ({ name, title, updatedAt, receivedAt })) }

  /** Every feed in full, by name. */
  all() { return [...this.feeds.values()].sort((a, b) => a.name.localeCompare(b.name)) }

  get(name) { return this.feeds.get(name) ?? null }

  /** True when there was one. */
  remove(name) {
    if (!this.feeds.delete(name)) return false
    this.save()
    return true
  }

  save() { writePrivate(this.file, { feeds: this.all() }) }
}
