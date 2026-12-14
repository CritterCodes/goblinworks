// The hub's request API (job 2c): each project's requests over HTTP, under /projects/<name>/. Who may do what
// (DECISIONS 40, 2026-12-10; "ship it" is the owner's alone):
//
//   GET  /requests                    the list, with `proposals`: how many wait for the owner   owner, filer, runner, reader
//                                     a proposer: only its own, in every state (declined too)   proposer
//   GET  /requests?state=proposed     the proposals, newest first, each with `proposedBy`, and their `count`
//                                     owner, filer, runner, reader; a proposer: its own
//   GET  /requests/queue              filed and shipping, oldest first (the ship list)   owner, runner, reader
//   GET  /requests/<id or n>          one                           owner, filer, runner, reader, its session; a proposer: its own
//   POST /requests                    file one {words, byName?, via?}    owner, filer (a filer files as itself)
//                                     a proposer's is always proposed, as itself, whatever it asks   proposer
//                                     a ready-list row {row}: its words from main   runner (S1e: the row filed once)
//   POST /requests/<ref>/claim        take a filed one; answers its session token   runner (as its own machine)
//   POST /requests/<ref>/report       {state: working|blocked|ready, words, commit?, stop?, onlyFrom?}   owner, runner, its session
//   POST /requests/<ref>/ship         ready → shipping              owner, with the phone's own key
//   POST /requests/<ref>/approve      proposed → filed (DECISIONS 87): it joins the queue by its number   owner
//   POST /requests/<ref>/decline      {words?}: proposed → withdrawn, never run   owner
//   POST /requests/<ref>/withdraw     {words?}                      owner, the filer that filed it, the proposer that
//                                                                   proposed it while it is still proposed
//   POST /requests/<ref>/refile       {words}                       owner, runner
//   POST /requests/<ref>/move-on      {pull, commit}                runner
//   POST /requests/<ref>/row-check    a ready row, on main again, before its session    runner (its holder)
//   POST /requests/<ref>/session      {key, model, kind?, startedAt | endedAt, exitCode, tokens, costUsd, usage?, turns}: a
//                                     build session noted on it (A4; merged by key, never a move; usage: what the
//                                     subscription paid, DECISIONS 88, src/jobUsage.mjs)   runner (its holder)
//   POST /runner/tidy                 {merged, usagePaused}         runner
//   POST /runner/close-finished       {pulled, only?}               runner
//   POST /runner/notice               {speak, text?}: told to the owner through the hub (A6; `notice`, the voice piece's)   runner
//   POST /runner/event                {type, data}: the runner's own event for the history — runner.* (up, down, updated,
//                                     rolledBack, watchdog), pr.* (opened, held, unheld, merged, closed) and memory.alert
//                                     only, each data in its shape (RUNNER_EVENTS); 201 kept, 202 taken and not yet kept   runner
//
// The event history (DECISIONS 82, 2026-12-13; src/events.mjs), not under a project:
//   GET  /events?since=<id or ISO>&type=<t[,t]>&project=<p>&limit=<n>   oldest first   owner, reader (kept to its projects)
// The hub records what it sees on the routes above (request.filed, claimed, ready, shipped, stopped, handedBack,
// refiled, withdrawn; session.start and session.end; notice) — never a token, a request's words or a transcript.
// A reader token (DECISIONS 82) writes nothing: every POST refuses it. Recording is never waited for on these routes
// (event review 1, 2026-12-13): one slow storage or prune must not hold up a claim or a report in any project.
//
// A proposer (DECISIONS 87, the chief of staff) does nothing else here: no queue, report, claim, ship, refile, questions
// board or answers. Proposed, approved and declined go to the hub's event history when it has one (`events`), asked for
// and never waited for: a history that fails never stops a request.
// Ship (DECISIONS 80, src/ship.mjs): the project's open pull requests on GitHub, each with its safe-to-merge verdict.
//   GET  /ship                        the open pull requests, as cards        owner, runner
//   POST /ship/<n>/hold               {reason}: a hold (label + the hub's who (the token's name) and why)   owner, runner
//   POST /ship/<n>/unhold             the hold taken off: by the token that put it, else the phone's own key
//   POST /ship/<n>/merge              {anyway?}: refused when not safe unless anyway   the phone's own key only
//   POST /ship/<n>/close              {reason}                                the phone's own key only
//
// The projects (S1c, for the Goblinworks MCP; S1d, for the app's Questions page):
//   GET  /projects                    the projects this token may act on, each with whether it keeps a questions board
//                                     here, and who it is: { you, projects: [{ name, board }] }
//                                     owner, filer, runner, reader (a session: no)
//
// The questions board (S1b; the register is read from the project's main, answers kept until recorded in the docs;
// each answer says whether it is `yours`, the caller's to take back):
//   GET  /questions                   open and parked, each with its answers     owner, filer, runner, reader
//   GET  /questions/<Q n>             one (a closed one too)                     owner, filer, runner, reader
//   POST /questions/<Q n>/answers     {stance?, words, via?}                     owner (teammates: not decided — OPEN-QUESTIONS)
//   GET  /answers[?unrecorded=1]      the answers; unrecorded with the records prompt   owner, runner
//   POST /answers/<id>/take-back      before it is written into the docs         its giver
//
// An app's sign-in (R8, S1c2; for the Goblinworks MCP's OAuth pages: no token, the codes are the credential):
//   POST /oauth/authorize             {code, client, redirect, challenge}: a person's one-time sign-in code, for an
//                                     authorization code bound to the app, its redirect and its PKCE challenge
//   POST /oauth/token                 {grant_type: authorization_code, code, verifier, client, redirect} or
//                                     {grant_type: refresh_token, refresh_token, client}: OAuth's token answer
//   POST /oauth/revoke                {token, client}: the app gives back its access or refresh token (RFC 7009): its
//                                     sign-in withdrawn; anything else changes nothing. Always 200 {}.
//   Refusals: 400 { error: invalid_grant | invalid_request | unsupported_grant_type, error_description }. A code or
//   refresh token presented again withdraws the sign-in (it may have been copied): said in the log and to the owner.
//   Budgets: 120 steps a minute per calling address (the MCP's, usually), but a refresh of an app signed in here counts
//   against its own entry's 30 a minute instead, so junk from the same address never starves a real refresh.
// The owner's app (role app) is narrower than the hub's key: the projects and the board, answering (as the owner: the
// owner's until Q5) and taking back, the list of requests, filing (as the owner) and withdrawing what it filed — never
// "ship it", the queue, the answers' records prompt, reports, others' withdrawals or a runner's routes. A teammate's app
// is a filer.
//
// Errors: 400 a bad ask, 401 no or a withdrawn token (or a session's claim that is over), 408 a body too slow, 403 not this caller's to do, 404 no such project or request, 409 the
// request moved on (a claim another runner won), 413 too big, 429 too many, 503 the store cannot serve (broken: a storage
// that cannot be reached or read whole; locked: an older hub still holds the project's file being imported). A report sent again with the same x-report-id and the same words (the report command's retries) is saved once
// and answered with the request as it is — for ten minutes, in this hub's memory (a retry after a hub restart can repeat
// an update). A runner acts only on what its own machine holds.
import { createHash, timingSafeEqual } from 'node:crypto'
import { checkSessionToken, sessionToken, validProject, OAuthError } from './tokens.mjs'
import { recordsPrompt } from './records.mjs'
import { RequestError } from './store.mjs'
import { StorageError } from './storage/index.mjs'
import { readyFromBoard, readyWords } from './readyList.mjs'
import { ShipError } from './ship.mjs'
// event review 1 (2026-12-13): what a runner may tell the history, and each one's data (a key not listed is refused;
// `machine` is the token's, whatever it says). runner.*: its own; pr.* and memory.alert: kept since nothing on main records
// them yet (devteam/README.md, "The event history").
const EVENT_WAIT_MS = 200
const isText = (max) => (v) => (v === undefined || (typeof v === 'string' && v.length <= max) ? null : `text, up to ${max} characters.`)
const isSha = (v) => (v === undefined || v === null || (typeof v === 'string' && /^[0-9a-f]{7,40}$/.test(v)) ? null : 'a commit (7 to 40 hex digits), or null.')
const isWhole = ({ min = 0, need = false } = {}) => (v) => (v === undefined ? (need ? 'needed.' : null) : Number.isSafeInteger(v) && v >= min ? null : `a whole number from ${min}.`)
const anything = () => null
const RUNNER = { machine: anything, commit: isSha }
const PR = { machine: anything, number: isWhole({ min: 1, need: true }), by: isText(100), reason: isText(500) }
const memoryAlert = (data) => {
  const ks = Object.keys(data).filter((k) => k !== 'machine')
  if (ks.length > 12) return 'at most 12 fields.'
  for (const k of ks) {
    if (!/^[a-z][a-zA-Z0-9]{0,30}$/.test(k)) return `${JSON.stringify(k)}: a field's name is letters and digits.`
    const v = data[k]
    if (!(typeof v === 'string' && v.length <= 500) && !(typeof v === 'number' && Number.isFinite(v))) return `${k}: text (up to 500) or a number.`
  }
  return null
}
// each type: { fields: { name: check } } (a key not listed refused), or { all: check(data) } (memory.alert)
export const RUNNER_EVENTS = {
  'runner.up': { fields: { ...RUNNER, projects: (v) => (v === undefined || (Array.isArray(v) && v.length <= 50 && v.every(validProject)) ? null : 'a list of projects\' names.') } },
  'runner.down': { fields: { ...RUNNER, why: isText(500), sessionsLeft: isWhole() } },
  'runner.updated': { fields: { ...RUNNER, from: isSha } },
  'runner.rolledBack': { fields: { ...RUNNER, from: isSha } },
  'runner.watchdog': { fields: { ...RUNNER, why: isText(500) } },
  ...Object.fromEntries(['pr.opened', 'pr.held', 'pr.unheld', 'pr.merged', 'pr.closed'].map((t) => [t, { fields: PR }])),
  // a flat set of short texts and numbers, whatever their names (no shape is written for it yet)
  'memory.alert': { all: memoryAlert },
}

