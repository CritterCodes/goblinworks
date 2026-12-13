// One heavy job per machine at a time (job 1e). Two heavy jobs at once — a full check that builds every app and starts a
// database, a walk of every page — can run a machine out of memory and kill everything else on it, the owner's sessions
// included. So such jobs take a turn first, whoever starts them: the merge queue, a builder, a person.
//
// - A file names who has the turn. Taken by creating it (a link: never two at once), given back by its holder removing
//   it. Nobody else ever moves or removes it while its holder may be running.
// - It is taken over only from a holder left behind: its processes all gone (the holder's own, the job it started and
//   that job's process group, bin/heavy-turn.mjs), or written before the machine restarted. Never from one still
//   running, however long it has held it. Start times are kept beside pids, so a pid the system gave to another process
//   is not taken for the holder; a zombie counts as gone.
// - A takeover is claimed first: a marker named for that one left-behind holder (its file's inode and content), created
//   by a link, so one waiter wins; the winner reads the turn again and replaces it in one rename (the file is never
//   missing). A marker whose maker died is passed over to the next number.
// - A wait past its limit never goes ahead: it is said, and the job does not run (null; the command exits REFUSED_EXIT).
// - "First" jobs (FIRST_ENV, e.g. the merge queue's check) go ahead: while one waits it says so in <file>.first, and no
//   one else takes a free turn. A first claim left behind is removed the same careful way.
// - A job inside a turn passes through only when TURN_ENV names the holder, still running.
// - With `silentMs` (the runner's turn, A3): a holder beats (`beat`), and one still running but silent past `silentMs`
//   (hung: not even its own stall check came round) is stopped by the waiter — SIGTERM, SIGKILL `graceMs` later, each
//   only while it is still the same process — and then taken over as left behind. Without it, never.
// Linux and macOS: start times and the boot from /proc, or from ps and sysctl. Turns are per user (the files live in the
// user's state folder): jobs of two users on one machine do not wait for each other.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { closeSync, fstatSync, linkSync, mkdirSync, openSync, readFileSync, readdirSync, renameSync, rmSync, writeFileSync } from 'node:fs'
import { homedir, platform } from 'node:os'
import { basename, dirname, join } from 'node:path'

export const TURN_ENV = 'GOBLIN_HEAVY_TURN'
export const FIRST_ENV = 'GOBLIN_HEAVY_TURN_FIRST'
/** Exit code of a job that did not get its turn in time: not run (EX_TEMPFAIL: try again later). */
export const REFUSED_EXIT = 75

/** Where named turns live: GOBLIN_HEAVY_TURN_DIR, else $XDG_STATE_HOME/goblinworks/turns, else ~/.local/state/goblinworks/turns. */
export const turnDir = (env = process.env) => env.GOBLIN_HEAVY_TURN_DIR || join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'goblinworks', 'turns')
/** The file of turn `name` ("heavy" unless said; GOBLIN_HEAVY_TURN_FILE overrides that one). */
export function turnFile(name = 'heavy', env = process.env) {
  if (typeof name !== 'string' || !/^[a-z0-9][a-z0-9-]{0,40}$/.test(name)) throw new Error(`a turn's name is lower-case letters, digits and dashes: ${JSON.stringify(name)}`)
  return name === 'heavy' && env.GOBLIN_HEAVY_TURN_FILE ? env.GOBLIN_HEAVY_TURN_FILE : join(turnDir(env), `${name}.json`)
}

const LINUX = platform() === 'linux', MAC = platform() === 'darwin'
// in UTC and the C locale: ps and sysctl print local time, and two processes may live in different time zones
const quietRun = (cmd, args) => { try { return execFileSync(cmd, args, { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 2000, env: { ...process.env, TZ: 'UTC', LC_ALL: 'C' } }).trim() || null } catch { return null } }
/** When a process started (Linux: /proc/<pid>/stat field 22; macOS: ps), or null where it cannot be read. */
export function processStart(pid) {
  if (LINUX) { try { const stat = readFileSync(`/proc/${pid}/stat`, 'utf8'); return stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19] ?? null } catch { return null } }
  if (MAC) return quietRun('ps', ['-o', 'lstart=', '-p', String(pid)])
  return null
}
const zombie = pid => { if (!LINUX) return false; try { const s = readFileSync(`/proc/${pid}/stat`, 'utf8'); return s[s.lastIndexOf(')') + 2] === 'Z' } catch { return false } }
const pidAlive = pid => { if (!Number.isInteger(pid) || pid <= 0) return false; try { process.kill(pid, 0) } catch (e) { if (e.code !== 'EPERM') return false } return !zombie(pid) }
const alive = (pid, start) => { if (!pidAlive(pid)) return false; const now = start ? processStart(pid) : null; return !now || now === start }
/** A process group with anyone left in it. */
export const groupAlive = pgid => { if (!Number.isInteger(pgid) || pgid <= 1) return false; try { process.kill(-pgid, 0); return true } catch (e) { return e.code === 'EPERM' } }
/** The holder still runs: its own process, the job it started, or anything in that job's process group. */
const running = h => alive(h.pid, h.start) || (!!h.child && alive(h.child, h.childStart)) || (!!h.pgid && groupAlive(h.pgid))
let bootCache
const thisBoot = () => bootCache !== undefined ? bootCache : (bootCache = LINUX ? (() => { try { return readFileSync('/proc/sys/kernel/random/boot_id', 'utf8').trim() } catch { return null } })() : MAC ? (/sec = (\d+)/.exec(quietRun('sysctl', ['-n', 'kern.boottime']) ?? '')?.[1] ?? null) : null)
const leftBehind = (h, boot) => !h || !running(h) || (!!boot && !!h.boot && h.boot !== boot)

