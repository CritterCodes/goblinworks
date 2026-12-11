// The hub's request API (job 2c): each project's requests over HTTP, under /projects/<name>/. Who may do what
// (DECISIONS 40, 2026-12-10; "ship it" is the owner's alone):
//
//   GET  /requests                    the list                      owner, filer, runner
//   GET  /requests/queue              filed and shipping, oldest first   owner, runner
//   GET  /requests/<id or n>          one                           owner, filer, runner, its session
//   POST /requests                    file one {words, byName?, via?}    owner, filer (a filer files as itself)
//   POST /requests/<ref>/claim        take a filed one; answers its session token   runner (as its own machine)
//   POST /requests/<ref>/report       {state: working|blocked|ready, words, commit?, stop?, onlyFrom?}   owner, runner, its session
//   POST /requests/<ref>/ship         ready → shipping              owner
//   POST /requests/<ref>/withdraw     {words?}                      owner, the filer that filed it
//   POST /requests/<ref>/refile       {words}                       owner, runner
//   POST /requests/<ref>/move-on      {pull, commit}                runner
//   POST /runner/tidy                 {merged, usagePaused}         runner
//   POST /runner/close-finished       {pulled, only?}               runner
//
// The projects (S1c, for the Goblinworks MCP; S1d, for the app's Questions page):
//   GET  /projects                    the projects this token may act on, each with whether it keeps a questions board
//                                     here, and who it is: { you, projects: [{ name, board }] }
//                                     owner, filer, runner (a session: no)
//
// The questions board (S1b; the register is read from the project's main, answers kept until recorded in the docs;
// each answer says whether it is `yours`, the caller's to take back):
//   GET  /questions                   open and parked, each with its answers     owner, filer, runner
//   GET  /questions/<Q n>             one (a closed one too)                     owner, filer, runner
//   POST /questions/<Q n>/answers     {stance?, words, via?}                     owner (teammates: not decided — OPEN-QUESTIONS)
//   GET  /answers[?unrecorded=1]      the answers; unrecorded with the records prompt   owner, runner
//   POST /answers/<id>/take-back      before it is written into the docs         its giver
//
// Errors: 400 a bad ask, 401 no or a withdrawn token (or a session's claim that is over), 408 a body too slow, 403 not this caller's to do, 404 no such project or request, 409 the
// request moved on (a claim another runner won), 413 too big, 429 too many, 503 the store cannot serve (broken: a storage
// that cannot be reached or read whole; locked: an older hub still holds the project's file being imported). A report sent again with the same x-report-id and the same words (the report command's retries) is saved once
// and answered with the request as it is — for ten minutes, in this hub's memory (a retry after a hub restart can repeat
// an update). A runner acts only on what its own machine holds.
import { createHash, timingSafeEqual } from 'node:crypto'
import { checkSessionToken, sessionToken, validProject } from './tokens.mjs'
import { recordsPrompt } from './records.mjs'
import { RequestError } from './store.mjs'
import { StorageError } from './storage/index.mjs'

const STATUS = { invalid: 400, missing: 404, forbidden: 403, conflict: 409, broken: 503, locked: 503, down: 503 }
const BODY_LIMIT = 64 * 1024
const CANNOT_SERVE = 'The hub\'s storage cannot serve just now; try again later (the cause is in the hub\'s log).'
const REPORT_STATES = ['working', 'blocked', 'ready']
const DEDUP_MS = 10 * 60_000, DEDUP_MAX = 2000
// writes per caller: 120 a minute; a filer's new requests: 30 an hour (a runaway program, not a person, hits these)
const WRITES = { per: 60_000, max: 120 }, READS = { per: 60_000, max: 600 }, FILES = { per: 3_600_000, max: 30 }

