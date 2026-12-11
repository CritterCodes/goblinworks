// The request store (job 2b): one project's build requests, in one JSON file in the hub's state folder, written whole
// (harness state files). The hub (2c) is its one writer: the store holds a lock file beside it for as long as it is open,
// so a second hub on the same project fails at the start instead of losing the first one's writes. Inside the one
// process every change is synchronous — read, check, write — so two runners claiming the same request at once get one
// "claimed" and one conflict, never both.
//
// Every move goes through the rules (requests.mjs): only forward as the work goes; a claim only from filed; ready and
// shipped carry the commit; a stop says whom it is for. Errors are RequestError, with a code the API maps to its answer:
// missing (404), conflict (409: it is no longer in the state the caller expected), invalid (400), broken, locked and
// closed (503: the store cannot serve).
//
// A file it cannot read whole and right is said to be broken, never read as empty or in part: every entry is checked
// when it opens. A change that fails anywhere — a rule, a bad entry, the write — leaves memory and the file as they were.
//
// Limits: the lock's holder is checked by pid only — a pid the system gave to another process keeps an old lock until
// it is removed by hand (the error says which file). A request keeps its last MAX_UPDATES updates; finished requests stay
// in the file (archiving them is for later, when the file grows large).
import { mkdirSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'
import { takeLock, releaseLock } from './fileLock.mjs'
import { readState, writeState } from '../../harness/src/state.mjs'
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
const KEY = /^[\w.:-]{1,128}$/
const QUESTION = /^Q[1-9]\d{0,8}$/
/** The hub's question mark: a list of question ids (Q5), at least one. */
const questionsIn = (v) => (Array.isArray(v) && v.length && v.length <= 50 && v.every((q) => typeof q === 'string' && QUESTION.test(q)) ? [...new Set(v)] : fail('invalid', 'waitsOn: the open questions it waits on (Q5, …).'))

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
  if (typeof r.id !== 'string' || !/^req_[0-9a-f]{12}$/.test(r.id)) return 'no id'
  if (!Number.isSafeInteger(r.n) || r.n < 1) return 'no number'
  if (!isState(r.state)) return 'no state'
  if (typeof r.words !== 'string' || typeof r.byName !== 'string') return 'no words or asker'
  if (!Array.isArray(r.updates) || r.updates.some((u) => !u || typeof u.words !== 'string' || !isState(u.state) || typeof u.at !== 'string' || !ISO.test(u.at))) return 'bad updates'
  if (typeof r.updatedAt !== 'string' || !ISO.test(r.updatedAt) || typeof r.createdAt !== 'string' || !ISO.test(r.createdAt)) return 'bad dates'
  if (r.commit !== null && typeof r.commit !== 'string') return 'bad commit'
  if (r.stop !== null && (typeof r.stop !== 'object' || !stopGivenFrom(r.stop))) return 'bad stop'
  if (r.claim !== undefined && r.claim !== null && (typeof r.claim !== 'object' || !Number.isSafeInteger(r.claim.k) || r.claim.k < 1 || typeof r.claim.machine !== 'string')) return 'bad claim'
  if (r.claims !== undefined && (!Number.isSafeInteger(r.claims) || r.claims < 0)) return 'bad claims'
  for (const k of ['key', 'openKey']) if (r[k] !== undefined && r[k] !== null && (typeof r[k] !== 'string' || !KEY.test(r[k]))) return `bad ${k}`
  if (r.waitsOn !== undefined && r.waitsOn !== null && (!Array.isArray(r.waitsOn) || !r.waitsOn.length || !r.waitsOn.every((q) => typeof q === 'string' && QUESTION.test(q)))) return 'bad waitsOn'
  if (r.startedAt !== undefined && r.startedAt !== null && (typeof r.startedAt !== 'string' || !Number.isFinite(Date.parse(r.startedAt)))) return 'bad startedAt'
  if (r.editedOnMain !== undefined && r.editedOnMain !== null && (typeof r.editedOnMain !== 'string' || !KEY.test(r.editedOnMain))) return 'bad editedOnMain'
  return null
}

