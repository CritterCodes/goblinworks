// Who may use the hub's request API (job 2c; DECISIONS 40, the owner 2026-12-10: his teammates and the automation file
// requests too, each with a token he issues and can withdraw). Five kinds of caller besides the owner, whose token is the
// hub's own:
// - filer: a teammate or a program (the night shift, a failing check) — files requests, reads them, withdraws its own;
// - proposer (DECISIONS 87, 2026-12-13: the chief of staff): only proposes — its requests are always `proposed`, waiting
//   for the owner's approve or decline; it reads only its own and withdraws its own while they are still proposed;
// - reader (DECISIONS 82, 2026-12-13): a window onto the dev team — reads the requests, the board, the ship list and the
//   event history, and writes nothing;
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
// not marked stored and a minute old by the issuing hub's clock (its hub stopped, or is slow, between steps 1 and 3; an import's: 15
// minutes, see importTokens).
// The takeover is a compare-and-set on the version read, and only once it has landed is the old token (if stored)
// withdrawn: so a hub taken over between its steps has its step 3 refused — it never shows a token that is withdrawn —
// and if its step 3 landed first, the takeover fails and the name stays its own. A clock far off, or a hub paused over a
// minute between steps 1 and 3, can make an issue be refused; it never gives a name twice, never shows a dead token.
// After step 3 any other live token of that name that the name's reservation, read again for each, does not name — left
// by a refused issue whose clean-up failed, never shown — is withdrawn by compare-and-set (said in the log); the one
// it names is left, even when this issue's own token was withdrawn meanwhile and the name issued again. Limit: whether a token is live is read from its own document,
// so a withdrawal landing a moment before another hub's write on a request is not seen by that write.
//
// R8 (S1c2, DECISIONS 49): an app's sign-in by OAuth, through the Goblinworks MCP. `issue({ role: 'app' | 'filer', app })`
// makes the token's entry as any issue does (its name held the same way), but gives a one-time sign-in code instead of a
// token (`gwc_…`, 10 minutes, once). The MCP's sign-in page trades it (`authorize`) for an authorization code bound to the
// app (its client id), its redirect and its PKCE challenge (`gwg_…`, 5 minutes, once); the app trades that with its
// verifier (`exchange`) for an access token (`gwa_…`, an hour) and a refresh token (`gwr_…`, a new one each use:
// `refresh`; every one ends at the refresh lifetime from the sign-in, GOBLIN_OAUTH_REFRESH_DAYS, 90 days by default).
// Each is kept on the entry as a hash only, and every step is a compare-and-set on it, so a code is used once whichever
// hub is asked. An authorization code presented a second time may have been stolen: the entry is withdrawn (RFC 6749
// §4.1.2); so is one whose refresh token, rotated out, is presented again (RFC 9700 §4.14.2: the hash of the one before
// is kept for that), said in the log and to the owner. Withdrawing the entry (`revoke`, by its name; or the app giving
// its token back, `giveBack`, RFC 7009) ends the codes and both tokens at once.
// R8 review 2 (2026-12-13): two refreshes at once with one token, or an app retrying a refresh whose answer was lost,
// present the token just rotated out: within the grace window after that rotation (GOBLIN_OAUTH_REFRESH_GRACE_SECONDS,
// 60 by default) it is refused (invalid_grant) without withdrawing; only after it does it withdraw. A refusal whose token
// matched (that one, or a sign-in too old) carries `matched`, so the API charges that app's budget, not the address's.
// R8 review 3 (2026-12-13): that refusal made the MCP SDK's client drop its sign-in and start over, so within the window
// the token just rotated out is taken RACE_EXTRA_USES (2) more times, each giving a sibling pair good as current, logged
// ("racing"); then refused.
// R8 review 4 (2026-12-13): a short list of earlier hashes (8) was not enough — a copied token raced in and rotated from
// pushed the app's own token off it, and the app coming back was refused quietly. Now each refresh token carries its
// generation (`gwr_<id>_<generation>_<secret>`, one more each rotation) and a mark only the hub can make (an HMAC under a
// key kept on the entry, over the id, the generation and the token's random half): any genuine token older than current
// (other than the one just rotated out, within the window) withdraws the sign-in and tells the owner, however old; junk
// shaped like one withdraws nothing. The key is on the entry in the storage: whoever reads the storage could make an old
// token and so withdraw the sign-in — no more than they could do there already; the current token is still only a hash.
// R8 review 5 (2026-12-13): a racing use was granted to any genuine token rotated out, and after a rotation those are
// the siblings too — so a copied sibling, never refreshed from, could be presented after each of the app's rotations
// for a new quiet sibling, for the whole refresh lifetime. Now a rotation records the token presented (`previous.rotated`)
// and only that one races; any other genuine token of the generation before withdraws the sign-in and tells the owner.
// The real cases (two or three refreshes at once, a retry whose answer was lost) all present that one token and keep
// the sign-in. The owner is told only what looks like a copy: a genuine old token (withdrawn, above), and a rotation
// from a sibling while another pair of that generation was in use too (two holders; the sign-in stands, the notice
// says how to withdraw it) — an access token's first use while siblings are out is marked on its pair (`seen`) for that.
// An ordinary race, and a rotation from a sibling no other pair used, are said in the log only.
// A sign-in made before review 4 has refresh tokens without a generation (`gwr_<id>_<secret>`) and no mark: its refresh
// is refused (the app signs in again), said in the log once per sign-in; given back (/revoke), it withdraws nothing.
// R8 review 1 (2026-12-13): the app's name is its own to choose, so a code may be made for the host the app sends access
// to (`host`, `--host`): the sign-in page's step refuses it for a redirect elsewhere. Either way the entry keeps the host
// it signed in to (`token list` shows it).
// An app's entry is the owner's app (role `app`: narrower than the hub's key, see api.mjs) or a teammate's (role
// `filer`); either way its id stays the same across refreshes, so what it filed stays its own.
//
// Before S1f the book was a JSON file; `importTokens` copies it in once (the hub and the command line call it) and
// renames it tokens.json.imported.
import { createHash, createHmac, randomBytes, timingSafeEqual } from 'node:crypto'
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'
import { readState } from '../../harness/src/state.mjs'
import { mutate, setNote, getNote } from './storage/index.mjs'

export const ROLES = ['filer', 'runner', 'app', 'reader', 'proposer']
export const CODE_MS = 10 * 60_000, GRANT_MS = 5 * 60_000, ACCESS_MS = 60 * 60_000
const DAY = 24 * 60 * 60_000
export const REFRESH_MS = 90 * DAY
/** The refresh lifetime (ms) from GOBLIN_OAUTH_REFRESH_DAYS: whole days from 1 to 3650, else 90 days. A bad value throws
 *  (code settings). */
