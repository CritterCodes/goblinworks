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
// Ready-list rows (S1e; carried onto the storage when the branches were combined, 2026-12-10): a request may be filed
// under a `key` (a row's words: filed once ever) and an `openKey` (the row: one request at a time that is not shipped or
// withdrawn). Both rules hold across hubs sharing one storage through reservation documents (devteam/README.md, "Ready-list
// rows on the storage"): `reqkey` (one per key) and `reqopen` (one per row), each naming its request, inserted or taken
// over by compare-and-set before the request is written, never deleted. A reservation naming a request that is missing
// is a filing cut off midway: free once RESERVE_GRACE_MS have passed. Once the request is written its reservations are
// marked `stored` (one more compare-and-set each), so a hub that took one over meanwhile is seen: the later copy is
// withdrawn and the caller told it is a conflict.
//
// Limits: a request keeps its last MAX_UPDATES updates; finished requests stay (archiving them is for later).
import { existsSync, renameSync, rmSync } from 'node:fs'
import { randomBytes, createHash } from 'node:crypto'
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
const KEY = /^[\w.:-]{1,128}$/
const QUESTION = /^Q[1-9]\d{0,8}$/
/** DECISIONS 99: the kinds a request may be filed as (runnerRules.mjs kindOf; none named: a build). */
export const FILED_KINDS = ['build', 'check', 'text', 'ready']
/** How long a reservation naming a request not (yet) written holds: the filing hub may still be writing it. */
export const RESERVE_GRACE_MS = 5 * 60_000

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
/** The hub's question mark: a list of question ids (Q5), at least one. */
const questionsIn = (v) => (Array.isArray(v) && v.length && v.length <= 50 && v.every((q) => typeof q === 'string' && QUESTION.test(q)) ? [...new Set(v)] : fail('invalid', 'waitsOn: the open questions it waits on (Q5, …).'))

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
  for (const k of ['key', 'openKey']) if (r[k] !== undefined && r[k] !== null && (typeof r[k] !== 'string' || !KEY.test(r[k]))) return `bad ${k}`
  if (r.waitsOn !== undefined && r.waitsOn !== null && (!Array.isArray(r.waitsOn) || !r.waitsOn.length || !r.waitsOn.every((q) => typeof q === 'string' && QUESTION.test(q)))) return 'bad waitsOn'
  if (r.startedAt !== undefined && r.startedAt !== null && (typeof r.startedAt !== 'string' || !Number.isFinite(Date.parse(r.startedAt)))) return 'bad startedAt'
  if (r.editedOnMain !== undefined && r.editedOnMain !== null && (typeof r.editedOnMain !== 'string' || !KEY.test(r.editedOnMain))) return 'bad editedOnMain'
  if (r.kind !== undefined && (typeof r.kind !== 'string' || !KIND_NAME.test(r.kind))) return 'bad kind'
  if (r.model !== undefined && (typeof r.model !== 'string' || !MODEL_NAME.test(r.model))) return 'bad model'
  if (r.sessions !== undefined && (!Array.isArray(r.sessions) || r.sessions.some((s) => sessionNoteProblem(s)))) return 'bad sessions'
  for (const k of ['proposedBy', 'approvedBy', 'declinedBy']) if (r[k] !== undefined && r[k] !== null && typeof r[k] !== 'string') return `bad ${k}`
  return null
}

