// A job's cost as what the subscription pays (DECISIONS 88, 2026-12-13: "our subscriptions cost $40 each, we have 3").
//
// The runner reads the active Claude account's usage (Claude Swap's `list --json`, as the hub's dashboard does:
// voice/server/src/usage.mjs) when a build session starts and when one ends. A job's usage is the rise in each window's
// points between its start and its end; where other sessions on this machine ran at the same time, the rise over that
// time is split evenly between them (every start and end is a reading, so each stretch between two readings has a known
// number of sessions; a reading that failed leaves a longer stretch, split by time). An account switch or a window
// reset during the job is said ("unknown: …"), never a wrong number.
//
// Dollars (only with GOBLIN_SUBSCRIPTIONS set, "<accounts>x<monthly dollars>"): weekly points × monthly × 12 ÷ 52 ÷ 100
// (a weekly point is a hundredth of a week of one subscription). 5-hour points are usage only.
//
// What it cannot see: sessions not started by this runner (the owner's own, the voice session) use the same account and
// are counted in the job's rise; Claude Swap serves readings up to a few minutes old.
import { labelOf } from '../../voice/server/src/usage.mjs'

const SETTING = /^\s*(\d+)\s*x\s*(\d+(?:\.\d+)?)\s*$/i
const MAX_MONTHLY = 100_000
/** A weekly or 5-hour reset time that moved later by more than this is a new window (it drifts by seconds otherwise). */
const NEW_WINDOW_MS = 60 * 60_000
/** A span still open after this long is a session lost (none runs so long): dropped. */
const LOST_MS = 12 * 3600_000

/** GOBLIN_SUBSCRIPTIONS → { accounts, monthlyUsd }; unset or empty → null (no dollars); anything else throws, saying why. */
export function parseSubscriptions(value) {
  if (value === undefined || value === null || String(value).trim() === '') return null
  const m = SETTING.exec(String(value))
  const accounts = m ? Number(m[1]) : NaN, monthlyUsd = m ? Number(m[2]) : NaN
  if (!m || !Number.isSafeInteger(accounts) || accounts < 1 || accounts > 100 || !(monthlyUsd > 0) || monthlyUsd > MAX_MONTHLY)
    throw new Error(`GOBLIN_SUBSCRIPTIONS: "${value}" is not <number of Claude accounts>x<monthly price of each in dollars>, e.g. "3x40" (three accounts at $40 a month). Leave it empty to show usage points only.`)
  return { accounts, monthlyUsd }
}

/** What one weekly point costs: a hundredth of a week of one subscription. */
export const dollarsPerWeekPoint = (monthlyUsd) => monthlyUsd * 12 / 52 / 100

const win = (w) => (w && typeof w === 'object' && Number.isFinite(w.pct) ? { pct: w.pct, resetsAt: typeof w.resetsAt === 'string' ? w.resetsAt : null } : null)

/**
 * The active account's reading from Claude Swap's listing, at `at` (ms): { at, key, label, fiveHour, week }, each window
 * { pct, resetsAt }; { at, failed: true } when there is none to read. The label is the account's alias or the part of
 * its email before the @ (as the phones get), never the whole address.
 */
export function readingOf(listing, at) {
  const a = (Array.isArray(listing?.accounts) ? listing.accounts : []).find((x) => x && typeof x === 'object' && x.active === true)
  const usage = a && (a.usage && typeof a.usage === 'object' ? a.usage : a.lastGoodUsage && typeof a.lastGoodUsage === 'object' ? a.lastGoodUsage : null)
  const fiveHour = win(usage?.fiveHour), week = win(usage?.sevenDay)
  if (!a || !fiveHour || !week) return { at, failed: true }
  return { at, key: `${a.email ?? a.number}|${a.organizationUuid ?? ''}`, label: labelOf(a), fiveHour, week }
}

const round2 = (x) => Math.round(x * 100) / 100
const isOpen = (s) => !Number.isFinite(s.to)