const STATUS = { invalid: 400, missing: 404, forbidden: 403, conflict: 409, broken: 503, locked: 503, down: 503, closed: 503 }
const BODY_LIMIT = 64 * 1024
const CANNOT_SERVE = 'The hub\'s storage cannot serve just now; try again later (the cause is in the hub\'s log).'
const REPORT_STATES = ['working', 'blocked', 'ready']
const ROW_ID = /^[A-Za-z0-9][\w.-]{0,31}$/
const DEDUP_MS = 10 * 60_000, DEDUP_MAX = 2000
// writes per caller: 120 a minute; a filer's new requests: 30 an hour (a runaway program, not a person, hits these)
const WRITES = { per: 60_000, max: 120 }, READS = { per: 60_000, max: 600 }, FILES = { per: 3_600_000, max: 30 }
// the sign-in steps, per calling address (the MCP's, usually: it caps each of its own callers first)
const SIGN_INS = { per: 60_000, max: 120 }
// one signed-in app's refreshes (R8 review 1): its own budget, not the address's — charged only once the token's hash
// matched (R8 review 2); a try that did not match is charged to the address
const REFRESHES = { per: 60_000, max: 30 }
// the apps seen to sign in or refresh here (R8 review 2): their refreshes pass while the address's budget is full —
// R8 review 3: only with a token this process gave them
const PROVEN_MAX = 5000
// and for each, the hashes of its newest refresh tokens kept (R8 review 3): the newest and its siblings (R8 review 4: not
// the one before)
const PROVEN_HASHES = 4

class ApiError extends Error { constructor(status, message, keep = false) { super(message); this.status = status; this.keep = keep } }
const no = (status, message) => { throw new ApiError(status, message) }
const sha = (s) => createHash('sha256').update(String(s)).digest()

function readBody(req, res) {
  return new Promise((resolve, reject) => {
    const chunks = []; let size = 0
    // answered first, then the connection cut: the caller hears why
    const cut = (status, message) => {
      reject(new ApiError(status, message))
      if (!res.headersSent) { res.writeHead(status, { 'content-type': 'application/json', connection: 'close' }); res.end(JSON.stringify({ error: message }), () => req.destroy()) } else req.destroy()
    }
    const slow = setTimeout(() => cut(408, 'The body came too slowly.'), 15_000)
    req.on('close', () => clearTimeout(slow))
    // past the limit, the rest is read and dropped so the answer still arrives; far past it, the connection is cut
    req.on('data', (c) => { size += c.length; if (size <= BODY_LIMIT) chunks.push(c); else if (size > 16 * BODY_LIMIT) { clearTimeout(slow); cut(413, 'Too big.') } })
    req.on('end', () => {
      clearTimeout(slow)
      if (size > BODY_LIMIT) return reject(new ApiError(413, 'Too big.'))
      const s = Buffer.concat(chunks).toString('utf8')
      if (!s.trim()) return resolve({})
      try { const v = JSON.parse(s); v && typeof v === 'object' && !Array.isArray(v) ? resolve(v) : reject(new ApiError(400, 'A JSON object.')) } catch { reject(new ApiError(400, 'Not JSON.')) }
    })
    req.on('error', reject)
  })
}

/**
 * `book`: the TokenBook; `listProjects()`: the hub's projects, [{ name, dir }] (the folder is never sent);
 * `storeFor(project)`: that project's RequestStore (or a promise of it), or null when the hub has no such project
 * (it may throw the store's errors); `owner`: { token, name }; `secret`: the hub's secret for session tokens;
 * `events`: the hub's EventLog (events.mjs, or any { record(type, { project, data }) }), or null for none (GET /events then answers 501).
 * Returns `handle(req, res, url)`: true when it answered (the path is under /projects/), false to leave it to others.
 */