/** A turn file as it is: { h (null when unreadable), text, ino }, or null when there is none. Read through one handle. */
function readTurn(file) {
  let fd
  try { fd = openSync(file, 'r') } catch (e) { if (e.code === 'ENOENT') return null; throw new Error(`the turn file ${file} cannot be read (${e.code})`) }
  try {
    const st = fstatSync(fd)
    if (!st.isFile()) throw new Error(`the turn file ${file} is not a file; a person removes it`)
    const text = readFileSync(fd, 'utf8')
    let h = null; try { h = JSON.parse(text) } catch { /* corrupt: left behind */ }
    return { h: h && typeof h === 'object' && !Array.isArray(h) ? h : null, text, ino: st.ino }
  } finally { closeSync(fd) }
}
const tag = () => `${process.pid}.${Math.random().toString(36).slice(2)}`
// beside the file, under a name no turn, claim or marker starts with
const writeTmp = (file, value) => { const tmp = join(dirname(file), `.${basename(file)}~${tag()}.new`); writeFileSync(tmp, JSON.stringify(value)); return tmp }
/** Creates `file` only if there is none (a link never replaces). */
function create(file, value) {
  const tmp = writeTmp(file, value)
  try { linkSync(tmp, file); return true } catch (e) { if (e.code !== 'EEXIST') throw e; return false } finally { rmSync(tmp, { force: true }) }
}

/**
 * Acts on `seen`, a turn file found left behind — replacing it with `me`, or (me null) removing it — only if this call
 * wins the claim on that one file and it is still `seen` then. True when it acted.
 */
function replaceLeft(file, seen, me, boot) {
  // named for that one file: its inode and its content (an inode number is soon used again)
  const prefix = `${basename(file)}.takeover.${seen.ino}-${createHash('sha256').update(seen.text).digest('hex').slice(0, 16)}.`
  const markers = () => readdirSync(dirname(file)).filter(f => f.startsWith(prefix) && /^\d+$/.test(f.slice(prefix.length)))
  for (let n = 0; ; n++) {
    const marker = join(dirname(file), `${prefix}${n}`)
    if (!create(marker, { pid: process.pid, start: processStart(process.pid), boot, at: Date.now() })) {
      const m = readTurn(marker)
      if (m && !leftBehind(m.h, boot)) return false                          // someone else is taking it over
      continue                                                               // its maker died: the next number
    }
    let settled = false                                                      // acted, or found the file changed: the claim is over for all
    try {
      const now = readTurn(file)
      if (!now || now.ino !== seen.ino || now.text !== seen.text) { settled = true; return false }   // changed meanwhile: not ours
      if (me) renameSync(writeTmp(file, me), file); else rmSync(file)
      settled = true                                                         // only once it is done: an error leaves the others' claims
      return true
    } finally {
      if (settled) for (const f of markers()) rmSync(join(dirname(file), f), { force: true })
      else rmSync(marker, { force: true })                                   // an error before deciding: only our own
    }
  }
}const mins = ms => (ms < 60_000 ? `${Math.round(ms / 1000)} seconds` : `${Math.round(ms / 60_000)} minutes`)

/**
 * Waits for the turn and takes it. Returns how to give it back — or null when the wait ran out (said; the job must not
 * run). Throws (one-line message) when the turn's files cannot be used. Options: file, waitMs (90 minutes), everyMs
 * (5 s), env (process.env: read for TURN_ENV/FIRST_ENV; TURN_ENV is set in it for the job's own steps while the turn is
 * held), boot, say, first (else FIRST_ENV), why (the rule, in what is said), silentMs and graceMs (15 s) (see above),
 * kill (process.kill).
 */
