// The runner's rules for a session that ended and for a restart (part of jobs 2g and 2h): pure. Each records a failure of
// the system this generalises:
// - A session that died because Claude's usage ran out is not a crash: its request goes back to be built when usage
//   returns, and no session of any kind starts before then (most sessions that once died on the limit were recorded as
//   ended early, and a runner once started 88 sessions that each died on it).
// - A runner runs its sessions detached, so they outlive it; a restarted runner adopts the young ones it finds, stops
//   the old ones, and hands back requests whose session is gone — else they stay "working" with nobody watching.
// - A runner whose own loop has not come round in a long time has hung (a git fetch once froze one for two hours): it
//   exits, for whatever keeps it alive to start it again.

/**
 * The line a session died on when usage ran out, from the end of its log — null when it did not. The wordings Claude
 * Code dies with (your limit hit or reached, one that resets, credits, an API error 429 or rate_limit_error), but only the
 * last line and a short one: a session that finished and only wrote about a limit did not die of it.
 */
export function usageLimitLine(logTail) {
  const last = String(logTail ?? '').split('\n').map((l) => l.trim()).filter(Boolean).at(-1) ?? ''
  if (!last || last.length > 400) return null
  if (last.length > 160 && !/^API Error\b/i.test(last)) return null // only an API error's line is long (its JSON)
  if (/\bapproaching\b|\b(?:used )?(?:[1-9]?\d)% of\b/i.test(last)) return null // a warning on the way (under 100%), not the end
  return /out of (?:extra )?usage\b|usage limit reached|\b(?:hit|reached) your\b.{0,40}\blimit\b|^.{0,40}\blimit (?:reached|exceeded)\s*(?:[·∙|]|$)|\blimit\b.{0,60}\bresets? (?:at )?(?:[a-z]+\.?,? ){0,2}\d|credit balance is too low|rate_limit_error|^(?:API )?Error\b.{0,40}\b429\b|\b429 too many requests\b|quota exceeded/i.test(last) ? last : null
}

