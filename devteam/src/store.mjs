// The request store (job 2b; on the hub's storage since S1f, DECISIONS 47–48): one project's build requests, each one
// document in the storage's `requests` collection, with its `project`. Any number of hubs, on any number of machines, may
// share the storage: every change is one compare-and-set on one request (storage/index.mjs `mutate`), its rule checked
// again on the request as it is now — so two runners claiming the same request at once get one "claimed" and one
// conflict, never both. No file locks. Numbers come from the storage's counter `requests:<project>`, and each is made
// unique by a document of its own in `request_numbers` (id `reqn:<project>:<n>`), inserted before the request: a number
// already held (by the import of an old file, say) is never stored twice — filing takes the next one.
//
// Every move goes through the rules (requests.mjs): only forward as the work goes; a claim only from filed; ready and
// shipped carry the commit; a stop says whom it is for. Errors are RequestError, with a code the API maps to its answer:
// missing (404), conflict (409: it is no longer in the state the caller expected), invalid (400), broken (503: the store
// cannot serve — a request it cannot read whole and right, or a storage that cannot be reached).
//
// A stored request this version cannot read whole and right is said to be broken, never read as empty or in part: every
// one is checked as it is read. A change that fails anywhere — a rule, a bad request, the write — writes nothing.
// Where one call moves several requests (tidy, closeFinished), each is its own compare-and-set, its rule checked again
// inside: one another hub moved meanwhile is skipped, never moved wrongly.
//
// Before S1f a project's requests were one JSON file in the hub's state folder; `importRequests` copies such a file in
// once (the hub calls it when it opens a project) and renames it requests.json.imported.
//
// Limits: a request keeps its last MAX_UPDATES updates; finished requests stay (archiving them is for later).
import { existsSync, renameSync, rmSync } from 'node:fs'
import { randomBytes } from 'node:crypto'
import { readState } from '../../harness/src/state.mjs'
import { lockHolder } from './fileLock.mjs'
import { mutate, StorageError, setNote, getNote } from './storage/index.mjs'
import { reportProblem, stopGivenFrom, stopWhen, stopFor, stopsToTidy, closesWithoutPull, movesOnWithPull, STATES, STATE_WORD } from './requests.mjs'

export class RequestError extends Error {
  constructor(code, message) { super(message); this.code = code }
}
const fail = (code, message) => { throw new RequestError(code, message) }

export const MAX_WORDS = 4_000
export const MAX_UPDATE_WORDS = 2_000
export const MAX_UPDATES = 500
const MAX_NAME = 100
const COMMIT = /^[0-9a-f]{7,64}$/i
const MACHINE = /^[A-Za-z0-9][\w.-]{0,63}$/
const REQ_ID = /^req_[0-9a-f]{12}$/

const text = (v, max, what) => {
  if (typeof v !== 'string') fail('invalid', `${what}: words expected.`)
  const t = v.trim()
  if (!t) fail('invalid', `${what}: say it in words.`)
  return t.length > max ? t.slice(0, max).replace(/[\uD800-\uDBFF]$/, '') : t // never half a character
}
const iso = (d) => new Date(d).toISOString()
const ISO = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{1,3})?Z$/
const isState = (s) => typeof s === 'string' && STATES.includes(s)
const word = (s) => (isState(s) ? STATE_WORD[s] : 'in a state this version does not know')

