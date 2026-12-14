// Claude usage for the app's dashboard (the owner, 2026-12-11: "keep track of both my accounts and my daily, 5-hour, and
// weekly usage for all the accounts that I have inside of Claude Swap"). Optional: on when Claude Swap is on this
// machine or GOBLIN_USAGE_CMD names a command printing the same JSON (`claude-swap list --json`); off otherwise, quietly.
//
// Claude has no daily limit, so "today" is derived (Claude's choice): the rise in each account's weekly pct since
// midnight, summed reading by reading; a weekly reset in between counts from the reset. The rise is kept by the hour
// (UTC) in a small file in the hub's state folder, about a week per account, so "today" is cut at the phone's own
// midnight: the app names its time zone when it asks (2026-12-11; the hub's zone until it does). Phones get labels
// (alias, or the email before the @), never emails or organization names.
//
// How often: every minute (2026-12-11, was 5). `list --json` costs ~0.1 s of CPU and goes to the network only when
// Claude Swap's own store says a reading is due (it serves anything younger than ~3 minutes, the same cadence for every
// caller), so a minute here adds no requests to Anthropic; the hub's Remote Control check, which needs the same listing
// every minute, shares the run (`listing()`).
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { since } from './clock.mjs'

export const POLL_MS = 60_000
/** A phone's ask runs the command at most this often; sooner, it gets the frame the hub has. */
export const ASK_MIN_MS = 60_000
export const TIMEOUT_MS = 30_000
export const KEEP_DAYS = 8
/** Claude Swap's settings (the auto-switch threshold) are read this often: they change by hand, rarely. */
export const SETTINGS_EVERY_MS = 15 * 60_000
/** A weekly reset time that moved later by more than this is a new window (it drifts by seconds otherwise). */
const NEW_WINDOW_MS = 60 * 60_000
/** A last reading stamped more than this after now was made on a clock running fast (seconds of skew are not). */
const FUTURE_MS = 60 * 60_000

/** The command as [file, ...args], or null (off). GOBLIN_USAGE_CMD is split on spaces and run without a shell. */
export function usageCommand(env = process.env, { exists = existsSync, home = homedir() } = {}) {
  const set = env.GOBLIN_USAGE_CMD?.trim()
  if (set !== undefined && set !== '') return /^(off|false|0|no)$/i.test(set) ? null : set.split(/\s+/)
  const dirs = [...(env.PATH || '').split(':').filter(Boolean), join(home, '.local', 'bin')]
  for (const name of ['claude-swap', 'cswap']) for (const d of dirs) {
    const p = join(d, name)
    if (exists(p)) return [p, 'list', '--json']
  }
  return null
}

/** Claude Swap's settings command beside its listing (`… config list --json`); null for any other command. */
export const settingsCommand = cmd => Array.isArray(cmd) && /(^|\/)(claude-swap|cswap)$/.test(cmd[0] || '') && cmd[1] === 'list'
  ? [cmd[0], 'config', 'list', '--json'] : null