export function refreshLifetimeFromEnv(env = process.env) {
  const v = env.GOBLIN_OAUTH_REFRESH_DAYS
  if (v === undefined || v === '') return REFRESH_MS
  const d = /^\d{1,4}$/.test(v.trim()) ? Number(v.trim()) : NaN
  if (!(d >= 1 && d <= 3650)) throw Object.assign(new Error(`GOBLIN_OAUTH_REFRESH_DAYS: whole days from 1 to 3650 (not ${JSON.stringify(v)}); fix it in the hub's .env.`), { code: 'settings' })
  return d * DAY
}
export const REFRESH_GRACE_MS = 60_000
/** How many more times the refresh token just rotated out is accepted within the grace window (R8 review 3). */
export const RACE_EXTRA_USES = 2
/** The grace window (ms) from GOBLIN_OAUTH_REFRESH_GRACE_SECONDS: whole seconds from 0 to 3600, else 60. A bad value
 *  throws (code settings). */
export function refreshGraceFromEnv(env = process.env) {
  const v = env.GOBLIN_OAUTH_REFRESH_GRACE_SECONDS
  if (v === undefined || v === '') return REFRESH_GRACE_MS
  const n = /^\d{1,4}$/.test(v.trim()) ? Number(v.trim()) : NaN
  if (!(n >= 0 && n <= 3600)) throw Object.assign(new Error(`GOBLIN_OAUTH_REFRESH_GRACE_SECONDS: whole seconds from 0 to 3600 (not ${JSON.stringify(v)}); fix it in the hub's .env.`), { code: 'settings' })
  return n * 1000
}
// a host an app sends access to: a DNS name or an address, lower-cased, an optional port; never a URL
const HOST = /^(?:[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?)*|\[[0-9a-f:.]+\])(?::\d{1,5})?$/
/** A host as the code keeps it (lower case), or null when it is not one. */
export const hostOk = (h) => (typeof h === 'string' && h.length <= 253 && HOST.test(h.trim().toLowerCase()) ? h.trim().toLowerCase() : null)
const APP = /^[A-Za-z0-9][\w .-]{0,47}$/
/** A refusal in the OAuth steps: `error` is OAuth's word for it (invalid_grant, invalid_request); `withdrawn`, when
 *  set, names the app's entry the refusal withdrew (a code or refresh token presented again: maybe copied). */
export class OAuthError extends Error { constructor(error, message) { super(message); this.error = error; this.code = 'oauth' } }
const oauthFail = (error, m) => { throw new OAuthError(error, m) }
/** Whether a redirect address is one an app may register: https, or http to this machine (an app running here); no
 *  fragment, no user or password in it. */
export function redirectOk(u) {
  if (typeof u !== 'string' || u.length > 2000) return false
  let x; try { x = new URL(u) } catch { return false }
  if (x.hash || u.includes('#') || x.username || x.password) return false
  if (x.protocol === 'https:') return true
  return x.protocol === 'http:' && ['127.0.0.1', '[::1]', 'localhost'].includes(x.hostname)
}
// a refresh token: the entry's id, its generation, its secret (16 random bytes and 16 of the mark), R8 review 4
const REFRESH_TOKEN = /^gwr_([0-9a-f]{12})_(0|[1-9]\d{0,8})_([A-Za-z0-9_-]{43})$/
/** A refresh token as made before R8 review 4 (no generation): refused, its app signs in again (review 5). */
const OLD_REFRESH_TOKEN = /^gwr_([0-9a-f]{12})_[A-Za-z0-9_-]{43}$/
const CHALLENGE = /^[A-Za-z0-9_-]{43}$/, VERIFIER = /^[A-Za-z0-9._~-]{43,128}$/, CLIENT = /^[\x21-\x7e]{1,1024}$/
const secretPart = (n) => randomBytes(n).toString('base64url')
const hashOf = (s) => sha(s).toString('hex')
const sameHash = (hex, s) => typeof hex === 'string' && /^[0-9a-f]{64}$/.test(hex) && same(Buffer.from(hex, 'hex'), sha(s))
const NAME = /^[A-Za-z0-9][\w .-]{0,47}$/
const MACHINE = /^[A-Za-z0-9][\w.-]{0,63}$/
const PROJECT = /^[a-z0-9][a-z0-9-]{0,47}$/
const TOKEN_ID = /^[0-9a-f]{12}$/
const STALE_MS = 60_000
const IMPORT_HOLD_MS = 15 * 60_000, IMPORT_HOLD_MAX_MS = 7 * 24 * 60 * 60_000
/** How long this hub's imports hold their names (ms): GOBLIN_TOKEN_IMPORT_HOLD_MINUTES, whole minutes from 1 to a week,
 *  else 15 minutes. A bad value throws (code settings): read once when the hub starts (its request API then off, said; voice stays) and by
 *  bin/hub.mjs's token commands (which stop). */
export function importHoldFromEnv(env = process.env) {
  const v = env.GOBLIN_TOKEN_IMPORT_HOLD_MINUTES
  if (v === undefined || v === '') return IMPORT_HOLD_MS
  const m = /^\d{1,6}$/.test(v.trim()) ? Number(v.trim()) : NaN
  if (!(m >= 1 && m * 60_000 <= IMPORT_HOLD_MAX_MS)) throw Object.assign(new Error(`GOBLIN_TOKEN_IMPORT_HOLD_MINUTES: whole minutes from 1 to ${IMPORT_HOLD_MAX_MS / 60_000} (not ${JSON.stringify(v)}); fix it in the hub's .env.`), { code: 'settings' })
  return m * 60_000
}
// the hold an import's reservation carries (set by the importing hub), read by every hub; anything else: the default
const holdOf = (r) => (Number.isInteger(r.hold) && r.hold >= 60_000 && r.hold <= IMPORT_HOLD_MAX_MS ? r.hold : IMPORT_HOLD_MS)
const sha = (s) => createHash('sha256').update(s).digest()
const same = (a, b) => a.length === b.length && timingSafeEqual(a, b)

export class TokenError extends Error { constructor(message) { super(message); this.code = 'invalid' } }
const fail = (m) => { throw new TokenError(m) }

export const validProject = (p) => typeof p === 'string' && PROJECT.test(p)
// a name's reservation key: its lower-cased letters as hex (a name may hold spaces, which an id may not)
const nameKey = (name) => `name_${Buffer.from(String(name).toLowerCase(), 'utf8').toString('hex')}`
const shown = (t) => { const { v, n, hash, held, oauth, ...rest } = t; return { ...rest, hash: undefined } }
/** Whether a name's reservation may be taken (see the header): { free, withdraw: a token id to withdraw first, or null,
 *  copied: whether the token it names is stored }. An import's reservation (`imported`) not marked stored holds its name
 *  the time it carries (`hold`, the importing hub's setting). */
async function stale(tokens, r, now) {
  if (r.token === null || r.token === undefined) return { free: true, withdraw: null }
  const t = await tokens.get(r.token)
  const old = r.stored !== true && now.getTime() - Date.parse(r.at) > (r.imported === true ? holdOf(r) : STALE_MS)
  if (!t || t.revokedAt) return { free: !t ? (r.stored === true || old) : true, withdraw: null }
  // an import's copy not yet counted in (held: false) is inert: nothing to withdraw when its reservation is taken over
  return old ? { free: true, withdraw: t.held === false ? null : t.id } : { free: false, withdraw: null, copied: true }
}
/** Whether the token document `t` is in force: not withdrawn, and — an import's copy (held: false) — counted in: its
 *  name's reservation names it, marked stored. */
