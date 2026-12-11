// Who may use the hub's request API (job 2c; DECISIONS 40, the owner 2026-12-10: his teammates and the automation file
// requests too, each with a token he issues and can withdraw). Three kinds of caller besides the owner, whose token is the
// hub's own:
// - filer: a teammate or a program (the night shift, a failing check) — files requests, reads them, withdraws its own;
// - runner: one machine's runner — claims, reports and tidies; its machine name is in its token, so it claims only as itself;
// - session: one build session — reports on its own request only, and only while the claim that made it lasts. Not
//   stored: made from the hub's secret when the runner claims, naming the claim's count and the runner's token, so it
//   ends when the request is filed again, withdrawn or shipped, or that runner's token is withdrawn.
//
// The book (S1f, DECISIONS 47–48) is kept in the hub's storage, so every hub sharing it — and the command line — sees an
// issue or a withdrawal at once: collection `tokens`, one document per token, keyed by the token's id. Only a hash of each
// token is kept (the token is shown once, when issued); a withdrawn token stays listed, refused.
//
// Names are unique among the live tokens, whichever hub issues them, with no lock and whatever the hubs' clocks say.
// Each name has one reservation document in `token_names`, keyed by the lower-cased name, naming the token that holds it
// (or none: `token: null`). It is never deleted — only changed by compare-and-set — so its version only rises, and a hub
// holding an old version can never change a newer one (no "removed and made again at the same version").
// 1. the name is reserved: the reservation inserted (the first issue of a name; of two at once one insert wins), or a
//    free or left-behind one taken over by a compare-and-set on the version read;
// 2. the token is stored;
// 3. the reservation is marked stored — a compare-and-set on the version step 1 made. If another hub took it over
//    meanwhile this fails: the token just stored is withdrawn and the issue refused. If step 3's write fails (or its
//    answer is lost and it did not land), the token is withdrawn and the name freed, best effort. So a token is only
//    ever given out under a reservation that was its own from step 1 to step 3.
// Withdrawing a token frees its name: `token: null` by compare-and-set, only while it still names that token. A
// reservation left behind is taken over by the next issue of that name: one whose token was withdrawn or is gone, or one
// not marked stored and a minute old by the issuing hub's clock (its hub stopped between steps 1 and 3) — then its
// token, if stored, is withdrawn first, as never given out. A clock far off only makes a hub take over an issue still in
// flight sooner: step 3 then refuses that issue, never gives the name twice.
//
// Before S1f the book was a JSON file; `importTokens` copies it in once (the hub and the command line call it) and
// renames it tokens.json.imported.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { readState } from '../../harness/src/state.mjs'
import { mutate, setNote, getNote } from './storage/index.mjs'

export const ROLES = ['filer', 'runner']
const NAME = /^[A-Za-z0-9][\w .-]{0,47}$/
const MACHINE = /^[A-Za-z0-9][\w.-]{0,63}$/
const PROJECT = /^[a-z0-9][a-z0-9-]{0,47}$/
const TOKEN_ID = /^[0-9a-f]{12}$/
const STALE_MS = 60_000
const sha = (s) => createHash('sha256').update(s).digest()
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b)

export class TokenError extends Error { constructor(message) { super(message); this.code = 'invalid' } }
const fail = (m) => { throw new TokenError(m) }

export const validProject = (p) => typeof p === 'string' && PROJECT.test(p)
// a name's reservation key: its lower-cased letters as hex (a name may hold spaces, which an id may not)
const nameKey = (name) => `name_${Buffer.from(String(name).toLowerCase(), 'utf8').toString('hex')}`
const shown = (t) => { const { v, n, hash, ...rest } = t; return { ...rest, hash: undefined } }
/** Whether a name's reservation may be taken (see the header): { free, withdraw: a token id to withdraw first, or null }. */
async function stale(tokens, r, now) {
  if (r.token === null || r.token === undefined) return { free: true, withdraw: null }
  const t = await tokens.get(r.token)
  const old = r.stored !== true && now.getTime() - Date.parse(r.at) > STALE_MS
  if (!t || t.revokedAt) return { free: !t ? (r.stored === true || old) : true, withdraw: null }
  return old ? { free: true, withdraw: t.id } : { free: false, withdraw: null }
}
/** Withdraws the token `id` if it is live (by compare-and-set); `at`: when. */
const withdrawToken = (tokens, id, at) => mutate(tokens, id, (x) => ({ ...x, revokedAt: x.revokedAt ?? at }))

