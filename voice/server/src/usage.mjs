// Claude usage for the app's dashboard (the owner, 2026-12-11: "keep track of both my accounts and my daily, 5-hour, and
// weekly usage for all the accounts that I have inside of Claude Swap"). Optional: on when Claude Swap is on this
// machine or GOBLIN_USAGE_CMD names a command printing the same JSON (`claude-swap list --json`); off otherwise, quietly.
//
// Claude has no daily limit, so "today" is derived (Claude's choice): the rise in each account's weekly pct since local
// midnight, summed reading by reading; a weekly reset in between counts from the reset. Readings are kept in a small
// file in the hub's state folder, a week of days per account. Phones get labels (alias, or the email before the @),
// never emails or organization names.
import { execFile } from 'node:child_process'
import { existsSync, readFileSync, writeFileSync, renameSync, mkdirSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'

export const POLL_MS = 5 * 60_000
/** A phone's ask runs the command at most this often; sooner, it gets the frame the hub has. */
export const ASK_MIN_MS = 60_000
export const TIMEOUT_MS = 30_000
export const KEEP_DAYS = 8
/** A weekly reset time that moved later by more than this is a new window (it drifts by seconds otherwise). */
const NEW_WINDOW_MS = 60 * 60_000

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

/** The local calendar day of a time, YYYY-MM-DD. */
export const localDay = ts => {
  const d = new Date(ts)
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}
/** A calendar day moved by n days (calendar arithmetic: no time zone, no daylight saving). */
const addDays = (day, n) => new Date(Date.parse(`${day}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10)

export const labelOf = a => a.alias || (typeof a.email === 'string' && a.email.split('@')[0]) || `Account ${a.number}`
const round1 = x => Math.round(x * 10) / 10

/**
 * One weekly reading into an account's days: `entry` = { last: {pct, resetsAt, at}, days: {day: pct} }. The first
 * reading only sets where counting starts; the same reading again, or a dip, adds nothing.
 */
export function recordSample(state, key, sevenDay, at, dayOf = localDay) {
  if (!sevenDay || !Number.isFinite(sevenDay.pct) || !Number.isFinite(at)) return
  // a damaged entry (a hand-edited usage.json) starts again rather than throwing
  if (!state[key] || typeof state[key] !== 'object' || !state[key].days || typeof state[key].days !== 'object') state[key] = { last: null, days: {} }
  const e = state[key]
  const last = e.last && typeof e.last === 'object' && Number.isFinite(e.last.at) && Number.isFinite(e.last.pct) ? e.last : null
  if (last && at <= last.at) return
  const day = dayOf(at)
  if (last) {
    const was = Date.parse(last.resetsAt), is = Date.parse(sevenDay.resetsAt)
    const reset = Number.isFinite(was) && Number.isFinite(is) ? is - was > NEW_WINDOW_MS : sevenDay.pct < last.pct - 5
    const rise = reset ? sevenDay.pct : Math.max(0, sevenDay.pct - last.pct)
    // A gap in readings (the hub down, an account in error) is shared over its days by time, not all put on the last
    // (review, 2026-12-11); after a reset, from the reset on. At most KEEP_DAYS back.
    const from = Math.max(reset && Number.isFinite(was) && was < at ? Math.max(last.at, was) : last.at, at - KEEP_DAYS * 86_400_000)
    if (rise > 0) {
      const share = new Map(), STEP = 15 * 60_000
      for (let t = from; t < at; t += STEP) share.set(dayOf(t), (share.get(dayOf(t)) ?? 0) + Math.min(STEP, at - t))
      if (!share.size) share.set(day, 1)
      const total = [...share.values()].reduce((x, y) => x + y, 0)
      for (const [d, ms] of share) e.days[d] = round1((e.days[d] ?? 0) + rise * ms / total)
    }
  }
  e.last = { pct: sevenDay.pct, resetsAt: sevenDay.resetsAt ?? null, at }
  const oldest = addDays(day, -(KEEP_DAYS - 1))
  for (const d of Object.keys(e.days)) if (d < oldest) delete e.days[d]
}

/** The last seven days, oldest first, today last: [{day, pct}]. */
export function weekOf(entry, now, dayOf = localDay) {
  const today = dayOf(now)
  return [6, 5, 4, 3, 2, 1, 0].map(i => { const day = addDays(today, -i); return { day, pct: entry?.days?.[day] ?? 0 } })
}

const keyOf = a => `${a.email ?? a.number}|${a.organizationUuid ?? ''}`
const win = (w, extra = []) => {
  if (!w || typeof w !== 'object') return null
  const out = { pct: Number.isFinite(w.pct) ? w.pct : null, resetsAt: typeof w.resetsAt === 'string' ? w.resetsAt : null }
  for (const k of extra) if (w[k] !== undefined) out[k] = w[k]
  return out
}
const PACE = ['expectedPct', 'aheadOfPace', 'projectedExhaustionAt', 'willLastToReset']

/** Claude Swap's listing → the phones' frame; records each account's weekly reading on the way. */
export function buildFrame(raw, state, now, dayOf = localDay) {
  const accounts = (Array.isArray(raw?.accounts) ? raw.accounts : []).filter(a => a && typeof a === 'object' && !Array.isArray(a)).map(a => {
    const fresh = a.usage && typeof a.usage === 'object'
    const usage = fresh ? a.usage : (a.lastGoodUsage && typeof a.lastGoodUsage === 'object' ? a.lastGoodUsage : null)
    const fetched = Date.parse(fresh ? a.usageFetchedAt : a.lastGoodFetchedAt)
    const key = keyOf(a)
    if (usage?.sevenDay) recordSample(state, key, usage.sevenDay, Number.isFinite(fetched) ? fetched : now, dayOf)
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
    }
  })
  return { type: 'usage', available: true, at: new Date(now).toISOString(), accounts }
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
 * change. `file`: the readings, kept between restarts. `cmd` null: off (frame null, ask answers available:false).
 */
export class UsageMonitor {
  constructor({ cmd = usageCommand(), file = null, run = c => runFile(c, TIMEOUT_MS), now = Date.now, dayOf = localDay,
    onChange = () => {}, log = () => {}, pollMs = POLL_MS, askMinMs = ASK_MIN_MS } = {}) {
    Object.assign(this, { cmd, file, run, now, dayOf, onChange, log, pollMs, askMinMs })
    this.frame = null
    this.lastRun = -Infinity
    this.inflight = null
    this.timer = null
    this.state = {}
    if (file) try { const s = JSON.parse(readFileSync(file, 'utf8')); if (s?.accounts && typeof s.accounts === 'object' && !Array.isArray(s.accounts)) this.state = s.accounts } catch {}
  }

  get enabled() { return Array.isArray(this.cmd) && this.cmd.length > 0 }

  start() {
    if (!this.enabled || this.timer) return
    this.poll()
    this.timer = setInterval(() => this.poll(), this.pollMs)
    this.timer.unref?.()
  }
  stop() { clearInterval(this.timer); this.timer = null }

  /** Run the command now (one run at a time); the frame afterwards. */
  poll() {
    if (!this.enabled) return Promise.resolve(null)
    return this.inflight ??= this.#poll().finally(() => { this.inflight = null })
  }

  async #poll() {
    this.lastRun = this.now()
    let raw
    try { raw = JSON.parse(await this.run(this.cmd)) }
    catch (e) { this.log(`usage: ${String(e.message || e).split('\n')[0].slice(0, 200)}`); return this.frame }
    if (!Array.isArray(raw?.accounts)) { this.log('usage: the command gave no accounts'); return this.frame }
    let frame
    // never thrown out of here: the poll runs from a timer, and a throw there would stop the hub (review, 2026-12-11)
    try { frame = buildFrame(raw, this.state, this.now(), this.dayOf) }
    catch (e) { this.log(`usage: could not read the listing: ${e.message}`); return this.frame }
    const changed = !sameNumbers(frame, this.frame)
    this.frame = frame
    this.save()
    if (changed) try { this.onChange(frame) } catch (e) { this.log(`usage: ${e.message}`) }
    return frame
  }

  /** A phone asks: a fresh run if the last was a minute ago or more, else the frame there is. */
  async ask() {
    if (!this.enabled) return { type: 'usage', available: false }
    if (this.inflight) await this.inflight
    else if (this.now() - this.lastRun >= this.askMinMs) await this.poll()
    return this.frame ?? { type: 'usage', available: true, at: new Date(this.now()).toISOString(), accounts: [] }
  }

  save() {
    if (!this.file) return
    try {
      mkdirSync(dirname(this.file), { recursive: true })
      const tmp = `${this.file}.tmp`
      writeFileSync(tmp, JSON.stringify({ accounts: this.state }))
      renameSync(tmp, this.file)
    } catch (e) { this.log(`usage: could not save: ${e.message}`) }
  }
}
