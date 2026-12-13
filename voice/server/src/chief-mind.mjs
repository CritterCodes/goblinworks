// The chief's "Mind" (DECISIONS 95, 2026-12-13, the owner by voice: "its still hard to see in bolins mind, I still feel
// like hes idle a lot but there's no way to know", then "i want it"). A timer on his machine PUTs a small status to
// /chief/mind (src/http.mjs; his token, from his address): what he is doing this minute. The hub keeps the latest, and
// the distinct steps of the last 15 minutes, in memory and in its state folder beside his day (0600, a file that can't
// be read set aside), and sends it to the phones ({type:"chiefMind", mind}). Data only: his strings cleaned of tags and
// control characters and capped; nothing from him is ever rendered as HTML.
import { readKept, writePrivate } from './chief-day.mjs'

/** What he can be doing: a turn of his own, waiting on Codex jobs, nothing, out of Claude usage, chatting through Codex. */
export const MIND_STATES = ['working', 'codex', 'idle', 'out of usage', 'codex-chat']
/** A status's body, in bytes. */
export const MIND_MAX_BYTES = 8 * 1024
/** His current step, in characters. */
export const MIND_STEP_MAX = 200
/** A Codex job's words, in characters. */
export const MIND_WHAT_MAX = 160
/** At most this many Codex jobs shown. */
export const MIND_JOBS_MAX = 10
/** The steps kept: the last 15 minutes' … */
export const MIND_RECENT_MS = 15 * 60_000
/** … at most this many. */
export const MIND_RECENT_MAX = 30
/** No status for this long: what is shown may no longer be true (the app says so). */
export const MIND_STALE_MS = 10 * 60_000
/** `at` is kept from this long before the hub got it … */
const PAST_MAX_MS = 30 * 24 * 3600_000
/** … to this long after (a clock a little ahead); else it is when the hub got it. */
const AHEAD_MAX_MS = 5 * 60_000
/** Numbers past this are cut (minutes idle: about two years; jobs in progress). */
const NUMBER_MAX = 1_000_000

function fail(message) { return Object.assign(new Error(message), { status: 400 }) }

/**
 * A string as data: tags removed, control characters, line and paragraph separators and bidi overrides made spaces,
 * zero-width characters gone, runs of spaces made one, trimmed, capped at `max` characters (code points). A "<" left
 * before a letter, "!" or "/" gets a space after it, so "<<b>script>" keeps no "<script>".
 */
export function cleanText(s, max) {
  const t = String(s).replace(/[\u200b-\u200d\u2060\ufeff]/g, '')
    .replace(/[\u0000-\u001f\u007f\u2028\u2029\u202a-\u202e\u2066-\u2069]+/g, ' ')
    .replace(/<\/?[a-zA-Z!][^<>]*>/g, ' ').replace(/<(?=[a-zA-Z!\/])/g, '< ').replace(/\s+/g, ' ').trim()
  const chars = [...t]
  return chars.length > max ? `${chars.slice(0, max - 1).join('')}…` : t
}

/** ms from ms or an ISO time; NaN for anything else. Throws on a type that is neither. */
function timeOf(v, field) {
  if (v === undefined || v === null) return NaN
  if (typeof v === 'number') return v
  if (typeof v === 'string') return Date.parse(v)
  throw fail(`${field}: a time is ms or an ISO string`)
}

/** A time that has happened (not more than a few minutes ahead of `at`), within 30 days; else null. */
const pastTime = (ms, at) => Number.isFinite(ms) && ms <= at + AHEAD_MAX_MS && ms >= at - PAST_MAX_MS ? ms : null

/** A whole number ≥ 0 (rounded when `round`), cut at NUMBER_MAX; null when absent. Throws on anything else. */
function count(v, field, round) {
  if (v === undefined || v === null) return null
  if (typeof v !== 'number' || !Number.isFinite(v) || v < 0 || (!round && !Number.isInteger(v))) throw fail(`${field}: a ${round ? '' : 'whole '}number, 0 or more`)
  return Math.min(round ? Math.round(v) : v, NUMBER_MAX)
}