/** Why a stored request is not one this version reads — null when it is. */
function entryProblem(r) {
  if (!r || typeof r !== 'object' || Array.isArray(r)) return 'not a request'
  if (typeof r.id !== 'string' || !REQ_ID.test(r.id)) return 'no id'
  if (!Number.isSafeInteger(r.n) || r.n < 1) return 'no number'
  if (!isState(r.state)) return 'no state'
  if (typeof r.words !== 'string' || typeof r.byName !== 'string') return 'no words or asker'
  if (!Array.isArray(r.updates) || r.updates.some((u) => !u || typeof u.words !== 'string' || !isState(u.state) || typeof u.at !== 'string' || !ISO.test(u.at))) return 'bad updates'
  if (typeof r.updatedAt !== 'string' || !ISO.test(r.updatedAt) || typeof r.createdAt !== 'string' || !ISO.test(r.createdAt)) return 'bad dates'
  if (r.commit !== null && typeof r.commit !== 'string') return 'bad commit'
  if (r.stop !== null && (typeof r.stop !== 'object' || !stopGivenFrom(r.stop))) return 'bad stop'
  if (r.claim !== undefined && r.claim !== null && (typeof r.claim !== 'object' || !Number.isSafeInteger(r.claim.k) || r.claim.k < 1 || typeof r.claim.machine !== 'string')) return 'bad claim'
  if (r.claims !== undefined && (!Number.isSafeInteger(r.claims) || r.claims < 0)) return 'bad claims'
  return null
}

/** Storage errors as the API's: a storage that cannot be reached, or cannot be read whole, is broken (503), never a 500. */
async function guard(fn) {
  try { return await fn() } catch (e) {
    if (e instanceof StorageError) fail(e.code === 'duplicate' ? 'conflict' : 'broken', e.message)
    throw e
  }
}
// thrown inside a compare-and-set to leave the request as it is (a rule that no longer holds for a sweep: skipped)
const SKIP = Symbol('skip')
const INDEXES = [[['project', 1], ['state', 1], ['n', 1]], [['project', 1], ['n', 1]]]
const strip = (r) => { const { v, project, ...rest } = r; return rest }

export class RequestStore {
  /**
   * `storage`: an open storage (storage/index.mjs), or a function giving one (a promise: opened when first needed, as the
   * answer store's); `project`: whose requests; `now`: the clock (tests).
   */
  constructor({ storage, project, now = () => new Date() }) {
    if (typeof project !== 'string' || !project) throw new TypeError('A request store is one project\'s.')
    this.open = typeof storage === 'function' ? storage : () => storage
    this.project = project
    this.now = now
  }

  // the indexes a database may keep for the store's finds (adapters without indexes leave them)
  async #parts() { const storage = await guard(() => this.open()); return { storage, c: storage.collection('requests', { indexes: INDEXES }) } }