/** The hub's local calendar day of a time, YYYY-MM-DD. */
export const localDay = ts => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
const zones = new Map()
/** The calendar day of a time in an IANA zone ("America/Chicago") as a function; null for a zone not known here. */
export function zoneDay(zone) {
  if (typeof zone !== 'string' || !zone || zone.length > 64) return null
  if (!zones.has(zone)) {
    let f = null
    try {
      const fmt = new Intl.DateTimeFormat('en-CA', { timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit' })
      f = ts => fmt.format(ts)
    } catch {}
    zones.set(zone, f)
  }
  return zones.get(zone)
}
/** A calendar day moved by n days (calendar arithmetic: no time zone, no daylight saving). */
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)
/** The UTC hour a time falls in, the key of the kept rise: "2026-12-11T21". */
const hourOf = ts => new Date(ts).toISOString().slice(0, 13)
/** An hour's day in a zone: its middle decides (in a zone off by half an hour, that hour goes to one day). */
const dayOfHour = (key, dayOf) => dayOf(Date.parse(`${key}:30:00Z`))

export const labelOf = a => a.alias || (typeof a.email === 'string' && a.email.split('@')[0]) || `Account ${a.number}`
const round1 = x => Math.round(x * 10) / 10
/** The hours keep four places: a day is the sum of up to 24 of them. */
const round4 = x => Math.round(x * 10_000) / 10_000

/**
 * One weekly reading into an account's hours: `entry` = { last: {pct, resetsAt, at}, hours: {"YYYY-MM-DDTHH": pct} }
 * (UTC hours). The first reading only sets where counting starts; the same reading again, or a dip, adds nothing.
 */
export function recordSample(state, key, sevenDay, at, now = Infinity) {
  if (!sevenDay || !Number.isFinite(sevenDay.pct) || !Number.isFinite(at)) return
  const old = state[key]
  if (old && typeof old === 'object' && !old.hours && old.days && typeof old.days === 'object') {
    // kept by day before 2026-12-11's change: each day's rise at its noon (UTC)
    old.hours = Object.fromEntries(Object.entries(old.days).filter(([d, v]) => /^\d{4}-\d\d-\d\d$/.test(d) && Number.isFinite(v)).map(([d, v]) => [`${d}T12`, v]))
    delete old.days
  }
  // a damaged entry (a hand-edited usage.json) starts again rather than throwing
  if (!state[key] || typeof state[key] !== 'object' || !state[key].hours || typeof state[key].hours !== 'object') state[key] = { last: null, hours: {} }
  const e = state[key]
  // a last reading stamped well after now was made on a clock running fast (bug, 2026-12-14): it would hold back every
  // real reading until real time passed it, so counting starts again from this one
  const last = e.last && typeof e.last === 'object' && Number.isFinite(e.last.at) && Number.isFinite(e.last.pct) && !(e.last.at - now > FUTURE_MS) ? e.last : null
  if (last && at <= last.at) return
  if (last) {
    const was = Date.parse(last.resetsAt), is = Date.parse(sevenDay.resetsAt)
    const reset = Number.isFinite(was) && Number.isFinite(is) ? is - was > NEW_WINDOW_MS : sevenDay.pct < last.pct - 5
    const rise = reset ? sevenDay.pct : Math.max(0, sevenDay.pct - last.pct)
    // A gap in readings (the hub down, an account in error) is shared over its hours by time, not all put on the last
    // (review, 2026-12-11); after a reset, from the reset on. At most KEEP_DAYS back.
    const from = Math.max(reset && Number.isFinite(was) && was < at ? Math.max(last.at, was) : last.at, at - KEEP_DAYS * 86_400_000)
    if (rise > 0) {
      const share = new Map(), STEP = 15 * 60_000
      for (let t = from; t < at; t += STEP) share.set(hourOf(t), (share.get(hourOf(t)) ?? 0) + Math.min(STEP, at - t))
      if (!share.size) share.set(hourOf(at), 1)
      const total = [...share.values()].reduce((x, y) => x + y, 0)
      for (const [h, ms] of share) e.hours[h] = round4((e.hours[h] ?? 0) + rise * ms / total)
    }
  }
  e.last = { pct: sevenDay.pct, resetsAt: sevenDay.resetsAt ?? null, at }
  // a day more than the week, so the oldest day is whole in every zone
  const oldest = hourOf(at - (KEEP_DAYS + 1) * 86_400_000)
  for (const h of Object.keys(e.hours)) if (h < oldest) delete e.hours[h]
}

/** An account's rise per calendar day, the days cut by `dayOf` (a zone's): {day: pct}. */
export function daysOf(entry, dayOf = localDay) {
  const out = {}
  const hours = entry?.hours && typeof entry.hours === 'object' ? entry.hours : {}
  for (const [h, v] of Object.entries(hours)) if (Number.isFinite(v)) { const d = dayOfHour(h, dayOf); out[d] = (out[d] ?? 0) + v }
  for (const d of Object.keys(out)) out[d] = round1(out[d])
  return out
}

/** The last seven days, oldest first, today last: [{day, pct}]. */
export function weekOf(entry, now, dayOf = localDay) {
  const today = dayOf(now), days = daysOf(entry, dayOf)
  return [6, 5, 4, 3, 2, 1, 0].map(i => { const day = addDays(today, -i); return { day, pct: days[day] ?? 0 } })
}

const keyOf = a => `${a.email ?? a.number}|${a.organizationUuid ?? ''}`
const win = (w, extra = []) => {
  if (!w || typeof w !== 'object') return null
  const out = { pct: Number.isFinite(w.pct) ? w.pct : null, resetsAt: typeof w.resetsAt === 'string' ? w.resetsAt : null }
  for (const k of extra) if (w[k] !== undefined) out[k] = w[k]
  return out
}
const PACE = ['expectedPct', 'aheadOfPace', 'projectedExhaustionAt', 'willLastToReset']
const iso = v => typeof v === 'string' && Number.isFinite(Date.parse(v)) ? v : null
const pctOr = v => Number.isFinite(v) ? v : null

/**
 * Claude Swap's listing → the phones' frame; records each account's weekly reading on the way. `zone`: the time zone
 * "today" is cut in (named in the frame; null: the hub's). `settings`: Claude Swap's auto-switch threshold, if read.
 */
export function buildFrame(raw, state, now, dayOf = localDay, { zone = null, settings = null } = {}) {
  const accounts = (Array.isArray(raw?.accounts) ? raw.accounts : []).filter(a => a && typeof a === 'object' && !Array.isArray(a)).map(a => {
    const fresh = a.usage && typeof a.usage === 'object'
    const usage = fresh ? a.usage : (a.lastGoodUsage && typeof a.lastGoodUsage === 'object' ? a.lastGoodUsage : null)
    const fetched = Date.parse(fresh ? a.usageFetchedAt : a.lastGoodFetchedAt)
    const key = keyOf(a)
    if (usage?.sevenDay) recordSample(state, key, usage.sevenDay, Number.isFinite(fetched) ? fetched : now, now)
    const week = weekOf(state[key], now, dayOf)
    return {
      number: a.number ?? null,
      label: labelOf(a),
      plan: typeof a.plan?.label === 'string' ? a.plan.label : null,
      active: a.active === true,
      status: typeof a.usageStatus === 'string' ? a.usageStatus : null,
      stale: !fresh,
      fiveHour: win(usage?.fiveHour),
      sevenDay: win(usage?.sevenDay, PACE),
      scoped: (Array.isArray(usage?.scoped) ? usage.scoped : []).filter(w => typeof w?.name === 'string').map(w => ({ name: w.name, ...win(w, PACE) })),
      today: week.at(-1).pct,
      week,
      fetchedAt: Number.isFinite(fetched) ? new Date(fetched).toISOString() : null,
      ageSeconds: Number.isFinite(fetched) ? Math.max(0, Math.round((now - fetched) / 1000)) : null,
      // when its login runs out (Claude Swap's own field); after it, "re-login needed" until he signs in again
      loginExpiresAt: iso(a.loginExpiresAt),
      // held out of Claude Swap's rotation; its own switch-away point when it has one (else the settings' threshold)
      ...(a.disabled === true ? { disabled: true } : {}),
      ...(pctOr(a.threshold) != null ? { threshold: a.threshold } : {}),
    }
  })
  return { type: 'usage', available: true, at: new Date(now).toISOString(), zone, day: dayOf(now), accounts,
    ...(settings ? { autoSwitch: settings } : {}) }
}

/** Claude Swap's `config list --json` → {threshold, weeklyThreshold} (null: not there, or not readable). */
export function switchSettings(text) {
  try {
    const list = JSON.parse(text)?.settings
    if (!Array.isArray(list)) return null
    const value = k => list.find(x => x?.key === k)?.value
    const threshold = pctOr(value('autoswitch.threshold'))
    return threshold == null ? null : { threshold, weeklyThreshold: pctOr(value('autoswitch.weeklyThreshold')) }
  } catch { return null }
}

/** What a change is: everything but the clock (a frame only for a newer age is not news). */
const sameNumbers = (a, b) => {
  const strip = f => f && JSON.stringify({ ...f, at: 0, accounts: f.accounts.map(x => ({ ...x, ageSeconds: 0 })) })
  return strip(a) === strip(b)
}

const runFile = (cmd, timeout) => new Promise((resolve, reject) =>
  execFile(cmd[0], cmd.slice(1), { timeout, maxBuffer: 4 * 1024 * 1024, encoding: 'utf8' }, (err, out) => err ? reject(err) : resolve(out)))

/**
 * Polls the command every POLL_MS (and when a phone asks, at most once a minute); `onChange(frame)` when the numbers
 * change. `file`: the readings and the phone's time zone, kept between restarts. `cmd` null: off (frame null, ask
 * answers available:false). `settingsCmd`: Claude Swap's settings, read every SETTINGS_EVERY_MS (null: none).
 */
export class UsageMonitor {
  constructor({ cmd = usageCommand(), file = null, run = c => runFile(c, TIMEOUT_MS), now = Date.now, dayOf = localDay,
    onChange = () => {}, log = () => {}, pollMs = POLL_MS, askMinMs = ASK_MIN_MS, settingsCmd = settingsCommand(cmd),
    settingsEveryMs = SETTINGS_EVERY_MS } = {}) {
    Object.assign(this, { cmd, file, run, now, dayOf, onChange, log, pollMs, askMinMs, settingsCmd, settingsEveryMs })
    this.frame = null
    this.raw = null
    this.lastRun = -Infinity
    this.lastOk = -Infinity
    this.inflight = null
    this.timer = null
    this.state = {}
    this.zone = null
    this.settings = null
    this.settingsAt = -Infinity
    if (file) try {
      const s = JSON.parse(readFileSync(file, 'utf8'))
      if (s?.accounts && typeof s.accounts === 'object' && !Array.isArray(s.accounts)) this.state = s.accounts
      if (zoneDay(s?.zone)) this.zone = s.zone
    } catch {}
  }

  get enabled() { return Array.isArray(this.cmd) && this.cmd.length > 0 }
  /** Days are cut at the phone's midnight once it has said its zone, else at the hub's. */
  get dayFn() { return (this.zone && zoneDay(this.zone)) || this.dayOf }

  start() {
    if (!this.enabled || this.timer) return
    this.poll()
    // a run the Remote Control check made in between counts: one run a minute between them
    this.timer = setInterval(() => { if (since(this.now(), this.lastRun) >= this.pollMs * 0.8) this.poll() }, this.pollMs)
    this.timer.unref?.()
  }
  stop() { clearInterval(this.timer); this.timer = null }

  /** Run the command now (one run at a time); the frame afterwards. */
  poll() {
    if (!this.enabled) return Promise.resolve(null)
    return this.inflight ??= this.#poll().finally(() => { this.inflight = null })
  }

  /**
   * The listing itself (`cmd`'s parsed output), no older than `maxAgeMs`, for another reader of the same command (the
   * hub's Remote Control check); null when it cannot be had.
   */
  async listing(maxAgeMs = this.pollMs) {
    if (!this.enabled) return null
    if (this.inflight) await this.inflight
    if (!(this.raw && since(this.now(), this.lastOk) < maxAgeMs)) await this.poll()
    // a failed run: "cannot tell", never an older listing (which account is active may have changed; review 2026-12-11)
    return this.raw && since(this.now(), this.lastOk) < maxAgeMs ? this.raw : null
  }

  async #poll() {
    this.lastRun = this.now()
    let raw
    try { raw = JSON.parse(await this.run(this.cmd)) }
    catch (e) { this.log(`usage: ${String(e.message || e).split('\n')[0].slice(0, 200)}`); return this.frame }
    if (!Array.isArray(raw?.accounts)) { this.log('usage: the command gave no accounts'); return this.frame }
    this.raw = raw
    this.lastOk = this.now()
    if (this.settingsCmd && since(this.now(), this.settingsAt) >= this.settingsEveryMs) {
      this.settingsAt = this.now()
      try { this.settings = switchSettings(await this.run(this.settingsCmd)) } catch { this.settings = null }
    }
    return this.#publish()
  }

  /** The frame from the last listing (a reading already recorded is not counted again). */
  #publish() {
    let frame
    // never thrown out of here: the poll runs from a timer, and a throw there would stop the hub (review, 2026-12-11)
    try { frame = buildFrame(this.raw, this.state, this.now(), this.dayFn, { zone: this.zone, settings: this.settings }) }
    catch (e) { this.log(`usage: could not read the listing: ${e.message}`); return this.frame }
    const changed = !sameNumbers(frame, this.frame)
    this.frame = frame
    this.save()
    if (changed) try { this.onChange(frame) } catch (e) { this.log(`usage: ${e.message}`) }
    return frame
  }

  /**
   * A phone asks: a fresh run if the last was a minute ago or more, else the frame there is. `zone`: the phone's time
   * zone (its midnight starts "today"); a new one remakes the frame at once.
   */
  async ask({ zone = null } = {}) {
    if (!this.enabled) return { type: 'usage', available: false }
    if (zone && zone !== this.zone && zoneDay(zone)) { this.zone = zone; if (this.raw) this.#publish() }
    if (this.inflight) await this.inflight
    else if (since(this.now(), this.lastRun) >= this.askMinMs) await this.poll()
    return this.frame ?? { type: 'usage', available: true, at: new Date(this.now()).toISOString(), accounts: [] }
  }

  save() {
    if (!this.file) return
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      writeFileSync(tmp, JSON.stringify({ accounts: this.state, ...(this.zone ? { zone: this.zone } : {}) }))
      renameSync(tmp, this.file)
    } catch (e) { this.log(`usage: could not save: ${e.message}`) }
  }
}