async function inForce(names, t) {
  if (!t || t.revokedAt) return false
  if (t.held !== false) return true
  const r = await names.get(nameKey(t.name))
  return r?.token === t.id && r.stored === true
}
/** Withdraws the token `id` if it is live (by compare-and-set); `at`: when. */
const withdrawToken = (tokens, id, at) => mutate(tokens, id, (x) => ({ ...x, revokedAt: x.revokedAt ?? at }))

/**
 * Step 1: reserves `name` for the token `id` (not marked stored) and returns the reservation as written; one already
 * naming `id` (an import run again) is returned as it is. A free or left-behind reservation is taken over by
 * compare-and-set first, and its old token withdrawn only after. Throws a TokenError when a live token holds the name.
 */
async function reserveName(tokens, names, name, id, now, { imported = false, hold } = {}) {
  const key = nameKey(name)
  for (let i = 0; i < 20; i++) {
    const at = now().toISOString()
    const r = await names.get(key)
    if (!r) {
      try { return await names.insert({ id: key, token: id, at, stored: false, imported, ...(imported ? { hold } : {}) }) } catch (e) { if (e.code !== 'duplicate') throw e }
      continue // another hub made it meanwhile: look again
    }
    if (r.token === id) return r
    const st = await stale(tokens, r, now())
    if (!st.free && r.imported === true && r.stored !== true && !st.copied) fail(`There is already a token called ${name}: ${r.token}, an imported old token whose import was cut off before the old token was copied: restart that hub, or run \`bin/hub.mjs token list\` on it, and the import finishes (or withdraw ${r.token} by its id if it should not come in).`)
    if (!st.free && r.imported === true && r.stored !== true) fail(`There is already a token called ${name}: ${r.token}, an imported old token not yet in force (its import is under way, or was cut off: the next start of the hub finishes it); withdrawing it withdraws the user's old token.`)
    if (!st.free) fail(`There is already a token called ${name}; withdraw it first.`)
    const { v, ...body } = r
    const { hold: _, ...rest } = body
    const u = await names.update(key, v, { ...rest, token: id, at, stored: false, imported, ...(imported ? { hold } : {}) })
    if (u) { if (st.withdraw) await withdrawToken(tokens, st.withdraw, at); return u } // taken over first: its step 3 now fails
    // null: another hub changed it meanwhile — look again
  }
  fail(`Too many issues of ${name} at once; try again.`)
}

/** The issued tokens, in the hub's storage. */
export class TokenBook {
  /** `storage`: an open storage (storage/index.mjs), or a function giving one (opened when first needed); `now`: the clock;
   *  `log`: where a clean-up that failed is said (the hub's log: its standard error). */
  constructor({ storage, now = () => new Date(), log = (m) => process.stderr.write(`[goblinworks tokens] ${m}\n`), refreshMs = REFRESH_MS, graceMs = REFRESH_GRACE_MS }) {
    this.open = typeof storage === 'function' ? storage : () => storage
    this.now = now
    this.log = log
    this.refreshMs = refreshMs
    this.graceMs = graceMs
  }

  async #parts() { const s = await this.open(); return { s, tokens: s.collection('tokens'), names: s.collection('token_names') } }

  /** Reserves `name` for the token `id` (step 1); throws when a live token holds the name. */
  #reserve(names, tokens, name, id) { return reserveName(tokens, names, name, id, this.now) }