/**
 * His status `body` (parsed JSON), got at `receivedAt` (ms): {state, since, step, codexJobs:[{started, what}],
 * idleMinutes, inProgress, at, receivedAt}. Times in ms (`since`, a job's `started`: null when unknown, in the future or
 * older than 30 days; `at`: his own when within 30 days before to 5 minutes after it came, else `receivedAt`). Unknown
 * fields are dropped. Throws (status 400) on anything but an object with a known state and fields of the right types.
 */
export function cleanMind(body, receivedAt) {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw fail('the status must be a JSON object')
  if (!MIND_STATES.includes(body.state)) throw fail(`state is one of: ${MIND_STATES.join(', ')}`)
  if (body.step != null && typeof body.step !== 'string') throw fail('step: a string')
  if (body.codexJobs != null && !Array.isArray(body.codexJobs)) throw fail('codexJobs: a list')
  const own = timeOf(body.at, 'at')
  const at = Number.isFinite(own) && own >= receivedAt - PAST_MAX_MS && own <= receivedAt + AHEAD_MAX_MS ? own : receivedAt
  const codexJobs = (body.codexJobs ?? []).slice(0, MIND_JOBS_MAX).map((j, i) => {
    if (!j || typeof j !== 'object' || Array.isArray(j)) throw fail(`codexJobs[${i}]: {started, what}`)
    if (j.what != null && typeof j.what !== 'string') throw fail(`codexJobs[${i}].what: a string`)
    return { started: pastTime(timeOf(j.started, `codexJobs[${i}].started`), at), what: cleanText(j.what ?? '', MIND_WHAT_MAX) }
  })
  return {
    state: body.state,
    since: pastTime(timeOf(body.since, 'since'), at),
    step: cleanText(body.step ?? '', MIND_STEP_MAX),
    codexJobs,
    idleMinutes: count(body.idleMinutes, 'idleMinutes', true),
    inProgress: count(body.inProgress, 'inProgress', false),
    at,
    receivedAt,
  }
}

export class ChiefMind {
  /** `file`: where it is kept (null: memory only, for tests). `log`: said once if the file can't be read. */
  constructor({ file = null, now = Date.now, log = () => {} } = {}) {
    Object.assign(this, { file, now })
    const j = readKept(file, now, log, "chief's mind")
    this.mind = null
    this.recent = []   // oldest first: {at, step}
    // read back through the same cleaning: a file edited by hand shows nothing it could not have been sent
    if (j?.mind && Number.isFinite(j.mind.receivedAt)) {
      try { this.mind = cleanMind({ ...j.mind, at: j.mind.at ?? j.mind.receivedAt }, j.mind.receivedAt) } catch {}
    }
    for (const r of Array.isArray(j?.recent) ? j.recent : []) {
      if (r && Number.isFinite(r.at) && typeof r.step === 'string') {
        const step = cleanText(r.step, MIND_STEP_MAX)
        if (step) this.recent.push({ at: r.at, step })
      }
    }
    this.prune()
  }

  prune() {
    const from = this.now() - MIND_RECENT_MS
    this.recent = this.recent.filter(r => r.at >= from).slice(-MIND_RECENT_MAX)
  }

  /** Keep his status (replacing the one before). Throws status 400 on a bad one. Returns it as phones get it. */
  put(body) {
    const at = this.now()
    const m = cleanMind(body, at)
    this.mind = m
    this.prune()
    if (m.step && this.recent.at(-1)?.step !== m.step) this.recent.push({ at, step: m.step })
    this.prune()
    this.save()
    return this.get()
  }

  /**
   * The latest, as phones get it: the status, `recent` (the distinct steps of the last 15 minutes, newest first) and
   * `stale` (no status for 10 minutes); null when none came yet.
   */
  get() {
    if (!this.mind) return null
    this.prune()
    return { ...this.mind, recent: [...this.recent].reverse(), stale: this.now() - this.mind.receivedAt > MIND_STALE_MS }
  }

  save() { writePrivate(this.file, { mind: this.mind, recent: this.recent }) }
}