  /** A stored request, checked: broken when this version cannot read it. */
  #checked(d) {
    const why = entryProblem(d)
    if (why) fail('broken', `The stored request ${typeof d?.id === 'string' ? d.id : '(no id)'} of ${this.project} is not one this version reads (${why}); look at it.`)
    return d
  }

  /** The stored request `ref` (its id or its number) is, with its version; missing when there is none in this project. */
  async #find(c, ref) {
    let d = null
    if (Number.isSafeInteger(ref)) {
      const found = await guard(() => c.find({ where: { project: this.project, n: ref }, limit: 2 }))
      if (found.length > 1) fail('broken', `Two stored requests of ${this.project} are numbered ${ref}; look at them.`)
      d = found[0] ?? null
    } else if (typeof ref === 'string' && REQ_ID.test(ref)) {
      d = await guard(() => c.get(ref))
      if (d && d.project !== this.project) d = null // another project's: as if not there
    }
    return d ? this.#checked(d) : fail('missing', 'There is no such request.')
  }

  /**
   * One request changed by one compare-and-set: `check(r)` — the caller's own (whose claim it is: the API's) — then
   * `fn(r)` check their rules on the request as it is now, and `fn` changes it, or either throws (nothing written). Both
   * run again whenever another writer got there first, so what they checked is what is written over. Returns the
   * request as written; null when `fn` threw SKIP.
   */
  async #change(ref, fn, check = null) {
    if (check !== null && typeof check !== 'function') fail('invalid', 'check: a function of the request.')
    const { c } = await this.#parts()
    const { id } = await this.#find(c, ref)
    try {
      const out = await guard(() => mutate(c, id, async (r) => { this.#checked(r); if (check) await check(strip(structuredClone(r))); fn(r); return r }))
      return out ? strip(out) : fail('missing', 'There is no such request.')
    } catch (e) { if (e === SKIP) return null; throw e }
  }

  #move(r, state, words, extra = {}) {
    const at = iso(this.now())
    r.updates.push({ at, state, words })
    if (r.updates.length > MAX_UPDATES) r.updates.splice(0, r.updates.length - MAX_UPDATES)
    Object.assign(r, extra, { state, updatedAt: at }) // a stop is kept when it moves on: the same stop again is counted
    if (state === 'filed' || state === 'withdrawn' || state === 'shipped') r.claim = null // the claim is over: its session's token with it
  }

  /** This project's requests in `states`, checked, as stored (with versions). */
  async #inStates(states, o = {}) {
    const { c } = await this.#parts()
    return (await guard(() => c.find({ where: { project: this.project, state: { in: states } }, ...o }))).map((d) => this.#checked(d))
  }

  /** A copy of one request, by id or number. */
  async get(ref) { const { c } = await this.#parts(); return strip(await this.#find(c, ref)) }

  /** The open requests and the last three shipped, newest first. */
  async list() {
    const open = await this.#inStates(STATES.filter((s) => s !== 'shipped' && s !== 'withdrawn'))
    const shipped = await this.#inStates(['shipped'], { sort: [['n', -1]], limit: 3 })
    return [...open, ...shipped].sort((a, b) => b.n - a.n).map(strip)
  }

  /** What a runner acts on: filed (to build) and shipping (the owner said ship it), oldest first. */
  async queue() {
    return (await this.#inStates(['filed', 'shipping'], { sort: [['n', 1]] })).map(strip)
  }

  /** Files a request: `words` what to build, `byName` who asked, `via` how it came (voice, phone, a runner…). */
  async file({ words, byName, via = null }) {
    const by = text(byName, MAX_NAME, 'Who asked')
    const said = text(words, MAX_WORDS, 'What to build')
    const how = via === null || via === undefined || via === '' ? null : text(via, MAX_NAME, 'How it came')
    const { storage, c } = await this.#parts()
    const id = `req_${randomBytes(6).toString('hex')}`
    let n = null
    for (let i = 0; i < 50 && n === null; i++) {
      const k = await guard(() => storage.next(`requests:${this.project}`))
      if (await holdNumber(storage, this.project, k, id)) n = k // else held already: the next one
    }
    if (n === null) fail('broken', `No free number for a request of ${this.project}; look at its request_numbers.`)
    const at = iso(this.now())
    const r = { id, project: this.project, n, byName: by, words: said, via: how, state: 'filed', updates: [], commit: null, stop: null, shipBy: null, shipAt: null, withdrawnBy: null, createdAt: at, updatedAt: at }
    return strip(await guard(() => c.insert(r)))
  }

  /** Why an old requests file of this project was left unimported (shown with the list), or null. */
  async importNote() {
    const { storage } = await this.#parts()
    return guard(() => getNote(storage, `requests:${this.project}`))
  }

  /**
   * A runner takes a filed request: only from filed, so of two runners one gets it and the other a conflict. The claim
   * is kept — the machine, the runner's token (`by`), and its count `k` (each claim of a request a new one) — until the
   * request is filed again, withdrawn or shipped: a session's token is good for that claim only.
   */
  async claim(ref, { machine, by = null, check = null } = {}) {
    if (typeof machine !== 'string' || !MACHINE.test(machine)) fail('invalid', 'Which machine: a host name (letters, digits, dot, dash, underscore).')
    if (by !== null && (typeof by !== 'string' || !/^[\w-]{1,64}$/.test(by))) fail('invalid', 'by: the runner token\'s id.')
    return this.#change(ref, (r) => {
      if (r.state !== 'filed') fail('conflict', `It is ${word(r.state)}, not waiting to be picked up.`)
      this.#move(r, 'working', `Picked up by the runner on ${machine}; a build session is starting.`)
      r.claims = (r.claims ?? 0) + 1
      r.claim = { machine, by, k: r.claims, at: r.updatedAt }
    }, check)
  }

  /**
   * The runner's or a session's word: `state`, `words`, `commit` (ready and shipped carry it), `stop` (for blocked: whom it
   * is for, why, the job it waits on), `onlyFrom` (the states the caller expects it in — else conflict), `check` (the
   * caller's own rule on the request as it is when written: whose claim it is).
   */
  async report(ref, { state, words, commit = null, stop = null, onlyFrom = null, check = null } = {}) {
    if (onlyFrom !== null && onlyFrom !== undefined && (!Array.isArray(onlyFrom) || !onlyFrom.length || !onlyFrom.every(isState))) fail('invalid', `onlyFrom: a list of states (${STATES.join(', ')}).`)
    if (!isState(state)) fail('invalid', reportProblem('working', state))
    const said = text(words, MAX_UPDATE_WORDS, 'What was done')
    const sha = commit === null || commit === undefined ? null : typeof commit === 'string' ? commit.trim() : fail('invalid', 'A commit is its hex id.')
    if (sha !== null && !COMMIT.test(sha)) fail('invalid', 'A commit is its hex id.')
    if ((state === 'ready' || state === 'shipped') && !sha) fail('invalid', 'Ready and shipped carry the commit.')
    if (stop !== null && stop !== undefined && !stopGivenFrom(stop)) fail('invalid', 'A stop says whom it is for: owner, runner or waiting.')
    return this.#change(ref, (r) => {
      if (onlyFrom && !onlyFrom.includes(r.state)) fail('conflict', `It is no longer ${onlyFrom.map(word).join(' or ')}: it is ${word(r.state)}.`)
      const problem = reportProblem(r.state, state)
      if (problem) fail('conflict', problem)
      const extra = sha ? { commit: sha } : {}
      if (state === 'blocked') extra.stop = stopWhen(r.stop, stopGivenFrom(stop), said, iso(this.now()))
      this.#move(r, state, said, extra)
    }, check)
  }

  /** The owner's "ship it": ready → shipping. Whether the caller is the owner is the API's to check. */
  async shipIt(ref, { by } = {}) {
    const name = text(by, MAX_NAME, 'Who said ship it')
    return this.#change(ref, (r) => {
      if (r.state !== 'ready') fail('conflict', `It is ${word(r.state)}: only one ready to ship is shipped.`)
      this.#move(r, 'shipping', `${name} said ship it.`, { shipBy: name, shipAt: iso(this.now()) })
    })
  }

  /** A person withdraws a request: any not yet shipping, shipped or withdrawn (once "ship it" is said, it goes). */
  async withdraw(ref, { by, words = null } = {}) {
    const name = text(by, MAX_NAME, 'Who withdrew it')
    const why = words === null || words === undefined || words === '' ? '' : ` ${text(words, MAX_UPDATE_WORDS, 'Why')}`
    return this.#change(ref, (r) => {
      if (r.state === 'shipping' || r.state === 'shipped' || r.state === 'withdrawn') fail('conflict', `It is ${word(r.state)}${r.state === 'shipping' ? ': ship it was said' : ' already'}.`)
      this.#move(r, 'withdrawn', `Withdrawn by ${name}.${why}`, { withdrawnBy: name })
    })
  }

  /**
   * The runner's own stops, handled (requests.mjs `stopsToTidy`): refiled, or set aside (withdrawn, saying why, by nobody).
   * `merged`: { requests: [n], pulls: [n] } merged since. Returns the actions taken — each request its own compare-and-set,
   * planned again on the request as it is then: one another hub moved meanwhile is left out.
   */
  async tidy({ merged = { requests: [], pulls: [] }, usagePaused = false } = {}) {
    const now = this.now()
    const plan = stopsToTidy(await this.#inStates(['blocked'], { sort: [['n', 1]] }), merged, now, { usagePaused })
    const done = []
    for (const a of plan) {
      const out = await this.#change(a.id, (r) => {
        const again = stopsToTidy([r], merged, now, { usagePaused })[0]
        if (!again || again.do !== a.do || again.words !== a.words) throw SKIP
        this.#move(r, a.do === 'refile' ? 'filed' : 'withdrawn', a.words, a.do === 'refile' ? {} : { withdrawnBy: null })
      }).catch((e) => { if (e instanceof RequestError && e.code === 'missing') return null; throw e })
      if (out) done.push(a)
    }
    return done
  }

  /**
   * A stopped or ready request built again fresh (a stuck pull request, a session ended by usage): back to filed with why.
   * Only from blocked — and then only the runner's own stop — or ready; the owner's question and a wait are never moved.
   */
  async refile(ref, { words, check = null } = {}) {
    const said = text(words, MAX_UPDATE_WORDS, 'Why it is built again')
    return this.#change(ref, (r) => {
      if (r.state !== 'blocked' && r.state !== 'ready') fail('conflict', `It is ${word(r.state)}: only a stuck or ready one is built again.`)
      if (r.state === 'blocked' && stopFor(r) !== 'runner') fail('conflict', 'It is stopped for an answer or another job, not by the runner: it is left as it is.')
      this.#move(r, 'filed', said)
    }, check)
  }

  /**
   * A stopped request whose pull request `pull` is open moves on to ready (requests.mjs `movesOnWithPull`): a pull request
   * opened by hand, or by the runner from a saved body. Returns the request, or null when it stays.
   */
  async moveOnWithPull(ref, { pull, commit, check = null } = {}) {
    if (!Number.isSafeInteger(pull) || pull < 1) fail('invalid', 'Which pull request: its number.')
    if (typeof commit !== 'string' || !COMMIT.test(commit.trim())) fail('invalid', 'A commit is its hex id.')
    return this.#change(ref, (r) => {
      if (!movesOnWithPull(r, pull)) throw SKIP
      this.#move(r, 'ready', `Pull request #${pull} is open.`, { commit: commit.trim() })
    }, check)
  }

  /**
   * Requests that finished with no pull request, closed as shipped (requests.mjs `closesWithoutPull`). `pulled`: the
   * request ids and numbers any pull request names. `only`: the one whose session just ended (at once). Returns the
   * numbers closed — each its own compare-and-set, the rule checked again on the request as it is then.
   */
  async closeFinished({ pulled, only = null } = {}) {
    const now = this.now()
    const ended = only !== null
    const ready = (await this.#inStates(['ready'], { sort: [['n', 1]] })).filter((r) => !ended || r.id === only || r.n === only)
    const closed = []
    for (const r of ready) {
      if (!closesWithoutPull(r, pulled, now, { ended })) continue
      const out = await this.#change(r.id, (x) => {
        const w = closesWithoutPull(x, pulled, now, { ended })
        if (!w) throw SKIP
        this.#move(x, 'shipped', w)
      }).catch((e) => { if (e instanceof RequestError && e.code === 'missing') return null; throw e })
      if (out) closed.push(out.n)
    }
    return closed
  }
}