export class RequestStore {
  /** `file`: the project's requests file. `now`: the clock (tests). Throws when the file is broken or another process holds it. */
  constructor({ file, now = () => new Date() }) {
    this.path = file
    this.now = now
    this.lock = `${file}.lock`
    mkdirSync(dirname(file), { recursive: true })
    try { takeLock(this.lock, this.path) } catch (e) { if (e.code === 'locked') fail('locked', e.message); throw e }
    this.locked = true
    try {
      const read = readState(file)
      if (read.state === 'broken') fail('broken', read.why)
      const v = read.state === 'ok' ? read.value : { version: 1, next: 1, requests: [] }
      const bad = (why) => fail('broken', `${file} is not a requests file this version reads (${why}); look at it`)
      if (!v || typeof v !== 'object' || v.version !== 1 || !Number.isSafeInteger(v.next) || v.next < 1 || !Array.isArray(v.requests)) bad('its top')
      const ids = new Set(); const ns = new Set()
      for (const [i, r] of v.requests.entries()) {
        const why = entryProblem(r)
        if (why) bad(`entry ${i}: ${why}`)
        if (ids.has(r.id) || ns.has(r.n)) bad(`entry ${i}: a second request ${ids.has(r.id) ? r.id : r.n}`)
        ids.add(r.id); ns.add(r.n)
        if (r.n >= v.next) bad(`entry ${i}: numbered ${r.n}, but the next number is ${v.next}`)
      }
      this.data = v
    } catch (e) { this.close(); throw e }
  }

  /** Lets go of the file; the store is unusable afterwards. */
  close() {
    if (!this.locked) return
    releaseLock(this.lock)
    this.locked = false
  }

  #open() { if (!this.locked) fail('closed', 'The store is closed.') }