export async function takeTurn(what, o = {}) {
  const env = o.env ?? process.env
  const file = o.file ?? turnFile('heavy', env), firstFile = `${file}.first`
  const inside = env[TURN_ENV], t0h = readTurn(file)?.h
  if (inside && t0h && t0h.pid === Number(inside) && running(t0h)) return Object.assign(() => {}, { passThrough: true })   // the holder's own steps
  const say = o.say ?? (l => console.error(l))
  const waitMs = o.waitMs ?? 90 * 60_000, everyMs = o.everyMs ?? 5_000
  const boot = o.boot === undefined ? thisBoot() : o.boot
  const first = o.first ?? !!env[FIRST_ENV]
  const me = { pid: process.pid, what, at: Date.now(), boot, start: processStart(process.pid) }
  const dropClaim = () => { if (first && readTurn(firstFile)?.h?.pid === process.pid) rmSync(firstFile, { force: true }) }
  const why = o.why ?? 'one heavy job at a time on this machine'
  const graceMs = o.graceMs ?? 15_000, kill = o.kill ?? ((pid, sig) => process.kill(pid, sig))
  let stopping = null // the silent holder this waiter is stopping: { key, at, killed }
  const stopSilent = () => {
    const h = readTurn(file)?.h
    if (!h || h.pid === process.pid || leftBehind(h, boot)) return
    const quiet = Date.now() - (Number.isFinite(h.beatAt) ? h.beatAt : Number(h.at))
    if (!(quiet > o.silentMs)) return
    const key = `${h.pid}:${h.start}`
    const send = (sig) => { if (alive(h.pid, h.start)) try { kill(h.pid, sig) } catch { /* gone meanwhile */ } }
    if (stopping?.key !== key) { stopping = { key, at: Date.now(), killed: false }; say(`${what}: "${h.what ?? 'another job'}" (pid ${h.pid}) holds the turn but has been silent ${mins(quiet)}: stopping it (SIGTERM)`); send('SIGTERM') }
    else if (!stopping.killed && Date.now() - stopping.at >= graceMs) { stopping.killed = true; say(`${what}: pid ${h.pid} is still there ${mins(graceMs)} after SIGTERM: SIGKILL`); send('SIGKILL') }
  }
  mkdirSync(dirname(file), { recursive: true })
  const t0 = Date.now(); let told = false
  for (;;) {
    let busy = false                                                         // someone is mid-takeover: wait a moment
    if (first && !create(firstFile, me)) {
      const c = readTurn(firstFile)
      if (c && c.h?.pid !== process.pid && leftBehind(c.h, boot)) { if (!replaceLeft(firstFile, c, me, boot)) busy = true; else continue }
      else if (!c) continue
    }
    const claim = first ? null : readTurn(firstFile)
    const yielding = !!claim && !leftBehind(claim.h, boot)
    if (claim && !yielding) { if (replaceLeft(firstFile, claim, null, boot)) continue; busy = true }
    if (!yielding && !busy) {
      const mine = { ...me, at: Date.now() }
      if (create(file, mine)) break
      const t = readTurn(file)
      if (!t) continue                                                       // given back just now: create again
      if (leftBehind(t.h, boot) && replaceLeft(file, t, mine, boot)) break
      if (o.silentMs) stopSilent()
    }
    const ahead = yielding ? claim.h?.what : readTurn(file)?.h?.what ?? 'another job'
    if (Date.now() - t0 >= waitMs) {
      dropClaim()
      say(`${what}: not run — waited ${mins(waitMs)} for "${ahead ?? 'another job'}" (${why}). Try again when it has finished.`)
      return null
    }
    if (!told) { say(`${what}: waiting its turn — "${ahead ?? 'another job'}" ${yielding ? 'goes first' : 'is running'} (${why})`); told = true }
    await new Promise(r => setTimeout(r, Math.max(1, Math.min(everyMs, t0 + waitMs - Date.now()))))   // never past the deadline
  }
  dropClaim()
  env[TURN_ENV] = String(process.pid)
  let given = false
  const give = () => {
    if (given) return
    given = true
    process.removeListener('exit', give)
    if (readTurn(file)?.h?.pid === process.pid) rmSync(file, { force: true })   // only ours: no one else touches it while we run
    if (env[TURN_ENV] === String(process.pid)) delete env[TURN_ENV]
  }
  process.once('exit', give)
  return give
}

/** The holder says it is still working (see `silentMs`): true when the turn is ours and the beat was written. */
export function beat(file) {
  const t = readTurn(file)
  if (t?.h?.pid !== process.pid) return false
  renameSync(writeTmp(file, { ...t.h, beatAt: Date.now() }), file)
  return true
}

/** Records the job the holder started, and its process group, so the turn stays held while any of it runs. */
export function setChild(file, { child, pgid = null }) {
  const t = readTurn(file)
  if (t?.h?.pid !== process.pid) return
  renameSync(writeTmp(file, { ...t.h, child, childStart: processStart(child), pgid }), file)
}