/** Holds number `n` of `project` for the request `id`: true when it is that request's (now, or from an earlier run). */
async function holdNumber(storage, project, n, id) {
  const c = storage.collection('request_numbers')
  try { await guard(() => c.insert({ id: `reqn:${project}:${n}`, request: id })); return true } catch (e) {
    if (!(e instanceof RequestError && e.code === 'conflict')) throw e
  }
  return (await guard(() => c.get(`reqn:${project}:${n}`)))?.request === id
}

/** Keeps, or clears, the note that an old file was left unimported (the owner sees it with the requests). */
const noteImport = (storage, key, note) => guard(() => setNote(storage, key, note))

/**
 * The one-time import of a project's requests file from before S1f (`file`, version 1: { version, next, requests }) into
 * the storage. The counter is moved past the file's numbers first, so from then on a request filed by any hub takes a
 * number after them. Then each of the file's numbers is held for its request (`request_numbers`); unless one is held by
 * another request (a history of its own, or one a hub numbered before the counter moved, whenever its write lands), the
 * file's requests are copied in — those an import cut off midway already copied are left, so it is safe to run again —
 * and the file is renamed `<file>.imported`. Ids, numbers and everything else are kept. A skipped import is kept as a
 * note (`importNote`, shown with the requests) until one succeeds. The counter moves one number at a time (the storage's
 * interface has no jump), and a run again after one cut off midway uses up one number (the counter is already past). Returns { imported } (how many copied), or
 * { skipped: why } when it leaves the file, or null when there is no file. A file it cannot read whole and right is
 * broken (said, never read in part); one an older hub still has open (its lock held by a live process) is locked.
 */