// `ship`: Ship (src/ship.mjs) or null; `phoneKey(req)`: whether the request carries the phone's own key (the voice hub's
// phone keys, DECISIONS 80), or null: then nothing phone-only is done.
export function createRequestsApi({ book, listProjects = () => [], storeFor, boardFor = () => null, owner, secret, now = () => Date.now(), log = () => {}, notice = null, ship = null, phoneKey = null, events = null }) {
  if (!owner?.token || !secret) throw new Error('The request API needs the owner token and the hub secret.')
  const ownerHash = sha(owner.token)
  const seen = new Map() // x-report-id → the answer given
  const counts = new Map() // caller → times of its writes / files
  // an app's entry id → the hashes of the refresh tokens this process last gave it (R8 review 3: the newest and a
  // sibling or two; review 4: not the one before), in this process's memory
  const proven = new Map()
  // `replace`: the token presented was one of these (a rotation retires them all); else they are added (a racing
  // use's sibling stands beside the current pair)
  const prove = (id, hashes, { replace = false } = {}) => {
    const was = replace ? [] : (proven.get(id) ?? [])
    proven.delete(id); proven.set(id, [...hashes, ...was].filter((h, i, all) => all.findIndex((x) => x.equals(h)) === i).slice(0, PROVEN_HASHES))
    if (proven.size > PROVEN_MAX) proven.delete(proven.keys().next().value)
  }
  const provenToken = (id, token) => { const h = sha(token); return (proven.get(id) ?? []).some((x) => timingSafeEqual(x, h)) }

  const tooMany = (key, rule, { count = true } = {}) => {
    const t = now(), xs = (counts.get(key) ?? []).filter((x) => t - x < rule.per)
    if (xs.length >= rule.max) { counts.set(key, xs); return true }
    if (count) xs.push(t)
    counts.set(key, xs)
    if (counts.size > 5000) for (const [k, v] of counts) if (!v.length || t - v.at(-1) > FILES.per) counts.delete(k)
    return false
  }
  /**
   * A place under `rule` held for `key` before an await (S1e review 3), so calls in flight together cannot pass the cap:
   * null when it is full; else a function that gives the place back (the call filed nothing). In this hub process's
   * memory, like every cap here: hubs sharing one storage each keep their own (the storage holds no counts).
   */
  const hold = (key, rule) => {
    if (tooMany(key, rule, { count: false })) return null
    const t = now(), xs = counts.get(key) ?? []
    xs.push(t); counts.set(key, xs)
    return () => { const ys = counts.get(key) ?? [], i = ys.lastIndexOf(t); if (i >= 0) ys.splice(i, 1) }
  }
  const sameSet = (a, b) => a.length === b.length && a.every((x) => b.includes(x))
  // DECISIONS 82 and 87: an event for the hub's history (events.mjs), if it keeps one — asked for here and never waited
  // for (event review 1): the EventLog keeps them in the order asked, and never fails what was done (one not kept, or a
  // history that throws, is said in the hub's log). Empty fields left out.
  const ev = (type, project, data) => {
    if (!events) return
    const said = (e) => log(`event history: ${type} not recorded: ${e?.message ?? e}`)
    try { const p = events.record(type, { project, data: Object.fromEntries(Object.entries(data).filter(([, v]) => v !== null && v !== undefined)) }); if (p && typeof p.catch === 'function') p.catch(said) } catch (e) { said(e) }
  }

  /** A report's event: ready, handed back (the runner's own stop: built again), or stopped (an answer, another job). */
  const reportEvent = (project, r, who) => {
    const machine = r.claim?.machine ?? who.machine ?? null
    if (r.state === 'ready') return ev('request.ready', project, { n: r.n, machine, commit: r.commit ?? null })
    if (r.state !== 'blocked') return null
    if (r.stop?.for === 'runner') return ev('request.handedBack', project, { n: r.n, machine, why: r.stop.why })
    return ev('request.stopped', project, { n: r.n, machine, for: r.stop?.for ?? null, why: r.stop?.why ?? null, onRequest: r.stop?.onRequest ?? null, onPull: r.stop?.onPull ?? null })
  }

  async function caller(req, project) {
    const h = req.headers.authorization
    const token = typeof h === 'string' && h.startsWith('Bearer ') ? h.slice(7).trim() : null
    if (!token) no(401, 'A token: Authorization: Bearer <token>.')
    if (timingSafeEqual(sha(token), ownerHash)) return { role: 'owner', name: owner.name, key: 'owner' }
    if (token.startsWith('gws_')) {
      const s = checkSessionToken(secret, token)
      if (!s) no(401, 'That token is not one this hub gave.')
      if (project === null) no(403, 'A build session reports on its own request; it lists no projects.')
      if (s.project !== project) no(403, 'That session token is for another project.')
      return { role: 'session', name: 'its build session', id: s.id, k: s.k, by: s.by, key: `session:${s.id}:${s.k}` }
    }
    let t
    try { t = await book.check(token) } catch (e) { no(503, e.message) } // said plainly to the caller, in full in the log
    if (!t) no(401, 'That token is not one this hub knows, or it was withdrawn.')
    if (project !== null && !t.projects.includes('*') && !t.projects.includes(project)) no(403, `The token ${t.name} is not for ${project}.`)
    return { role: t.role, name: t.name, machine: t.machine, app: t.app ?? null, tokenId: t.id, projects: t.projects, key: `token:${t.id}` }
  }
  const only = (who, roles, what) => { if (!roles.includes(who.role)) no(403, `${what} is not for ${who.role === 'session' ? 'a build session' : `a ${who.role} token`}.`) }
  const refOf = (s) => (/^\d{1,9}$/.test(s) ? Number(s) : /^req_[0-9a-f]{12}$/.test(s) ? s : no(400, 'A request: its number or its id.'))

  /** The project's main as the hub reads it (board.mjs: origin fetched first, at most once a minute) and its ready list. */
  async function mainOf(project, readOptions) {
    let board
    try { board = boardFor(project) } catch (e) { no(STATUS[e.code] ?? 503, e.message) }
    if (!board) no(404, `The hub reads no docs for ${project}: it has no ready list.`)
    let view
    try { view = await (readOptions ? board.read(readOptions) : board.read()) } catch (e) { if (e instanceof RequestError) no(STATUS[e.code] ?? 503, e.message); throw e }
    return readyFromBoard(view)
  }
  const waitWords = (row) => `Ready-list row ${row.id} names ${row.needs.join(', ')}, open in the questions register; a build session never answers an open question. It is built once ${row.needs.length > 1 ? 'they are' : 'it is'} closed.`
  const rowArgs = (row, ready, who) => ({
    words: readyWords(row, ready.file, ready.commit), byName: `the ready list (${row.id})`, via: `runner:${who.machine}`, key: row.key, openKey: row.openKey,
    ...(row.needs.length ? { waiting: waitWords(row), waitsOn: row.needs } : {}),
  })
  const editedWhy = (row) => `Its row ${row.id} was edited on main; the new words are filed as the next request.`
  const editedNote = (row) => `Its row ${row.id} was edited on main since this session ran; the open branch or pull request was built on the old words. It is left as it is: the owner decides whether to build the new words.`
  const backWords = (id) => `Its row ${id} is back to the words it was built on; the earlier note of an edit no longer holds.`
  const toldAlready = (e) => e instanceof RequestError && e.code === 'conflict' && / has been told of that edit already\.$/.test(e.message)

  /**
   * S1e (reviews 1–2): a runner names only a row of the project's ready list. The hub reads that list from main itself
   * (the board's read), takes the row's words and keys from there, and refuses a row that is not ready on main — a runner
   * token never chooses what a session builds. A row naming an open question is filed already stopped for the owner, with
   * the hub's own mark (waitsOn). A row already filed: 409 — unless its mark's questions are closed on main (sent back, by
   * any runner) or its words were edited on main while the old request waits unbuilt (replaced: both or neither).
   * Only filings count toward the runner's cap (30 an hour, in this hub process's memory: each hub sharing a storage
   * keeps its own).
   */
  async function fileRow(project, store, who, body) {
    if (body.row === undefined) no(403, 'A runner files only ready-list rows: { row }.')
    if (Object.keys(body).some((k) => k !== 'row')) no(400, 'A runner names only the row: { row }. Its words come from main.')
    if (typeof body.row !== 'string' || !ROW_ID.test(body.row)) no(400, 'row: the ready-list row\'s id (R5).')
    const giveBack = hold(`f:${who.key}`, FILES) ?? no(429, 'Thirty rows filed in an hour by this runner; the rest wait an hour.')
    let filed = false // only a filing keeps its place under the cap
    try {
      const out = await fileRowHeld(project, store, who, body)
      filed = out[0] === 201
      const r = out[1].request
      if (filed) ev('request.filed', project, { n: r.n, by: r.byName, row: body.row, machine: who.machine, replaces: out[1].replaced ?? null, waiting: r.state === 'blocked' ? true : null })
      else if (out[1].did === 'refiled') ev('request.refiled', project, { n: r.n, row: body.row, machine: who.machine })
      else if (out[1].did === 'rewaited') ev('request.stopped', project, { n: r.n, machine: who.machine, for: 'waiting', why: 'waiting' })
      return out
    } finally { if (!filed) giveBack() }
  }

  async function fileRowHeld(project, store, who, body) {
    const heldOf = async (row) => (await store.list()).find((x) => x.openKey === row.openKey && x.state !== 'shipped' && x.state !== 'withdrawn')
    let ready = await mainOf(project)
    if (ready.problem) no(404, ready.problem)
    let row = ready.rows.find((x) => x.id === body.row) ?? no(404, `${body.row} is not a ready row on main (${ready.file}).`)
    let held = await heldOf(row)
    if (held?.editedOnMain) { // a row its request was told is edited: main read afresh (a fetch now) before anything is
      // decided, so a read behind main neither keeps a mark main no longer bears nor clears one a newer read set (S1e final checks 1–2)
      ready = await mainOf(project, { waitFetchMs: 10_000 })
      if (ready.problem) no(404, ready.problem)
      row = ready.rows.find((x) => x.id === body.row) ?? no(404, `${body.row} is not a ready row on main (${ready.file}).`)
      held = await heldOf(row)
    }
    // From here the store is awaited, so other hubs and runners may move the request between the read above and a write:
    // every write checks its rule again on the request as it is, inside its compare-and-set (a replacement only while the
    // request still holds the row with the words read here; a clearing only of the mark read here), and two filings of
    // one row at once are decided by the row's reservations (store.mjs): one files, the other is a conflict.
    if (held) {
      let noted = null
      if (held.key !== row.key && held.editedOnMain !== row.key) { // the row's words changed on main
        if (held.startedAt) { // its session has run (S1e reviews 5–6): never withdrawn, in any open state — the owner is told, once per new words
          noted = await store.noteEdited(held.id, { key: row.key, words: editedNote(row) })
          log(`request #${noted.n} in ${project}: ready-list row ${row.id} edited on main after its session ran — noted, not replaced`)
        } else {
          if (held.state !== 'blocked' && held.state !== 'filed') no(409, `Row ${row.id} was edited on main, but request ${held.n} is being built or done; the edit waits for it.`)
          const r = await store.fileReplacing(held.id, rowArgs(row, ready, who), editedWhy(row), { expectKey: held.key ?? null })
          log(`request #${r.n} filed in ${project} from edited ready-list row ${row.id} (replacing #${held.n}) by the runner on ${who.machine}`)
          return [201, { request: r, replaced: held.n }]
        }
      }
      let unedited = null
      if (held.key === row.key && held.editedOnMain) { // edited back to the words it was built on, on main read afresh above (S1e review 7)
        unedited = await store.clearEdited(held.id, { words: backWords(row.id), mark: held.editedOnMain })
        if (!unedited) no(409, `Request ${held.n}'s mark changed while main was read; ask again.`)
        log(`request #${unedited.n} in ${project}: ready-list row ${row.id} back to its built words — the edit's mark cleared`)
      }
      // the question rules, by the row's words now on main (the new words, when they were noted: S1e review 6)
      const cur = noted ?? unedited ?? held
      const also = noted ? { noted: true } : unedited ? { unedited: true } : {}
      if (cur.state === 'blocked' && Array.isArray(cur.waitsOn) && cur.waitsOn.length && !row.needs.length) {
        const r = await store.refile(cur.id, { words: `The questions row ${row.id} waited on (${cur.waitsOn.join(', ')}) are closed on main; it goes back to be built.`, questionClosed: true })
        log(`request #${r.n} in ${project}: ready-list row ${row.id}'s questions closed — refiled by the runner on ${who.machine}`)
        return [200, { request: r, did: 'refiled', ...also }]
      }
      if (cur.state === 'blocked' && Array.isArray(cur.waitsOn) && row.needs.length && !sameSet(row.needs, cur.waitsOn)) {
        const r = await store.waitOn(cur.id, { waitsOn: row.needs, words: waitWords(row) }) // its open questions changed on main
        log(`request #${r.n} in ${project}: ready-list row ${row.id} now waits on ${r.waitsOn.join(', ')} (was ${cur.waitsOn.join(', ')}) — named by the runner on ${who.machine}`)
        return [200, { request: r, did: 'rewaited', ...also }]
      }
      if (noted) return [200, { request: noted, did: 'noted' }]
      if (unedited) return [200, { request: unedited, did: 'unedited' }]
      no(409, held.key === row.key ? `It is filed already: request ${held.n}.` : `Row ${row.id} was edited on main; request ${held.n} has been told.`)
    }
    const r = await store.file(rowArgs(row, ready, who))
    log(`request #${r.n} filed in ${project} from ready-list row ${row.id} by the runner on ${who.machine}${r.state === 'blocked' ? ', stopped on an open question' : ''}`)
    return [201, { request: r }]
  }

  /**
   * S1e review 2: before a ready-row request's session starts, its holder asks the hub, which reads the row on its own
   * fetched main — the one truth, so a runner whose own copy of main differs never strands a row. go (with the ready
   * list's path); or the hub has moved it: stopped on open questions (its mark), replaced by edited words, or gone from
   * main (stopped for the owner). Main not readable: 503 (the runner stops it for later). Every write here checks, inside
   * the store's compare-and-set, that the request is still this runner's same claim, working.
   */
  async function rowCheck(project, store, ref, who) {
    const r = await store.get(ref)
    if (typeof r.openKey !== 'string' || !r.openKey.startsWith('ready:')) no(400, 'It is not a ready-list row\'s request.')
    // the route lets only the claim's holder in, so it is working; the claim is read again after the wait below
    if (r.state !== 'working' || r.claim?.machine !== who.machine) no(409, `It is ${r.state}, not held by ${who.machine}.`)
    const k = r.claim.k
    const holds = (x) => { if (x.state !== 'working' || x.claim?.machine !== who.machine || x.claim?.k !== k) no(409, `It moved while main was read: it is ${x.state}${x.claim ? `, held by ${x.claim.machine}` : ''}.`) }
    const markBefore = r.editedOnMain ?? null // a mark set while main is read below came from a newer read: kept
    const id = r.openKey.slice(6)
    const giveBack = hold(`f:${who.key}`, FILES) // a replacement is a filing: its place held before the wait
    let replaced = false
    try {
      const ready = await mainOf(project, { waitFetchMs: 10_000 }) // a fetch running now, waited for briefly (the runner's call times out at 30 s)
      if (ready.problem) no(503, ready.problem)
      const row = ready.rows.find((x) => x.id === id)
      const fresh = await store.get(ref) // read again after the wait: it may have moved, or another runner may hold it now
      holds(fresh)
      if (!row) return [200, { go: false, did: 'gone', request: await store.report(ref, { state: 'blocked', words: `Row ${id} is no longer a ready row on main (${ready.file}); it is not built.`, stop: { for: 'owner', why: 'other' }, onlyFrom: ['working'], check: holds }) }]
      let noted = false
      if (row.key === fresh.key && fresh.editedOnMain && fresh.editedOnMain === markBefore) await store.clearEdited(ref, { words: backWords(id), mark: markBefore, check: holds }) // S1e review 7; a mark changed meanwhile is kept
      if (row.key !== fresh.key && fresh.startedAt) { // a session ran on the old words: it goes on with them; the owner told once
        if (fresh.editedOnMain !== row.key) await store.noteEdited(ref, { key: row.key, words: editedNote(row), check: holds }).catch((e) => { if (!toldAlready(e)) throw e })
        noted = true
      } else if (row.key !== fresh.key) {
        if (!giveBack) no(429, `Row ${id} was edited on main, but this runner has filed thirty rows in the last hour; the new words wait.`)
        const n = await store.fileReplacing(fresh.id, rowArgs(row, ready, who), editedWhy(row), { working: true, expectKey: fresh.key ?? null, check: holds })
        replaced = true
        return [200, { go: false, did: 'replaced', request: n, replaced: fresh.n }]
      }
      // the question rules by the row's words on main — the new ones too, when they were only noted (S1e review 6)
      if (row.needs.length) return [200, { go: false, did: 'waiting', request: await store.waitOn(ref, { waitsOn: row.needs, words: waitWords(row), check: holds }), ...(noted ? { noted } : {}) }]
      const begun = await store.started(ref, { check: holds }) // the request as it now is: its session is told of an edit noted just now (S1e final check)
      return [200, { go: true, file: ready.file, commit: ready.commit, request: begun, ...(noted ? { noted } : {}) }]
    } finally { if (giveBack && !replaced) giveBack() }
  }

  async function route(req, res, url, project, rest) {
    const who = await caller(req, project)
    const write = req.method === 'POST'
    if (write && who.role === 'reader') no(403, 'A reader token reads; it writes nothing.') // DECISIONS 82: before any route, so every write refuses it
    if (write && tooMany(`w:${who.key}`, WRITES)) no(429, 'Too many in a minute; wait a little.')
    if (!write && tooMany(`r:${who.key}`, READS)) no(429, 'Too many reads in a minute; wait a little.')
    const [a0] = rest
    if (a0 === 'ship') return await shipRoute(req, res, project, rest, who)
    if (a0 === 'questions' || a0 === 'answers') {
      let board
      try { board = boardFor(project) } catch (e) { no(503, e.message) } // the hub's own (its settings, its storage): never the caller's ask
      if (!board) no(404, `The hub has no questions board for ${project}.`)
      return await boardRoute(req, url, project, rest, who, board, write ? await readBody(req, res) : {})
    }
    let store
    try { store = await storeFor(project) } catch (e) { no(503, e.message) } // the hub's own (its settings, its storage): never the caller's ask
    if (!store) no(404, `The hub has no project ${project}.`)
    const body = write ? await readBody(req, res) : {}
    const [a, b, c] = rest

    if (a === 'requests' && b === undefined) {
      if (req.method === 'GET') {
        only(who, ['owner', 'filer', 'runner', 'app', 'reader', 'proposer'], 'The list')
        const state = url.searchParams.get('state')
        if (state !== null && state !== 'proposed') no(400, 'state: proposed (the proposals), or none for the list.')
        if (who.role === 'proposer') { // DECISIONS 87: its own only — never another's words
          const shown = await store.filedVia(`token:${who.tokenId}`, state ? { states: [state] } : {}) // the state in the query: never only the last 50's
          return [200, { requests: shown, ...(state ? { count: shown.length } : {}) }]
        }
        if (state) { const ps = await store.proposals(); return [200, { requests: ps, count: ps.length }] }
        // the owner also hears of an old requests file left unimported (its note), until an import succeeds
        const note = who.role === 'owner' && typeof store.importNote === 'function' ? await store.importNote() : null
        const all = await store.list()
        return [200, { requests: all, proposals: all.filter((r) => r.state === 'proposed').length, ...(note ? { note } : {}) }]
      }
      if (write) {
        only(who, ['owner', 'filer', 'runner', 'app', 'proposer'], 'Filing')
        if (who.role !== 'runner' && ['key', 'openKey', 'row', 'waiting'].some((k) => body[k] !== undefined)) no(400, 'A ready-list row is filed only by a runner.')
        if (who.role === 'runner') return await fileRow(project, store, who, body)
        if ((who.role === 'filer' || who.role === 'app' || who.role === 'proposer') && tooMany(`f:${who.key}`, FILES)) no(429, 'Thirty requests in an hour from this token; the rest wait an hour.')
        if (who.role === 'proposer') { // DECISIONS 87: always a proposal, as itself, whatever it asks
          const r = await store.file({ words: body.words, byName: who.name, via: `token:${who.tokenId}`, proposed: true, kind: body.kind, model: body.model })
          log(`request #${r.n} proposed in ${project} by ${r.byName}`)
          ev('request.proposed', project, { n: r.n, id: r.id, by: r.byName })
          return [201, { request: r }]
        }
        // the owner's app files as the owner, and keeps what it filed its own (its token's id, the same across refreshes)
        const r = who.role === 'owner'
          ? await store.file({ words: body.words, byName: body.byName ?? owner.name, via: typeof body.via === 'string' && /^token:/i.test(body.via.trim()) ? no(400, 'via: how it came (voice, phone…), not a token.') : body.via ?? null, kind: body.kind, model: body.model })
          : await store.file({ words: body.words, byName: who.role === 'app' ? owner.name : who.name, via: `token:${who.tokenId}`, kind: body.kind, model: body.model }) // DECISIONS 99
        log(`request #${r.n} filed in ${project} by ${r.byName}`)
        ev('request.filed', project, { n: r.n, by: r.byName, via: who.role === 'owner' ? r.via : null })
        return [201, { request: r }]
      }
    }
    if (a === 'requests' && b === 'queue' && c === undefined && req.method === 'GET') { only(who, ['owner', 'runner', 'reader'], 'The queue'); return [200, { requests: await store.queue() }] }
    if (a === 'requests' && b !== undefined) {
      const ref = refOf(b)
      // a session: its own request, while the claim that made its token lasts and that runner's token is not withdrawn
      // a runner: a request another machine holds is that machine's. Checked on the request as it is: before a read, and
      // for a change inside the store's compare-and-set (`check`), so a claim that moves on meanwhile is never written over
      const ownRule = async (r) => {
        if (who.role === 'session') {
          if (r.id !== who.id) no(403, 'A session reports only on its own request.')
          if (!r.claim || r.claim.k !== who.k || r.claim.by !== who.by || !(await book.live(who.by))) no(401, 'That session\'s claim is over (the request was handed back, closed, or its runner withdrawn).')
        }
        if (who.role === 'runner' && write) { // reading is any runner's; acting is the holder's while its token lives
          const held = !!r.claim && r.claim.machine !== who.machine && (r.claim.by === null || await book.live(r.claim.by))
          if (held) no(403, `The runner on ${r.claim.machine} holds it.`)
        }
      }
      const own = async () => ownRule(await store.get(ref))
      const check = who.role === 'session' || who.role === 'runner' ? ownRule : null
      const proposerOwn = (r) => { if (r.via !== `token:${who.tokenId}`) no(403, 'A proposer reads and withdraws only what it proposed.') }
      if (c === undefined && req.method === 'GET') {
        only(who, ['owner', 'filer', 'runner', 'app', 'reader', 'session', 'proposer'], 'Reading it')
        await own()
        const r = await store.get(ref)
        if (who.role === 'proposer') proposerOwn(r)
        return [200, { request: r }]
      }
      if (!write || rest.length !== 3) no(404, 'No such address.')
      if (c === 'claim') {
        only(who, ['runner'], 'Claiming')
        if (body.machine !== undefined && body.machine !== who.machine) no(403, `This token is the runner on ${who.machine}; it claims only as that machine.`)
        // its token still live when the claim is written: checked inside the store's compare-and-set
        const live = async () => { if (!(await book.live(who.tokenId))) no(401, 'That token was withdrawn.') }
        const r = await store.claim(ref, { machine: who.machine, by: who.tokenId, check: live })
        log(`request #${r.n} in ${project} claimed by ${who.machine}`)
        ev('request.claimed', project, { n: r.n, machine: who.machine })
        return [200, { request: r, sessionToken: sessionToken(secret, { project, id: r.id, k: r.claim.k, by: who.tokenId }) }]
      }
      if (c === 'report') {
        only(who, ['owner', 'runner', 'session'], 'Reporting')
        await own()
        if (!REPORT_STATES.includes(body.state)) no(400, `A report's state: ${REPORT_STATES.join(', ')}.`)
        const rid = req.headers['x-report-id']
        // the same id with the same words is the same report; the same id with other words is a new one
        const key = typeof rid === 'string' && /^[\w-]{8,64}$/.test(rid) ? `${project}\n${ref}\n${who.key}\n${rid}\n${sha(JSON.stringify(body)).toString('hex')}` : null
        if (key && seen.has(key) && now() - seen.get(key).at < DEDUP_MS) return [200, { request: await store.get(ref) }]
        const r = await store.report(ref, { state: body.state, words: body.words, commit: body.commit ?? null, stop: body.stop ?? null, onlyFrom: body.onlyFrom ?? null, check })
        reportEvent(project, r, who)
        const answer = [200, { request: r }]
        if (key) {
          seen.set(key, { at: now() })
          for (const [k, v] of seen) { if (seen.size <= DEDUP_MAX && now() - v.at < DEDUP_MS) break; seen.delete(k) } // oldest first
        }
        return answer
      }
      if (c === 'ship') { only(who, ['owner'], 'Ship it'); needPhoneKey(req, 'say "ship it"'); const r = await store.shipIt(ref, { by: owner.name }); log(`request #${r.n} in ${project}: ship it`); ev('request.shipping', project, { n: r.n, by: owner.name }); return [200, { request: r }] }
      if (c === 'approve' || c === 'decline') { // DECISIONS 87: the owner's alone
        only(who, ['owner'], c === 'approve' ? 'Approving' : 'Declining')
        if (c === 'approve') {
          const r = await store.approve(ref, { by: owner.name })
          log(`request #${r.n} in ${project}: approved`)
          ev('request.approved', project, { n: r.n, id: r.id, by: owner.name, proposedBy: r.proposedBy })
          return [200, { request: r }]
        }
        const r = await store.decline(ref, { by: owner.name, words: body.words ?? null })
        log(`request #${r.n} in ${project}: declined`)
        ev('request.declined', project, { n: r.n, id: r.id, by: owner.name, proposedBy: r.proposedBy, why: typeof body.words === 'string' && body.words.trim() ? body.words.trim().slice(0, 300) : null })
        return [200, { request: r }]
      }
      if (c === 'withdraw') {
        only(who, ['owner', 'filer', 'app', 'proposer'], 'Withdrawing')
        if ((who.role === 'filer' || who.role === 'app') && (await store.get(ref)).via !== `token:${who.tokenId}`) no(403, `${who.role === 'app' ? 'An app' : 'A filer'} withdraws only what it filed.`)
        if (who.role === 'proposer') { // its own, and only while it is still proposed: both checked inside the compare-and-set
          proposerOwn(await store.get(ref))
          const r = await store.withdraw(ref, { by: who.name, words: body.words ?? null, onlyFrom: ['proposed'], check: proposerOwn })
          ev('request.withdrawn', project, { n: r.n, by: who.name })
          return [200, { request: r }]
        }
        const r = await store.withdraw(ref, { by: who.name, words: body.words ?? null })
        ev('request.withdrawn', project, { n: r.n, by: who.name })
        return [200, { request: r }]
      }
      if (c === 'refile') { only(who, ['owner', 'runner'], 'Building it again'); await own(); const r = await store.refile(ref, { words: body.words, check }); ev('request.refiled', project, { n: r.n, by: who.role === 'owner' ? owner.name : null, machine: who.machine ?? null }); return [200, { request: r }] }
      if (c === 'row-check') {
        only(who, ['runner'], 'Checking a row'); await own()
        const r = await store.get(ref); if (!r.claim || r.claim.machine !== who.machine) no(403, 'Only the runner holding it checks it.')
        const out = await rowCheck(project, store, ref, who)
        const x = out[1]
        if (x.did === 'replaced') ev('request.filed', project, { n: x.request.n, by: x.request.byName, machine: who.machine, replaces: x.replaced })
        else if (x.did === 'gone' || x.did === 'waiting') ev('request.stopped', project, { n: x.request.n, machine: who.machine, for: x.request.stop?.for ?? null, why: x.request.stop?.why ?? null })
        return out
      }
      if (c === 'session') { // A4: a build session noted on the request it builds — only by the runner holding it
        only(who, ['runner'], 'Noting a session')
        const holds = async (r) => { await ownRule(r); if (!r.claim || r.claim.machine !== who.machine) no(403, 'Only the runner holding it notes its sessions.') }
        const r = await store.noteSession(ref, body, { check: holds })
        // its start and its end (A4's two notes); the model, tokens and cost as the runner read them
        const kind = typeof body.endedAt === 'string' ? 'session.end' : typeof body.startedAt === 'string' ? 'session.start' : null
        if (kind) ev(kind, project, { n: r.n, name: body.key, machine: who.machine, model: body.model ?? null, kind: body.kind ?? null, exitCode: body.exitCode ?? null, tokens: body.tokens ?? null, costUsd: body.costUsd ?? null, turns: body.turns ?? null })
        return [200, { request: r }]
      }
      if (c === 'move-on') {
        only(who, ['runner'], 'Moving it on'); await own()
        const r = await store.moveOnWithPull(ref, { pull: body.pull, commit: body.commit, check })
        if (r) ev('request.ready', project, { n: r.n, machine: who.machine, commit: r.commit ?? null, pull: body.pull })
        return [200, { request: r }]
      }
    }
    if (a === 'runner' && write && rest.length === 2) {
      only(who, ['runner'], 'The runner\'s tidying')
      if (b === 'tidy') {
        const done = await store.tidy({ merged: body.merged ?? undefined, usagePaused: body.usagePaused === true })
        for (const a of done) ev(a.do === 'refile' ? 'request.refiled' : 'request.withdrawn', project, { n: a.n ?? null, machine: who.machine })
        return [200, { done }]
      }
      if (b === 'notice') { // A6: what a person must fix on a runner's machine, told to the owner through the hub's voice piece
        if (!notice) no(501, 'This hub has no way to tell the owner (its voice piece is not here); the runner\'s own log has it.')
        const speak = typeof body.speak === 'string' ? body.speak.trim() : ''
        const text = typeof body.text === 'string' ? body.text.trim() : ''
        if (!speak || speak.length > 300 || /[\x00-\x1f]/.test(speak)) no(400, 'speak: what the owner hears, one line of up to 300 characters.')
        if (text.length > 4000) no(400, 'text: up to 4000 characters.')
        notice({ speak, text: `The runner on ${who.machine}, ${project}: ${text || speak}`, from: 'runner' })
        log(`runner on ${who.machine} told the owner: ${speak}`)
        ev('notice', project, { machine: who.machine, speak, text: text || null })
        return [200, { told: true }]
      }
      if (b === 'close-finished') {
        if (!body.pulled || typeof body.pulled !== 'object' || !Array.isArray(body.pulled.ids) || !Array.isArray(body.pulled.ns)) no(400, 'pulled: { ids: [...], ns: [...] }.')
        const closed = await store.closeFinished({ pulled: body.pulled, only: body.only ?? null })
        for (const n of closed) ev('request.shipped', project, { n, state: 'shipped', machine: who.machine, how: 'finished with no pull request' })
        return [200, { closed }]
      }
      if (b === 'event') { // DECISIONS 82: the runner's own (up, down, updated, rolled back, the watchdog; pull requests it sees)
        if (!events) no(501, 'This hub keeps no event history.')
        const shape = typeof body.type === 'string' && Object.hasOwn(RUNNER_EVENTS, body.type) ? RUNNER_EVENTS[body.type] : null
        if (!shape) no(400, `type: a runner tells the hub only its own — ${Object.keys(RUNNER_EVENTS).join(', ')}; the rest the hub records itself.`)
        if (body.data !== undefined && (body.data === null || typeof body.data !== 'object' || Array.isArray(body.data))) no(400, 'data: an object.')
        const data = body.data ?? {}
        if (shape.all) { const why = shape.all(data); if (why) no(400, `data: ${why}`) } else {
          for (const k of Object.keys(data)) if (!Object.hasOwn(shape.fields, k)) no(400, `data: ${JSON.stringify(k)} is not one of a ${body.type} event's (${Object.keys(shape.fields).filter((f) => f !== 'machine').join(', ')}).`)
          for (const [k, check] of Object.entries(shape.fields)) { const why = check(data[k]); if (why) no(400, `data.${k}: ${why}`) }
        }
        // its machine is its token's, whatever it says; a runner's own event is machine-wide, the rest are the project's
        const asked = events.record(body.type, { project: body.type.startsWith('runner.') ? null : project, data: { ...data, machine: who.machine } })
        // waited for a moment only: a storage that is slow holds up no runner (202: taken, kept when it can be)
        const e = await Promise.race([asked, new Promise((r) => setTimeout(() => r(undefined), EVENT_WAIT_MS).unref())])
        if (e === undefined) return [202, { taken: true }]
        if (!e) no(503, 'The hub could not keep it; try again later.')
        return [201, { event: e }]
      }
    }
    no(404, 'No such address.')
  }

  /**
   * Ship (DECISIONS 80): read by the owner and runners; holds by them too (Claude puts one while a review is pending);
   * Merge and Close only with the phone's own key beside the owner's token — the shared token alone is what every
   * session on the hub's machine holds. GitHub's failures are said plainly (503), never read as "no pull requests".
   */
  // the phone's own key (DECISIONS 80), beside the owner's token: the shared token alone is what every session holds
  function needPhoneKey(req, what) {
    if (!phoneKey?.(req)) no(403, `Only the phone's own key can ${what}: the shared token is what every session on the hub holds. Upgrade this phone's key (Settings › Server), or pair it again.`)
  }

  async function shipRoute(req, res, project, rest, who) {
    const [, b, c] = rest
    if (!ship) no(404, 'This hub has no Ship.')
    let dir
    try { dir = (await listProjects()).find((p) => p?.name === project)?.dir } catch (e) { no(STATUS[e.code] ?? 503, e.message) }
    if (!dir) no(404, `The hub has no folder for ${project}, so it can't read its pull requests.`)
    const step = async (fn) => {
      try { return await fn() } catch (e) {
        if (e instanceof ShipError) throw new ApiError({ github: 503, missing: 404, conflict: 409, broken: 503 }[e.code] ?? 500, e.message, true)
        if (e?.code === 'broken') throw new ApiError(503, e.message, true)
        throw e
      }
    }
    if (b === undefined) {
      if (req.method !== 'GET') no(405, 'GET.')
      only(who, ['owner', 'runner'], 'Ship')
      const pulls = await step(() => ship.list(project, dir))
      // the request a builder's pull request names, with its number here (best effort: the store may be away)
      let ns = new Map()
      try { const store = await storeFor(project); if (store) ns = new Map((await store.list()).map((r) => [r.id, r.n])) } catch {}
      return [200, { pulls: pulls.map((p) => ({ ...p, requestN: (p.request && ns.get(p.request)) ?? null })) }]
    }
    if (req.method !== 'POST' || rest.length !== 3) no(404, 'No such address.')
    const n = /^[1-9]\d{0,8}$/.test(b) ? Number(b) : no(400, 'A pull request: its number.')
    if (!['hold', 'unhold', 'merge', 'close'].includes(c)) no(404, 'No such address.')
    if (c === 'hold' || c === 'unhold') only(who, ['owner', 'runner'], 'A hold')
    else {
      only(who, ['owner'], c === 'merge' ? 'Merging' : 'Closing')
      needPhoneKey(req, c === 'merge' ? 'merge' : 'close')
    }
    const body = await readBody(req, res)
    const line = (v, max, what) => {
      const s = typeof v === 'string' ? v.replace(/[\x00-\x1f\x7f\u2028\u2029\u202a-\u202e]/g, ' ').replace(/\s+/g, ' ').trim() : ''
      if (!s || s.length > max) no(400, `${what}: one line of up to ${max} characters.`)
      return s
    }
    if (c === 'hold') {
      const reason = line(body.reason, 300, 'reason (why it waits)')
      // `by` is the token's name, never what the caller says (the security review, 2026-12-13); the reason is free text
      const by = who.name
      const r = await step(() => ship.hold(project, dir, n, { by, reason, token: who.name }))
      log(`ship: ${project} #${n} held by ${by} (${who.name}): ${reason}`)
      return [200, r]
    }
    if (c === 'unhold') {
      // a hold comes off by the token that put it; anyone else's (a label put on GitHub included) needs the phone's key
      const held = await step(async () => ship.holdOf(project, n))
      if (!(held && held.token === who.name) && !phoneKey?.(req)) no(403, `${held ? `${held.by} put this hold` : 'This hold was not put through this hub'}: only that token or the phone's own key takes it off. Upgrade this phone's key (Settings › Server), or pair it again.`)
      const r = await step(() => ship.unhold(project, dir, n))
      log(`ship: ${project} #${n} hold taken off by ${who.name}`)
      return [200, r]
    }
    if (c === 'merge') {
      const r = await step(() => ship.merge(project, dir, n, { anyway: body.anyway === true }))
      log(`ship: ${project} #${n} merged (${r.method})${r.anyway ? `, anyway: ${r.line}` : ''}`)
      return [200, r]
    }
    const reason = line(body.reason, 500, 'reason (why it is closed)')
    const r = await step(() => ship.close(project, dir, n, reason))
    log(`ship: ${project} #${n} closed: ${reason}`)
    return [200, r]
  }

  // the questions board: `board` is { read(): readBoard's view (a promise), answers: the project's AnswerStore }.
  // Who may ask is checked before main is read.
  async function boardRoute(req, url, project, rest, who, board, body) {
    const [a, b, c] = rest
    const write = req.method === 'POST'
    let route
    if (a === 'questions' && b === undefined && !write) route = 'board'
    else if (a === 'questions' && b !== undefined && c === undefined && !write) route = 'question'
    else if (a === 'questions' && b !== undefined && c === 'answers' && rest.length === 3 && write) route = 'answer'
    else if (a === 'answers' && b === undefined && !write) route = 'answers'
    else if (a === 'answers' && b !== undefined && c === 'take-back' && rest.length === 3 && write) route = 'take-back'
    else no(404, 'No such address.')
    if (route === 'board') only(who, ['owner', 'filer', 'runner', 'app', 'reader'], 'The board')
    if (route === 'question') only(who, ['owner', 'filer', 'runner', 'app', 'reader'], 'Reading a question')
    if (route === 'answer') only(who, ['owner', 'app'], 'Answering')
    if (route === 'answers') only(who, ['owner', 'runner'], 'The answers')
    if (route === 'take-back' && !/^ans_[0-9a-f]{12}$/.test(b)) no(400, 'An answer: its id.')
    const qid = (s) => (/^Q[1-9]\d{0,8}$/.test(s) ? s : no(400, 'A question: Q and its number.'))
    if (route === 'question' || route === 'answer') qid(b)
    const step = async (fn) => { try { return await fn() } catch (e) { if (e instanceof RequestError) no(STATUS[e.code] ?? 503, e.message); throw e } }
    const view = await step(() => board.read())
    const rec = view.recorded
    const mine = who.role === 'owner' || who.role === 'app' ? 'owner' : who.key // the owner's app answers as the owner
    const shown = (x) => ({ id: x.id, question: x.question, stance: x.stance, words: x.words, byName: x.byName, via: x.via, at: x.at, recorded: x.recorded, yours: x.by === mine, ...(x.flag ? { flag: x.flag } : {}) })
    const answersOf = async (question = null) => (await step(() => board.answers.list({ recorded: rec, question }))).filter((x) => !x.takenBackAt).map(shown)
    const find = (id) => view.questions.find((q) => q.id === id) ?? (view.closed.some((q) => q.id === id) ? { ...view.closed.find((q) => q.id === id), state: 'closed' } : null)
    if (route === 'board') {
      const all = await step(() => board.answers.list({ recorded: rec }))
      const flagged = all.filter((x) => x.flag).map(shown)
      return [200, { questions: view.questions.map((q) => ({ ...q, answers: all.filter((x) => x.question === q.id && !x.takenBackAt).map(shown) })), closed: view.closed.length, commit: view.commit, ref: view.ref, problems: view.problems, ...(flagged.length ? { flagged } : {}) }]
    }
    if (route === 'question') {
      const q = find(b) ?? no(404, `No question ${b} on the board.`)
      return [200, { question: { ...q, answers: await answersOf(q.id) } }]
    }
    if (route === 'answer') {
      const q = find(b) ?? no(404, `No question ${b} on the board.`)
      if (q.state === 'closed') no(409, `${q.id} is closed; a change of mind is a new question.`)
      // an app's answer says which app, from its token's entry (the app it was issued for), never from what it says
      const via = who.role === 'app' ? `mcp:${who.app ?? 'app'}` : body.via === undefined || body.via === null ? null : typeof body.via === 'string' && !/^token:/i.test(body.via.trim()) ? body.via : no(400, 'via: how it came (voice, phone, mcp:<app>), not a token.')
      const ans = await step(() => board.answers.add({ question: q.id, stance: body.stance ?? 'answer', words: body.words, byName: owner.name, by: 'owner', via }))
      log(`answer to ${q.id} in ${project} from ${owner.name}`)
      return [201, { answer: shown({ ...ans, recorded: false }) }]
    }
    if (route === 'answers') {
      const unrecorded = url.searchParams.get('unrecorded') === '1'
      const list = await step(() => board.answers.list({ recorded: rec, unrecorded }))
      return [200, { answers: list.map(shown), ...(unrecorded ? { prompt: list.length ? recordsPrompt({ project, board: view, answers: list }) : null } : {}) }]
    }
    const back = await step(() => board.answers.takeBack(b, mine, rec))
    return [200, { answer: shown({ ...back, recorded: false }) }]
  }

  // the projects a caller may act on (the MCP's list_projects): names only, and whether each has a board. Awaited
  // throughout, so a caller check that becomes async (the storage's token book) still answers its refusals here.
  async function projectsRoute(req) {
    if (req.method !== 'GET') no(405, 'GET.')
    const who = await caller(req, null)
    if (tooMany(`r:${who.key}`, READS)) no(429, 'Too many reads in a minute; wait a little.')
    let all
    try { all = await listProjects() } catch (e) { no(STATUS[e.code] ?? 503, e.message) }
    const mine = all.filter((p) => validProject(p?.name) && (who.role === 'owner' || who.projects.includes('*') || who.projects.includes(p.name)))
    return [200, { you: { name: who.name, role: who.role }, projects: mine.map((p) => ({ name: p.name, board: !!p.dir })) }]
  }

  // an app's sign-in steps (R8): no token, the codes are the credential; refusals in OAuth's words
  async function oauthRoute(req, res, step) {
    if (req.method !== 'POST') no(405, 'POST.')
    const body = await readBody(req, res)
    // R8 review 2: a refresh is charged to its app's own budget only once its token matched; a try that did not match
    // (junk shaped like a real app's token too) to the address's. Every other step: the address's, before anything.
    // R8 review 3: the address's budget applies before the storage is read, except for a token this process gave the
    // app itself (its hash kept in `proven`): junk carrying a known app's id is held by the address like any junk, and
    // a real app's refreshes pass while junk fills it. Each place is held before the call and given back when it is not
    // to be charged, so calls at once cannot pass a budget.
    const address = `o:${req.socket.remoteAddress}`
    const r = step === 'token' && body.grant_type === 'refresh_token' && typeof body.refresh_token === 'string' ? /^gwr_([0-9a-f]{12})_/.exec(body.refresh_token) : null
    if (r) {
      const own = `o:r:${r[1]}`, ours = provenToken(r[1], body.refresh_token)
      // a token not known here (junk, or one given by another hub) holds the address's place; the app's own budget is
      // charged only once it matched — calls at once with one real token are few (RACE_EXTRA_USES), so held by its use
      if (tooMany(own, REFRESHES, { count: false })) no(429, 'Too many refreshes of this sign-in in a minute; wait a little.')
      const giveOwn = ours ? hold(own, REFRESHES) : () => {}
      if (!giveOwn) no(429, 'Too many refreshes of this sign-in in a minute; wait a little.')
      const giveAddress = ours ? () => {} : hold(address, SIGN_INS)
      if (!giveAddress) no(429, 'Too many sign-in steps in a minute; wait a little.')
      const charged = () => { giveAddress(); if (!ours) tooMany(own, REFRESHES) } // matched: the app's, not the address's
      try {
        const { raced, ...out } = await book.refresh({ token: body.refresh_token, client: body.client })
        // R8 review 4: only the token given now is proven — the one just rotated out no longer passes a full budget
        charged(); prove(r[1], [sha(out.refresh_token)], { replace: ours })
        if (raced) tellRaced(raced)
        return [200, out]
      } catch (e) {
        if (e instanceof OAuthError) {
          if (e.matched) charged(); else if (ours) { giveOwn(); tooMany(address, SIGN_INS) }
          return oauthRefused(e)
        }
        giveOwn(); giveAddress()
        throw e
      }
    }
    if (tooMany(address, SIGN_INS)) no(429, 'Too many sign-in steps in a minute; wait a little.')
    try {
      if (step === 'revoke') {
        // to the MCP only (it answers the app a bare 200): whether a sign-in ended, and whose, so it drops just that one
        const name = await book.giveBack({ token: body.token, client: body.client })
        return [200, name ? { revoked: true, name } : { revoked: false }]
      }
      if (step === 'authorize') {
        const out = await book.authorize({ code: body.code, client: body.client, redirect: body.redirect, challenge: body.challenge })
        log(`an app signed in: ${out.name} (${out.app}, ${out.role})`)
        return [200, out]
      }
      if (body.grant_type === 'authorization_code') {
        const out = await book.exchange({ code: body.code, verifier: body.verifier, client: body.client, redirect: body.redirect })
        const id = /^gwg_([0-9a-f]{12})_/.exec(body.code)?.[1]
        if (id) prove(id, [sha(out.refresh_token)])
        return [200, out]
      }
      if (body.grant_type === 'refresh_token') return oauthRefused(new OAuthError('invalid_grant', 'That is not a code this hub gave.'))
      return [400, { error: 'unsupported_grant_type', error_description: 'authorization_code or refresh_token.' }]
    } catch (e) {
      if (!(e instanceof OAuthError)) throw e
      return oauthRefused(e)
    }
  }

  // R8 review 5: a rotation from a sibling pair while another pair of that generation was in use too (two holders) — a
  // copied token taken over looks like this; the sign-in stands, the owner is told. The book has said it in the log
  // (once: review 5's nit); the ordinary race and a rotation from a sibling nobody else used are only logged there.
  function tellRaced(w) {
    try { notice?.({ speak: `The app sign-in ${w.name} is being used from two places: a second token, given when an old one came back, was refreshed while the first was in use too. If that is not you, someone may hold a copy.`, text: `${w.name} (${w.app ?? 'an app'}, token ${w.id}): a refresh token just rotated out came back within the grace window and got a second pair; that pair has now been refreshed while the other pair was in use too. One app refreshing twice at once rarely does this. If in doubt, withdraw it (bin/hub.mjs token withdraw ${w.name}) and make a new sign-in code.`, from: 'hub' }) } catch (x) { log(`telling the owner failed: ${x.message}`) }
  }

  // a refusal in OAuth's words; one that withdrew an app's sign-in is logged and told to the owner
  function oauthRefused(e) {
    if (e.withdrawn) {
      const w = e.withdrawn
      log(`an app's sign-in was withdrawn: ${w.name} (${w.app ?? 'an app'}, ${w.id}) — ${e.message}`)
      try { notice?.({ speak: `The app sign-in ${w.name} was withdrawn: a used code or token of it came back, so it may have been copied. Make a new sign-in code if it was you.`, text: `${w.name} (${w.app ?? 'an app'}, token ${w.id}): ${e.message} If you did not just sign in again yourself, someone may hold a copy; it no longer works.`, from: 'hub' }) } catch (x) { log(`telling the owner failed: ${x.message}`) }
    }
    return [400, { error: e.error, error_description: e.message }]
  }

  // the event history (DECISIONS 82): the owner's, and a reader's (kept to its projects: a machine-wide event is not theirs)
  async function eventsRoute(req, url) {
    if (req.method !== 'GET') no(405, 'GET.')
    const who = await caller(req, null)
    only(who, ['owner', 'reader'], 'The event history')
    if (tooMany(`r:${who.key}`, READS)) no(429, 'Too many reads in a minute; wait a little.')
    if (!events) no(501, 'This hub keeps no event history.')
    const q = (k) => url.searchParams.get(k) ?? undefined
    const projects = who.role === 'owner' ? undefined : who.projects
    const project = q('project')
    if (project && projects && !projects.includes('*') && !projects.includes(project)) no(403, `The token ${who.name} is not for ${project}.`)
    try { return [200, await events.read({ since: q('since'), type: q('type'), project, projects, limit: q('limit') })] } catch (e) { if (e.code === 'invalid') no(400, e.message); throw e }
  }

  return async function handle(req, res, url) {
    const send = (status, obj) => { if (!res.headersSent) { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)) } }
    if (url.pathname === '/events' || url.pathname === '/events/') {
      try { const [status, body] = await eventsRoute(req, url); send(status, body) } catch (e) {
        const status = e instanceof ApiError ? e.status : e instanceof StorageError ? 503 : STATUS[e.code] ?? 500
        if (status === 500) log(`request API: ${e.stack ?? e}`)
        if (status === 503) log(`request API: the storage cannot serve: ${e.message}`)
        send(status, { error: status === 500 ? 'The hub failed; it is logged.' : status === 503 ? CANNOT_SERVE : e.message })
      }
      return true
    }
    const oauth = /^\/oauth\/(authorize|token|revoke)\/?$/.exec(url.pathname)
    if (oauth) {
      try { const [status, body] = await oauthRoute(req, res, oauth[1]); send(status, body) } catch (e) {
        const status = e instanceof ApiError ? e.status : e instanceof StorageError ? 503 : STATUS[e.code] ?? 500
        if (status === 500) log(`oauth: ${e.stack ?? e}`)
        if (status === 503) log(`oauth: the storage cannot serve: ${e.message}`)
        send(status, status === 500 ? { error: 'server_error', error_description: 'The hub failed; it is logged.' } : status === 503 ? { error: 'temporarily_unavailable', error_description: CANNOT_SERVE } : { error: 'invalid_request', error_description: e.message })
      }
      return true
    }
    const list = url.pathname === '/projects' || url.pathname === '/projects/'
    const m = /^\/projects\/([^/]+)((?:\/[^/]+)+)\/?$/.exec(url.pathname)
    if (!m && !list) return false
    try {
      if (list) { const [status, body] = await projectsRoute(req); send(status, body); return true }
      if (!validProject(m[1])) no(404, 'No such project.')
      if (req.method !== 'GET' && req.method !== 'POST') no(405, 'GET or POST.')
      const [status, body] = await route(req, res, url, m[1], m[2].split('/').slice(1).map((x) => { try { return decodeURIComponent(x) } catch { no(400, 'A bad address.') } }))
      send(status, body)
    } catch (e) {
      const status = e instanceof ApiError ? e.status : e instanceof StorageError ? 503 : STATUS[e.code] ?? 500 // a storage's error is never the caller's
      if (status === 500) log(`request API: ${e.stack ?? e}`)
      // a storage's own words (a database's host, a file's path) are for the hub's log, never for a caller
      if (status === 503 && !e.keep) log(`request API: the storage cannot serve: ${e.message}`)
      // `keep`: words meant for the caller (Ship's: GitHub could not be read), not a storage's
      send(status, { error: status === 500 ? 'The hub failed; it is logged.' : status === 503 && !e.keep ? CANNOT_SERVE : e.message })
    }
    return true
  }
}