  /** Frees `name` while its reservation still names the token `id`. */
  async #unreserve(names, name, id) {
    const key = nameKey(name)
    for (let i = 0; i < 20; i++) {
      const r = await names.get(key)
      if (!r || r.token !== id) return
      const { v, ...body } = r
      if (await names.update(key, v, { ...body, token: null, stored: false, imported: false })) return
    }
  }

  /** Withdraws any other live token called `name` once `id` holds it: one no reservation names, never shown (best effort).
   *  Hubs share the storage, so this one may run late (its own token withdrawn, the name issued again meanwhile): each
   *  candidate is read, then the name's reservation read again — a candidate it names is left alone (it holds the name)
   *  — and only then withdrawn, by compare-and-set on the version read first. A token is stored only after its
   *  reservation (step 1), so one the reservation does not name then never holds the name later: a real orphan. */
  async #sweep(tokens, names, name, id) {
    try {
      // an import's copy not counted in (held: false) is inert, and its user may still bring it in: left alone
      const orphans = (await tokens.find({ where: { revokedAt: null } })).filter((x) => x.id !== id && x.held !== false && typeof x.name === 'string' && x.name.toLowerCase() === name.toLowerCase())
      for (const o of orphans) {
        try {
          let done = false
          for (let i = 0; i < 5 && !done; i++) {
            const x = await tokens.get(o.id)
            if (!x || x.revokedAt || x.held === false) { done = true; break }
            const r = await names.get(nameKey(name))
            if (r?.token === x.id) { done = true; break } // it holds the name (issued meanwhile): not an orphan
            const { v, ...body } = x
            if (await tokens.update(x.id, v, { ...body, revokedAt: this.now().toISOString() })) {
              this.log(`withdrew the token ${x.id} (${x.name}): live, but no reservation names it — left by an issue that was refused (never shown), or an old token imported by an earlier version`)
              done = true
            }
            // null: it changed meanwhile — read it again
          }
          if (!done) this.log(`the token ${o.id} (${o.name}) is live without its name, but it kept changing while being withdrawn; withdraw it by its id`)
        } catch (e) { this.log(`the token ${o.id} (${o.name}) is live without its name, but withdrawing it failed: ${e.message}; withdraw it by its id`) }
      }
    } catch (e) { this.log(`looking for live tokens called ${name} without their name failed: ${e.message}`) }
  }

  /** An issue given up after its token was stored: the token withdrawn and the name freed, each said in the log if it fails. */
  async #giveUp(tokens, names, name, id) {
    await withdrawToken(tokens, id, this.now().toISOString()).catch((e) => this.log(`the token ${id} (${name}) was not given out, but withdrawing it failed: ${e.message}; withdraw it by its id`))
    await this.#unreserve(names, name, id).catch((e) => this.log(`freeing the name ${name} after a refused issue failed: ${e.message}; the next issue of it takes it over in a minute`))
  }

  /** Issues a token; returns it (shown once) and its entry. `projects`: the project names it may act on, or ['*']. With
   *  `app` (role app, the owner's; or filer, a teammate's): an app's sign-in — `code`, the one-time sign-in code, instead
   *  of a token. */
  async issue({ name, role, machine = null, projects = ['*'], app = null, host = null }) {
    if (typeof name !== 'string' || !NAME.test(name)) fail('A name: up to 48 letters, digits, spaces, dots, dashes or underscores.')
    if (!ROLES.includes(role)) fail(`A role: ${ROLES.join(', ')}.`)
    if (role === 'runner' && app !== null) fail('A runner never signs in through an app.')
    if (role === 'app' && app === null) fail('An app token names its app (--app <app>).')
    if (app !== null && (typeof app !== 'string' || !APP.test(app))) fail('An app\'s name: up to 48 letters, digits, spaces, dots, dashes or underscores.')
    if (role === 'runner' && (typeof machine !== 'string' || !MACHINE.test(machine))) fail('A runner token names its machine (its host name).')
    if (role !== 'runner' && machine !== null) fail('Only a runner token names a machine.')
    if (!Array.isArray(projects) || !projects.length || !projects.every((p) => p === '*' || validProject(p))) fail('Projects: names, or *.')
    if (host !== null && app === null) fail('A host is named only for an app\'s sign-in (--app).')
    if (host !== null && !hostOk(host)) fail('A host: the name the app sends access to (claude.ai), not an address (https://…).')
    const { s, tokens, names } = await this.#parts()
    const id = randomBytes(6).toString('hex')
    const secret = randomBytes(24).toString('base64url')
    const token = app === null ? `gw_${id}_${secret}` : `gwc_${id}_${secret}`
    const held = await this.#reserve(names, tokens, name, id)
    let entry
    try {
      const n = await s.next('tokens') // the order they were issued in
      entry = { id, n, name, role, machine, projects: [...new Set(projects)], hash: app === null ? sha(token).toString('hex') : null, createdAt: this.now().toISOString(), revokedAt: null }
      if (app !== null) Object.assign(entry, { app, ...(host !== null ? { host: hostOk(host) } : {}), oauth: { code: { hash: hashOf(token), until: this.now().getTime() + CODE_MS, usedAt: null } } })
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
    await this.#sweep(tokens, names, name, id)
    return app === null ? { token, entry: shown(entry) } : { code: token, entry: shown(entry) }
  }

  /** Withdraws a live token by its name or id; returns its entry. Several live with one name (a database put back by
   *  hand) are named by their ids, to withdraw one at a time. */
  async revoke(ref) {
    const { tokens, names } = await this.#parts()
    let t = TOKEN_ID.test(String(ref)) ? await tokens.get(String(ref)) : null
    if (!t && TOKEN_ID.test(String(ref))) { const out = await this.#withdrawUncopied(tokens, names, String(ref)); if (out) return out; t = await tokens.get(String(ref)) }
    if ((!t || t.revokedAt) && typeof ref === 'string' && NAME.test(ref)) {
      const r = await names.get(nameKey(ref))
      t = r?.token ? await tokens.get(r.token) : null
      if (t && (t.revokedAt || t.name.toLowerCase() !== ref.toLowerCase())) t = null
      // the reservation gone or naming another: the live tokens by that name
      const live = []
      for (const x of await tokens.find({ where: { revokedAt: null } })) if (typeof x.name === 'string' && x.name.toLowerCase() === ref.toLowerCase() && (await inForce(names, x))) live.push(x)
      if (live.length > 1) {
        const holder = live.find((x) => x.id === r?.token)
        if (holder) fail(`${live.length} live tokens are called ${ref}: ${holder.id} holds the name; ${live.filter((x) => x !== holder).map((x) => x.id).join(', ')} hold no reservation (left by an issue that was refused, never shown, or an old token imported by an earlier version, which someone may hold): withdraw them by id.`)
        fail(`${live.length} live tokens are called ${ref}: withdraw them by id (${live.map((x) => x.id).join(', ')}).`)
      }
      if (!t && live.length === 1) t = live[0]
    }
    if (!t || t.revokedAt) fail(`No live token is called ${ref}.`)
    const at = this.now().toISOString()
    let out
    try {
      out = await mutate(tokens, t.id, (x) => {
        if (x.revokedAt) fail(`No live token is called ${ref}.`) // another withdrawal got there first
        return { ...x, revokedAt: at }
      })
    } catch (e) {
      if (e instanceof TokenError) throw e
      // its answer lost: it may have landed — this withdrawal's own time says so
      const again = await tokens.get(t.id).catch(() => null)
      if (again?.revokedAt !== at) throw e
      out = again
    }
    if (!out) fail(`No live token is called ${ref}.`)
    // withdrawn: that is the answer. A name not freed is taken over by its next issue (its token withdrawn)
    await this.#unreserve(names, out.name, out.id).catch((e) => this.log(`the token ${out.id} (${out.name}) is withdrawn, but freeing its name failed: ${e.message}; the next issue of the name takes it over`))
    return shown(out)
  }

  /** Withdraws by id an old token an import reserved a name for but was cut off before copying: a withdrawn entry is
   *  inserted under its id (insert: one of it and the import's copy lands, never both), which no import brings in (said
   *  withdrawn), and the name freed. Null when no import's reservation names `id`, or the copy landed first (withdrawn
   *  then as any token). */
  async #withdrawUncopied(tokens, names, id) {
    const [r] = (await names.find({ where: { token: id } })).filter((x) => x.imported === true && x.stored !== true)
    if (!r) return null
    const name = Buffer.from(r.id.slice('name_'.length), 'hex').toString('utf8')
    const at = this.now().toISOString()
    const { s } = await this.#parts()
    const n = await s.next('tokens')
    const entry = { id, n, name, role: null, machine: null, projects: [], hash: null, createdAt: at, revokedAt: at, withdrawnBeforeCopy: true }
    try { await tokens.insert(entry) } catch (e) {
      const there = await tokens.get(id).catch(() => null)
      if (!there) throw e
      if (!there.withdrawnBeforeCopy) return null // the import's copy landed first
    }
    await this.#unreserve(names, name, id).catch((e) => this.log(`the old token ${id} (${name}) is withdrawn, but freeing its name failed: ${e.message}; the next issue of the name takes it over`))
    return shown((await tokens.get(id)) ?? entry)
  }

  /** Why an old token file was left unimported (`bin/hub.mjs token list` says it), or null. */
  async importNote() { const { s } = await this.#parts(); return getNote(s, 'tokens') }

  /** Every token issued, in the order issued; withdrawn ones say when. */
  async list() {
    const { tokens, names } = await this.#parts()
    const out = []
    for (const t of await tokens.find({ sort: [['n', 1], ['createdAt', 1]] })) {
      const signIn = t.oauth ? (t.oauth.access ? 'signed in' : t.oauth.code?.usedAt ? 'signing in' : t.oauth.code?.until > this.now().getTime() ? 'waiting for its sign-in code' : 'its sign-in code expired') : undefined
      const x = { ...shown(t), ...(signIn ? { signIn } : {}) } // `host`: the host it is made for, or signed in to
      out.push(t.held === false && !t.revokedAt && !(await inForce(names, t)) ? { ...x, pending: true } : x)
    }
    return out
  }

  /** Whether the token with this id is issued and not withdrawn. */
  async live(id) {
    if (typeof id !== 'string' || !TOKEN_ID.test(id)) return false
    const { tokens, names } = await this.#parts()
    return inForce(names, await tokens.get(id))
  }

  /** The live entry a presented token is, or null: a token issued, or an app's access token not yet expired. */
  async check(token) {
    if (typeof token !== 'string') return null
    const a = /^gwa_([0-9a-f]{12})_[A-Za-z0-9_-]{43}$/.exec(token)
    if (a) {
      const { tokens, names } = await this.#parts()
      const t = await tokens.get(a[1])
      // its current access token, or a sibling's (R8 review 3: refreshes racing each got a pair)
      const acc = t?.oauth ? oauthPairs(t.oauth).map((p) => p.access).find((x) => x && sameHash(x.hash, token)) : null
      if (!t || t.revokedAt || !acc || !(acc.until > this.now().getTime())) return null
      if (!Array.isArray(t.projects) || !ROLES.includes(t.role) || t.role === 'runner') return null
      if (!(await inForce(names, t))) return null
      // R8 review 5: while siblings are out, a pair's first use is marked, so a rotation from a sibling can tell whether
      // another pair of that generation was in use too (two holders)
      if (Array.isArray(t.oauth.siblings) && t.oauth.siblings.length && !acc.seen) await this.#seen(tokens, t.id, token)
      return shown(t)
    }
    const m = /^gw_([0-9a-f]{12})_[A-Za-z0-9_-]{32}$/.exec(token)
    if (!m) return null
    const { tokens, names } = await this.#parts()
    const t = await tokens.get(m[1])
    if (!t || t.revokedAt || typeof t.hash !== 'string' || !/^[0-9a-f]{64}$/.test(t.hash) || !same(Buffer.from(t.hash, 'hex'), sha(token))) return null
    if (!Array.isArray(t.projects) || !ROLES.includes(t.role)) return null
    if (!(await inForce(names, t))) return null
    return shown(t)
  }

  /** Marks the pair whose access token is `token` as used (R8 review 5); a failure is said in the log, the check stands. */
  async #seen(tokens, id, token) {
    const mark = (p) => (p?.access && sameHash(p.access.hash, token) ? { ...p, access: { ...p.access, seen: true } } : p)
    try {
      await mutate(tokens, id, (x) => {
        const o = x.oauth
        if (!o) return x
        const own = mark({ access: o.access, refresh: o.refresh })
        return { ...x, oauth: { ...o, access: own.access, siblings: Array.isArray(o.siblings) ? o.siblings.map(mark) : o.siblings } }
      })
    } catch (e) { this.log(`${id}: marking an access token used failed: ${e.message}`) }
  }

  /** The sign-in page's step: a person's one-time sign-in `code`, for the app `client` sending them back to `redirect`
   *  with the PKCE `challenge` (S256). Returns { code: the authorization code, name, role, app, projects }. A refusal
   *  before the code is checked (a bad redirect or challenge) leaves it unused. */
  async authorize({ code, client, redirect, challenge } = {}) {
    if (typeof client !== 'string' || !CLIENT.test(client)) oauthFail('invalid_request', 'The app\'s client id.')
    if (!redirectOk(redirect)) oauthFail('invalid_request', 'The redirect: an https address (or http to this machine), without a fragment.')
    if (typeof challenge !== 'string' || !CHALLENGE.test(challenge)) oauthFail('invalid_request', 'A PKCE challenge, S256 (43 base64url characters).')
    const s = await this.open(), tokens = s.collection('tokens')
    const t = await appEntry(tokens, /^gwc_([0-9a-f]{12})_[A-Za-z0-9_-]{32}$/, code)
    const bad = () => oauthFail('invalid_grant', 'That sign-in code is not one the hub gave, or it was used, expired or withdrawn: make a new one at the hub.')
    if (!sameHash(t.oauth.code?.hash, code)) bad()
    const to = new URL(redirect).host.toLowerCase()
    // made for one host: refused (and left unused) for an app sending access anywhere else
    if (t.host && t.host !== to) oauthFail('invalid_grant', `That sign-in code was made for an app that sends access to ${t.host}; this one sends it to ${to}.`)
    const grant = `gwg_${t.id}_${secretPart(32)}`
    const now = this.now().getTime()
    const out = await mutate(tokens, t.id, (x) => {
      const c = x.oauth?.code
      if (x.revokedAt || !c || c.usedAt || !(c.until > now)) bad()
      if (x.host && x.host !== to) bad()
      return { ...x, host: to, oauth: { ...x.oauth, code: { ...c, usedAt: new Date(now).toISOString() }, grant: { hash: hashOf(grant), client, redirect, challenge, until: now + GRANT_MS, usedAt: null } } }
    })
    if (!out) bad()
    return { code: grant, name: out.name, role: out.role, app: out.app, projects: out.projects, host: to }
  }

  /** The app's exchange: the authorization `code` with its PKCE `verifier`, the same `client` and `redirect` as at the
   *  sign-in page. Returns the token answer ({ access_token, token_type, expires_in, refresh_token }). The code is spent
   *  by any try with it, right or wrong; presented again, the entry is withdrawn (it may have been stolen). */
  async exchange({ code, verifier, client, redirect } = {}) {
    const s = await this.open(), tokens = s.collection('tokens')
    const t = await appEntry(tokens, /^gwg_([0-9a-f]{12})_[A-Za-z0-9_-]{43}$/, code)
    const bad = (m = 'That authorization code is not one the hub gave, or it was used, expired or withdrawn.') => oauthFail('invalid_grant', m)
    if (!sameHash(t.oauth.grant?.hash, code)) bad()
    const now = this.now().getTime()
    let reused = false, ok = false, pair = null
    const out = await mutate(tokens, t.id, (x) => {
      const g = x.oauth?.grant
      if (!g || !sameHash(g.hash, code)) bad()
      if (g.usedAt) { reused = true; return x }
      if (x.revokedAt) bad()
      ok = g.until > now && client === g.client && redirect === g.redirect && typeof verifier === 'string' && VERIFIER.test(verifier) && sha(verifier).toString('base64url') === g.challenge
      const mark = randomBytes(32).toString('hex') // R8 review 4: what makes this sign-in's refresh tokens known, old ones too
      pair = ok ? newPair(x.id, now, { mark, gen: 0 }) : null
      return { ...x, oauth: { ...x.oauth, grant: { ...g, usedAt: new Date(now).toISOString() }, ...(ok ? { ...pair.stored, client, signedInAt: now, mark, gen: 0, previous: null, siblings: [] } : {}) } }
    })
    if (!out) bad()
    if (reused) {
      const was = !out.revokedAt
      await this.#withdrawCopied(out, 'an authorization code it had already used was presented again (stolen?)')
      throw Object.assign(new OAuthError('invalid_grant', 'That authorization code was used already; the app\'s sign-in is withdrawn. Make a new sign-in code at the hub.'), was ? { withdrawn: { id: out.id, name: out.name, app: out.app } } : {})
    }
    if (!ok) bad('The authorization code does not match: its verifier, its app or its redirect, or it expired.')
    return pairOut(pair)
  }

  /** A refresh: the app's refresh `token`, from the same `client`, within the refresh lifetime from the sign-in. A new
   *  access and refresh token, one generation on; the old ones end. Those rotated out are kept as hashes in `previous`
   *  (with when).
   *  R8 review 3: one in `previous` presented again within the grace window is a refresh racing another, or retried: it
   *  is accepted RACE_EXTRA_USES more times, each giving a sibling pair (`siblings`) good as current, said in the log
   *  ("racing"); past that it is refused, nothing withdrawn.
   *  R8 review 4: any other genuine refresh token of the sign-in (its mark right, whatever its generation) was rotated
   *  out and copied (RFC 9700 §4.14.2): the entry is withdrawn, said in the log, and the refusal carries `withdrawn`
   *  (the entry) for the API to tell the owner. A refusal for a token that matched carries `matched`.
   *  R8 review 5: only the token presented at the last rotation (`previous.rotated`) races; another genuine token of the
   *  generation before withdraws, as above. A rotation from a sibling while another pair of its generation was in use
   *  too carries `raced` (the entry) beside the token answer, for the API to tell the owner; any other is logged only. */
  async refresh({ token, client } = {}) {
    const s = await this.open(), tokens = s.collection('tokens')
    const old = typeof token === 'string' ? OLD_REFRESH_TOKEN.exec(token) : null
    if (old) await this.#oldFormat(tokens, old[1])
    const t = await appEntry(tokens, REFRESH_TOKEN, token)
    const gen = Number(REFRESH_TOKEN.exec(token)[2])
    const bad = (m = 'That refresh token is not one the hub gave, or it was used or withdrawn: sign in again.') => oauthFail('invalid_grant', m)
    const now = this.now().getTime()
    const matched = (m) => { throw Object.assign(new OAuthError('invalid_grant', m), { matched: true }) }
    let pair = null, reused = false, capped = false, race = 0, fromSibling = false, twoHolders = false
    const out = await mutate(tokens, t.id, (x) => {
      const o = x.oauth
      reused = capped = fromSibling = twoHolders = false; race = 0
      if (x.revokedAt || !o?.refresh || client !== o.client || typeof o.mark !== 'string' || !Number.isInteger(o.gen)) bad()
      const siblings = Array.isArray(o.siblings) ? o.siblings : []
      const current = [o.refresh.hash, ...siblings.map((y) => y.refresh?.hash)]
      const since = o.signedInAt
      const lifetime = () => { if (!(now < since + this.refreshMs)) matched(`This sign-in is ${Math.round(this.refreshMs / DAY)} days old, as long as a sign-in lasts: sign in again with a new sign-in code.`) }
      const which = current.findIndex((h) => sameHash(h, token))
      if (which < 0) {
        if (!marked(o.mark, x.id, token)) bad() // junk, even shaped like one of this app's: nothing withdrawn
        const prev = o.previous
        // R8 review 5: only the very token presented at that rotation — not the other pairs rotated out with it
        if (prev && gen === o.gen - 1 && sameHash(prev.rotated, token) && now < prev.at + this.graceMs) {
          // rotated out just now: two refreshes at once, or a retry whose answer was lost — a sibling pair, a few times
          if (prev.uses >= RACE_EXTRA_USES) { capped = true; return x }
          lifetime()
          pair = newPair(x.id, now, o); race = prev.uses + 1
          return { ...x, oauth: { ...o, siblings: [...siblings, pair.stored], previous: { ...prev, uses: race } } }
        }
        reused = true // genuine and not current: rotated out, however long ago
        return x
      }
      lifetime()
      fromSibling = which > 0
      // two holders: a pair of this generation other than the one presented was used too (marked at its first use)
      twoHolders = fromSibling && oauthPairs(o).some((p, i) => i !== which && p.access?.seen === true)
      pair = newPair(x.id, now, { mark: o.mark, gen: o.gen + 1 })
      return { ...x, oauth: { ...o, ...pair.stored, gen: o.gen + 1, siblings: [], previous: { rotated: current[which], at: now, uses: 0 } } }
    })
    if (!out) bad()
    if (capped) {
      this.log(`${out.name} (${out.app ?? 'an app'}, ${out.id}): racing — a refresh token just rotated out came back more than ${RACE_EXTRA_USES} more times within the grace window: refused, the sign-in stands`)
      matched('That refresh token was just replaced by another refresh: use the newest one; the sign-in still stands.')
    }
    if (reused) {
      await this.#withdrawCopied(out, `a refresh token it had already used was presented again (generation ${gen}; the current one is ${out.oauth.gen}: copied?)`)
      throw Object.assign(new OAuthError('invalid_grant', 'That refresh token was used already, so it may have been copied: the app\'s sign-in is withdrawn. Make a new sign-in code at the hub.'), { matched: true, withdrawn: { id: out.id, name: out.name, app: out.app } })
    }
    // a copied token racing the app's own refreshes looks just like this: it is said, so it stays visible
    if (race) this.log(`${out.name} (${out.app ?? 'an app'}, ${out.id}): racing — a refresh token just rotated out came back within the grace window (use ${race} of ${RACE_EXTRA_USES}): a sibling pair given; two refreshes at once, a retry, or a copy`)
    if (fromSibling && twoHolders) {
      this.log(`${out.name} (${out.app ?? 'an app'}, ${out.id}): refreshed from a sibling pair a racing use gave while another pair of that generation was in use too — two holders, maybe a copied token; the sign-in stands, the owner is told`)
      return { ...pairOut(pair), raced: { id: out.id, name: out.name, app: out.app } }
    }
    if (fromSibling) this.log(`${out.name} (${out.app ?? 'an app'}, ${out.id}): refreshed from a sibling pair a racing use gave, no other pair of it in use — two refreshes at once where the app kept that pair, or a retry; the sign-in stands`)
    return pairOut(pair)
  }

  /** R8 review 5: a refresh token from before review 4 (no generation). Its sign-in, made before then (no mark), is
   *  refused — the app signs in again — and said in the log once per sign-in; anything else is junk, refused as such. */
  async #oldFormat(tokens, id) {
    const t = await tokens.get(id)
    if (!t?.oauth?.refresh || t.revokedAt || typeof t.oauth.mark === 'string') oauthFail('invalid_grant', 'That is not a code this hub gave.')
    if (!this.#oldSaid.has(id)) {
      this.#oldSaid.add(id)
      this.log(`${t.name} (${t.app ?? 'an app'}, ${id}): a sign-in made before this hub's update (its refresh tokens carry no generation) is refused; the app must sign in again with a new sign-in code (giving its old token back withdraws nothing: withdraw it by name)`)
    }
    oauthFail('invalid_grant', 'This sign-in was made before the hub was updated and its refresh tokens are no longer accepted: sign in again with a new sign-in code from the hub.')
  }
  #oldSaid = new Set()

  /** An app's sign-in withdrawn because one of its codes or tokens may have been copied: said in the log. */
  async #withdrawCopied(entry, why) {
    if (entry.revokedAt) return
    try {
      await this.revoke(entry.id)
      this.log(`${entry.name} (${entry.app ?? 'an app'}, ${entry.id}): ${why}; its sign-in is withdrawn — issue a new sign-in code to sign in again`)
    } catch (e) { this.log(`${entry.name} (${entry.id}): ${why}, but withdrawing it failed: ${e.message}; withdraw it by its id`) }
  }

  /** RFC 7009: an app gives back its access or refresh `token` (the current ones), from the same `client`: its sign-in
   *  is withdrawn. Anything else — a token it does not know, another app's, the hub's key — changes nothing; true when it
   *  withdrew one: the withdrawn entry's name (R8 review 2: so the MCP drops only that sign-in from its cache), else null. */
  async giveBack({ token, client } = {}) {
    const a = typeof token === 'string' ? /^gwa_([0-9a-f]{12})_[A-Za-z0-9_-]{43}$/.exec(token) : null
    const r = typeof token === 'string' ? REFRESH_TOKEN.exec(token) : null
    const m = a ? ['', 'a', a[1]] : r ? ['', 'r', r[1]] : null
    if (!m) return null
    const s = await this.open(), tokens = s.collection('tokens')
    const t = await tokens.get(m[2])
    const o = t?.oauth
    if (!t || t.revokedAt || !o || client !== o.client || !oauthPairs(o).some((p) => sameHash((m[1] === 'a' ? p.access : p.refresh)?.hash, token))) return null
    try { await this.revoke(t.id) } catch (e) { if (e instanceof TokenError) return null; throw e }
    this.log(`${t.name} (${t.app ?? 'an app'}, ${t.id}): the app gave its token back; its sign-in is withdrawn`)
    return t.name
  }
}