// A4: a build session noted on its request by the runner — which model ran, how many tokens, how it ended. Never a move.
export const MAX_SESSIONS = 20
const SESSION_FIELDS = new Set(['key', 'model', 'modelFrom', 'fallbackFrom', 'kind', 'startedAt', 'endedAt', 'exitCode', 'tokens', 'costUsd', 'usage', 'turns'])
const MODEL_NAME = /^[A-Za-z0-9][\w.:@/\[\]-]{0,199}$/ // as launch.mjs MODEL: any provider's id
const KIND_NAME = /^[a-z][a-z0-9-]{0,31}$/
const TOKEN_FIELDS = ['input', 'output', 'cacheRead', 'cacheWrite']
const count = (v) => Number.isSafeInteger(v) && v >= 0
// DECISIONS 88: what the subscription paid for the session's job (devteam/src/jobUsage.mjs); null points: not known (its note says why)
const USAGE_FIELDS = new Set(['account', 'fiveHourPts', 'weekPts', 'dollars', 'note'])
const amountOrNull = (v) => v === null || (typeof v === 'number' && Number.isFinite(v) && v >= 0)
const ACCOUNT = /^Account \d{1,6}( → Account \d{1,6})?$/
const line = (v, max) => typeof v === 'string' && v.length <= max && !/[\x00-\x1f]/.test(v)
function usageProblem(u) {
  if (!u || typeof u !== 'object' || Array.isArray(u)) return 'usage: { account, fiveHourPts, weekPts, dollars, note? }'
  for (const k of Object.keys(u)) if (!USAGE_FIELDS.has(k)) return `usage: ${k} is not part of it`
  // review 1 of #23: filers and proposers read this: "Account <n>" (a switch: "Account <n> → Account <m>"), never an address or its part
  if (u.account !== null && !(typeof u.account === 'string' && ACCOUNT.test(u.account))) return 'usage: account, "Account <number>" (a switch: "Account <n> → Account <m>"), or null'
  for (const k of ['fiveHourPts', 'weekPts', 'dollars']) if (!amountOrNull(u[k])) return `usage: ${k}, a number or null`
  if (u.note !== undefined && !line(u.note, 300)) return 'usage: note, one short line'
  return null
}
/** What is wrong with a session note (one or a part of one, merged by its key), or null. */
function sessionNoteProblem(s) {
  if (!s || typeof s !== 'object' || Array.isArray(s)) return 'not an object'
  for (const k of Object.keys(s)) if (!SESSION_FIELDS.has(k)) return `${k} is not part of a session's note`
  if (typeof s.key !== 'string' || !/^[0-9a-f]{16}$/.test(s.key)) return 'key: the session\'s 16 hex digits'
  for (const k of ['model', 'fallbackFrom']) if (s[k] !== undefined && s[k] !== null && (typeof s[k] !== 'string' || !MODEL_NAME.test(s[k]))) return `${k}: a model's name`
  if (s.modelFrom !== undefined && (typeof s.modelFrom !== 'string' || !s.modelFrom.trim() || s.modelFrom.length > 100 || /[\x00-\x1f]/.test(s.modelFrom))) return 'modelFrom: where its model came from, one short line'
  if (s.kind !== undefined && (typeof s.kind !== 'string' || !KIND_NAME.test(s.kind))) return 'kind: a job kind'
  for (const k of ['startedAt', 'endedAt']) if (s[k] !== undefined && (typeof s[k] !== 'string' || !ISO.test(s[k]))) return `${k}: a time (ISO)`
  if (s.exitCode !== undefined && s.exitCode !== null && (!Number.isSafeInteger(s.exitCode) || s.exitCode < 0 || s.exitCode > 255)) return 'exitCode: 0 to 255, or null when not known'
  if (s.tokens !== undefined && (!s.tokens || typeof s.tokens !== 'object' || Object.keys(s.tokens).length !== TOKEN_FIELDS.length || !TOKEN_FIELDS.every((k) => count(s.tokens[k])))) return `tokens: { ${TOKEN_FIELDS.join(', ')} }, each a count`
  if (s.costUsd !== undefined && s.costUsd !== null && !(typeof s.costUsd === 'number' && Number.isFinite(s.costUsd) && s.costUsd >= 0)) return 'costUsd: a number'
  if (s.turns !== undefined && !count(s.turns)) return 'turns: a count'
  if (s.usage !== undefined) { const why = usageProblem(s.usage); if (why) return why }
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
const INDEXES = [[['project', 1], ['state', 1], ['n', 1]], [['project', 1], ['n', 1]], [['project', 1], ['key', 1]]]
const closed = (r) => r.state === 'shipped' || r.state === 'withdrawn'
const filedAlready = (x) => fail('conflict', `It is filed already: request ${x.n} (${word(x.state)}).`)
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
    // PR 22 review 1: a request leaving `proposed` keeps no update in it — a hub older than DECISIONS 87 does not know
    // the state and would refuse the request, and with it its project's whole list. Its words still say it was proposed.
    if (r.state === 'proposed' && state !== 'proposed') for (const u of r.updates) if (u.state === 'proposed') u.state = 'filed'
    r.updates.push({ at, state, words })
    if (r.updates.length > MAX_UPDATES) r.updates.splice(0, r.updates.length - MAX_UPDATES)
    Object.assign(r, extra, { state, updatedAt: at }) // a stop is kept when it moves on: the same stop again is counted
    r.waitsOn = extra.waitsOn ?? null // the hub's mark lives only on its own waiting stop: any other move drops it
    if ((state === 'ready' || state === 'shipped') && r.stop && 'since' in r.stop) { r.stop = { ...r.stop }; delete r.stop.since } // a run of "later" stops ends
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

  /** DECISIONS 87: the proposals waiting for the owner, newest first. */
  async proposals() {
    return (await this.#inStates(['proposed'], { sort: [['n', -1]] })).map(strip)
  }

  /**
   * DECISIONS 87: what one caller filed or proposed (`via`, its token: `token:<id>`), in every state — a proposer reads
   * its own and their states, declined ones too; the last `limit`, newest first. `states`: only those (in the query, so
   * the limit counts only them — PR 22 review 1).
   */
  async filedVia(via, { states = null, limit = 50 } = {}) {
    if (typeof via !== 'string' || !via) fail('invalid', 'via: whose requests.')
    if (states !== null && (!Array.isArray(states) || !states.length || !states.every(isState))) fail('invalid', `states: a list of states (${STATES.join(', ')}).`)
    const { c } = await this.#parts()
    const where = { project: this.project, via, ...(states ? { state: { in: states } } : {}) }
    return (await guard(() => c.find({ where, sort: [['n', -1]], limit }))).map((d) => strip(this.#checked(d)))
  }

  /** What a runner acts on: filed (to build) and shipping (the owner said ship it), oldest first. */
  async queue() {
    return (await this.#inStates(['filed', 'shipping'], { sort: [['n', 1]] })).map(strip)
  }

  /** The request filed under `key` (S1e: a ready-list row's words), in any state, or null. */
  async byKey(key) {
    if (typeof key !== 'string' || !KEY.test(key)) fail('invalid', 'key: letters, digits and . _ : - (up to 128).')
    const { c } = await this.#parts()
    const found = await guard(() => c.find({ where: { project: this.project, key }, limit: 2 }))
    if (found.length > 1) fail('broken', `Two stored requests of ${this.project} are filed under ${key}; look at them.`)
    return found.length ? strip(this.#checked(found[0])) : null
  }

  /**
   * Files a request: `words` what to build, `byName` who asked, `via` how it came (voice, phone, a runner…). `key`: filed
   * once ever under it; `openKey`: one request at a time that is not shipped or withdrawn (S1e: a ready-list row, so two
   * runners never file one row twice — conflict names the request that has it). Both hold across hubs through the
   * reservations (see the header). `waiting` and `waitsOn` (the hub's, S1e): filed already stopped for the owner, with
   * those words, on those open questions — no runner can claim it until the hub sends it back once main has them closed.
   * `waitsOn` is the hub's mark: no report sets or clears it. `proposed` (DECISIONS 87): filed as a proposal, `byName`
   * its proposer — never picked up until the owner approves it.
   */
  async file(args) {
    return this.#add(this.#checkNew(args))
  }

  /**
   * An edited ready-list row (S1e review 2): the new words filed and the old request (`ref`, filed or stopped) withdrawn,
   * saying `why` — both or neither, the new words checked before anything moves. `working`: the hub's row check may
   * replace one just claimed, whose session has not started (its claim ends with it). `expectKey`: the words the caller
   * saw the old request hold before its awaits; `check`: the caller's own rule (whose claim it is). Both are checked again
   * with the rest inside the withdrawal's compare-and-set, so a request that moved meanwhile is never withdrawn. On the
   * storage: the new key reserved, the row's reservation taken over from the old request, the old one withdrawn, then
   * the new one written; if it cannot be written, the old one is put back as it was, and the reservations with it.
   */
  async fileReplacing(ref, args, why, { working = false, expectKey = undefined, check = null } = {}) {
    const a = this.#checkNew(args)
    const said = text(why, MAX_UPDATE_WORDS, 'Why it is withdrawn')
    if (check !== null && typeof check !== 'function') fail('invalid', 'check: a function of the request.')
    const rule = (old) => {
      if (old.state !== 'filed' && old.state !== 'blocked' && !(working && old.state === 'working')) fail('conflict', `Request ${old.n} is ${word(old.state)}: the edit waits for it.`)
      if (old.startedAt) fail('conflict', `Request ${old.n}'s session has run: it is never replaced (its branch was built on the old words).`)
      if (a.openKey !== null && old.openKey !== a.openKey) fail('conflict', `Request ${old.n} does not hold that row.`)
      if (expectKey !== undefined && (old.key ?? null) !== expectKey) fail('conflict', `Request ${old.n}'s words changed meanwhile; the edit waits for the next look.`)
    }
    const first = await this.get(ref)
    rule(first) // said before anything is reserved; checked again inside the withdrawal
    return this.#add(a, { replacing: { id: first.id, rule, why: said, check } })
  }

  #checkNew({ words, byName, via = null, key = null, openKey = null, waiting = null, waitsOn = null, proposed = false, kind = null, model = null } = {}) {
    const by = text(byName, MAX_NAME, 'Who asked')
    const said = text(words, MAX_WORDS, 'What to build')
    const how = via === null || via === undefined || via === '' ? null : text(via, MAX_NAME, 'How it came')
    for (const [k, v] of [['key', key], ['openKey', openKey]]) if (v !== null && (typeof v !== 'string' || !KEY.test(v))) fail('invalid', `${k}: letters, digits and . _ : - (up to 128).`)
    const wait = waiting === null || waiting === undefined ? null : text(waiting, MAX_UPDATE_WORDS, 'What it waits on')
    const marks = waitsOn === null || waitsOn === undefined ? null : questionsIn(waitsOn)
    if (marks && !wait) fail('invalid', 'waitsOn goes with the words of its stop (waiting).')
    if (proposed !== false && proposed !== true) fail('invalid', 'proposed: true or false.')
    if (proposed && (key !== null || openKey !== null || wait)) fail('invalid', 'A proposal is not a ready-list row.')
    // DECISIONS 99: a kind (its model is the project's for that kind) and a model (only when the filer names one: it wins)
    if (kind !== null && kind !== undefined && (typeof kind !== 'string' || !KIND_NAME.test(kind) || !FILED_KINDS.includes(kind))) fail('invalid', `kind: one of ${FILED_KINDS.join(', ')} (none: a build).`)
    if (model !== null && model !== undefined && (typeof model !== 'string' || !MODEL_NAME.test(model))) fail('invalid', 'model: a model\'s name, e.g. claude-fable-5-2 (none: the one for its kind).')
    return { by, said, how, key, openKey, wait, marks, proposed, kind: kind ?? null, model: model ?? null }
  }

  /**
   * Writes a new request: its reservations first (its key, its row), then — when it replaces an old request — the old one
   * withdrawn (its rule and the caller's check inside that compare-and-set), then its number and the request itself,
   * then its reservations marked stored. A failure before the request is written undoes what was done (the old request
   * put back, the reservations given back), by compare-and-set: what another hub moved meanwhile is left as it is.
   */
  async #add({ by, said, how, key, openKey, wait, marks, proposed = false, kind = null, model = null }, { replacing = null } = {}) {
    const { storage, c } = await this.#parts()
    const id = `req_${randomBytes(6).toString('hex')}`
    const now = () => this.now().getTime()
    const held = []
    let withdrawn = null
    let r
    try {
      if (key !== null) held.push(await reserve(storage, this.project, 'reqkey', key, id, { free: () => false, now }))
      if (openKey !== null) held.push(await reserve(storage, this.project, 'reqopen', openKey, id, { free: (h) => closed(h) || h.id === replacing?.id, now }))
      if (replacing) {
        let before = null
        const out = await guard(() => mutate(c, replacing.id, async (o) => {
          this.#checked(o)
          replacing.rule(o)
          if (replacing.check) await replacing.check(strip(structuredClone(o)))
          before = structuredClone(o)
          this.#move(o, 'withdrawn', replacing.why, { withdrawnBy: by })
          return o
        }))
        if (!out) fail('missing', 'There is no such request.')
        withdrawn = { id: replacing.id, v: out.v, before }
      }
      let n = null
      for (let i = 0; i < 50 && n === null; i++) {
        const k = await guard(() => storage.next(`requests:${this.project}`))
        if (await holdNumber(storage, this.project, k, id)) n = k // else held already: the next one
      }
      if (n === null) fail('broken', `No free number for a request of ${this.project}; look at its request_numbers.`)
      const at = iso(this.now())
      r = { id, project: this.project, n, byName: by, words: said, via: how, key, openKey, waitsOn: null, startedAt: null, editedOnMain: null, state: 'filed', updates: [], commit: null, stop: null, shipBy: null, shipAt: null, withdrawnBy: null, proposedBy: null, createdAt: at, updatedAt: at }
      if (kind !== null) r.kind = kind // only when named: a hub before DECISIONS 99 reads the request as it was
      if (model !== null) r.model = model
      if (proposed) { r.state = 'proposed'; r.proposedBy = by; r.updates.push({ at, state: 'proposed', words: `Proposed by ${by}; it waits for the owner's yes.` }) }
      if (wait) { r.stop = stopWhen(null, { for: 'owner', why: 'waiting' }, wait, at); r.state = 'blocked'; r.updates.push({ at, state: 'blocked', words: wait }); r.waitsOn = marks }
      r = await guard(() => c.insert(r))
    } catch (e) {
      if (withdrawn) await putBack(c, withdrawn).catch(() => {})
      for (const h of held.reverse()) await release(storage, h).catch(() => {})
      throw e
    }
    // its reservations marked stored: one another hub took over meanwhile (this filing outlived the grace) wins
    for (const h of held) {
      if (await confirm(storage, h)) continue
      await guard(() => mutate(c, id, async (x) => { this.#move(x, 'withdrawn', 'Another hub filed the same row at the same time; this copy is withdrawn.', { withdrawnBy: null }); return x }))
      fail('conflict', 'Another hub filed it at the same time; its request stands.')
    }
    return strip(r)
  }

  /**
   * S1e review 5: the hub marks that a request's session is starting (its row check said go). Kept for good: a session
   * that ran may have pushed a branch or opened a pull request, so its request is never replaced by an edited row.
   */
  async started(ref, { check = null } = {}) {
    return this.#change(ref, (r) => {
      if (r.state !== 'working') fail('conflict', `It is ${word(r.state)}: only a claimed one starts.`)
      if (!r.startedAt) r.startedAt = iso(this.now())
    }, check)
  }

  /**
   * S1e reviews 5–6: a ready row edited on main after its request's session ran — the request is left as it is, in any
   * open state, with a note for the owner, once for each set of new words (`key`). Its state, stop and time are not changed.
   */
  async noteEdited(ref, { key, words, check = null } = {}) {
    if (typeof key !== 'string' || !KEY.test(key)) fail('invalid', 'key: the edited row\'s key.')
    const said = text(words, MAX_UPDATE_WORDS, 'The note')
    return this.#change(ref, (r) => {
      if (r.editedOnMain === key) fail('conflict', `Request ${r.n} has been told of that edit already.`)
      r.updates.push({ at: iso(this.now()), state: r.state, words: said })
      if (r.updates.length > MAX_UPDATES) r.updates.splice(0, r.updates.length - MAX_UPDATES)
      r.editedOnMain = key
    }, check)
  }

  /**
   * S1e review 7: the row is back to the words its request was built on — the edit's mark cleared, saying so. `mark`: the
   * mark the caller began with (the row check); one changed meanwhile came from a newer read and is kept (null returned).
   */
  async clearEdited(ref, { words, mark = undefined, check = null } = {}) {
    const said = text(words, MAX_UPDATE_WORDS, 'The note')
    return this.#change(ref, (r) => {
      if (mark !== undefined && (r.editedOnMain ?? null) !== mark) throw SKIP
      if (!r.editedOnMain) fail('conflict', `Request ${r.n} has no edit on record.`)
      r.updates.push({ at: iso(this.now()), state: r.state, words: said })
      if (r.updates.length > MAX_UPDATES) r.updates.splice(0, r.updates.length - MAX_UPDATES)
      r.editedOnMain = null
    }, check)
  }

  /**
   * The hub stops a ready-list row's request on open questions it found on main (S1e review 2: before its session starts):
   * filed or working → blocked for the owner, with the hub's mark; the claim is over, so its session's token with it.
   * Also one it stopped so already, when the row's open questions change on main (S1e review 3): the mark kept up to date.
   */
  async waitOn(ref, { waitsOn, words, check = null } = {}) {
    const marks = questionsIn(waitsOn)
    const said = text(words, MAX_UPDATE_WORDS, 'What it waits on')
    return this.#change(ref, (r) => {
      const marked = r.state === 'blocked' && Array.isArray(r.waitsOn) && r.waitsOn.length > 0 // its questions changed on main: the mark kept up to date
      if (r.state !== 'filed' && r.state !== 'working' && !marked) fail('conflict', `It is ${word(r.state)}: only one not yet built, or one the hub stopped on a question, is stopped on a question.`)
      this.#move(r, 'blocked', said, { stop: stopWhen(r.stop, { for: 'owner', why: 'waiting' }, said, iso(this.now())), waitsOn: marks, claim: null })
    }, check)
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

  /**
   * A4: the runner notes one of the request's build sessions — at its start (key, model asked for, kind, when) and at its
   * end (the model that ran, tokens, exit code): merged by `key`, the last MAX_SESSIONS kept. Never a move: its state and
   * updates stay as they are.
   */
  async noteSession(ref, note, { check = null } = {}) {
    const why = sessionNoteProblem(note)
    if (why) fail('invalid', `A session's note: ${why}.`)
    return this.#change(ref, (r) => {
      const all = Array.isArray(r.sessions) ? r.sessions : []
      const i = all.findIndex((s) => s.key === note.key)
      if (i >= 0) all[i] = { ...all[i], ...note }
      else all.push({ ...note })
      if (all.length > MAX_SESSIONS) all.splice(0, all.length - MAX_SESSIONS)
      r.sessions = all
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

  /**
   * DECISIONS 87: the owner's yes to a proposal — proposed → filed, where it joins the queue by its number. Whether the
   * caller is the owner is the API's to check.
   */
  async approve(ref, { by } = {}) {
    const name = text(by, MAX_NAME, 'Who approved it')
    return this.#change(ref, (r) => {
      if (r.state !== 'proposed') fail('conflict', `It is ${word(r.state)}: only a proposal is approved.`)
      this.#move(r, 'filed', `Approved by ${name}; it waits to be picked up.`, { approvedBy: name })
    })
  }

  /** DECISIONS 87: the owner's no to a proposal — proposed → withdrawn, with an optional word why. Never run. */
  async decline(ref, { by, words = null } = {}) {
    const name = text(by, MAX_NAME, 'Who declined it')
    const why = words === null || words === undefined || words === '' ? '' : ` ${text(words, MAX_UPDATE_WORDS, 'Why')}`
    return this.#change(ref, (r) => {
      if (r.state !== 'proposed') fail('conflict', `It is ${word(r.state)}: only a proposal is declined.`)
      this.#move(r, 'withdrawn', `Declined by ${name}.${why}`, { withdrawnBy: name, declinedBy: name })
    })
  }

  /**
   * A person withdraws a request: any not yet shipping, shipped or withdrawn (once "ship it" is said, it goes). `onlyFrom`:
   * the states the caller may withdraw it from (a proposer: proposed), checked inside the compare-and-set. `check`: the
   * caller's own rule on the request as it is (whose it is).
   */
  async withdraw(ref, { by, words = null, onlyFrom = null, check = null } = {}) {
    const name = text(by, MAX_NAME, 'Who withdrew it')
    const why = words === null || words === undefined || words === '' ? '' : ` ${text(words, MAX_UPDATE_WORDS, 'Why')}`
    if (onlyFrom !== null && (!Array.isArray(onlyFrom) || !onlyFrom.length || !onlyFrom.every(isState))) fail('invalid', `onlyFrom: a list of states (${STATES.join(', ')}).`)
    return this.#change(ref, (r) => {
      if (onlyFrom && !onlyFrom.includes(r.state)) fail('conflict', `It is ${word(r.state)}: it can no longer be withdrawn by this caller.`)
      if (r.state === 'shipping' || r.state === 'shipped' || r.state === 'withdrawn') fail('conflict', `It is ${word(r.state)}${r.state === 'shipping' ? ': ship it was said' : ' already'}.`)
      this.#move(r, 'withdrawn', `Withdrawn by ${name}.${why}`, { withdrawnBy: name })
    }, check)
  }

  /**
   * The runner's own stops, handled (requests.mjs `stopsToTidy`): refiled, or set aside (withdrawn, saying why, by nobody).
   * `merged`: { requests: [n], pulls: [n] } merged since. Returns the actions taken — each request its own compare-and-set,
   * planned again on the request as it is then: one another hub moved meanwhile is left out. Request 41: a request
   * waiting on another the hub reads itself as well — that one shipped counts as merged, withdrawn as closed — so a wait
   * is released even when no runner said so.
   */
  async tidy({ merged = { requests: [], pulls: [] }, usagePaused = false } = {}) {
    const now = this.now()
    const blocked = await this.#inStates(['blocked'], { sort: [['n', 1]] })
    const nums = (v) => (Array.isArray(v) ? v : [])
    merged = { ...(merged && typeof merged === 'object' ? merged : {}) }
    merged.requests = [...nums(merged.requests)]; merged.closedRequests = [...nums(merged.closedRequests)]
    const waited = new Set(blocked.filter((r) => stopFor(r) === 'waiting' && Number.isSafeInteger(r.stop?.onRequest) && r.stop.onRequest > 0).map((r) => r.stop.onRequest))
    for (const n of waited) {
      const t = await this.get(n).catch((e) => { if (e instanceof RequestError && e.code === 'missing') return null; throw e })
      if (t?.state === 'shipped') merged.requests.push(n)
      else if (t?.state === 'withdrawn') merged.closedRequests.push(n)
    }
    const plan = stopsToTidy(blocked, merged, now, { usagePaused })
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
  async refile(ref, { words, questionClosed = false, check = null } = {}) {
    const said = text(words, MAX_UPDATE_WORDS, 'Why it is built again')
    return this.#change(ref, (r) => {
      if (r.state !== 'blocked' && r.state !== 'ready') fail('conflict', `It is ${word(r.state)}: only a stuck or ready one is built again.`)
      // questionClosed (the hub, having read main): stopped with the hub's own mark (waitsOn), never a report's look-alike
      // stop — checked here, inside the compare-and-set, on the request as it is when written
      const rowWait = questionClosed === true && r.state === 'blocked' && Array.isArray(r.waitsOn) && r.waitsOn.length > 0
      if (r.state === 'blocked' && !rowWait && stopFor(r) !== 'runner') fail('conflict', 'It is stopped for an answer or another job, not by the runner: it is left as it is.')
      this.#move(r, 'filed', said, { waitsOn: null })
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

// The reservations of ready-list rows (see the header): `reqkey` (a row's words, filed once ever) and `reqopen` (a row,
// one open request at a time). The id is a hash of the project and the key, so any key fits; the key itself is kept
// beside it for a person looking.
const reservationId = (kind, project, key) => `${kind}:${createHash('sha256').update(`${project}\n${key}`).digest('hex').slice(0, 40)}`

/**
 * Reserves `key` of `kind` for the request `id`: inserted, or taken over by compare-and-set when its holder is free —
 * `free(holder)` for a request that is there; a request that is missing is free only when its reservation was marked
 * stored or is older than the grace (a filing cut off midway). Otherwise a conflict naming the holder. Returns what
 * `release` and `confirm` need.
 */
async function reserve(storage, project, kind, key, id, { free, now = Date.now }) {
  const c = storage.collection(kind)
  const rid = reservationId(kind, project, key)
  for (let i = 0; i < 20; i++) {
    const d = await guard(() => c.get(rid))
    const at = new Date(now()).toISOString()
    if (!d) {
      try { const out = await guard(() => c.insert({ id: rid, project, key, request: id, at, stored: false })); return { kind, rid, id, v: out.v, prev: null } } catch (e) {
        if (e instanceof RequestError && e.code === 'conflict') continue // another hub inserted it first: read again
        throw e
      }
    }
    if (d.request === id) return { kind, rid, id, v: d.v, prev: null, mine: true } // already this request's (an import run again)
    if (d.request) {
      const h = await guard(() => storage.collection('requests').get(d.request))
      const holder = h && h.project === project ? h : null
      if (holder) { if (!free(holder)) filedAlready(holder) } else if (!d.stored && now() - Date.parse(d.at) < RESERVE_GRACE_MS) fail('conflict', 'Another hub is filing it just now; try again in a few minutes.')
    }
    const { v, ...body } = d
    const out = await guard(() => c.update(rid, v, { ...body, request: id, at, stored: false }))
    if (out) return { kind, rid, id, v: out.v, prev: { request: d.request ?? null, at: d.at, stored: d.stored === true } }
  }
  fail('broken', `Too many hubs at once on a ${kind} reservation of ${project}; try again.`)
}

/** Gives a reservation back as it was before `reserve` (a filing that did not happen), if nothing moved it since. */
async function release(storage, h) {
  if (h.mine) return
  const c = storage.collection(h.kind)
  const d = await c.get(h.rid)
  if (!d || d.v !== h.v || d.request !== h.id) return
  const { v, ...body } = d
  await c.update(h.rid, v, { ...body, ...(h.prev ?? { request: null, stored: false }) })
}

/** Marks a reservation stored for its request: false when another request took it over meanwhile. */
async function confirm(storage, h) {
  const c = storage.collection(h.kind)
  for (let i = 0; i < 20; i++) {
    const d = await guard(() => c.get(h.rid))
    if (!d || d.request !== h.id) return false
    if (d.stored) return true
    const { v, ...body } = d
    if (await guard(() => c.update(h.rid, v, { ...body, stored: true }))) return true
  }
  fail('broken', `Too many hubs at once on a ${h.kind} reservation; try again.`)
}

/** A request withdrawn by a replacement put back as it was (its new one could not be written), if nothing moved it since. */
async function putBack(c, { id, v, before }) {
  const d = await c.get(id)
  if (!d || d.v !== v || !before) return
  const { v: _v, ...rest } = before
  await c.update(id, v, rest)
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
  // a ready-list row's reservations (S1e), before its request, as a filing makes them: its words (key) for every request,
  // its row (openKey) for an open one. One another request holds already leaves the file for a person to look at.
  const reserved = []
  try {
    for (const r of v.requests) {
      if (r.key) reserved.push(await reserve(s, project, 'reqkey', r.key, r.id, { free: () => false }))
      if (r.openKey && !closed(r)) reserved.push(await reserve(s, project, 'reqopen', r.openKey, r.id, { free: closed }))
    }
  } catch (e) {
    if (!(e instanceof RequestError && e.code === 'conflict')) throw e
    for (const h of reserved.reverse()) await release(s, h).catch(() => {})
    return skip(`a ready-list row of the file is held in the storage by another request (${e.message})`)
  }
  let imported = 0
  for (const r of v.requests) {
    const { project: _p, v: _v, ...body } = r
    try { await guard(() => c.insert({ ...body, project })); imported++ } catch (e) { if (!(e instanceof RequestError && e.code === 'conflict')) throw e } // copied by an earlier run
  }
  for (const h of reserved) await confirm(s, h)
  await noteImport(s, `requests:${project}`, null)
  try { renameSync(file, `${file}.imported`) } catch (e) { if (e.code !== 'ENOENT') throw e } // another importer renamed it first
  if (holder && (holder === process.pid || !alive(holder))) rmSync(lock, { force: true })
  return { imported }
}