  /** One change, whole or not at all: `fn` changes this.data; anything it throws, or a failed write, puts it back. */
  #transact(fn) {
    this.#open()
    const before = structuredClone(this.data)
    try {
      const out = fn()
      writeState(this.path, this.data)
      return structuredClone(out)
    } catch (e) { this.data = before; throw e }
  }

  #find(ref) {
    const rs = this.data.requests
    const r = Number.isSafeInteger(ref) ? rs.find((x) => x.n === ref) : typeof ref === 'string' ? rs.find((x) => x.id === ref) : undefined
    return r ?? fail('missing', 'There is no such request.')
  }

  #move(r, state, words, extra = {}) {
    const at = iso(this.now())
    r.updates.push({ at, state, words })
    if (r.updates.length > MAX_UPDATES) r.updates.splice(0, r.updates.length - MAX_UPDATES)
    Object.assign(r, extra, { state, updatedAt: at }) // a stop is kept when it moves on: the same stop again is counted
    r.waitsOn = extra.waitsOn ?? null // the hub's mark lives only on its own waiting stop: any other move drops it
    if ((state === 'ready' || state === 'shipped') && r.stop && 'since' in r.stop) { r.stop = { ...r.stop }; delete r.stop.since } // a run of "later" stops ends
    if (state === 'filed' || state === 'withdrawn' || state === 'shipped') r.claim = null // the claim is over: its session's token with it
  }

  /** A copy of one request, by id or number. */
  get(ref) { this.#open(); return structuredClone(this.#find(ref)) }

  /** The open requests and the last three shipped, newest first. */
  list() {
    this.#open()
    const rs = this.data.requests
    const open = rs.filter((r) => r.state !== 'shipped' && r.state !== 'withdrawn')
    const shipped = rs.filter((r) => r.state === 'shipped').sort((a, b) => b.n - a.n).slice(0, 3)
    return structuredClone([...open, ...shipped].sort((a, b) => b.n - a.n))
  }

  /** The request filed under `key` (S1e: a ready-list row's words), in any state, or null. */
  byKey(key) { this.#open(); const r = this.data.requests.find((x) => x.key === key); return r ? structuredClone(r) : null }

  /** What a runner acts on: filed (to build) and shipping (the owner said ship it), oldest first. */
  queue() {
    this.#open()
    return structuredClone(this.data.requests.filter((r) => r.state === 'filed' || r.state === 'shipping').sort((a, b) => a.n - b.n))
  }

  /**
   * Files a request: `words` what to build, `byName` who asked, `via` how it came (voice, phone, a runner…). `key`: filed
   * once ever under it; `openKey`: one request at a time that is not shipped or withdrawn (S1e: a ready-list row, so two
   * runners never file one row twice — conflict names the request that has it). The storage-backed store keeps the same
   * two rules atomically (README: the reservation design). `waiting` and `waitsOn` (the hub's, S1e): filed already stopped
   * for the owner, with those words, on those open questions — no runner can claim it until the hub sends it back once
   * main has them closed. `waitsOn` is the hub's mark: no report sets or clears it.
   */
  file(args) {
    const a = this.#checkNew(args)
    return this.#transact(() => this.#add(a))
  }

  /**
   * An edited ready-list row (S1e review 2): the new words filed and the old request (`ref`, filed or stopped) withdrawn,
   * saying `why` — both or neither, the new words checked before anything moves. `working`: the hub's row check may
   * replace one just claimed, whose session has not started (its claim ends with it).
   */
  fileReplacing(ref, args, why, { working = false } = {}) {
    const a = this.#checkNew(args)
    const said = text(why, MAX_UPDATE_WORDS, 'Why it is withdrawn')
    return this.#transact(() => {
      const old = this.#find(ref)
      if (old.state !== 'filed' && old.state !== 'blocked' && !(working && old.state === 'working')) fail('conflict', `Request ${old.n} is ${word(old.state)}: the edit waits for it.`)
      if (old.startedAt) fail('conflict', `Request ${old.n}'s session has run: it is never replaced (its branch was built on the old words).`)
      this.#move(old, 'withdrawn', said, { withdrawnBy: a.by })
      return this.#add(a, old.id)
    })
  }

  #checkNew({ words, byName, via = null, key = null, openKey = null, waiting = null, waitsOn = null } = {}) {
    const by = text(byName, MAX_NAME, 'Who asked')
    const said = text(words, MAX_WORDS, 'What to build')
    const how = via === null || via === undefined || via === '' ? null : text(via, MAX_NAME, 'How it came')
    for (const [k, v] of [['key', key], ['openKey', openKey]]) if (v !== null && (typeof v !== 'string' || !KEY.test(v))) fail('invalid', `${k}: letters, digits and . _ : - (up to 128).`)
    const wait = waiting === null || waiting === undefined ? null : text(waiting, MAX_UPDATE_WORDS, 'What it waits on')
    const marks = waitsOn === null || waitsOn === undefined ? null : questionsIn(waitsOn)
    if (marks && !wait) fail('invalid', 'waitsOn goes with the words of its stop (waiting).')
    return { by, said, how, key, openKey, wait, marks }
  }

  /** Inside a transaction: the new request, after the key rules (`except`: a request being replaced does not hold its row). */
  #add({ by, said, how, key, openKey, wait, marks }, except = null) {
    const had = key !== null && this.data.requests.find((x) => x.key === key)
    const open = openKey !== null && this.data.requests.find((x) => x.id !== except && x.openKey === openKey && x.state !== 'shipped' && x.state !== 'withdrawn')
    if (had || open) { const x = had || open; fail('conflict', `It is filed already: request ${x.n} (${word(x.state)}).`) }
    const at = iso(this.now())
    const r = { id: `req_${randomBytes(6).toString('hex')}`, n: this.data.next, byName: by, words: said, via: how, key, openKey, waitsOn: null, startedAt: null, editedOnMain: null, state: 'filed', updates: [], commit: null, stop: null, shipBy: null, shipAt: null, withdrawnBy: null, createdAt: at, updatedAt: at }
    if (wait) { r.stop = stopWhen(null, { for: 'owner', why: 'waiting' }, wait, at); r.state = 'blocked'; r.updates.push({ at, state: 'blocked', words: wait }); r.waitsOn = marks }
    this.data.requests.push(r)
    this.data.next++
    return r
  }

  /**
   * S1e review 5: the hub marks that a request's session is starting (its row check said go). Kept for good: a session
   * that ran may have pushed a branch or opened a pull request, so its request is never replaced by an edited row.
   */
  started(ref) {
    return this.#transact(() => {
      const r = this.#find(ref)
      if (r.state !== 'working') fail('conflict', `It is ${word(r.state)}: only a claimed one starts.`)
      if (!r.startedAt) r.startedAt = iso(this.now())
      return r
    })
  }

  /**
   * S1e reviews 5–6: a ready row edited on main after its request's session ran — the request is left as it is, in any
   * open state, with a note for the owner, once for each set of new words (`key`). Its state, stop and time are not changed.
   */
  noteEdited(ref, { key, words } = {}) {
    if (typeof key !== 'string' || !KEY.test(key)) fail('invalid', 'key: the edited row\'s key.')
    const said = text(words, MAX_UPDATE_WORDS, 'The note')
    return this.#transact(() => {
      const r = this.#find(ref)
      if (r.editedOnMain === key) fail('conflict', `Request ${r.n} has been told of that edit already.`)
      r.updates.push({ at: iso(this.now()), state: r.state, words: said })
      if (r.updates.length > MAX_UPDATES) r.updates.splice(0, r.updates.length - MAX_UPDATES)
      r.editedOnMain = key
      return r
    })
  }

  /** S1e review 7: the row is back to the words its request was built on — the edit's mark cleared, saying so. */
  clearEdited(ref, { words } = {}) {
    const said = text(words, MAX_UPDATE_WORDS, 'The note')
    return this.#transact(() => {
      const r = this.#find(ref)
      if (!r.editedOnMain) fail('conflict', `Request ${r.n} has no edit on record.`)
      r.updates.push({ at: iso(this.now()), state: r.state, words: said })
      if (r.updates.length > MAX_UPDATES) r.updates.splice(0, r.updates.length - MAX_UPDATES)
      r.editedOnMain = null
      return r
    })
  }

  /**
   * The hub stops a ready-list row's request on open questions it found on main (S1e review 2: before its session starts):
   * filed or working → blocked for the owner, with the hub's mark; the claim is over, so its session's token with it.
   * Also one it stopped so already, when the row's open questions change on main (S1e review 3): the mark kept up to date.
   */
  waitOn(ref, { waitsOn, words } = {}) {
    const marks = questionsIn(waitsOn)
    const said = text(words, MAX_UPDATE_WORDS, 'What it waits on')
    return this.#transact(() => {
      const r = this.#find(ref)
      const marked = r.state === 'blocked' && Array.isArray(r.waitsOn) && r.waitsOn.length > 0 // its questions changed on main: the mark kept up to date
      if (r.state !== 'filed' && r.state !== 'working' && !marked) fail('conflict', `It is ${word(r.state)}: only one not yet built, or one the hub stopped on a question, is stopped on a question.`)
      this.#move(r, 'blocked', said, { stop: stopWhen(r.stop, { for: 'owner', why: 'waiting' }, said, iso(this.now())), waitsOn: marks, claim: null })
      return r
    })
  }

  /**
   * A runner takes a filed request: only from filed, so of two runners one gets it and the other a conflict. The claim
   * is kept — the machine, the runner's token (`by`), and its count `k` (each claim of a request a new one) — until the
   * request is filed again, withdrawn or shipped: a session's token is good for that claim only.
   */
  claim(ref, { machine, by = null } = {}) {
    if (typeof machine !== 'string' || !MACHINE.test(machine)) fail('invalid', 'Which machine: a host name (letters, digits, dot, dash, underscore).')
    if (by !== null && (typeof by !== 'string' || !/^[\w-]{1,64}$/.test(by))) fail('invalid', 'by: the runner token\'s id.')
    return this.#transact(() => {
      const r = this.#find(ref)
      if (r.state !== 'filed') fail('conflict', `It is ${word(r.state)}, not waiting to be picked up.`)
      this.#move(r, 'working', `Picked up by the runner on ${machine}; a build session is starting.`)
      r.claims = (r.claims ?? 0) + 1
      r.claim = { machine, by, k: r.claims, at: r.updatedAt }
      return r
    })
  }

  /**
   * The runner's or a session's word: `state`, `words`, `commit` (ready and shipped carry it), `stop` (for blocked: whom it
   * is for, why, the job it waits on), `onlyFrom` (the states the caller expects it in — else conflict).
   */
  report(ref, { state, words, commit = null, stop = null, onlyFrom = null } = {}) {
    if (onlyFrom !== null && onlyFrom !== undefined && (!Array.isArray(onlyFrom) || !onlyFrom.length || !onlyFrom.every(isState))) fail('invalid', `onlyFrom: a list of states (${STATES.join(', ')}).`)
    if (!isState(state)) fail('invalid', reportProblem('working', state))
    const said = text(words, MAX_UPDATE_WORDS, 'What was done')
    const sha = commit === null || commit === undefined ? null : typeof commit === 'string' ? commit.trim() : fail('invalid', 'A commit is its hex id.')
    if (sha !== null && !COMMIT.test(sha)) fail('invalid', 'A commit is its hex id.')
    if ((state === 'ready' || state === 'shipped') && !sha) fail('invalid', 'Ready and shipped carry the commit.')
    if (stop !== null && stop !== undefined && !stopGivenFrom(stop)) fail('invalid', 'A stop says whom it is for: owner, runner or waiting.')
    return this.#transact(() => {
      const r = this.#find(ref)
      if (onlyFrom && !onlyFrom.includes(r.state)) fail('conflict', `It is no longer ${onlyFrom.map(word).join(' or ')}: it is ${word(r.state)}.`)
      const problem = reportProblem(r.state, state)
      if (problem) fail('conflict', problem)
      const extra = sha ? { commit: sha } : {}
      if (state === 'blocked') extra.stop = stopWhen(r.stop, stopGivenFrom(stop), said, iso(this.now()))
      this.#move(r, state, said, extra)
      return r
    })
  }

  /** The owner's "ship it": ready → shipping. Whether the caller is the owner is the API's to check. */
  shipIt(ref, { by } = {}) {
    const name = text(by, MAX_NAME, 'Who said ship it')
    return this.#transact(() => {
      const r = this.#find(ref)
      if (r.state !== 'ready') fail('conflict', `It is ${word(r.state)}: only one ready to ship is shipped.`)
      this.#move(r, 'shipping', `${name} said ship it.`, { shipBy: name, shipAt: iso(this.now()) })
      return r
    })
  }

  /** A person withdraws a request: any not yet shipping, shipped or withdrawn (once "ship it" is said, it goes). */
  withdraw(ref, { by, words = null } = {}) {
    const name = text(by, MAX_NAME, 'Who withdrew it')
    const why = words === null || words === undefined || words === '' ? '' : ` ${text(words, MAX_UPDATE_WORDS, 'Why')}`
    return this.#transact(() => {
      const r = this.#find(ref)
      if (r.state === 'shipping' || r.state === 'shipped' || r.state === 'withdrawn') fail('conflict', `It is ${word(r.state)}${r.state === 'shipping' ? ': ship it was said' : ' already'}.`)
      this.#move(r, 'withdrawn', `Withdrawn by ${name}.${why}`, { withdrawnBy: name })
      return r
    })
  }

  /**
   * The runner's own stops, handled (requests.mjs `stopsToTidy`): refiled, or set aside (withdrawn, saying why, by nobody).
   * `merged`: { requests: [n], pulls: [n] } merged since. Returns the actions taken.
   */
  tidy({ merged = { requests: [], pulls: [] }, usagePaused = false } = {}) {
    this.#open()
    const plan = stopsToTidy(this.data.requests.filter((r) => r.state === 'blocked'), merged, this.now(), { usagePaused })
    if (!plan.length) return []
    return this.#transact(() => {
      for (const a of plan) this.#move(this.#find(a.id), a.do === 'refile' ? 'filed' : 'withdrawn', a.words, a.do === 'refile' ? {} : { withdrawnBy: null })
      return plan
    })
  }

  /**
   * A stopped or ready request built again fresh (a stuck pull request, a session ended by usage): back to filed with why.
   * Only from blocked — and then only the runner's own stop — or ready; the owner's question and a wait are never moved.
   */
  refile(ref, { words, questionClosed = false } = {}) {
    const said = text(words, MAX_UPDATE_WORDS, 'Why it is built again')
    return this.#transact(() => {
      const r = this.#find(ref)
      if (r.state !== 'blocked' && r.state !== 'ready') fail('conflict', `It is ${word(r.state)}: only a stuck or ready one is built again.`)
      // questionClosed (the hub, having read main): stopped with the hub's own mark (waitsOn), never a report's look-alike stop
      const rowWait = questionClosed === true && r.state === 'blocked' && Array.isArray(r.waitsOn) && r.waitsOn.length > 0
      if (r.state === 'blocked' && !rowWait && stopFor(r) !== 'runner') fail('conflict', 'It is stopped for an answer or another job, not by the runner: it is left as it is.')
      this.#move(r, 'filed', said, { waitsOn: null })
      return r
    })
  }

  /**
   * A stopped request whose pull request `pull` is open moves on to ready (requests.mjs `movesOnWithPull`): a pull request
   * opened by hand, or by the runner from a saved body. Returns the request, or null when it stays.
   */
  moveOnWithPull(ref, { pull, commit } = {}) {
    if (!Number.isSafeInteger(pull) || pull < 1) fail('invalid', 'Which pull request: its number.')
    if (typeof commit !== 'string' || !COMMIT.test(commit.trim())) fail('invalid', 'A commit is its hex id.')
    this.#open()
    const r = this.#find(ref)
    if (!movesOnWithPull(r, pull)) return null
    return this.#transact(() => {
      const x = this.#find(ref)
      this.#move(x, 'ready', `Pull request #${pull} is open.`, { commit: commit.trim() })
      return x
    })
  }

  /**
   * Requests that finished with no pull request, closed as shipped (requests.mjs `closesWithoutPull`). `pulled`: the
   * request ids and numbers any pull request names. `only`: the one whose session just ended (at once). Returns the numbers.
   */
  closeFinished({ pulled, only = null } = {}) {
    this.#open()
    const now = this.now()
    const close = this.data.requests
      .filter((r) => r.state === 'ready' && (only === null || r.id === only || r.n === only))
      .flatMap((r) => { const w = closesWithoutPull(r, pulled, now, { ended: only !== null }); return w ? [[r.id, w]] : [] })
    if (!close.length) return []
    return this.#transact(() => close.map(([id, w]) => { const r = this.#find(id); this.#move(r, 'shipped', w); return r.n }))
  }
}