/** Job `id`'s part of the stretch a..b: the time it ran there, each moment divided by the sessions running then. */
function shareOf(id, a, b, spans) {
  if (!(b > a)) return 0
  const all = Object.entries(spans)
  const cuts = [a, b, ...all.flatMap(([, s]) => [s.from, s.to]).filter((t) => Number.isFinite(t) && t > a && t < b)].sort((x, y) => x - y)
  let part = 0
  for (let i = 0; i + 1 < cuts.length; i++) {
    const mid = (cuts[i] + cuts[i + 1]) / 2
    const running = all.filter(([, s]) => s.from <= mid && (isOpen(s) || s.to >= mid))
    if (running.some(([k]) => k === id)) part += (cuts[i + 1] - cuts[i]) / running.length
  }
  return part / (b - a)
}

/** Whether a window reset between two readings: its reset time moved on, passed, or its points fell. */
function reset(was, is, atIs) {
  const w = Date.parse(was.resetsAt), i = Date.parse(is.resetsAt)
  return (Number.isFinite(w) && Number.isFinite(i) && i - w > NEW_WINDOW_MS) || (Number.isFinite(w) && w <= atIs) || is.pct < was.pct
}

/**
 * Job `id`'s usage from the machine's readings and the spans of its sessions ({ id: { from, to? } }, ms):
 * { account, fiveHourPts, weekPts, dollars, note? }; null when the job has no span.
 */
export function jobUsage(id, { readings, spans, subscriptions }) {
  const span = spans[id]
  if (!span || !Number.isFinite(span.from) || !Number.isFinite(span.to)) return null
  const at = (t) => readings.find((r) => r.at === t)
  const first = at(span.from), last = at(span.to)
  const unknown = (note, account = first && !first.failed ? first.label : null) => ({ account, fiveHourPts: null, weekPts: null, dollars: null, note })
  if (!first || first.failed) return unknown('unknown: usage was not read at the job\'s start')
  if (!last || last.failed) return unknown('unknown: usage was not read at the job\'s end')
  const along = readings.filter((r) => !r.failed && r.at >= span.from && r.at <= span.to).sort((x, y) => x.at - y.at)
  if (along.some((r) => r.key !== first.key)) return unknown('unknown: the account switched during the job', `${first.label} → ${along.find((r) => r.key !== first.key).label}`)
  const pts = { fiveHour: 0, week: 0 }, notes = []
  for (const [w, name] of [['fiveHour', '5-hour'], ['week', 'weekly']]) {
    for (let i = 0; i + 1 < along.length; i++) {
      const a = along[i], b = along[i + 1]
      if (reset(a[w], b[w], b.at)) { pts[w] = null; notes.push(`${name}: unknown: the window reset`); break }
      pts[w] += (b[w].pct - a[w].pct) * shareOf(id, a.at, b.at, spans)
    }
  }
  const fiveHourPts = pts.fiveHour === null ? null : round2(pts.fiveHour), weekPts = pts.week === null ? null : round2(pts.week)
  const dollars = subscriptions && weekPts !== null ? round2(weekPts * dollarsPerWeekPoint(subscriptions.monthlyUsd)) : null
  return { account: first.label, fiveHourPts, weekPts, dollars, ...(notes.length ? { note: notes.join('; ') } : {}) }
}

/**
 * Drops what no running session needs any more (in place): ended spans that ended before every open one began, and
 * readings before the last one at or before the earliest open start. Open spans older than any session runs are lost.
 */
export function pruneUsage(u, now) {
  for (const [k, s] of Object.entries(u.spans)) if (isOpen(s) && !(now - s.from < LOST_MS)) delete u.spans[k]
  const open = Object.values(u.spans).filter(isOpen).map((s) => s.from)
  if (!open.length) { u.spans = {}; u.readings = []; return u }
  const since = Math.min(...open)
  for (const [k, s] of Object.entries(u.spans)) if (!isOpen(s) && s.to <= since) delete u.spans[k]
  const keepFrom = Math.max(-Infinity, ...u.readings.filter((r) => r.at <= since).map((r) => r.at))
  u.readings = u.readings.filter((r) => r.at >= keepFrom)
  return u
}

/** A job's usage in words for the runner's log: "10 weekly points ($0.92), 12 5-hour points", or its note. */
export function usageWords(u) {
  if (!u) return null
  const n = (x) => String(x)
  const week = u.weekPts === null ? null : `${n(u.weekPts)} weekly points${Number.isFinite(u.dollars) ? ` ($${u.dollars.toFixed(2)})` : ''}`
  const five = u.fiveHourPts === null ? null : `${n(u.fiveHourPts)} 5-hour points`
  return [week, five, u.note].filter(Boolean).join(', ')
}