class ApiError extends Error { constructor(status, message) { super(message); this.status = status } }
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
 * (it may throw the store's errors); `owner`: { token, name }; `secret`: the hub's secret for session tokens.
 * Returns `handle(req, res, url)`: true when it answered (the path is under /projects/), false to leave it to others.
 */
export function createRequestsApi({ book, listProjects = () => [], storeFor, boardFor = () => null, owner, secret, now = () => Date.now(), log = () => {} }) {
  if (!owner?.token || !secret) throw new Error('The request API needs the owner token and the hub secret.')
  const ownerHash = sha(owner.token)
  const seen = new Map() // x-report-id → the answer given
  const counts = new Map() // caller → times of its writes / files

  const tooMany = (key, rule) => {
    const t = now(), xs = (counts.get(key) ?? []).filter((x) => t - x < rule.per)
    if (xs.length >= rule.max) { counts.set(key, xs); return true }
    xs.push(t); counts.set(key, xs)
    if (counts.size > 5000) for (const [k, v] of counts) if (!v.length || t - v.at(-1) > FILES.per) counts.delete(k)
    return false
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
    return { role: t.role, name: t.name, machine: t.machine, tokenId: t.id, projects: t.projects, key: `token:${t.id}` }
  }
  const only = (who, roles, what) => { if (!roles.includes(who.role)) no(403, `${what} is not for ${who.role === 'session' ? 'a build session' : `a ${who.role} token`}.`) }
  const refOf = (s) => (/^\d{1,9}$/.test(s) ? Number(s) : /^req_[0-9a-f]{12}$/.test(s) ? s : no(400, 'A request: its number or its id.'))

  async function route(req, res, url, project, rest) {
    const who = await caller(req, project)
    const write = req.method === 'POST'
    if (write && tooMany(`w:${who.key}`, WRITES)) no(429, 'Too many in a minute; wait a little.')
    if (!write && tooMany(`r:${who.key}`, READS)) no(429, 'Too many reads in a minute; wait a little.')
    const [a0] = rest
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
        only(who, ['owner', 'filer', 'runner'], 'The list')
        // the owner also hears of an old requests file left unimported (its note), until an import succeeds
        const note = who.role === 'owner' && typeof store.importNote === 'function' ? await store.importNote() : null
        return [200, { requests: await store.list(), ...(note ? { note } : {}) }]
      }
      if (write) {
        only(who, ['owner', 'filer'], 'Filing')
        if (who.role === 'filer' && tooMany(`f:${who.key}`, FILES)) no(429, 'Thirty requests in an hour from this token; the rest wait an hour.')
        const r = who.role === 'owner'
          ? await store.file({ words: body.words, byName: body.byName ?? owner.name, via: typeof body.via === 'string' && /^token:/i.test(body.via.trim()) ? no(400, 'via: how it came (voice, phone…), not a token.') : body.via ?? null })
          : await store.file({ words: body.words, byName: who.name, via: `token:${who.tokenId}` })
        log(`request #${r.n} filed in ${project} by ${r.byName}`)
        return [201, { request: r }]
      }
    }
    if (a === 'requests' && b === 'queue' && c === undefined && req.method === 'GET') { only(who, ['owner', 'runner'], 'The queue'); return [200, { requests: await store.queue() }] }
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
      if (c === undefined && req.method === 'GET') { only(who, ['owner', 'filer', 'runner', 'session'], 'Reading it'); await own(); return [200, { request: await store.get(ref) }] }
      if (!write || rest.length !== 3) no(404, 'No such address.')
      if (c === 'claim') {
        only(who, ['runner'], 'Claiming')
        if (body.machine !== undefined && body.machine !== who.machine) no(403, `This token is the runner on ${who.machine}; it claims only as that machine.`)
        // its token still live when the claim is written: checked inside the store's compare-and-set
        const live = async () => { if (!(await book.live(who.tokenId))) no(401, 'That token was withdrawn.') }
        const r = await store.claim(ref, { machine: who.machine, by: who.tokenId, check: live })
        log(`request #${r.n} in ${project} claimed by ${who.machine}`)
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
        const answer = [200, { request: r }]
        if (key) {
          seen.set(key, { at: now() })
          for (const [k, v] of seen) { if (seen.size <= DEDUP_MAX && now() - v.at < DEDUP_MS) break; seen.delete(k) } // oldest first
        }
        return answer
      }
      if (c === 'ship') { only(who, ['owner'], 'Ship it'); const r = await store.shipIt(ref, { by: owner.name }); log(`request #${r.n} in ${project}: ship it`); return [200, { request: r }] }
      if (c === 'withdraw') {
        only(who, ['owner', 'filer'], 'Withdrawing')
        if (who.role === 'filer' && (await store.get(ref)).via !== `token:${who.tokenId}`) no(403, 'A filer withdraws only what it filed.')
        return [200, { request: await store.withdraw(ref, { by: who.name, words: body.words ?? null }) }]
      }
      if (c === 'refile') { only(who, ['owner', 'runner'], 'Building it again'); await own(); return [200, { request: await store.refile(ref, { words: body.words, check }) }] }
      if (c === 'move-on') { only(who, ['runner'], 'Moving it on'); await own(); return [200, { request: await store.moveOnWithPull(ref, { pull: body.pull, commit: body.commit, check }) }] }
    }
    if (a === 'runner' && write && rest.length === 2) {
      only(who, ['runner'], 'The runner\'s tidying')
      if (b === 'tidy') return [200, { done: await store.tidy({ merged: body.merged ?? undefined, usagePaused: body.usagePaused === true }) }]
      if (b === 'close-finished') {
        if (!body.pulled || typeof body.pulled !== 'object' || !Array.isArray(body.pulled.ids) || !Array.isArray(body.pulled.ns)) no(400, 'pulled: { ids: [...], ns: [...] }.')
        return [200, { closed: await store.closeFinished({ pulled: body.pulled, only: body.only ?? null }) }]
      }
    }
    no(404, 'No such address.')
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
    if (route === 'board') only(who, ['owner', 'filer', 'runner'], 'The board')
    if (route === 'question') only(who, ['owner', 'filer', 'runner'], 'Reading a question')
    if (route === 'answer') only(who, ['owner'], 'Answering')
    if (route === 'answers') only(who, ['owner', 'runner'], 'The answers')
    if (route === 'take-back' && !/^ans_[0-9a-f]{12}$/.test(b)) no(400, 'An answer: its id.')
    const qid = (s) => (/^Q[1-9]\d{0,8}$/.test(s) ? s : no(400, 'A question: Q and its number.'))
    if (route === 'question' || route === 'answer') qid(b)
    const step = async (fn) => { try { return await fn() } catch (e) { if (e instanceof RequestError) no(STATUS[e.code] ?? 503, e.message); throw e } }
    const view = await step(() => board.read())
    const rec = view.recorded
    const mine = who.role === 'owner' ? 'owner' : who.key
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
      const via = body.via === undefined || body.via === null ? null : typeof body.via === 'string' && !/^token:/i.test(body.via.trim()) ? body.via : no(400, 'via: how it came (voice, phone, mcp:<app>), not a token.')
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

  return async function handle(req, res, url) {
    const list = url.pathname === '/projects' || url.pathname === '/projects/'
    const m = /^\/projects\/([^/]+)((?:\/[^/]+)+)\/?$/.exec(url.pathname)
    if (!m && !list) return false
    const send = (status, obj) => { if (!res.headersSent) { res.writeHead(status, { 'content-type': 'application/json', 'cache-control': 'no-store' }); res.end(JSON.stringify(obj)) } }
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
      if (status === 503) log(`request API: the storage cannot serve: ${e.message}`)
      send(status, { error: status === 500 ? 'The hub failed; it is logged.' : status === 503 ? CANNOT_SERVE : e.message })
    }
    return true
  }
}