export async function importRequests({ storage, project, file }) {
  if (!existsSync(file)) return null
  const lock = `${file}.lock`
  const holder = existsSync(lock) ? lockHolder(lock) : null
  const alive = (pid) => { try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' } }
  if (holder && holder !== process.pid && alive(holder)) fail('locked', `An older hub (pid ${holder}) still has ${file} open; stop it, then this one imports the file.`)
  const read = readState(file)
  const bad = (why) => fail('broken', `${file} is not a requests file this version imports (${why}); look at it`)
  if (read.state === 'missing') return null
  if (read.state === 'broken') bad(read.why)
  const v = read.value
  if (!v || typeof v !== 'object' || v.version !== 1 || !Number.isSafeInteger(v.next) || v.next < 1 || !Array.isArray(v.requests)) bad('its top')
  const ids = new Set(), ns = new Set()
  for (const [i, r] of v.requests.entries()) {
    const why = entryProblem(r)
    if (why) bad(`entry ${i}: ${why}`)
    if (ids.has(r.id) || ns.has(r.n)) bad(`entry ${i}: a second request ${ids.has(r.id) ? r.id : r.n}`)
    ids.add(r.id); ns.add(r.n)
    if (r.n >= v.next) bad(`entry ${i}: numbered ${r.n}, but the next number is ${v.next}`)
  }
  const s = await guard(() => (typeof storage === 'function' ? storage() : storage))
  const c = s.collection('requests')
  const top = v.next - 1
  if (top > 0) for (let n = 0; n < top;) n = await guard(() => s.next(`requests:${project}`))
  // only after the counter moved: a request numbered before it may hold one of the file's numbers
  const skip = async (why) => {
    await noteImport(s, `requests:${project}`, `An older requests file of ${project} on one hub was not imported: ${why}. It is left beside the hub's state for a person to look at.`)
    return { skipped: `${why}; ${file} is left as it is for a person to look at` }
  }
  const held = []
  for (const r of v.requests) if (!(await holdNumber(s, project, r.n, r.id))) held.push(r.n)
  if (held.length) return skip(`the storage already holds other requests numbered ${held.join(', ')}`)
  const stored = await guard(() => c.find({ where: { project } }))
  const foreign = stored.filter((d) => !ids.has(d.id) && !(Number.isSafeInteger(d.n) && d.n > top))
  if (foreign.length) return skip(`the storage already holds ${foreign.length} other request(s) numbered up to ${top}`)
  let imported = 0
  for (const r of v.requests) {
    const { project: _p, v: _v, ...body } = r
    try { await guard(() => c.insert({ ...body, project })); imported++ } catch (e) { if (!(e instanceof RequestError && e.code === 'conflict')) throw e } // copied by an earlier run
  }
  await noteImport(s, `requests:${project}`, null)
  try { renameSync(file, `${file}.imported`) } catch (e) { if (e.code !== 'ENOENT') throw e } // another importer renamed it first
  if (holder && (holder === process.pid || !alive(holder))) rmSync(lock, { force: true })
  return { imported }
}
