// Answers given on the questions board (S1b): kept in the hub's storage (storage/, DECISIONS 47–48) until a records
// session writes them into the project's docs. Whether an answer is recorded is never stored: it is read from main each
// time (board.mjs — its marker in the docs), so an answer whose marker leaves main (a revert) waits again. Until it is
// recorded, the one who gave it may take it back; once recorded it stays, and a change of mind is a new answer. An
// answer taken back that a records session wrote anyway (the take-back came while its pull request was open) is flagged,
// for someone to take out of the docs.
//
// An answer is a stance — answer, agree, disagree, talk ("let's talk about it"), note — and the words as said, with who
// said it, how it came (voice, phone, mcp:<app>) and when. Errors are RequestError (invalid, missing, conflict, broken),
// as the request store's: the API answers them the same way. Any number of hubs may share the storage: every change is
// a compare-and-set.
import { randomBytes } from 'node:crypto'
import { mutate, StorageError } from './storage/index.mjs'
import { RequestError } from './store.mjs'

export const STANCES = ['answer', 'agree', 'disagree', 'talk', 'note']
export const MAX_ANSWER_CHARS = 2_000
const fail = (code, message) => { throw new RequestError(code, message) }
const VIA = /^[A-Za-z0-9][\w .:@+/-]{0,59}$/

/** Storage errors as the API's: a database that cannot be reached is broken (503), never a 500. */
async function guard(fn) {
  try { return await fn() } catch (e) {
    if (e instanceof StorageError) fail(e.code === 'duplicate' ? 'conflict' : 'broken', e.message)   // the answer is checked before storage: anything else is the hub's
    throw e
  }
}

export class AnswerStore {
  /**
   * `storage`: an open storage (storage/index.mjs), or a function giving one (a promise: opened when first needed, so a
   * database that is down at the hub's start costs only the board, answered 503 until it is back); `project`: whose
   * answers; `now`: the clock (tests).
   */
  constructor({ storage, project, now = () => new Date() }) {
    this.open = typeof storage === 'function' ? storage : () => storage
    this.project = project; this.now = now
  }
  async #parts() { const storage = await guard(() => this.open()); return { storage, c: storage.collection('answers') } }

  /** Keeps an answer: { question: 'Q<n>', stance, words, byName, by (who may take it back), via? }. */
  async add({ question, stance = 'answer', words, byName, by, via = null }) {
    if (typeof question !== 'string' || !/^Q[1-9]\d{0,8}$/.test(question)) fail('invalid', 'A question: Q and its number.')
    if (!STANCES.includes(stance)) fail('invalid', `A stance: ${STANCES.join(', ')}.`)
    if (typeof words !== 'string' || !words.trim()) fail('invalid', 'The answer, in words.')
    const said = words.trim()
    if (said.length > MAX_ANSWER_CHARS) fail('invalid', `At most ${MAX_ANSWER_CHARS} characters: say the rest in a second answer.`)
    if (typeof byName !== 'string' || !byName.trim() || byName.length > 100 || /[\u0000-\u001f\u007f]/.test(byName) || typeof by !== 'string' || !by) fail('invalid', 'Who gave it.')
    if (via !== null && (typeof via !== 'string' || !VIA.test(via.trim()))) fail('invalid', 'via: how it came, in a few plain words (voice, phone, mcp:<app>).')
    const { storage, c } = await this.#parts()
    const n = await guard(() => storage.next(`answers:${this.project}`))   // the order they came in, even within a millisecond
    const a = { id: `ans_${randomBytes(6).toString('hex')}`, n, project: this.project, question, stance, words: said, byName: byName.trim(), by, via: via?.trim() ?? null, at: this.now().toISOString(), takenBackAt: null }
    return strip(await guard(() => c.insert(a)))
  }

  /** Takes back an answer: only by its giver (`by` as given), only while not in `recorded` (the ids on main). */
  async takeBack(id, by, recorded) {
    const { c } = await this.#parts()
    return strip(await guard(() => mutate(c, id, (a) => {
      if (a.project !== this.project || a.by !== by) fail('missing', `No answer ${id} of yours.`)   // not yours: as if not there
      if (recorded.has(id)) fail('conflict', 'It is already written into the docs; a change of mind is a new answer.')
      if (a.takenBackAt) fail('conflict', 'It was already taken back.')
      return { ...a, takenBackAt: this.now().toISOString() }
    }))) ?? fail('missing', `No answer ${id} of yours.`)
  }

  /**
   * The answers, oldest first, each with `recorded` (from `recorded`, the ids on main) and `flag` when it was taken back
   * but is in the docs. `unrecorded`: only those waiting to be written (not taken back, not on main).
   */
  async list({ recorded, unrecorded = false, question = null }) {
    const where = { project: this.project, ...(question ? { question } : {}) }
    const { c } = await this.#parts()
    const all = await guard(() => c.find({ where, sort: [['n', 1]] }))
    return all.map((a) => ({ ...strip(a), recorded: recorded.has(a.id), ...(a.takenBackAt && recorded.has(a.id) ? { flag: 'taken back, but written into the docs: take it out of them' } : {}) }))
      .filter((a) => !unrecorded || (!a.recorded && !a.takenBackAt))
  }
}

const strip = (a) => { if (!a) return a; const { v, n, project, ...rest } = a; return rest }
