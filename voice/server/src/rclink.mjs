// A voice session's Remote Control link (incident 2026-12-10, docs/INCIDENT-2026-12-10-REMOTE-CONTROL.md): when the
// signed-in account changes (Claude Swap), Claude Code drops every Remote Control link on the machine. The session
// keeps running and the glasses keep working, but the Claude app can no longer reach it. The hub checks each minute:
// a link dropped by an account change is reconnected (`/remote-control` typed into the session, only when its prompt
// is empty and idle on screen) when the machine is on the home account; on another account the owner is told once,
// and the link is reconnected when the home account is back (reconnecting on the backup account would put the session
// in the wrong account — DECISIONS 13). A link dropped for any other reason (ended from the app, sign-in expired) is
// left alone: typing `/remote-control` into a live link opens a menu whose first choice is "Disconnect".
import { readdirSync, readFileSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { StringDecoder } from 'node:string_decoder'

/** Where Claude Code keeps its running sessions' records (GOBLIN_VOICE_CLAUDE_HOME, else CLAUDE_CONFIG_DIR, else ~/.claude). */
export const sessionsDir = () => join(process.env.GOBLIN_VOICE_CLAUDE_HOME || process.env.CLAUDE_CONFIG_DIR || join(homedir(), '.claude'), 'sessions')
export const RETRY_MS = 5 * 60_000
export const MAX_TRIES = 2
export const GIVE_UP_MS = 15 * 60_000

const text = r => typeof r.content === 'string' ? r.content : ''

/** One transcript record's effect on the link: 'down' (account changed), 'ended' (dropped for another reason), 'up', or null. */
function linkEvent(r) {
  if (r?.type !== 'system') return null
  if (r.subtype === 'informational' && text(r).startsWith('Remote Control disconnected'))
    return /account or organization changed/.test(text(r)) ? { state: 'down', since: Date.parse(r.timestamp) } : { state: 'ended' }
  if (r.subtype === 'bridge_status' && text(r).includes('/remote-control is active')) return { state: 'up' }
  return null
}

/** From a transcript's records, in file order: the link's last known state ({ state: 'down', since } when dropped by an account change). */
export function linkState(records, start = { state: 'unknown' }) {
  let state = start
  for (const r of records) state = linkEvent(r) ?? state
  return state
}

const CHUNK = 256 * 1024
/** How far back from its end a transcript is searched for its last link event, the first time it is looked at. */
export const FIRST_READ_MAX = 8 * 1024 * 1024

/**
 * The first look at a transcript: from its end backwards, a chunk at a time, until the last link event (or
 * FIRST_READ_MAX). Long sessions' transcripts are tens of megabytes; reading them whole stalled the hub (item 4,
 * 2026-12-11). Returns the state, the unfinished last line (carried into the next read), and the bytes read.
 */
function readBack(file, size) {
  const fd = openSync(file, 'r')
  let state = null, rest = '', bytes = 0, end = size, carry = Buffer.alloc(0), first = true
  try {
    while (end > 0 && size - end < FIRST_READ_MAX && !state) {
      const start = Math.max(0, end - CHUNK)
      const b = Buffer.alloc(end - start); readSync(fd, b, 0, b.length, start); bytes += b.length
      let buf = Buffer.concat([b, carry])
      if (first) {                                                     // the last line may still be being written
        first = false
        const nl = buf.lastIndexOf(10)
        rest = buf.subarray(nl + 1).toString('utf8'); buf = buf.subarray(0, nl + 1)
      }
      let from = 0
      if (start > 0) {                                                 // the chunk's first line is cut: carried back
        const nl = buf.indexOf(10)
        if (nl < 0) { carry = buf; end = start; continue }
        carry = buf.subarray(0, nl); from = nl + 1
      }
      const lines = buf.subarray(from).toString('utf8').split('\n')
      for (let i = lines.length - 1; i >= 0 && !state; i--) if (lines[i].includes('"type":"system"')) { try { state = linkEvent(JSON.parse(lines[i])) } catch {} }
      end = start
    }
  } finally { closeSync(fd) }
  return { state: state ?? { state: 'unknown' }, rest, bytes }
}

/**
 * Follows transcripts as they grow: each call reads only what was added since the last (the first time, from the end
 * back to the last link event), so a disconnect never scrolls out of reach however long the session talks.
 */
export class LinkWatch {
  constructor() { this.files = new Map(); this.bytesRead = 0 }   // file → { offset, rest, state }
  state(file) {
    let st
    try { st = statSync(file) } catch { this.files.delete(file); return { state: 'unknown' } }
    let f = this.files.get(file)
    if (!f || st.size < f.offset || st.ino !== f.ino) {                // new, or rewritten
      const r = readBack(file, st.size)
      this.bytesRead += r.bytes
      f = { offset: st.size, rest: r.rest, ino: st.ino, dec: new StringDecoder('utf8'), state: r.state }
    }
    if (st.size > f.offset) {
      const fd = openSync(file, 'r')
      try {
        const b = Buffer.alloc(st.size - f.offset); readSync(fd, b, 0, b.length, f.offset)
        const lines = (f.rest + f.dec.write(b)).split('\n')
        f.rest = lines.pop()                                                       // an unfinished last line
        for (const l of lines) if (l.includes('"type":"system"')) { try { f.state = linkEvent(JSON.parse(l)) ?? f.state } catch {} }
        f.offset = st.size
      } finally { closeSync(fd) }
    }
    this.files.set(file, f)
    return f.state
  }
}

/** When the process `pid` started (field 22 of /proc/<pid>/stat), or null when that cannot be read. */
function procStart(pid) {
  try { const s = readFileSync(`/proc/${pid}/stat`, 'utf8'); return s.slice(s.lastIndexOf(')') + 2).split(' ')[19] ?? null } catch { return null }
}
const alive = pid => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }

/** The running Claude Code process for conversation `id` (its sessions record), or null. A record whose pid now belongs to another process is not live. */
export function liveSession(id, dir = sessionsDir()) {
  if (!id) return null
  let files
  try { files = readdirSync(dir) } catch { return null }
  for (const f of files) {
    if (!f.endsWith('.json')) continue
    try {
      const d = JSON.parse(readFileSync(join(dir, f), 'utf8'))
      if (d.sessionId !== id || !Number.isInteger(d.pid) || !alive(d.pid)) continue
      const now = d.procStart ? procStart(d.pid) : null
      if (now !== null && String(d.procStart) !== now) continue                // the pid was reused
      return d
    } catch { /* being written, or not one of Claude Code's */ }
  }
  return null
}

/** Whether Claude Swap's active account is the home one: true, false, or null when that cannot be told. */
export function accountIsHome(list, home) {
  if (!home) return true                                         // one account, or Claude Swap not used
  if (!list) return null
  const h = String(home).toLowerCase()
  const acct = (list.accounts || []).find(a => String(a.number) === h || String(a.email || '').toLowerCase() === h)
  return acct ? Number(list.activeAccountNumber) === Number(acct.number) : null
}

/**
 * Whether a session's screen ends with its empty prompt: the input box (a rule, which may carry the session's name,
 * an empty ❯ line, a rule) at the bottom, with at most its footer below. A menu or dialog drawn instead of it, or
 * anything typed, is not ready. Whether a turn is running is the session record's to say (its status).
 */
export function promptReady(pane) {
  const lines = String(pane).split('\n').map(l => l.replace(/\s+$/, ''))
  while (lines.length && lines.at(-1) === '') lines.pop()
  const top = l => /^─{3,}(\s.*\S\s─+)?$/.test(l), rule = l => /^─{8,}$/.test(l)
  // the Remote Control menu anywhere on screen: Enter would pick its first choice, "Disconnect this session"
  if (lines.some(l => /Disconnect this session/.test(l) || l.trim() === 'Remote Control')) return false
  // the bottom rule is among the last 8 lines: only footer lines (permissions, shells, background agents) may follow it
  for (let k = lines.length - 1; k >= Math.max(1, lines.length - 8); k--) {
    if (!rule(lines[k])) continue
    if (!/^❯[\s\u00a0]*$/.test(lines[k - 1] ?? '') || !top(lines[k - 2] ?? '')) return false
    return lines.slice(k + 1).every(l => !/^\s*(❯\s|\d+\.\s)/.test(l))
  }
  return false
}

/**
 * What to do for one session. `ep` is the hub's record of this drop: { since, tries, lastTry, gaveUp, homeSince }.
 * 'reconnect' (type /remote-control), 'warn' (tell the owner once: on another account), 'giveup' (tell the owner once:
 * tries used up), 'wait' (not now), or 'none' (nothing to do).
 */
