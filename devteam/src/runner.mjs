// The runner on one machine (job 2i, with 2h's adoption; S1e): every pass it finishes what a failed report left, tidies
// each project's stops, ends hung sessions, takes up orphans, clears disk when short, and — when no session of its own is
// running, usage is not paused and there is room — claims the oldest filed request of its projects, else files and
// claims the next row of a project's ready list (readyList.mjs), and starts a build session for it (launch.mjs); when
// the session ends, afterSession.mjs.
//
// One session at a time per machine unless `maxSessions` says more. Kept across restarts, in <stateDir>/runner-state.json:
// - the usage pause (a restart never forgets it, or every session started at once dies on the limit again);
// - the sessions it started — pid, the process's start time, when, its log — so a restarted runner adopts exactly those
//   (review 1, 2026-12-10: a scan of the processes in a worktree adopted a session's tool command instead of the
//   session, and a second session started beside it);
// - DECISIONS 88: the machine's usage readings (one at each session's start and end) and each session's span, while a
//   running session still needs them (jobUsage.mjs);
// - the ends it could not yet tell the hub (review 1: a failed report left a request working with nobody watching) —
//   tried again every pass.
// Everything outside — the hub, git, the disk, processes — comes in `hub` and `sys`; bin/runner.mjs gives the real ones.
//
// Ready-list rows (S1e): the runner names a row to the hub, which reads the row from main itself, files its words with
// its keys (a set of words once, one open request per row) and answers; the runner then claims it like any request (the
// claim's compare-and-set), so two runners on two machines never take the same row. A row naming an open question is
// filed by the hub already stopped for the owner; once main has the question closed, any runner names the row again and
// the hub sends it back. The session marks the row in its own pull request. Before a ready-row session starts, the
// runner reads the row on main again: one that now names an open question, or is no longer ready, is not built.
import { randomBytes } from 'node:crypto'
import { join } from 'node:path'
import { readState, writeState } from '../../harness/src/state.mjs'
import { branchOf, pickedUpOn, pullFixed, fixPlan, shortWords } from './requests.mjs'
import { buildPrompt, sessionEnv } from './session.mjs'
import { sessionMayStart, diskPlan, sessionsOnRestart, workingOrphans, sessionOverdue, DISK_MIN_BYTES, ADOPT_MAX_MIN, kindOf, modelFor, fallbackModelFor } from './runnerRules.mjs'
import { afterSession, outcomeWords } from './afterSession.mjs'
import { insideRunner, jobEnvOf } from './launch.mjs'
import { waitsToLook } from './requests.mjs'
import { parseSubscriptions, readingOf, jobUsage, pruneUsage, usageWords, usageFailure, ACCOUNT_LABEL } from './jobUsage.mjs'

const WAIT_LOOK_MS = 5 * 60_000 // request 41: a wait still open is looked up on GitHub again this long after
const FINISH_TRIES = 1440 // a day of passes; then it is said and left to the orphan check
const STOP_AGAIN_MS = 5 * 60_000 // a hung session still running this long after its stop is stopped again (A3)
const STARTS_WINDOW_MS = 15 * 60_000, STARTS_SAID = 3 // a runner started this often in the window is starting over and over (A3)
const HANDED_BACK = 'the runner was stopped twice, so its sessions are handed back'
/** A hub answer that told it: 200, or 409 (it had moved on — the answer wanted), or 404 (it is gone). Else a throw: kept and tried again. */
const told = (r) => { if (r?.status !== 200 && r?.status !== 409 && r?.status !== 404) throw new Error(`the hub answered ${r?.status}${r?.error ? ` (${r.error})` : ''}`); return r }

/**
 * `o`: { machine, projects: [{ name, dir }], stateDir, hubUrl, reportCommand, maxSessions = 1, env = process.env,
 *        hub, sys, now = () => new Date(), log, beat(what) — a long step begins: the loop is alive (bin/runner.mjs: its stall timer and watchdog),
 *        holdNew() — why nothing new may start now (A9: the runner's own code waits to be installed), or null }
 * hub (as this machine's runner): queue(p), list(p), claim(p, n) → { status, request?, sessionToken? },
 *   report(p, id, body) → { status }, hold(p, n, reason) → { status } (review 2 of #18: POST …/ship/<n>/hold), tidy(p, { usagePaused, merged? }) → { done } (request 41: merged — what the waits were on, merged or closed), fileRow(p, row id) → { status, request?, did? }, rowCheck(p, n) → { status, go, did?, file? } (api.mjs)
 * env.GOBLIN_SUBSCRIPTIONS (DECISIONS 88): "<accounts>x<monthly dollars>"; a bad one throws here (bin/runner.mjs says it).
 * sys: usageListing() → Claude Swap's `list --json`, parsed (jobUsage.mjs readListing; absent: no Claude Swap here, no usage noted), freeBytes(root), folders(root) → [{ name, project, dir, running, settled, bytes, at }], removeFolder(project, f),
 *   trees(root) → [{ project, n }], runnerSettings(dir), identity(dir, settings) → { name, email } | { problem },
 *   worktreeFor(o), startSession(o) → child, procStart(pid) → its start (text) or null when gone, logAt(file) → ms,
 *   stop(pid, start) — the session and every process under it, each only while it is still the same process, readyList(dir) → { file, commit, rows } | { problem },
 *   pullState(project, n) → OPEN | MERGED | CLOSED | null, pullsOfRequest(project, id) → [{ number, state }] (request 41: what a wait is on; absent: not looked up),
 *   pullHead(project, n) → pull request n { number, state, headRefName, isCrossRepository } | null (DECISIONS 85: a fix's), sessionDeps(project, job, log) → afterSession's
 *   deps less hub, pause and now
 */