// The OAuth steps (R8): each a compare-and-set on the app's entry, so a code is used once whichever hub is asked.
const appEntry = async (tokens, re, code) => {
  const m = typeof code === 'string' ? re.exec(code) : null
  if (!m) oauthFail('invalid_grant', 'That is not a code this hub gave.')
  const t = await tokens.get(m[1])
  if (!t?.oauth) oauthFail('invalid_grant', 'That is not a code this hub gave.')
  return t
}
// a refresh token's mark (R8 review 4): an HMAC under the sign-in's key over its id, generation and random half
const markOf = (key, id, gen, nonce) => createHmac('sha256', Buffer.from(key, 'hex')).update(`refresh\n${id}\n${gen}\n`).update(nonce).digest().subarray(0, 16)
/** Whether `token` is a refresh token the hub made for the sign-in whose key is `key` (any generation). */
const marked = (key, id, token) => {
  const m = REFRESH_TOKEN.exec(token)
  if (!m || m[1] !== id || !/^[0-9a-f]{64}$/.test(key)) return false
  const raw = Buffer.from(m[3], 'base64url')
  return raw.length === 32 && same(raw.subarray(16), markOf(key, id, Number(m[2]), raw.subarray(0, 16)))
}
/** A new access and refresh token for the entry `id`; the refresh token of generation `gen`, marked with `mark`. */
const newPair = (id, now, { mark, gen }) => {
  const nonce = randomBytes(16)
  const access = `gwa_${id}_${secretPart(32)}`, refresh = `gwr_${id}_${gen}_${Buffer.concat([nonce, markOf(mark, id, gen, nonce)]).toString('base64url')}`
  return { access, refresh, stored: { access: { hash: hashOf(access), until: now + ACCESS_MS }, refresh: { hash: hashOf(refresh) } } }
}
/** An app's pairs good as current: its own and the siblings refreshes racing were given (R8 review 3). */
const oauthPairs = (o) => [{ access: o.access, refresh: o.refresh }, ...(Array.isArray(o.siblings) ? o.siblings : [])]
const pairOut = (p) => ({ access_token: p.access, token_type: 'Bearer', expires_in: ACCESS_MS / 1000, refresh_token: p.refresh })