export function planReconnect({ link, live, home, ep, warned, now }) {
  if (link.state !== 'down' || !live) return { action: 'none' }
  if (Number(live.startedAt) > link.since) return { action: 'none' }      // restarted since: it connected at its start
  if (home === false) return warned ? { action: 'wait', reason: 'on another account' } : { action: 'warn' }
  if (home === null) return { action: 'wait', reason: 'account unknown' }
  // tries used up, or 15 minutes down whatever kept it from trying (never at a prompt, busy, not in its own pane)
  // the 15 minutes run from when the hub first saw this drop with the machine home (a stay on the backup account, or a
  // hub restart, does not use them up)
  if (ep.tries >= MAX_TRIES || (ep.homeSince && now - ep.homeSince > GIVE_UP_MS)) return ep.gaveUp ? { action: 'wait', reason: 'gave up' } : { action: 'giveup' }
  if (live.status !== 'idle' && live.status !== 'shell') return { action: 'wait', reason: `session ${live.status}` }
  if (now - ep.lastTry < RETRY_MS) return { action: 'wait', reason: 'tried recently' }
  return { action: 'reconnect' }
}

/**
 * The hub's minute check, its parts handed in (so a test can drive it): `sessions()` → [{ name, id, transcript }],
 * `live(id)`, `accounts()` → `cswap list --json` (async; null when it cannot be read), `pane(target)` → screen text
 * (async), `type(target, text)` → whether it went in (async), `notice({ speak, text })`, `switching()` → whether a
 * home-account switch for a session start is under way. Returns a function to run each minute.
 */
export function linkChecker({ sessions, live, accounts, pane, type, notice, switching = () => false, home: HOME_ACCOUNT = '', log = () => {}, now = Date.now }) {
  const watch = new LinkWatch()
  const eps = new Map()       // session name → this drop: { since, tries, lastTry, gaveUp }
  let warned = false          // the owner was told the machine is on another account (once per stay there)
  return async function check() {
    const down = []
    for (const s of sessions()) {
      const l = live(s.id)
      const link = l && s.transcript ? watch.state(s.transcript) : { state: 'unknown' }
      if (link.state !== 'down' || !l) { eps.delete(s.name); continue }
      if (eps.get(s.name)?.since !== link.since) eps.set(s.name, { since: link.since, tries: 0, lastTry: 0, gaveUp: false, homeSince: 0 })
      down.push({ s, link })
    }
    if (!down.length) { warned = false; return }
    // a session start borrowing the home account: what the account is now says nothing; wait for it to settle
    if (switching()) return
    const home = HOME_ACCOUNT ? accountIsHome(await accounts(), HOME_ACCOUNT) : true
    if (HOME_ACCOUNT && home === null) log('remote control: cannot tell which account is signed in (Claude Swap); waiting')
    if (home) warned = false
    for (const { s, link } of down) {
      const ep = eps.get(s.name)
      if (home === true && !ep.homeSince) ep.homeSince = now()
      if (home === false) ep.homeSince = 0                   // away again: the clock starts over when home is back
      const l = live(s.id)                                   // read again: the account check took time
      const p = planReconnect({ link, live: l, home, ep, warned, now: now() })
      if (p.action === 'reconnect') {
        // Its own pane only (gv-<name>), and only when the screen shows an empty, idle prompt: never into a turn,
        // a menu or a dialog (typing /remote-control into a live link would pick "Disconnect").
        const target = typeof l.tmux === 'string' && l.tmux.startsWith(`gv-${s.name}:`) ? l.tmux.slice(l.tmux.lastIndexOf('.') + 1) : null
        if (!target || !target.startsWith('%')) { log(`remote control: ${s.name}'s Claude is not in its own tmux pane; not typing`); continue }
        if (!promptReady(await pane(target))) { log(`remote control: ${s.name} is not at an empty prompt; later`); continue }
        ep.tries++; ep.lastTry = now()
        const ok = await type(target, '/remote-control')
        log(`remote control: ${s.name}'s link dropped (account change); ${ok ? 'typed' : 'could not type'} /remote-control (try ${ep.tries})`)
      } else if (p.action === 'warn') {
        warned = true
        notice({ speak: 'Claude Swap moved you to the backup account. The Claude app view of your sessions is off until it moves back; voice still works.',
          text: 'Claude Swap moved this machine to the backup account, so Claude Code dropped the Remote Control links (the Claude app view). Voice keeps working. The hub reconnects each session when the home account is back.' })
        log('remote control: links dropped on another account; told the owner')
      } else if (p.action === 'giveup') {
        ep.gaveUp = true
        notice({ speak: `I could not reconnect ${s.name} to the Claude app. Type slash remote-control in it when you can.`,
          text: `After an account switch, ${s.name}'s Remote Control link is still down (${ep.tries} tries of /remote-control by the hub; it types only at an empty, idle prompt). Run /remote-control in that session yourself.` })
        log(`remote control: ${s.name} still down (${ep.tries} tries); told the owner`)
      }
    }
  }
}