const MONTHS = ['jan', 'feb', 'mar', 'apr', 'may', 'jun', 'jul', 'aug', 'sep', 'oct', 'nov', 'dec']
const isZone = (z) => { try { new Intl.DateTimeFormat('en-US', { timeZone: z }); return true } catch { return false } }
/** The wall-clock parts of `d` in `zone`. */
function partsIn(d, zone) {
  const p = Object.fromEntries(new Intl.DateTimeFormat('en-US', { timeZone: zone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric', weekday: 'short' })
    .formatToParts(d).map((x) => [x.type, x.value]))
  return { y: Number(p.year), mo: Number(p.month), d: Number(p.day), h: Number(p.hour), mi: Number(p.minute), wd: p.weekday.toLowerCase().slice(0, 3) }
}
/** How far `zone` is ahead of UTC at `t`, in ms (to the minute). */
const offsetAt = (t, zone) => { const p = partsIn(new Date(t), zone); return Date.UTC(p.y, p.mo - 1, p.d, p.h, p.mi) - Math.floor(t / 60_000) * 60_000 }
/**
 * The moment a wall-clock time in `zone` names: when a clock change repeats it, the later; when one skips it, the moment
 * as far past the change as the time was into the gap (2:30 in a gap from 2:00 to 3:00 is 3:30).
 */
function zoned(y, mo, d, h, mi, zone) {
  const wall = Date.UTC(y, mo - 1, d, h, mi)
  const before = offsetAt(wall - 36 * 3_600_000, zone), after = offsetAt(wall + 36 * 3_600_000, zone)
  const fits = [...new Set([before, after])].map((o) => wall - o).filter((t) => {
    const p = partsIn(new Date(t), zone); return p.y === y && p.mo === mo && p.d === d && p.h === h && p.mi === mi
  })
  return new Date(fits.length ? Math.max(...fits) : wall - before)
}

/**
 * When the limit a line names resets — "resets 12:30pm (America/Chicago)", "resets Mon 9am", "resets Dec 9, 1am (…)", or
 * "usage limit reached|<epoch seconds>" — null when it says none. A time, or a weekday and time: the next such moment
 * after `now`. A date: that date in the year nearest `now`, which may be just past (then the wait is the least). A line
 * with no zone is read in `zone` (default: this machine's).
 */
export function usageResetFrom(line, now, zone = Intl.DateTimeFormat().resolvedOptions().timeZone) {
  const s = String(line ?? '')
  const epoch = /usage limit reached\|(\d{10})\b/i.exec(s)
  if (epoch) return new Date(Number(epoch[1]) * 1000)
  const m = /\bresets?\s+(?:at\s+)?(?:(sun|mon|tue|wed|thu|fri|sat)[a-z]*\.?\s+)?(?:(jan|feb|mar|apr|may|jun|jul|aug|sep|oct|nov|dec)[a-z]*\.?\s+(\d{1,2}),?\s+)?(\d{1,2})(?::(\d{2}))?\s*(am|pm)\b(?:\s*\(([^)]+)\))?/i.exec(s)
  if (!m) return null
  const z = m[7] && isZone(m[7].trim()) ? m[7].trim() : zone
  const h12 = Number(m[4]), minute = Number(m[5] ?? 0)
  if (h12 < 1 || h12 > 12 || minute > 59) return null
  const hour = (h12 % 12) + (m[6].toLowerCase() === 'pm' ? 12 : 0)
  const today = partsIn(now, z)
  if (m[2]) {
    const mo = MONTHS.indexOf(m[2].toLowerCase()) + 1, d = Number(m[3])
    if (d < 1 || d > new Date(Date.UTC(2024, mo, 0)).getUTCDate()) return null // 2024: a leap year, so Feb 29 is a date
    const near = [today.y - 1, today.y, today.y + 1].filter((y) => new Date(Date.UTC(y, mo - 1, d)).getUTCDate() === d) // Feb 29: leap years only
      .map((y) => zoned(y, mo, d, hour, minute, z))
    if (!near.length) return null
    const best = near.reduce((a, b) => (Math.abs(b - now) < Math.abs(a - now) ? b : a))
    return Math.abs(best - now) <= 31 * 86_400_000 ? best : null // a date months away is a misreading: the default wait
  }
  for (let k = 0; k <= 8; k++) { // calendar days, not 24 hours: a day of a clock change is 23 or 25
    const c = new Date(Date.UTC(today.y, today.mo - 1, today.d + k))
    const at = zoned(c.getUTCFullYear(), c.getUTCMonth() + 1, c.getUTCDate(), hour, minute, z)
    if (at.getTime() <= now.getTime()) continue
    if (!m[1] || ['sun', 'mon', 'tue', 'wed', 'thu', 'fri', 'sat'][c.getUTCDay()] === m[1].toLowerCase().slice(0, 3)) return at
  }
  return null
}

// A5: a model per job kind (DECISIONS 42: the project's user's choice), always named, and a fallback only before any output.
const KIND = /^[a-z][a-z0-9-]{0,31}$/
/** A request's job kind: its own when it names one; a ready-list row's ("ready"); else "build" (a filed request). */
export const kindOf = (r) => (typeof r?.kind === 'string' && KIND.test(r.kind) ? r.kind : typeof r?.openKey === 'string' && r.openKey.startsWith('ready:') ? 'ready' : 'build')

const MODEL = /^[A-Za-z0-9][\w.:@/\[\]-]{0,199}$/ // as launch.mjs MODEL, store.mjs MODEL_NAME
/**
 * The model a job of `kind` runs on, and where it came from (said in the log and noted on the request): the model the
 * request names (DECISIONS 99: only when its filer named one; it wins over its kind's), else the project's settings'
 * `models[kind]`, else `model`, else Claude Code's own default (null: the stream names it once it starts).
 */
export function modelFor(settings, kind, request = null) {
  if (typeof request?.model === 'string' && MODEL.test(request.model)) return { model: request.model, from: 'the request' }
  const m = settings?.models
  if (m && Object.hasOwn(m, kind) && typeof m[kind] === 'string') return { model: m[kind], from: `runner.json models.${kind}` }
  if (typeof settings?.model === 'string' && settings.model) return { model: settings.model, from: 'runner.json model' }
  return { model: null, from: 'Claude Code\'s default' }
}

/**
 * The model a failed session is started again on, or null. Only a session that ended with a known, non-zero exit code
 * before any output (no model answered, no tool ran: its work is never thrown away), that the runner did not stop, that
 * did not die of usage (that pauses every session instead), and only once, on a fallback the project names that is not
 * the model that failed. `o`: { code, output, words (its last words), model, fallback, fellBack, stopped }.
 */
export function fallbackModelFor(o) {
  if (!o?.fallback || o.fellBack || o.stopped || o.output) return null
  if (!Number.isSafeInteger(o.code) || o.code === 0) return null
  if (o.model && o.fallback === o.model) return null
  if (usageLimitLine(o.words ?? '')) return null
  return o.fallback
}

/** How long the runner waits after a session ran out of usage when nothing says when it resets, in minutes. */
export const USAGE_WAIT_MIN = 30
const USAGE_WAIT_MAX_MS = 8 * 86_400_000
const USAGE_WAIT_LEAST_MS = 3 * 60_000
/**
 * Until when no session starts after one died on the usage limit: a minute after the reset its line names, else
 * USAGE_WAIT_MIN from now; never under three minutes or over eight days (a misread line never pauses for ever).
 */
export function usageWait(now, line, zone) {
  const t = now.getTime()
  const said = usageResetFrom(line, now, zone)?.getTime()
  const until = new Date(Math.min(t + USAGE_WAIT_MAX_MS, Math.max(t + USAGE_WAIT_LEAST_MS, Number.isFinite(said) ? said + 60_000 : t + USAGE_WAIT_MIN * 60_000)))
  return { until, words: `Claude usage ran out; the runner waits until ${until.toISOString().slice(0, 16).replace('T', ' ')} UTC, then tries again.` }
}

/** The one usage guard: no session of any kind starts before `pausedUntil` (ms). */
export const sessionMayStart = (now, pausedUntil) => now >= (Number.isFinite(pausedUntil) ? pausedUntil : 0)

/** The hub's address: http(s), a host, no user or password, no path, query or fragment (review 1: the check was unanchored). */
export function hubAddressOk(v) {
  let u; try { u = new URL(String(v ?? '')) } catch { return false }
  return (u.protocol === 'http:' || u.protocol === 'https:') && !!u.hostname && !u.username && !u.password && (u.pathname === '/' || u.pathname === '') && !u.search && !u.hash && !/[@\s]/.test(String(v))
}

/** Minutes without its loop coming round (or a long step's beat) before the runner treats itself as hung and exits. */
export const STALL_MIN = 45
export const runnerStalled = (loopAt, now, beatAt = 0) => now - Math.max(loopAt, beatAt) > STALL_MIN * 60_000

/** A session found running at a restart older than this is stopped and its request handed back, not adopted. */
export const ADOPT_MAX_MIN = 8 * 60
/**
 * What a restarted runner does with the sessions still running from before it. `working`: the project's requests in
 * working ({ id, n, host }); `live`: sessions running in this machine's request worktrees ({ n, pid, ageMin }); `worktrees`:
 * the request numbers with a worktree here; `watched`: ids this runner already watches; `host`: this machine.
 * - adopt: a live session of a working request, young enough — watched again;
 * - stop: a live one too old (its request handed back), or one whose request is not working (id null);
 * - ended: a working request this machine picked up (or, when that is not known, whose worktree is here), with no
 *   session — handed back. One picked up elsewhere is another machine's and left alone, whatever folder is here.
 * A second live session for one request is stopped with `again` (its request is handed back once, if at all); the
 * youngest is adopted.
 */
export function sessionsOnRestart(working, live, worktrees, watched = new Set(), host) {
  const adopt = [], stop = [], ended = []
  const byN = new Map(working.map((w) => [w.n, w]))
  const taken = new Set()
  for (const s of [...live].sort((a, b) => a.ageMin - b.ageMin)) { // two for one request: the youngest adopted, the other stopped
    const w = byN.get(s.n)
    if (w && watched.has(w.id)) continue
    if (!w) stop.push({ id: null, n: s.n, pid: s.pid })
    else if (taken.has(s.n)) stop.push({ ...w, pid: s.pid, again: true })
    else if (s.ageMin > ADOPT_MAX_MIN) { stop.push({ ...w, pid: s.pid }); taken.add(s.n) }
    else { adopt.push({ ...w, pid: s.pid }); taken.add(s.n) }
  }
  const liveNs = new Set(live.map((s) => s.n)), here = new Set(worktrees)
  // a worktree here counts only when nothing says who picked it up: one picked up elsewhere left a stale folder here
  const mine = (w) => (w.host ? !!host && w.host === host : here.has(w.n))
  for (const w of working) if (mine(w) && !liveNs.has(w.n) && !watched.has(w.id)) ended.push(w)
  return { adopt, stop, ended }
}

/** A working request with no session, silent this long, is an orphan: the runner reads it as a session that ended. */
export const ORPHAN_HOURS = 2
/**
 * The working requests a runner takes up between restarts as sessions that ended (a failure after a claim, or a lost
 * report of a session's end, left one working with nobody watching — review 1, 2026-12-10): picked up by this machine,
 * not watched, no session for it here, and not heard from (`since`, ISO) in `hours`. Whether it has a pull request is
 * afterSession's to read (an open one makes it ready), so none is skipped for ever.
 */
export function workingOrphans(working, o) {
  const limit = (o.hours ?? ORPHAN_HOURS) * 3_600_000
  return working.filter((w) => {
    if (w.host !== o.host || (o.watched ?? new Set()).has(w.id) || (o.live ?? []).includes(w.n) || !w.since) return false
    const at = Date.parse(w.since)
    return Number.isFinite(at) && o.now.getTime() - at >= limit
  })
}

/** Minutes a running session may go without a report or a line in its log before the runner reads it as hung. */
export const SILENT_MIN = 120
/**
 * Why a running session is ended as hung — null while it is not (review 1, 2026-12-10: a hung session was never ended
 * and held the machine). Past ADOPT_MAX_MIN from its start, or SILENT_MIN with no report (`lastWordAt`) and no new line in
 * its log (`logAt`), counted from its start at the least. Times in ms; a report not known is NaN or 0. A log whose time
 * could not be read (`logAt` null) never makes a session silent (A2): only the time limit ends it.
 */
export function sessionOverdue({ startedAt, lastWordAt, logAt }, now) {
  if (now - startedAt > ADOPT_MAX_MIN * 60_000) return `it ran past ${ADOPT_MAX_MIN / 60 === 8 ? 'eight' : ADOPT_MAX_MIN / 60} hours`
  if (logAt === null) return null
  const heard = Math.max(startedAt, Number.isFinite(lastWordAt) ? lastWordAt : 0, Number.isFinite(logAt) ? logAt : 0)
  return now - heard > SILENT_MIN * 60_000 ? 'it said nothing and wrote nothing to its log for two hours' : null
}

/** The least free disk the runner keeps, in bytes (DECISIONS 43: 20 GB). */
export const DISK_MIN_BYTES = 20 * 1024 ** 3
/**
 * What the runner clears, and whether a session may start (DECISIONS 43, 2026-12-10; a runner's disk once filled because
 * every build left its own copy of the project and nothing cleared them). Only when free disk is under DISK_MIN_BYTES:
 * finished worktrees — not running, nothing uncommitted, every commit pushed (`settled`) — oldest first, until there would
 * be room. One with work not saved or not pushed is never removed. When there is still no room, nothing new starts, and
 * the words say why. `folders`: [{ name, running, settled, bytes, at (ms, last used) }].
 */
export function diskPlan(freeBytes, folders) {
  const remove = []
  let free = freeBytes
  if (free < DISK_MIN_BYTES) {
    for (const f of [...folders].filter((x) => !x.running && x.settled).sort((a, b) => a.at - b.at)) {
      if (free >= DISK_MIN_BYTES) break
      remove.push(f.name)
      free += Number.isFinite(f.bytes) && f.bytes > 0 ? f.bytes : 0
    }
  }
  const start = free >= DISK_MIN_BYTES
  const gb = (b) => Math.floor(b / 1024 ** 3)
  return { remove, start, words: start ? '' : `The runner's disk is nearly full (about ${gb(free)} GB free once finished worktrees are cleared, under ${gb(DISK_MIN_BYTES)}). Nothing new starts until there is room; the worktrees still holding unsaved or unpushed work are kept.` }
}