/** Why an entry of the old token file is not one to import — null when it is. */
function oldEntryProblem(t) {
  if (!t || typeof t !== 'object' || Array.isArray(t)) return 'not a token'
  if (typeof t.id !== 'string' || !TOKEN_ID.test(t.id)) return 'no id'
  if (typeof t.name !== 'string' || !NAME.test(t.name)) return 'no name'
  if (t.role !== 'filer' && t.role !== 'runner') return 'no role'
  if (t.machine !== null && typeof t.machine !== 'string') return 'bad machine'
  if (!Array.isArray(t.projects) || !t.projects.every((p) => p === '*' || validProject(p))) return 'bad projects'
  if (typeof t.hash !== 'string' || !/^[0-9a-f]{64}$/.test(t.hash)) return 'no hash'
  if (typeof t.createdAt !== 'string' || (t.revokedAt !== null && typeof t.revokedAt !== 'string')) return 'bad dates'
  return null
}

/**
 * The one-time import of the token file from before S1f (`file`: { version: 1, tokens }) into the storage. Ids, hashes
 * and dates are kept. A withdrawn token is copied as it is. A live one comes in as an issue is made, but its copy is
 * inert until it is counted in, so nothing is ever undone:
 * 1. its name is reserved (marked as an import's), as an issue's step 1;
 * 2. its copy is stored with `held: false`: such a copy is in force only while its name's reservation names it, marked
 *    stored (`inForce`) — no check accepts it, no sweep withdraws it, no takeover withdraws it, before that;
 * 3. the reservation is marked stored, by compare-and-set: the copy is counted in. A failed one is read again (another
 *    import of the same file may have marked it). Then the copy is read again — there and not withdrawn, or it is said
 *    withdrawn — and set `held: true` (best effort: a copy counted in is in force either way).
 * A copy is never removed and never withdrawn by the import, so token documents' versions only rise and a copy another
 * run counted in meanwhile is never lost. A live token is left out (its copy, if any, stays inert) when another live
 * token holds its name, when another hub took the name over before step 3, when another token has its id, or when the
 * storage has it withdrawn (also when withdrawn mid-import); a run again once the name is free brings it in (so the note
 * says to withdraw a left-out one by its id if it should not come back).
 * An import's reservation not yet marked holds its name `importHoldMs` (the importing hub's
 * GOBLIN_TOKEN_IMPORT_HOLD_MINUTES, default 15 minutes, kept on the reservation as `hold` so every hub respects it), an
 * issue's one minute: an import cut off between its steps blocks the name that long (an issue meanwhile is refused,
 * naming the old token: if it was cut off before the copy, saying to restart that hub), and the file stays for the next
 * start to finish. Withdrawing such a token by its id before any copy exists inserts a withdrawn entry under its id
 * (`withdrawnBeforeCopy`; one insert of the two lands), so no import brings it in after (said withdrawn). What can still happen: a hub whose
 * clock is ahead by more than the hold, or an issue after a cut-off import's hold ran out, takes the name over; the
 * old token is then not in force — its user refused — until the owner withdraws the new one and the import runs again.
 * The import says so (TAKEN, in its result and the note) and `token list` shows the copy "not in force". Not handled:
 * a token of the file whose 48-bit id another token already has (CLASH, said; it is issued again by hand).
 * Before reporting, each one left out is read
 * again: one another run counted in meanwhile came in. When every token is in, the file is renamed `<file>.imported`;
 * otherwise it is left, and a note (`bin/hub.mjs token list`) says which came in, which did not and why — unless another
 * run renamed the file meanwhile (then it brought every one in). Returns { imported } (how many this run brought in:
 * withdrawn ones copied, live ones counted in), { imported, skipped: why }, or null when there is no file. `now`: the clock. A file it cannot
 * read whole and right throws (code broken), never read in part.
 */