/** The issued tokens, in the hub's storage. */
export class TokenBook {
  /** `storage`: an open storage (storage/index.mjs), or a function giving one (opened when first needed); `now`: the clock;
   *  `log`: where a clean-up that failed is said (the hub's log: its standard error). */
  constructor({ storage, now = () => new Date(), log = (m) => process.stderr.write(`[goblinworks tokens] ${m}\n`) }) {
    this.open = typeof storage === 'function' ? storage : () => storage
    this.now = now
    this.log = log
  }

  async #parts() { const s = await this.open(); return { s, tokens: s.collection('tokens'), names: s.collection('token_names') } }

  /** Reserves `name` for the token `id` (step 1); throws when a live token holds the name. Returns the reservation as
   *  written (its version, for step 3). */
  async #reserve(names, tokens, name, id) {
    const key = nameKey(name)
    for (let i = 0; i < 20; i++) {
      const at = this.now().toISOString()
      const r = await names.get(key)
      if (!r) {
        try { return await names.insert({ id: key, token: id, at, stored: false }) } catch (e) { if (e.code !== 'duplicate') throw e }
        continue // another hub made it meanwhile: look again
      }
      const st = await stale(tokens, r, this.now())
      if (!st.free) fail(`There is already a token called ${name}; withdraw it first.`)
      if (st.withdraw) await withdrawToken(tokens, st.withdraw, at) // never given out: its issue stopped before step 3
      const { v, ...body } = r
      const u = await names.update(key, v, { ...body, token: id, at, stored: false })
      if (u) return u // null: another hub changed it meanwhile — look again
    }
    fail(`Too many issues of ${name} at once; try again.`)
  }

  /** Frees `name` while its reservation still names the token `id`. */
  async #unreserve(names, name, id) {
    const key = nameKey(name)
    for (let i = 0; i < 20; i++) {
      const r = await names.get(key)
      if (!r || r.token !== id) return
      const { v, ...body } = r
      if (await names.update(key, v, { ...body, token: null, stored: false })) return
    }
  }

  /** An issue given up after its token was stored: the token withdrawn and the name freed, each said in the log if it fails. */
  async #giveUp(tokens, names, name, id) {
    await withdrawToken(tokens, id, this.now().toISOString()).catch((e) => this.log(`the token ${id} (${name}) was not given out, but withdrawing it failed: ${e.message}; withdraw it by its id`))
    await this.#unreserve(names, name, id).catch((e) => this.log(`freeing the name ${name} after a refused issue failed: ${e.message}; the next issue of it takes it over in a minute`))
  }

  /** Issues a token; returns it (shown once) and its entry. `projects`: the project names it may act on, or ['*']. */
  async issue({ name, role, machine = null, projects = ['*'] }) {
    if (typeof name !== 'string' || !NAME.test(name)) fail('A name: up to 48 letters, digits, spaces, dots, dashes or underscores.')
    if (!ROLES.includes(role)) fail(`A role: ${ROLES.join(' or ')}.`)
    if (role === 'runner' && (typeof machine !== 'string' || !MACHINE.test(machine))) fail('A runner token names its machine (its host name).')
    if (role !== 'runner' && machine !== null) fail('Only a runner token names a machine.')
    if (!Array.isArray(projects) || !projects.length || !projects.every((p) => p === '*' || validProject(p))) fail('Projects: names, or *.')
    const { s, tokens, names } = await this.#parts()
    const id = randomBytes(6).toString('hex')
    const secret = randomBytes(24).toString('base64url')
    const token = `gw_${id}_${secret}`
    const held = await this.#reserve(names, tokens, name, id)
    let entry
    try {
      const n = await s.next('tokens') // the order they were issued in
      entry = { id, n, name, role, machine, projects: [...new Set(projects)], hash: sha(token).toString('hex'), createdAt: this.now().toISOString(), revokedAt: null }
      try { await tokens.insert(entry) } catch (e) {
        // an insert whose answer was lost may still have written: the token is there exactly as made, or it is not
        const there = await tokens.get(id).catch(() => null)
        if (!there || there.hash !== entry.hash) throw e
      }
    } catch (e) { await this.#unreserve(names, name, id).catch(() => {}); throw e }
    const { v, ...body } = held
    let marked
    try { marked = await names.update(held.id, v, { ...body, stored: true }) } catch (e) {
      // its answer lost: it may have landed
      const r = await names.get(held.id).catch(() => null)
      if (!(r && r.token === id && r.stored === true)) { await this.#giveUp(tokens, names, name, id); throw e }
      marked = r
    }
    if (!marked) {
      // another hub took the reservation over meanwhile (a clock far off): this token is not given out
      await this.#giveUp(tokens, names, name, id)
      fail(`There is already a token called ${name}; withdraw it first.`)
    }
    return { token, entry: shown(entry) }
  }

  /** Withdraws a live token by its name or id; returns its entry. Several live with one name (a database put back by
   *  hand) are named by their ids, to withdraw one at a time. */
  async revoke(ref) {
    const { tokens, names } = await this.#parts()
    let t = TOKEN_ID.test(String(ref)) ? await tokens.get(String(ref)) : null
    if ((!t || t.revokedAt) && typeof ref === 'string' && NAME.test(ref)) {
      const r = await names.get(nameKey(ref))
      t = r?.token ? await tokens.get(r.token) : null
      if (t && (t.revokedAt || t.name.toLowerCase() !== ref.toLowerCase())) t = null
      // the reservation gone or naming another: the live tokens by that name
      const live = (await tokens.find({ where: { revokedAt: null } })).filter((x) => typeof x.name === 'string' && x.name.toLowerCase() === ref.toLowerCase())
      if (live.length > 1) fail(`${live.length} live tokens are called ${ref}: withdraw them by id (${live.map((x) => x.id).join(', ')}).`)
      if (!t && live.length === 1) t = live[0]
    }
    if (!t || t.revokedAt) fail(`No live token is called ${ref}.`)
    const out = await mutate(tokens, t.id, (x) => {
      if (x.revokedAt) fail(`No live token is called ${ref}.`) // another withdrawal got there first
      return { ...x, revokedAt: this.now().toISOString() }
    })
    if (!out) fail(`No live token is called ${ref}.`)
    await this.#unreserve(names, out.name, out.id)
    return shown(out)
  }

  /** Why an old token file was left unimported (`bin/hub.mjs token list` says it), or null. */
  async importNote() { const { s } = await this.#parts(); return getNote(s, 'tokens') }

  /** Every token issued, in the order issued; withdrawn ones say when. */
  async list() {
    const { tokens } = await this.#parts()
    return (await tokens.find({ sort: [['n', 1], ['createdAt', 1]] })).map(shown)
  }

  /** Whether the token with this id is issued and not withdrawn. */
  async live(id) {
    if (typeof id !== 'string' || !TOKEN_ID.test(id)) return false
    const { tokens } = await this.#parts()
    const t = await tokens.get(id)
    return !!t && !t.revokedAt
  }

  /** The live entry a presented token is, or null. */
  async check(token) {
    if (typeof token !== 'string') return null
    const m = /^gw_([0-9a-f]{12})_[A-Za-z0-9_-]{32}$/.exec(token)
    if (!m) return null
    const { tokens } = await this.#parts()
    const t = await tokens.get(m[1])
    if (!t || t.revokedAt || typeof t.hash !== 'string' || !/^[0-9a-f]{64}$/.test(t.hash) || !same(Buffer.from(t.hash, 'hex'), sha(token))) return null
    if (!Array.isArray(t.projects) || !ROLES.includes(t.role)) return null
    return shown(t)
  }
}

/** Why an entry of the old token file is not one to import — null when it is. */
function oldEntryProblem(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return 'not a token'
  if (typeof t.id !== 'string' || !TOKEN_ID.test(t.id)) return 'no id'
  if (typeof t.name !== 'string' || !NAME.test(t.name)) return 'no name'
  if (!ROLES.includes(t.role)) return 'no role'
  if (t.machine !== null && typeof t.machine !== 'string') return 'bad machine'
  if (!Array.isArray(t.projects) || !t.projects.every((p) => p === '*' || validProject(p))) return 'bad projects'
  if (typeof t.hash !== 'string' || !/^[0-9a-f]{64}$/.test(t.hash)) return 'no hash'
  if (typeof t.createdAt !== 'string' || (t.revokedAt !== null && typeof t.revokedAt !== 'string')) return 'bad dates'
  return null
}

/** A live imported token's name reserved (marked stored): a reservation free or left behind is taken over by
 *  compare-and-set; one held for another live token is said (never passed over: two live tokens would share the name). */
async function reserveImported(tokens, names, t) {
  const key = nameKey(t.name)
  for (let i = 0; i < 20; i++) {
    const r = await names.get(key)
    if (!r) {
      try { await names.insert({ id: key, token: t.id, at: t.createdAt, stored: true }); return } catch (e) { if (e.code !== 'duplicate') throw e }
      continue
    }
    if (r.token !== t.id) {
      const st = await stale(tokens, r, new Date())
      if (!st.free) throw Object.assign(new Error(`The name ${t.name} is held by another token (${r.token}); the old token file is left as it is for a person to look at`), { code: 'broken' })
      if (st.withdraw) await withdrawToken(tokens, st.withdraw, new Date().toISOString())
    } else if (r.stored === true) return // reserved by an earlier run
    const { v, ...body } = r
    if (await names.update(key, v, { ...body, token: t.id, at: t.createdAt, stored: true })) return // null: moved meanwhile — look again
  }
  throw Object.assign(new Error(`The name ${t.name} could not be reserved; try again.`), { code: 'broken' })
}

/**
 * The one-time import of the token file from before S1f (`file`: { version: 1, tokens }) into the storage. It runs when
 * the file is there and every token the storage holds came from it (none, or those an import cut off midway already
 * copied — safe to run again); then the file is renamed `<file>.imported`. Ids, hashes and dates are kept; the live
 * tokens' names are reserved. Returns { imported }, { skipped: why } (the file is left), or null when there is no file.
 * A file it cannot read whole and right throws (code broken), never read in part.
 */
export async function importTokens({ storage, file }) {
  if (!existsSync(file)) return null
  const read = readState(file)
  const bad = (why) => { throw Object.assign(new Error(`${file} is not a token book this version imports (${why}); look at it`), { code: 'broken' }) }
  if (read.state === 'missing') return null
  if (read.state === 'broken') bad(read.why)
  const v = read.value
  if (!v || v.version !== 1 || !Array.isArray(v.tokens)) bad('its top')
  const ids = new Set(), live = new Set()
  for (const [i, t] of v.tokens.entries()) {
    const why = oldEntryProblem(t)
    if (why) bad(`entry ${i}: ${why}`)
    if (ids.has(t.id)) bad(`entry ${i}: a second token ${t.id}`)
    ids.add(t.id)
    if (!t.revokedAt) { if (live.has(t.name.toLowerCase())) bad(`entry ${i}: a second live token called ${t.name}`); live.add(t.name.toLowerCase()) }
  }
  const s = typeof storage === 'function' ? await storage() : storage
  const tokens = s.collection('tokens'), names = s.collection('token_names')
  const foreign = (await tokens.find({})).filter((d) => !ids.has(d.id))
  if (foreign.length) {
    const why = `the storage already holds ${foreign.length} other token(s)`
    await setNote(s, 'tokens', `An older token file on one hub was not imported: ${why}. It is left beside the hub's state for a person to look at.`)
    return { skipped: `${why}; ${file} is left as it is for a person to look at` }
  }
  let imported = 0
  for (const t of v.tokens) {
    if (!(await tokens.get(t.id))) {
      const n = await s.next('tokens')
      try { await tokens.insert({ id: t.id, n, name: t.name, role: t.role, machine: t.machine, projects: [...t.projects], hash: t.hash, createdAt: t.createdAt, revokedAt: t.revokedAt }); imported++ } catch (e) { if (e.code !== 'duplicate') throw e }
    }
    if (!t.revokedAt) await reserveImported(tokens, names, t)
  }
  await setNote(s, 'tokens', null)
  try { renameSync(file, `${file}.imported`) } catch (e) { if (e.code !== 'ENOENT') throw e } // another importer renamed it first
  return { imported }
}

// The hub's secret for session tokens stays a private file on each hub's machine, never in the shared storage: a secret
// is not put in a database that other machines and people reach (and whoever reads it could make any session's token).
// Hubs that share a storage need the same secret file copied to each, so a session token one made works on the others.
/** The hub's secret for session tokens, in `file` (made once, private). */
export function hubSecret(file) {
  try {
    const s = readFileSync(file, 'utf8').trim()
    if (/^[0-9a-f]{64}$/.test(s)) return s
    throw new Error(`${file} is not the hub's secret (64 hex characters); a person removes it, and every session token made from it stops working`)
  } catch (e) { if (e.code !== 'ENOENT') throw e }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const s = randomBytes(32).toString('hex')
  try { writeFileSync(file, `${s}\n`, { mode: 0o600, flag: 'wx' }) } catch (e) { if (e.code === 'EEXIST') return hubSecret(file); throw e }
  return s
}

const sessionMac = (secret, c) => createHmac('sha256', secret).update(`session\n${c.project}\n${c.id}\n${c.k}\n${c.by}`).digest('base64url')
/** The token a build session reports with: one claim (`k`, by the runner token `by`) of one request of one project. */
export const sessionToken = (secret, c) => `gws_${c.project}.${c.id}.${c.k}.${c.by}.${sessionMac(secret, c)}`
/** { project, id, k, by } a session token names, or null when this hub did not make it. Whether that claim still lasts
 *  is the caller's to check. */
export function checkSessionToken(secret, token) {
  const m = typeof token === 'string' && /^gws_([a-z0-9][a-z0-9-]{0,47})\.(req_[0-9a-f]{12})\.([1-9]\d{0,8})\.([0-9a-f]{12})\.([A-Za-z0-9_-]{43})$/.exec(token)
  if (!m) return null
  const c = { project: m[1], id: m[2], k: Number(m[3]), by: m[4] }
  return same(Buffer.from(m[5]), Buffer.from(sessionMac(secret, c))) ? c : null
}