export function createRunner(o) {
  const { machine, projects, stateDir, hub, sys, log = () => {} } = o
  const now = o.now ?? (() => new Date())
  const max = o.maxSessions ?? 1
  const subscriptions = parseSubscriptions((o.env ?? process.env).GOBLIN_SUBSCRIPTIONS)
  const beat = (what) => { try { o.beat?.(what) } catch { /* only a sign of life */ } }
  const memFile = join(stateDir, 'runner-state.json')
  const root = join(stateDir, 'worktrees')
  const live = new Map() // request id → { project, n, pid, start, at, log, job, stopping? }
  const taken = new Set() // ready-row keys the hub already has (409): not asked again while this runner lives
  const said = new Set()  // problems said once
  let lastDiskWords = 0
  // A3, a gentle stop: stopped once, the runner drains — nothing more is claimed, the pass under way finishes (a claim it
  // holds is started, never left), and it exits with its sessions running, recorded for the next runner to adopt;
  // stopped twice, it hands back — its sessions stopped and their requests told, then it exits.
  let draining = false, wake = null, handingBack = false, inFlight = null
  const handed = new Set() // sessions handed back: their own end, later, is not told again
  const gone = new Map() // request id → the record of a session found gone at the start (A4: its log and end marker)

  // A2: a state file that cannot be read is unknown, never empty (read as empty, the pause and the sessions it records
  // were forgotten, and a second session started beside a live one). Nothing new starts and nothing is adopted or handed
  // back until a person fixes or removes it; it is never written over. It is read again every pass (review: fixing it
  // needed a restart), and once whole or gone the runner adopts what it records and goes on.
  let stateUnknown = null
  const memOf = (r) => {
    const v = r.state === 'ok' && r.value && typeof r.value === 'object' ? r.value : {}
    const obj = (x) => (x && typeof x === 'object' && !Array.isArray(x) ? x : {})
    const starts = Array.isArray(v.starts) ? v.starts.filter(Number.isFinite) : []
    const u = obj(v.usage)
    // review 1 of #23: a reading the version before kept (keyed by the account's email) is dropped, never carried on
    const keptReading = (x) => x && Number.isFinite(x.at) && (x.failed === true || (ACCOUNT_LABEL.test(x.key) && x.label === x.key))
    const usage = { readings: Array.isArray(u.readings) ? u.readings.filter(keptReading) : [], spans: Object.fromEntries(Object.entries(obj(u.spans)).filter(([, x]) => x && Number.isFinite(x.from))) }
    return { pausedUntil: Number.isFinite(v.pausedUntil) ? v.pausedUntil : 0, sessions: obj(v.sessions), finishing: obj(v.finishing), starts, startsSaid: Number.isFinite(v.startsSaid) ? v.startsSaid : 0, usage }
  }
  const mem = (() => { const r = readState(memFile); if (r.state === 'broken') stateUnknown = r.why; return memOf(r) })()
  const save = () => { if (stateUnknown) return; try { writeState(memFile, mem) } catch (e) { log(`could not keep the runner's state: ${e.message}`) } }
  const sayUnknown = () => {
    const words = `${stateUnknown} — nothing new starts until then (the sessions it records and the usage pause are not known)`
    sayOnce('state', words)
    // told to the owner too: a runner that starts nothing, said only in a log nobody reads, is not heard
    if (projects[0]) tellOwner('state:owner', projects[0].name, `The runner on ${machine} starts nothing: its state file cannot be read.`, words, { logged: true })
  }
  // adoption at start (bin/runner.mjs calls adopt() first): one that could not finish — the hub or /proc not read — is
  // tried again by every pass, and nothing new starts before it finishes (A2)
  let adoption = 'not run'
  const pause = (until) => { mem.pausedUntil = Math.max(mem.pausedUntil, until.getTime()); save() }
  const sayOnce = (k, m) => { if (!said.has(k)) { said.add(k); log(m) } }
  /**
   * What a person must fix on this machine: said once in the log, and told to the owner through the hub (its notice) —
   * once it is taken; until then tried again each time it comes up (a hub that was down is not the end of it).
   */
  const ownerTold = new Set(), ownerTelling = new Set()
  const tellOwner = (k, project, speak, text, { logged = false } = {}) => {
    if (!said.has(k)) { said.add(k); if (!logged) log(text) }
    if (ownerTold.has(k) || ownerTelling.has(k) || !hub.notice) return
    ownerTelling.add(k)
    Promise.resolve().then(() => hub.notice(project, { speak, text })).then((r) => {
      if (r?.status === 200) ownerTold.add(k)
      else sayOnce(`notice:${k}`, `the owner was not told (the hub answered ${r?.status}${r?.error ? `: ${r.error}` : ''}); tried again`)
    }, (e) => sayOnce(`notice:${k}`, `the owner was not told (${e.message}); tried again`)).finally(() => ownerTelling.delete(k))
  }

  /**
   * A4: the session noted on its request at its end — the model that ran, its tokens and exit code, from its streamed log.
   * A hub that did not take it throws (settle says so and goes on: a note is never a reason to hold up the end); one that
   * refuses (401 or 403, thrown by the real call; 404, 409: the request is no longer this runner's) is said and passed
   * over. Returns the words for the runner's log.
   */
  async function noteEnd(f) {
    let s = null
    if (f.log) { try { s = sys.readStream(f.log) } catch (e) { log(`request ${f.job.n} in ${f.project}: its log was not read for its tokens (${e.message})`) } }
    const note = { key: f.key, endedAt: now().toISOString(), exitCode: Number.isSafeInteger(f.code) ? f.code : null }
    if (s?.model) note.model = s.model
    if (s?.tokens) note.tokens = s.tokens
    if (s?.result) { if (s.result.costUsd !== null) note.costUsd = s.result.costUsd; note.turns = s.result.turns }
    if (f.usage) note.usage = f.usage // DECISIONS 88: what the subscription paid; costUsd stays, as the API-equivalent
    let r
    try { r = await hub.noteSession(f.project, f.job.id, note) } catch (e) { if (e.status === 401 || e.status === 403) r = { status: e.status, error: e.message }; else throw e }
    if (r?.status === 401 || r?.status === 403 || r?.status === 404 || r?.status === 409) log(`request ${f.job.n} in ${f.project}: its session was not noted on it (the hub answered ${r.status}${r.error ? `: ${r.error}` : ''})`)
    else told(r)
    return [note.exitCode === null ? 'exit code not known' : `exit code ${note.exitCode}`, s?.model, s?.tokens ? `${s.tokens.input} in / ${s.tokens.output} out tokens` : null,
      usageWords(f.usage), Number.isFinite(note.costUsd) ? `API-equivalent $${note.costUsd.toFixed(2)}` : null].filter(Boolean).join(', ')
  }

  /** Tells the hub how a session ended; kept and tried again every pass until it is told. */
  const settling = new Set() // A7 review: an end being settled is not settled again by a pass meanwhile
  async function settle(id) {
    const f = mem.finishing[id]
    if (!f || settling.has(id)) return
    settling.add(id)
    try { await settleOnce(id, f) } finally { settling.delete(id) }
  }
  async function settleOnce(id, f) {
    try {
      if (f.key && !f.noted) { // review: never holds up the end — a note the hub did not take is said and tried again with it
        try { f.said = await noteEnd(f); f.noted = true; save() } catch (e) { log(`request ${f.job.n} in ${f.project}: its session was not noted on it (${e.message})`) }
      }
      if (!f.job.base) { const got = sys.runnerSettings(projects.find((p) => p.name === f.project)?.dir); if (got?.settings?.base) f.job = { ...f.job, base: got.settings.base } } // A2: never guessed
      const r = await afterSession(f.job, f.code, {
        ...sys.sessionDeps(f.project, f.job, f.log),
        hub: { report: async (rid, body) => told(await hub.report(f.project, rid, body)), hold: async (n, reason) => hub.hold(f.project, n, reason) },
        pause: async (until) => pause(until),
        now,
      }, f.words ? { said: f.words } : { stopped: f.stopped ?? null })
      delete mem.finishing[id]; save()
      log(`request ${f.job.n} in ${f.project}: session ended${f.said ? ` (${f.said})` : ''} — ${outcomeWords(r)}`)
      // A7: it said where it got to — if that was done, with no pull request, it is closed now (not after the sweep's two hours)
      if (r.did === 'left') closeSoon.set(f.job.id, { project: f.project, job: f.job }) // at the next pass: a pull request just opened may not be searchable yet
    } catch (e) {
      f.tries = (f.tries ?? 0) + 1
      if (f.tries >= FINISH_TRIES) { delete mem.finishing[id]; log(`request ${f.job.n} in ${f.project}: the hub was not told how its session ended (${e.message}); given up — the orphan check takes it up`) }
      else log(`request ${f.job.n} in ${f.project}: after its session, ${e.message} — tried again next pass`)
      save()
    }
  }

  /**
   * A7: requests that finished with no pull request (jobs found already built, checks that found nothing) closed as
   * shipped by the hub (requests.mjs `closesWithoutPull`), else "ready" for ever. `only`: the job whose session just
   * ended; without, the sweep over the project's ready ones. Nothing is sent when the pull requests were not read.
   * Returns whether it was done; a failure is said once, never thrown.
   */
  async function closeFinished(project, only = null) {
    if (!hub.closeFinished || !sys.pullsNaming) return true // a hub or machine from before A7
    const k = `finished:${project}:${only?.id ?? 'sweep'}`
    try {
      const pulled = await sys.pullsNaming(project, only)
      const r = await hub.closeFinished(project, { pulled, ...(only ? { only: only.id } : {}) })
      if (r?.status !== 200) throw new Error(`the hub answered ${r?.status}${r?.error ? ` (${r.error})` : ''}`)
      said.delete(k)
      if (Array.isArray(r.closed) && r.closed.length) log(`${project}: closed ${r.closed.length} request(s) that finished with no pull request: ${r.closed.join(', ')}`)
      return true
    } catch (e) {
      if (e.tooMany && !only) { sayOnce(k, `${project}: too many pull requests to read whole (${e.message}); ready requests that finished with no pull request are not swept — each is still closed at its session's end`); return 'skip' }
      sayOnce(k, `${project}: ${only ? `request ${only.n}, if it finished with no pull request, is not closed yet` : 'the ready requests that finished with no pull request are not swept yet'} (${e.message})${only ? ' — the sweep at the next start looks again' : ' — tried again in an hour'}`)
      return false
    }
  }
  /**
   * Request 41 (2026-12-15): which of the project's waits ended — each stopped request waiting on a pull request, or on a
   * request whose pull request is found by its id, looked up on GitHub: { requests, pulls } merged, { closedRequests,
   * closedPulls } closed without merging (a request withdrawn the hub reads itself). Each wait is looked up at most every
   * WAIT_LOOK_MS while it stays open; one not read is said once and asked again next pass, never released on a guess.
   */
  async function waitsEnded(project, list, t) {
    const out = { requests: [], pulls: [], closedRequests: [], closedPulls: [] }
    if (!sys.pullState || !sys.pullsOfRequest) return out
    const now = new Set()
    for (const w of waitsToLook(list)) {
      const k = `wait:${project}:${w.pull ? `#${w.pull}` : `request ${w.request}`}`
      now.add(k)
      if (t < (lookedAt.get(k) ?? 0) + WAIT_LOOK_MS) continue
      try {
        if (w.pull) {
          const st = await sys.pullState(project, w.pull)
          if (st === 'MERGED') out.pulls.push(w.pull); else if (st === 'CLOSED') out.closedPulls.push(w.pull)
        } else if ((await sys.pullsOfRequest(project, w.id)).some((p) => p.state === 'MERGED')) out.requests.push(w.request)
        lookedAt.set(k, t); said.delete(k)
      } catch (e) { sayOnce(k, `${project}: request ${w.n} waits on ${w.pull ? `pull request #${w.pull}` : `request ${w.request}`}, which GitHub did not show (${e.message}); asked again next pass`) }
    }
    for (const k of lookedAt.keys()) if (k.startsWith(`wait:${project}:`) && !now.has(k)) lookedAt.delete(k)
    return out
  }
  const lookedAt = new Map() // request 41: a wait's key → when it was last read open
  const swept = new Set() // A7: the projects swept since this runner started
  const sweepAt = new Map() // A7 re-review: a project whose sweep failed → when it is tried again (an hour on, not each pass)
  const closeSoon = new Map() // request id → { project, job }: a session's end that said done, looked at next pass

  /**
   * A7 review: whether a process works in request `n`'s worktree of `project` and started under eight hours ago (no
   * session runs longer) — `busy`: sys.busy(root), read once by the caller. With no record of a session (a state file
   * removed or lost), such a request is neither handed back nor taken up as an orphan: it may be its session still
   * running, and a second one would start beside it. Said once.
   */
  const workedIn = (busy, project, n, how) => {
    const b = busy.find((x) => x.project === project && x.n === n && !(x.ageMin > ADOPT_MAX_MIN))
    if (b) sayOnce(`busy:${project}:${n}`, `request ${n} in ${project}: no session of it is recorded, but a process works in its worktree (pid ${b.pid}) — ${how} until it has ended (or is eight hours old)`)
    return !!b
  }
  const busyNow = () => { try { return sys.busy ? sys.busy(root) : [] } catch (e) { sayOnce(`busy:${e.message}`, `which processes work in the worktrees is not known (${e.message}); no request whose session is not recorded is handed back until it is`); return null } }

  async function finish(project, job, code, logFile, extra = {}) {
    if (handed.has(job.id) && !extra.handBack) return // told already, when it was handed back
    const s = live.get(job.id)
    clearInterval(s?.timer)
    live.delete(job.id); delete mem.sessions[job.id]
    mem.finishing[job.id] = { project, job, code, log: logFile, key: s?.marker?.nonce ?? null, stopped: extra.stopped ?? s?.stopping ?? null, words: extra.words ?? null }
    save()
    const usage = await usageAtEnd(job) // DECISIONS 88
    if (usage && mem.finishing[job.id]) { mem.finishing[job.id].usage = usage; save() }
    await settle(job.id)
  }

  /**
   * DECISIONS 88: the active account's usage now, kept among the machine's readings; returns its time (ms). Never
   * throws: a read that failed is kept as failed (a job it starts or ends says so).
   */
  async function readUsage() {
    const at = now().getTime()
    let r
    try { r = readingOf(await sys.usageListing(), at) } catch (e) {
      r = { at, failed: true }
      // review 1 of #23: fixed words only — claude-swap's own text can carry the accounts' addresses
      const why = usageFailure(e)
      sayOnce(`usage:${why}`, `the Claude account's usage was not read (${why}); a job it starts or ends says its usage is not known`)
    }
    mem.usage.readings.push(r)
    return at
  }
  /** At a job's start: its span begins with a reading. Nothing without Claude Swap on this machine. */
  async function usageAtStart(job) {
    if (!sys.usageListing) return
    beat('usage')
    const at = await readUsage()
    mem.usage.spans[job.id] = { from: at }; save()
  }
  /** At a job's end: a reading, the job's usage from it, and what no running session needs any more dropped. */
  async function usageAtEnd(job) {
    const span = mem.usage.spans[job.id]
    if (!span || !sys.usageListing) return null
    let u = null
    try {
      span.to = await readUsage()
      u = jobUsage(job.id, { ...mem.usage, subscriptions })
    } catch (e) { log(`request ${job.n}: its usage was not worked out (${e.message})`) }
    // an open span with no session recorded (one handed back or lost) runs beside nothing any more
    for (const k of Object.keys(mem.usage.spans)) if (k !== job.id && !Number.isFinite(mem.usage.spans[k].to) && !mem.sessions[k]) delete mem.usage.spans[k]
    // its span stays while a session that ran beside it still runs: that one's share depends on it
    if (!Object.entries(mem.usage.spans).some(([k, x]) => k !== job.id && !Number.isFinite(x.to) && x.from < span.to)) delete mem.usage.spans[job.id]
    pruneUsage(mem.usage, now().getTime()); save()
    return u
  }

  /** A4: a gone session's exit code from its end marker — null when it left none, or it cannot be read (said). */
  function markerCode(job, rec) {
    if (!rec?.marker) return null
    try { return sys.endMarker(rec.marker)?.code ?? null } catch (e) { log(`request ${job.n}: ${e.message}; its exit code is not known`); return null }
  }

  /** Watches a session this runner did not start (adopted): gone when its pid is no longer the process recorded — read, never guessed (A2). */
  function watch(project, job, rec) {
    const t = setInterval(() => {
      let start
      try { start = sys.procStart(rec.pid) } catch (e) { sayOnce(`watch:${job.id}`, `request ${job.n} in ${project}: whether its session still runs is not known (${e.message}); looked at again`); return }
      if (start !== rec.start) { clearInterval(t); finish(project, job, markerCode(job, rec), rec.log) } // A4: its real exit code, when its marker says
    }, o.watchEveryMs ?? 30_000)
    t.unref?.()
    live.set(job.id, { ...rec, project, n: job.n, job, timer: t })
  }

  /**
   * Starts one session of `job` in its worktree (`ctx`: { cwd, prompt, env, settings, kind, who }) on `m.model` (null:
   * Claude Code's default), logging to `m.log`; `m.fallbackFrom`: the model whose session failed before any output (A5).
   * A session that ends so is started once more on the project's fallback model; any other end goes to finish().
   */
  async function runSession(project, job, ctx, m) {
    const marker = { file: `${m.log}.end`, nonce: randomBytes(8).toString('hex') } // A4: its end, written even when no runner listens
    const child = sys.startSession({ cwd: ctx.cwd, prompt: ctx.prompt, settings: { ...ctx.settings, model: m.model }, env: ctx.env, log: m.log, marker, runnerRoot: o.runnerRoot ?? null })
    ctx.spawned?.() // a child exists: from here the request is never handed back for a failure after it (review fixes)
    let ended = false
    const end = async (code) => {
      if (ended) return
      ended = true
      try {
        const s = live.get(job.id)
        let st = null
        try { st = sys.readStream(m.log) } catch (e) { log(`request ${job.n} in ${project}: its log was not read (${e.message})`) }
        // A5: failed before any output — not read counts as output, so nothing is started again on a guess
        const fb = fallbackModelFor({ code, output: st ? st.output : true, words: st?.words ?? '', model: m.model ?? st?.model ?? null, fallback: ctx.settings.fallbackModel, fellBack: m.fellBack === true, stopped: !!s?.stopping || handed.has(job.id) || handingBack })
        if (fb) {
          // A7 review: the record kept while its end is noted — it still counts (nothing else claimed), and a stop meanwhile hands it back
          try { await noteEnd({ project, job, code, log: m.log, key: marker.nonce }) } catch (e) { log(`request ${job.n} in ${project}: its failed session was not noted (${e.message})`) }
          // review: the note took a while — a runner stopped meanwhile, or full, starts nothing more; the end goes to finish()
          if (draining || handingBack || handed.has(job.id) || live.size - (live.has(job.id) ? 1 : 0) >= max) {
            log(`request ${job.n} in ${project}: its session failed before any output; not started again on ${fb} (${draining || handingBack ? 'the runner is stopping' : 'no room for another session'})`)
            finish(project, job, code, m.log)
            return
          }
          live.delete(job.id); delete mem.sessions[job.id]; save()
          log(`request ${job.n} in ${project}: its session on ${m.model ?? st?.model ?? 'Claude Code\'s default model'} failed before any output (exit code ${code}${st?.words ? `: ${st.words.slice(0, 160)}` : ''}) — started again on ${fb} (runner.json fallbackModel)`)
          const at = now()
          await runSession(project, job, ctx, { model: fb, from: 'runner.json fallbackModel', fellBack: true, fallbackFrom: m.model ?? st?.model ?? null, log: m.log.replace(/\.log$/, `-fallback-${at.toISOString().replace(/[:.]/g, '-')}.log`), at })
          return
        }
      } catch (e) { log(`request ${job.n} in ${project}: after its session, ${e.message}`) }
      finish(project, job, code, m.log)
    }
    child.on('error', (e) => { log(`request ${job.n} in ${project}: claude did not start: ${e.message}`); if (!child.pid) end(1) })
    child.on('close', (code) => end(code ?? 1))
    if (child.pid) {
      // tracked first (review: a failed read here had handed back a request whose session kept building)
      const rec = { project, n: job.n, pid: child.pid, start: null, at: m.at.getTime(), log: m.log, job, marker }
      live.set(job.id, rec)
      mem.sessions[job.id] = rec; save()
      try { rec.start = sys.procStart(child.pid) } catch (e) { log(`request ${job.n} in ${project}: its session's start could not be read (${e.message}); read again next pass`) }
      if (rec.start) save()
    }
    log(`request ${job.n} in ${project}: build session started in ${ctx.cwd} as ${ctx.who.name} <${ctx.who.email}> on ${m.model ? `${m.model} (${m.from})` : 'Claude Code\'s default model'}; log ${m.log}`)
    // A4: noted on the request at once (the model asked for; null: Claude Code's own, named from its stream at the end).
    // A note not taken is said, never a reason to stop the session; the end's note is kept until the hub takes it.
    const note = { key: marker.nonce, model: m.model, modelFrom: m.from, kind: ctx.kind, startedAt: m.at.toISOString(), ...(m.fallbackFrom ? { fallbackFrom: m.fallbackFrom } : {}) }
    try { const n = await hub.noteSession(project, job.id, note); if (n?.status !== 200) log(`request ${job.n} in ${project}: its session was not noted at its start (the hub answered ${n?.status})`) } catch (e) { log(`request ${job.n} in ${project}: its session was not noted at its start (${e.message})`) }
  }

  /** Starts request `r`'s session. Anything failing after the claim hands the request back — never left working. */
  async function launch(project, r, sessionToken) {
    const p = projects.find((x) => x.name === project)
    const block = async (words, stop) => told(await hub.report(project, r.id, { state: 'blocked', words, stop, onlyFrom: ['working'] }))
    const notNow = () => block(`The runner was stopped twice before its build session started: ${HANDED_BACK}.`, { for: 'runner', why: 'ended' })
    let spawned = false
    try {
      if (handingBack) { await notNow(); return false }
      beat('start')
      const got = sys.runnerSettings(p.dir)
      if (got.problem) { await block(got.unread ? `The runner could not read the project's settings (${got.problem}); it tries again in a few minutes.` : `The runner cannot build it: ${got.problem}`, got.unread ? { for: 'runner', why: 'later' } : { for: 'owner', why: 'other' }); return false }
      const who = sys.identity(p.dir, got.settings)
      if (who.problem) { await block(who.unread ? `The runner could not read who commits for the project (${who.problem}); it tries again in a few minutes.` : `The runner cannot build it: ${who.problem}`, who.unread ? { for: 'runner', why: 'later' } : { for: 'owner', why: 'other' }); return false }
      let ready = null
      if (typeof r.openKey === 'string' && r.openKey.startsWith('ready:')) { // a ready-list row: the hub checks it on its own main first
        const id = r.openKey.slice(6)
        let c
        try { c = await hub.rowCheck(project, r.n) } catch (e) { c = { status: 0, error: e.message } }
        if (c.status === 200 && c.go === false) { log(`${project}: request ${r.n} (row ${id}) is not built — the hub found it ${c.did === 'waiting' ? 'waiting on an open question' : c.did === 'replaced' ? 'edited on main, and filed the new words' : 'no longer a ready row'} on main`); return false }
        if (c.status === 409) { log(`${project}: request ${r.n} moved before its session started`); return false }
        if (c.status !== 200 || c.go !== true) { // main not read, or the hub not reached: tried again later, never counted against it
          await block(`The hub could not check row ${id} on main (${c.error ?? `answered ${c.status}`}); it is tried again in a few minutes.`, { for: 'runner', why: 'later' }); return false
        }
        ready = { row: id, file: c.file }
        if (c.request) r = { ...r, editedOnMain: c.request.editedOnMain ?? null } // the mark as the check left it: an edit it found is told, one it cleared is not (S1e final check 2)
      }
      const s = got.settings
      // A6: never a session in the runner's own checkout (that is how hand-patches to the runner happen)
      if (insideRunner(join(root, project), o.runnerRoot)) { await block(`The runner cannot build it: its worktrees (${join(root, project)}) would be in the runner's own checkout (${o.runnerRoot}). Set GOBLIN_RUNNER_STATE to a folder outside it.`, { for: 'owner', why: 'other' }); return false }
      // A6: the GitHub sign-in, checked at each start; none working is said once (log and owner), and the session starts without
      let gh = null
      beat('github')
      try { gh = await sys.githubToken() } catch (e) { gh = { problem: `The GitHub sign-in could not be checked (${e.message}).` } }
      // review: said once for its kind (none, refused, unreachable), not once for each wording; again after one worked
      if (gh?.problem) tellOwner(`github:${gh.kind ?? 'problem'}`, project, `The runner on ${machine} has no GitHub sign-in that works.`, gh.problem)
      else for (const k of [...said]) if (k.startsWith('github:')) { said.delete(k); ownerTold.delete(k) }
      const ghToken = gh?.token ?? null
      const today = now()
      const claimedAt = Date.parse(r.claim?.at ?? '') // A7 review: the claim's day, as adopt and the orphan check read it
      const job = { id: r.id, n: r.n, branch: branchOf(r.n, Number.isFinite(claimedAt) ? new Date(claimedAt) : today), base: s.base, words: r.words }
      // DECISIONS 85: a request that fixes an open pull request goes onto it — read from GitHub now; not read is tried
      // again later, never built into a new pull request on a guess. Closed, merged, a fork's: built as before, saying why
      let fix = null, fixFallback = null
      const named = pullFixed(r.words)
      if (named?.many) fixFallback = { pulls: named.many, why: 'they name more than one, so which to fix is not known' }
      else if (named) {
        beat('github')
        let pr
        try { pr = await sys.pullHead(project, named.pull) } catch (e) { await block(`The request fixes pull request #${named.pull}, which GitHub did not show (${shortWords(e.message)}); it is tried again in a few minutes.`, { for: 'runner', why: 'later' }); return false }
        const plan = fixPlan({ pull: named.pull, pr, base: s.base })
        if (plan.on) fix = plan.on; else fixFallback = { pulls: [named.pull], why: plan.fallback }
      }
      // review 1 of #18: one fix request at a time for a pull request — two at once push over each other's work
      // review 2: and one whose session has ended but whose end is not settled yet (mem.finishing; settling can keep failing)
      const other = fix && [...live.values(), ...Object.values(mem.finishing).map((f) => ({ project: f.project, n: f.job?.n, job: f.job }))]
        .find((x) => x.project === project && x.job?.id !== r.id && x.job?.fixes?.pull === fix.pull)
      if (other) { await block(`Request ${other.n} is fixing pull request #${fix.pull} now; this one waits until its session ends and is tried again in a few minutes.`, { for: 'runner', why: 'later' }); return false }
      const envFiles = s.envFiles ?? []
      let wt
      beat('worktree')
      const wtOf = (onto) => sys.worktreeFor({ repo: p.dir, n: r.n, branch: job.branch, base: job.base, root: join(root, project), envFiles, ...(onto ? { onto } : {}) })
      try {
        try { wt = wtOf(fix?.branch) } catch (e) {
          if (!fix || !e.gone) throw e
          fixFallback = { pulls: [fix.pull], why: shortWords(e.message) }; fix = null // its branch gone from origin: built as before
          wt = wtOf(null)
        }
      } catch (e) {
        await block(`The runner could not make its worktree: ${e.message}`, e.busy ? { for: 'runner', why: 'later' } : { for: 'runner', why: 'other' }); return false // A7 re-review: a busy folder is tried again
      }
      if (fix) job.fixes = { pull: fix.pull, branch: fix.branch, from: wt.head ?? null, dir: wt.dir } // kept with the session's record: its end reads the pull request's branch
      // said on the request: the fix names its pull request (the request links to it); a fallback says why — in words that
      // never name a pull request as its own (requests.mjs PULL_NAMED), so one that finds nothing to do still closes
      const fixNote = fix ? `Its fixes go onto pull request #${fix.pull} (its branch ${fix.branch}): no new pull request is opened.`
        : fixFallback ? `The request names ${fixFallback.pulls.map((n) => `#${n}`).join(' and ')} for its fixes, but ${fixFallback.why}: it is built as before, into a new pull request.` : null
      if (fixNote) {
        log(`request ${r.n} in ${project}: ${fixNote}`)
        try { const t = await hub.report(project, r.id, { state: 'working', words: fixNote, onlyFrom: ['working'] }); if (t?.status !== 200) log(`request ${r.n} in ${project}: the hub did not take that note (it answered ${t?.status})`) } catch (e) { log(`request ${r.n} in ${project}: the hub did not take that note (${e.message})`) }
      }
      // A6: exactly the env files the project lists (none by default); one missing is its user's to fix
      try { if (envFiles.length) sys.copyEnvFiles({ repo: p.dir, dir: wt.dir, files: envFiles }) } catch (e) {
        await block(`The runner cannot build it: ${e.message}.`, { for: 'owner', why: 'other' }); return false
      }
      const logFile = join(stateDir, 'logs', project, `request-${r.n}-${today.toISOString().replace(/[:.]/g, '-')}.log`)
      const kind = kindOf(r)
      const jobEnv = jobEnvOf(s, kind)
      const identity = { name: who.name, email: who.email }
      // A6: the project's setup command, with its limit, before the session; a failed one stops the job
      if (s.setup) {
        const setupEnv = sessionEnv(o.env ?? process.env, { ghToken, identity, jobEnv, repository: s.repository }) // never the session's hub token
        beat('setup')
        const done = await sys.runSetup({ cwd: wt.dir, command: s.setup.command, minutes: s.setup.minutes, env: setupEnv, log: logFile, runnerRoot: o.runnerRoot ?? null })
        if (!done.ok) {
          log(`request ${r.n} in ${project}: its setup command failed (${done.words}); no session — its output is in ${logFile}`)
          // its lines and the log's path stay on this machine (review); and the pass ends here: one setup a pass
          await block(done.stopped ? `The runner was stopped while the project's setup command ran; no session was started, and the request goes back to be built.` : `The project's setup command (${s.setup.command}) failed (${done.words}). Its output is in its log on ${machine}. No session was started; the runner tries once more.`, done.stopped ? { for: 'runner', why: 'later' } : { for: 'runner', why: 'ended' }); return 'setup' // a stop is never counted against it
        }
      }
      const prompt = buildPrompt(r, { report: o.reportCommand, bodyDir: join(stateDir, 'bodies', project), base: job.base, today: Number.isFinite(claimedAt) ? new Date(claimedAt) : today, ready, identity, check: s.check ?? null, fix, fixFallback })
      // review 2: a fix session's guard refuses a forced push (its hooks read GOBLIN_GUARD_NO_FORCE from this environment)
      const env = sessionEnv(o.env ?? process.env, { ghToken, requestId: r.id, hubUrl: `${o.hubUrl.replace(/\/+$/, '')}/projects/${project}`, hubToken: sessionToken, identity, jobEnv, repository: s.repository, noForce: !!job.fixes })
      const chosen = modelFor(s, kind, r) // DECISIONS 99: the request's own model, else A5: the kind's, else the project's default, else Claude Code's
      if (handingBack) { await notNow(); return false } // a claim that came back while the runner was handing back
      await usageAtStart(job) // DECISIONS 88: before the session, so its first use is counted
      beat('session')
      await runSession(project, job, { cwd: wt.dir, prompt, env, settings: s, kind, who, spawned: () => { spawned = true } }, { model: chosen.model, from: chosen.from, log: logFile, at: today })
      return true
    } catch (e) {
      if (spawned) { log(`request ${r.n} in ${project}: after its session started: ${e.message} (the session is kept)`); return true } // never handed back once a child exists
      if (mem.usage.spans[r.id] && !Number.isFinite(mem.usage.spans[r.id].to)) { delete mem.usage.spans[r.id]; save() } // DECISIONS 88: no session ran
      log(`request ${r.n} in ${project}: could not start its session: ${e.message}`)
      try { await block(`The runner could not start its build session (${e.message}). It tries once more.`, { for: 'runner', why: 'ended' }) } catch (e2) {
        log(`request ${r.n} in ${project}: the hub was not told (${e2.message}); the orphan check takes it up`)
      }
      return false
    }
  }

  /** Ends the sessions that hung: past eight hours, or silent two (runnerRules.mjs `sessionOverdue`); a stop that did not take is sent again (A3). */
  function endHung(lists, t) {
    for (const [id, s] of live) {
      if (!s.pid) continue
      if (s.stopping) {
        if (!(t - (s.stopAt ?? 0) >= STOP_AGAIN_MS)) continue
        let still; try { still = sys.procStart(s.pid) === s.start } catch { still = false } // not known: looked at next pass
        if (!still) continue
        log(`request ${s.n} in ${s.project}: its session is still running ${Math.round((t - s.stopAt) / 60_000)} minutes after the runner stopped it — stopped again`)
        s.stopAt = t; sys.stop(s.pid, s.start)
        continue
      }
      const req = (lists.get(s.project) ?? []).find((x) => x.id === id)
      const why = sessionOverdue({ startedAt: s.at, lastWordAt: Date.parse(req?.updatedAt), logAt: sys.logAt(s.log) }, t)
      if (!why) continue
      s.stopping = why; s.stopAt = t
      log(`request ${s.n} in ${s.project}: ${why} — the runner stops its session`)
      sys.stop(s.pid, s.start)
    }
  }

  /** Working requests this machine holds with no session, silent two hours: read as sessions that ended. */
  async function takeUpOrphans(lists) {
    for (const p of projects) {
      const list = lists.get(p.name)
      if (!list) continue
      const working = list.filter((r) => r.state === 'working').map((r) => ({ ...r, host: r.claim?.machine ?? pickedUpOn(r.updates), since: r.updatedAt }))
      const watched = new Set([...live.keys(), ...Object.keys(mem.finishing)])
      let busy
      for (const w of workingOrphans(working, { host: machine, live: [...live.values()].filter((s) => s.project === p.name).map((s) => s.n), watched, now: now() })) {
        const base = sys.runnerSettings(p.dir).settings?.base ?? null // not known: filled in when it is (settle), never guessed (A2)
        const job = { id: w.id, n: w.n, branch: branchOf(w.n, new Date(w.claim?.at ?? w.updatedAt)), base, words: w.words }
        const rec = mem.sessions[w.id]
        let runs = false
        try { runs = !!(rec && rec.start && sys.procStart(rec.pid) === rec.start) } catch (e) { sayOnce(`watch:${w.id}`, `request ${w.n} in ${p.name}: whether its session still runs is not known (${e.message}); looked at again`); continue } // N1: never the whole pass
        if (runs) { watch(p.name, rec.job ?? job, rec); log(`request ${w.n} in ${p.name}: its session still runs — watched again`); continue }
        if (!rec) { busy ??= busyNow(); if (busy === null || workedIn(busy, p.name, w.n, 'not taken up')) continue }
        log(`request ${w.n} in ${p.name}: working with no session here and silent two hours — taken up`)
        mem.finishing[w.id] = { project: p.name, job, code: null, log: null, words: 'Its build session was gone and nothing was heard from it for two hours.' }
        save()
        await settle(w.id)
      }
    }
  }

  /** The next ready-list row of project `p` that nobody has filed: named to the hub (which files it from main), claimed, started. */
  const askedBack = new Map() // project:row → when a row edited back was last named to the hub; Infinity once the hub cleared its mark
  async function fromReady(p, list) {
    let got
    try { got = await sys.readyList(p.dir) } catch (e) { got = { problem: e.message } }
    if (got.problem) { sayOnce(`${p.name}:${got.problem}`, `${p.name}: its ready list is not read — ${got.problem}`); return null }
    const open = new Map(list.filter((r) => r.openKey && r.state !== 'shipped' && r.state !== 'withdrawn').map((r) => [r.openKey, r]))
    for (const row of got.rows) {
      const held = open.get(row.openKey)
      if (held) {
        // only two reasons to name a held row again — the hub checks both on main: its question closed, or its words edited while it waits
        // the hub's own mark (waitsOn), never a stop's for/why — a session can report those (S1e review 2); the row's words
        // the request was filed with, or the edited ones it was told of (S1e review 6)
        const known = held.key === row.key || held.editedOnMain === row.key
        const marks = Array.isArray(held.waitsOn) ? held.waitsOn : []
        const questionClosed = known && held.state === 'blocked' && marks.length > 0 && !row.needs.length
        const edited = !known && (held.state === 'blocked' || held.state === 'filed' || !!held.startedAt)
        const rewait = known && held.state === 'blocked' && marks.length > 0 && row.needs.length > 0 && !(marks.length === row.needs.length && marks.every((q) => row.needs.includes(q)))
        // edited back to its built words: the hub clears the mark (S1e review 7). Asked at most every 5 minutes while the hub
        // does not (its main may be behind this runner's), and not again once it did (S1e final check 2)
        const backKey = `${p.name}:${row.id}`
        if (!held.editedOnMain) askedBack.delete(backKey) // no mark: a later one is asked about afresh
        const unedited = held.key === row.key && !!held.editedOnMain && !(now().getTime() - (askedBack.get(backKey) ?? -Infinity) < 5 * 60_000)
        if (!questionClosed && !edited && !rewait && !unedited) continue
        if (unedited) { askedBack.set(backKey, now().getTime()); if (askedBack.size > 1000) askedBack.delete(askedBack.keys().next().value) }
      } else if (taken.has(row.key)) continue
      if (draining) return { did: 'draining' }
      const f = await hub.fileRow(p.name, row.id)
      if (held && f.status === 200 && f.did === 'unedited') askedBack.set(`${p.name}:${row.id}`, Infinity)
      if (f.status === 409) { if (!held) taken.add(row.key); continue } // filed already, by this runner or another
      if (f.status === 200) { log(`${p.name}: ready-list row ${row.id} (request ${f.request?.n}) — ${f.did === 'unedited' ? 'back to the words it was built on: the edit\'s mark cleared' : f.did === 'noted' ? 'edited on main after its session ran: left as it is, the owner told' : f.did === 'rewaited' ? `now waits on ${(f.request?.waitsOn ?? []).join(', ') || 'an open question'} (the hub's)` : 'its question is closed: back to be built'}`); continue }
      if (f.status !== 201) { log(`${p.name}: naming ready-list row ${row.id} answered ${f.status}${f.error ? ` (${f.error})` : ''}`); return null }
      log(`${p.name}: ready-list row ${row.id} filed as request ${f.request.n}${f.replaced ? ` (replacing ${f.replaced}, its words edited)` : ''}`)
      if (f.request.state !== 'filed') { log(`${p.name}: ready-list row ${row.id} (request ${f.request.n}) waits on ${(f.request.waitsOn ?? []).join(', ') || 'an open question'} (the hub's)`); continue }
      if (draining) return { did: 'draining' } // filed, not claimed: any runner claims it later
      const c = await hub.claim(p.name, f.request.n)
      if (c.status === 409) continue // another runner took it
      if (c.status !== 200) { log(`${p.name}: claiming request ${f.request.n} answered ${c.status}`); return null }
      const l = await launch(p.name, c.request, c.sessionToken)
      if (l === 'setup') return { did: 'setup', project: p.name, n: f.request.n, row: row.id }
      if (l) return { did: 'started', project: p.name, n: f.request.n, row: row.id }
    }
    return null
  }

  /** Sessions whose start could not be read when they began: read again (they count meanwhile). */
  function readStarts() {
    for (const [id, s] of live) {
      if (s.start || !s.pid) continue
      let st; try { st = sys.procStart(s.pid) } catch { continue }
      if (st) { s.start = st; if (mem.sessions[id]) { mem.sessions[id].start = st; save() } }
    }
  }

  /** One pass of the loop. Returns what it did, for the log and the tests. */
  async function pass() {
    const p = passOnce()
    inFlight = p
    try { return await p } finally { if (inFlight === p) inFlight = null }
  }

  async function passOnce() {
    if (stateUnknown) {
      const r = readState(memFile)
      if (r.state === 'broken') {
        sayUnknown()
        if (live.size) endHung(new Map(), now().getTime())
        sayOnce('state-blind', 'while its state file is broken, the sessions it records cannot be watched: a hung one among them is not ended (only those this runner started since are)')
        return { did: 'unknown', words: stateUnknown }
      }
      Object.assign(mem, memOf(r)); stateUnknown = null; said.delete('state'); said.delete('state-blind'); said.delete('state:owner'); ownerTold.delete('state:owner') // a later broken spell is told again
      log(`${memFile} is ${r.state === 'missing' ? 'gone' : 'whole again'}: the runner goes on`)
      adoption = 'incomplete' // what it records is adopted now
    }
    readStarts()
    if (adoption === 'incomplete') {
      try { await adopt() } catch (e) { sayOnce(`adopt:${e.message}`, `the sessions from before this runner started are not known yet (${e.message}); nothing new starts until they are`) }
      if (adoption !== 'done') return { did: 'unknown', words: 'the sessions from before this runner started are not known yet' }
    }
    const t = now().getTime()
    for (const id of Object.keys(mem.finishing)) await settle(id)
    const usagePaused = !sessionMayStart(t, mem.pausedUntil)
    const lists = new Map()
    for (const p of projects) {
      // request 41: the list first, so the tidy is told which waits' pull requests merged or closed (else none was ever released)
      let list = null
      try { list = await hub.list(p.name) } catch (e) { log(`${p.name}: the hub did not answer: ${e.message}`) }
      const merged = list ? await waitsEnded(p.name, list, t) : null
      let tidied = null
      try { tidied = await hub.tidy(p.name, { usagePaused, ...(merged ? { merged } : {}) }) } catch (e) { log(`${p.name}: tidy failed: ${e.message}`) }
      if (list && Array.isArray(tidied?.done) && tidied.done.length) { try { list = await hub.list(p.name) } catch (e) { log(`${p.name}: the hub did not answer: ${e.message}`); list = null } }
      if (list) lists.set(p.name, list)
    }
    endHung(lists, t)
    await takeUpOrphans(lists)
    for (const [id, c] of [...closeSoon]) { closeSoon.delete(id); await closeFinished(c.project, c.job) }
    for (const p of projects) { // A7: once a start
      if (swept.has(p.name) || t < (sweepAt.get(p.name) ?? 0)) continue
      if (await closeFinished(p.name)) swept.add(p.name); else sweepAt.set(p.name, t + 3_600_000)
    }
    if (draining) return { did: 'draining' }
    // A9: the runner's own code changed on main: nothing new starts, so its sessions end and it can update itself
    const holding = o.holdNew?.() ?? null
    if (holding) return { did: 'updating', words: holding }
    if (live.size >= max) return { did: 'busy' }
    if (usagePaused) return { did: 'usage', until: new Date(mem.pausedUntil) }
    const free = sys.freeBytes(root)
    if (free < DISK_MIN_BYTES) { // the worktrees are looked at only when disk is short (review 1: every pass, du and git on each)
      const folders = await sys.folders(root)
      const plan = diskPlan(free, folders)
      for (const name of plan.remove) {
        const f = folders.find((x) => x.name === name)
        try { if (f) await sys.removeFolder(f.project, f) } catch (e) { log(`could not clear ${name}: ${e.message}`) }
        await new Promise((r) => setImmediate(r)) // the loop's turn between folders (the watchdog)
      }
      if (!plan.start) {
        if (t - lastDiskWords > 3_600_000) { log(plan.words); lastDiskWords = t }
        return { did: 'disk', words: plan.words }
      }
    }
    for (const p of projects) {
      let queue
      try { queue = await hub.queue(p.name) } catch (e) { log(`${p.name}: the hub did not answer: ${e.message}`); continue }
      for (const r of queue.filter((x) => x.state === 'filed')) {
        if (draining) return { did: 'draining' }
        const c = await hub.claim(p.name, r.n)
        if (c.status === 409) continue // another runner took it
        if (c.status !== 200) { log(`${p.name}: claiming request ${r.n} answered ${c.status}`); break }
        const l = await launch(p.name, c.request, c.sessionToken)
        if (l === 'setup') return { did: 'setup', project: p.name, n: r.n } // review: a failed setup ends the pass — never one after another past the stall limit
        if (l) return { did: 'started', project: p.name, n: r.n }
      }
    }
    for (const p of projects) {
      if (draining) return { did: 'draining' }
      if (!sys.runnerSettings(p.dir).settings?.readyList || !lists.has(p.name)) continue
      try { const r = await fromReady(p, lists.get(p.name)); if (r) return r } catch (e) { log(`${p.name}: the ready list: ${e.message}`) }
    }
    return { did: 'idle' }
  }

  /** At start: the sessions it recorded that still run, adopted or stopped; requests whose session is gone, taken up. */
  async function adopt() {
    if (stateUnknown) { sayUnknown(); return { adopted: [], stopped: [], ended: [], unknown: stateUnknown } }
    adoption = 'incomplete'
    let complete = true
    const t = now().getTime()
    const found = []
    for (const [id, rec] of Object.entries(mem.sessions)) {
      if (live.has(id)) continue
      // a process that cannot be read throws (A2): its record kept, the adoption tried again by the next pass
      if (rec && Number.isSafeInteger(rec.pid) && rec.start === null) { // its start never read: alive is taken as it (a pid reused meanwhile is not told apart)
        const st = sys.procStart(rec.pid)
        if (st) { rec.start = st; found.push({ ...rec, id, ageMin: (t - rec.at) / 60_000 }) } else { gone.set(id, rec); delete mem.sessions[id] }
      } else if (rec && Number.isSafeInteger(rec.pid) && rec.start && sys.procStart(rec.pid) === rec.start) found.push({ ...rec, id, ageMin: (t - rec.at) / 60_000 })
      else { if (rec && typeof rec === 'object') gone.set(id, rec); delete mem.sessions[id] } // gone, or the pid is another process's now: its log and end marker kept for its end (A4)
    }
    save()
    const trees = sys.trees(root)
    const done = { adopted: [], stopped: [], ended: [] }
    for (const p of projects) {
      let list
      try { list = await hub.list(p.name) } catch (e) { sayOnce(`adopt:${p.name}:${e.message}`, `${p.name}: the hub did not answer at start: ${e.message} — asked again each pass; nothing new starts until it answers`); complete = false; continue }
      const working = list.filter((r) => r.state === 'working').map((r) => ({ ...r, host: r.claim?.machine ?? pickedUpOn(r.updates) }))
      const here = found.filter((s) => s.project === p.name)
      const plan = sessionsOnRestart(working, here, trees.filter((x) => x.project === p.name).map((x) => x.n), new Set([...live.keys(), ...Object.keys(mem.finishing)]), machine)
      const base = sys.runnerSettings(p.dir).settings?.base ?? null // not known: filled in when it is (settle), never guessed (A2)
      const jobOf = (a) => ({ id: a.id, n: a.n, branch: branchOf(a.n, new Date(a.claim?.at ?? a.updatedAt)), base, words: a.words })
      for (const a of plan.adopt) { const rec = here.find((s) => s.pid === a.pid); watch(p.name, rec.job ?? jobOf(a), rec); done.adopted.push(a.n) }
      for (const s of plan.stop) {
        const rec = here.find((x) => x.pid === s.pid)
        sys.stop(s.pid, rec?.start ?? null)
        if (rec) { delete mem.sessions[rec.id]; save() }
        if (s.id && !s.again) { mem.finishing[s.id] = { project: p.name, job: rec?.job ?? jobOf(s), code: null, log: rec?.log ?? null, stopped: 'it ran past eight hours from before the runner restarted' }; await settle(s.id) }
        done.stopped.push(s.n)
      }
      const busy = plan.ended.length ? busyNow() : []
      if (busy === null) complete = false
      for (const e of plan.ended) {
        if (busy === null || workedIn(busy, p.name, e.n, 'not handed back')) continue
        // A4: one this runner recorded ended while no runner was running — its end marker says how, and its log is read
        const rec = gone.get(e.id), code = markerCode(e, rec)
        const words = code === null ? 'Its build session was gone when the runner restarted.' : `The build session ended (exit code ${code}) while the runner was not running, without saying it was done or stuck.`
        mem.finishing[e.id] = { project: p.name, job: rec?.job ?? jobOf(e), code, log: rec?.log ?? null, key: rec?.marker?.nonce ?? null, words }
        gone.delete(e.id)
        await settle(e.id)
        done.ended.push(e.n)
      }
    }
    if (complete) adoption = 'done'
    return done
  }

  /** Stop once (A3): nothing more is claimed; the loop ends after the pass under way. */
  function drain() { draining = true; wake?.() }

  /**
   * Stop twice (A3): every session of this runner stopped (its tree, each process only while still the same one) and
   * its request handed back, saying so. The pass under way settles first, for at most `waitMs` (review: a claim in
   * flight was left with no session); a claim that comes back while handing back, or after, starts nothing and is
   * handed back. Returns the request numbers of the sessions handed back.
   */
  async function handBack({ waitMs = 20_000 } = {}) {
    drain()
    handingBack = true
    if (inFlight) { let t; await Promise.race([inFlight.catch(() => {}), new Promise((r) => { t = setTimeout(r, waitMs) })]); clearTimeout(t) }
    const out = []
    for (const [id, s] of [...live]) {
      handed.add(id)
      s.stopping = HANDED_BACK
      try { await sys.stop(s.pid, s.start) } catch (e) { log(`request ${s.n} in ${s.project}: stopping its session: ${e.message}`) }
      await finish(s.project, s.job, null, s.log, { stopped: HANDED_BACK, handBack: true })
      out.push(s.n)
    }
    return out
  }

  /**
   * The loop: a pass every `everyMs` until drained (then once more for what the hub is still owed). `onPass(result)`
   * after each, awaited (A9: the self-update runs there, between passes); the result is null when the pass failed.
   */
  async function run({ everyMs = 60_000, onPass = () => {} } = {}) {
    while (!draining) {
      let r = null
      try { r = await pass(); if (r.did === 'started') log(`started request ${r.n} in ${r.project}`) } catch (e) { log(`a pass failed: ${e.message}`) }
      try { await onPass(r) } catch (e) { log(`after a pass: ${e.message}`) }
      if (draining) break
      await new Promise((r) => { const t = setTimeout(r, everyMs); wake = () => { clearTimeout(t); r() } })
      wake = null
    }
    for (const id of Object.keys(mem.finishing)) await settle(id)
  }

  /**
   * Notes this runner's start (A3): a runner started STARTS_SAID times in STARTS_WINDOW_MS is starting over and over (a
   * crash at start, a stop that keeps coming) — said once, not at every start, until it is calm again. Returns the words or null.
   */
  function noteStart() {
    const t = now().getTime()
    mem.starts = [...mem.starts.filter((x) => t - x < STARTS_WINDOW_MS), t]
    let words = null
    if (mem.starts.length >= STARTS_SAID) {
      if (!(t - mem.startsSaid < STARTS_WINDOW_MS)) { words = `the runner has started ${mem.starts.length} times in ${STARTS_WINDOW_MS / 60_000} minutes: it is starting over and over (look at its log for why it stopped)`; mem.startsSaid = t; log(words) }
    }
    save()
    return words
  }

  return { pass, adopt, run, drain, handBack, noteStart, live, mem }
}