export async function importTokens({ storage, file, now = () => new Date(), importHoldMs = IMPORT_HOLD_MS }) {
  if (!(Number.isInteger(importHoldMs) && importHoldMs >= 60_000 && importHoldMs <= IMPORT_HOLD_MAX_MS)) throw Object.assign(new Error('importHoldMs: whole minutes from 1 to a week, in ms'), { code: 'settings' })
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
  const mine = new Set() // ids this run brought in: withdrawn ones it copied, live ones it counted in
  const left = new Map() // id → why
  const CLASH = 'another token has its id', GONE = 'withdrawn in the storage', HELD = 'another live token holds its name', TAKEN = 'another hub took its name meanwhile'
  // step 2: stored as it was (a live one inert: held false), or found from an earlier run: true, else why not (CLASH: another
  // token has its id; GONE: withdrawn by id before any import copied it)
  const store = async (t) => {
    const there = await tokens.get(t.id)
    if (there) return there.withdrawnBeforeCopy ? GONE : there.hash === t.hash || CLASH
    const n = await s.next('tokens') // a run again after one cut off here uses up one number
    const doc = { id: t.id, n, name: t.name, role: t.role, machine: t.machine, projects: [...t.projects], hash: t.hash, createdAt: t.createdAt, revokedAt: t.revokedAt, ...(t.revokedAt ? {} : { held: false }) }
    try { await tokens.insert(doc) } catch (e) {
      const now2 = await tokens.get(t.id).catch(() => null)
      if (!now2) throw e
      return now2.withdrawnBeforeCopy ? GONE : now2.hash === t.hash || CLASH
    }
    if (t.revokedAt) mine.add(t.id)
    return true
  }
  // whether a live token of the file is in: its copy there with its hash, and in force
  const isIn = async (t) => { const d = await tokens.get(t.id); return d?.hash === t.hash && (await inForce(names, d)) }
  for (const t of v.tokens) {
    const there = await tokens.get(t.id)
    if (there?.withdrawnBeforeCopy) { left.set(t.id, GONE); continue }
    if (there && there.hash !== t.hash) { left.set(t.id, CLASH); continue } // its name's reservation is left as it is
    if (t.revokedAt) { const ok = await store(t); if (ok !== true) left.set(t.id, ok); continue }
    if (there?.revokedAt) { left.set(t.id, GONE); continue }
    let held
    try { held = await reserveName(tokens, names, t.name, t.id, now, { imported: true, hold: importHoldMs }) } catch (e) {
      if (!(e instanceof TokenError)) throw e
      left.set(t.id, HELD) // a copy an earlier run left stays inert
      continue
    }
    const ok = await store(t)
    if (ok !== true) { left.set(t.id, ok); continue }
    // step 3, read again when it fails: marked by another import of the same file, or taken over by another hub
    let done = false, byMe = false
    for (let i = 0; i < 20 && held && held.token === t.id; i++) {
      if (held.stored === true) { done = true; break }
      const { v: hv, ...body } = held
      try { if (await names.update(held.id, hv, { ...body, stored: true, imported: true })) { done = byMe = true; break } } catch (e) {
        const again = await names.get(held.id) // its answer lost: it may have landed
        if (!(again?.token === t.id && again.stored === true)) throw e
      }
      held = await names.get(held.id)
    }
    if (!done) { left.set(t.id, (await tokens.get(t.id))?.revokedAt ? GONE : TAKEN); continue } // its copy stays inert
    // counted in: the copy there and live, then marked held (by compare-and-set; one that fails is in force anyway)
    const d = await tokens.get(t.id)
    if (!d || d.hash !== t.hash || d.revokedAt) { left.set(t.id, GONE); continue }
    if (byMe) mine.add(t.id)
    if (d.held === false) { const { v: dv, ...body } = d; await tokens.update(d.id, dv, { ...body, held: true }).catch(() => null) }
  }
  const finish = async () => {
    await setNote(s, 'tokens', null)
    try { renameSync(file, `${file}.imported`) } catch (e) { if (e.code !== 'ENOENT') throw e } // another importer renamed it first
    await setNote(s, 'tokens', null) // again: a run that wrote its note meanwhile saw the file still there
    return { imported: mine.size }
  }
  for (let round = 0; round < 5; round++) {
    // read again: one left out that another run counted in meanwhile came in
    for (const [id, why] of [...left]) if ((why === HELD || why === TAKEN) && (await isIn(v.tokens.find((t) => t.id === id)))) left.delete(id)
    if (!left.size) return finish()
    const named = (t) => `${t.name} (${t.id})`
    const came = v.tokens.filter((t) => !left.has(t.id)).map(named)
    const why = `${v.tokens.filter((t) => left.has(t.id)).map((t) => `${named(t)}: ${left.get(t.id)}`).join('; ')} — not imported; ${came.length ? `${came.join(', ')} came in` : 'none came in'}`
    const advice = [
      [...left.values()].some((w) => w === HELD || w === TAKEN) && 'for a name another token holds: withdraw that one and run the import again (restart the hub, or run bin/hub.mjs token list), or issue the left-out one again under another name; withdraw the left-out one by its id if it should not come back (a later start counts its copy in once its name is free)',
      [...left.values()].includes(GONE) && 'one withdrawn in the storage stays withdrawn: issue a new one if it is still needed',
      [...left.values()].includes(CLASH) && 'one whose id another token has: issue a new one',
      'once nothing more is to come in, rename the file to tokens.json.imported',
    ].filter(Boolean).join('; ')
    await setNote(s, 'tokens', `An older token file on one hub was not imported whole: ${why}. To do: ${advice}.`)
    // another run renamed the file meanwhile: it brought every one in (its note cleared after the rename)
    if (!existsSync(file)) { await setNote(s, 'tokens', null); return { imported: mine.size } }
    let changed = false
    for (const [id, w] of left) if ((w === HELD || w === TAKEN) && (await isIn(v.tokens.find((t) => t.id === id)))) changed = true
    if (!changed) return { imported: mine.size, skipped: `${why}; ${file} is left as it is for a person to look at` }
  }
  return { imported: mine.size, skipped: `tokens came in from another import meanwhile; run the import again to see what is left; ${file} is left as it is` }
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
