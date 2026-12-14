// Parties and tokens. The config file (handoff.json) names each party with the sha256 of its token, never the token,
// and the states it may move an item to. A token is checked against every party's hash in constant time. The Guard
// keeps per-address rate limits and locks an address out after bad tokens.
import { createHash, randomBytes, timingSafeEqual } from 'node:crypto'
import { readFileSync } from 'node:fs'
import { ITCH_WORKFLOW, BLOCKED } from './board.mjs'
import { checkOAuth } from './oauth.mjs'

const NAME = /^[a-z][a-z0-9_-]{0,31}$/
const HEX64 = /^[0-9a-f]{64}$/
const MAX_TOKEN = 512
const NO_HASH = Buffer.alloc(32)   // stands in for a party with no token, so every compare takes the same time

export const hashToken = (token) => createHash('sha256').update(String(token)).digest('hex')
/** A new token: hb_ and 32 random bytes, base64url (43 characters). */
export const newToken = () => `hb_${randomBytes(32).toString('base64url')}`

function checkWorkflow(w) {
  if (!w || typeof w !== 'object') throw new Error('workflow: an object with states, start and next')
  const states = w.states
  if (!Array.isArray(states) || !states.length || states.some((s) => typeof s !== 'string' || !NAME.test(s))) throw new Error('workflow.states: a list of names (a-z, 0-9, _ and -)')
  const all = [...new Set([...states.filter((s) => s !== BLOCKED), BLOCKED])]
  const known = new Set(all)
  if (!Array.isArray(w.start) || !w.start.length || w.start.some((s) => !known.has(s) || s === BLOCKED)) throw new Error('workflow.start: the states a new item may start in, from workflow.states')
  const next = {}
  for (const [from, tos] of Object.entries(w.next ?? {})) {
    if (!known.has(from) || from === BLOCKED) throw new Error(`workflow.next: ${from} is not a state`)
    if (!Array.isArray(tos) || tos.some((t) => !known.has(t) || t === BLOCKED)) throw new Error(`workflow.next.${from}: a list of states (blocked is always allowed, so leave it out)`)
    next[from] = [...tos]
  }
  return { states: all, start: [...w.start], next }
}

function checkContext(c) {
  if (c === undefined || c === null) return null
  if (typeof c !== 'object' || typeof c.repo !== 'string' || !/^[A-Za-z0-9_.-]{1,100}\/[A-Za-z0-9_.-]{1,100}$/.test(c.repo)) throw new Error('context.repo: owner/name of a public GitHub repository')
  const branch = c.branch ?? 'main'
  if (typeof branch !== 'string' || !/^[A-Za-z0-9_./-]{1,100}$/.test(branch) || branch.includes('..')) throw new Error('context.branch: a branch name')
  return Object.freeze({ repo: c.repo, branch })
}

/**
 * Reads the config: { parties: { name: { sha256, states: [...] | "*", settle?, anyTransition?, ask?, report?, sendTo? } },
 * workflow?, context?, oauth? }. Returns { parties: Map(name → party), workflow, context, oauth }. Throws, saying what is wrong, on anything odd.
 */
export function loadConfig(file) {
  let raw
  try { raw = JSON.parse(readFileSync(file, 'utf8')) } catch (e) { throw new Error(`The config ${file} could not be read: ${e.code ?? e.message}`) }
  if (!raw || typeof raw !== 'object' || !raw.parties || typeof raw.parties !== 'object') throw new Error(`The config ${file}: no "parties"`)
  const workflow = checkWorkflow(raw.workflow ?? ITCH_WORKFLOW)
  const parties = new Map()
  const seen = new Set()
  const names = Object.keys(raw.parties)
  for (const [name, p] of Object.entries(raw.parties)) {
    if (!NAME.test(name) || name === 'all') throw new Error(`The config: "${name}" cannot be a party's name (a-z, 0-9, _ and -; not "all")`)
    if (!p || typeof p !== 'object') throw new Error(`The config: party ${name} is not an object`)
    const sha = String(p.sha256 ?? '').toLowerCase()
    const oauthOnly = p.sha256 === undefined && raw.oauth?.party === name   // reached only by OAuth sign-ins (DECISIONS 97)
    if (!oauthOnly && !HEX64.test(sha)) throw new Error(`The config: party ${name} needs "sha256", the token's sha256 in hex (make one with handoff-token)`)
    if (!oauthOnly && seen.has(sha)) throw new Error(`The config: two parties have the same token (${name})`)
    seen.add(sha)
    const hash = oauthOnly ? null : Buffer.from(sha, 'hex')
    let states
    if (p.states === '*') states = '*'
    else {
      if (!Array.isArray(p.states)) throw new Error(`The config: party ${name} needs "states", a list or "*"`)
      for (const s of p.states) if (!workflow.states.includes(s)) throw new Error(`The config: party ${name}: ${s} is not a state of the workflow`)
      states = new Set(p.states)
    }
    let sendTo = null
    if (p.sendTo !== undefined) {
      if (!Array.isArray(p.sendTo) || p.sendTo.some((t) => t !== 'all' && !names.includes(t))) throw new Error(`The config: party ${name}: "sendTo" is a list of parties (or "all")`)
      sendTo = [...p.sendTo]
    }
    const settle = p.settle === true
    parties.set(name, Object.freeze({
      name,
      hash,
      states: states === '*' ? '*' : [...states],
      settle,
      anyTransition: p.anyTransition === true,
      ask: p.ask !== false,                      // may put questions to the owner (default yes)
      report: p.report === true || settle,       // may post business reports (DECISIONS 97: Bolin and the owner)
      sendTo,                                    // whom it may message; null: anyone
      may: (s) => states === '*' || states.has(s),
    }))
  }
  if (!parties.size) throw new Error(`The config ${file}: no parties`)
  return { parties, workflow, context: checkContext(raw.context), oauth: checkOAuth(raw.oauth, parties) }
}

/** The party whose token this is, or null. Every party's hash is compared, in constant time, whatever matches. */
export function findParty(cfg, token) {
  if (typeof token !== 'string' || !token || token.length > MAX_TOKEN) return null
  const h = createHash('sha256').update(token).digest()
  let found = null
  for (const p of cfg.parties.values()) if (timingSafeEqual(h, p.hash ?? NO_HASH) && p.hash && !found) found = p
  return found
}

/**
 * Per-address limits. allow(addr): 0, or the seconds to wait (a token bucket: `rate` a second, `burst` at once).
 * fail(addr): a bad token; `maxFails` within `failWindowMs` locks the address out for `lockMs`. locked(addr): seconds.
 */
export class Guard {
  constructor({ now = Date.now, rate = 2, burst = 30, maxFails = 10, failWindowMs = 15 * 60_000, lockMs = 30 * 60_000, maxAddrs = 20_000 } = {}) {
    Object.assign(this, { now, rate, burst, maxFails, failWindowMs, lockMs, maxAddrs })
    this.buckets = new Map(); this.fails = new Map(); this.locks = new Map()
  }

  #room(map) { if (map.size >= this.maxAddrs) map.delete(map.keys().next().value) }

  allow(addr) {
    const t = this.now()
    let b = this.buckets.get(addr)
    if (!b) { this.#room(this.buckets); b = { tokens: this.burst, at: t } }
    else this.buckets.delete(addr)
    b.tokens = Math.min(this.burst, b.tokens + ((t - b.at) / 1000) * this.rate); b.at = t
    this.buckets.set(addr, b)
    if (b.tokens >= 1) { b.tokens -= 1; return 0 }
    return Math.max(1, Math.ceil((1 - b.tokens) / this.rate))
  }

  fail(addr) {
    const t = this.now()
    const list = (this.fails.get(addr) ?? []).filter((at) => t - at < this.failWindowMs)
    list.push(t)
    this.fails.delete(addr); this.#room(this.fails); this.fails.set(addr, list)
    if (list.length >= this.maxFails) { this.#room(this.locks); this.locks.set(addr, t + this.lockMs); this.fails.delete(addr) }
  }

  locked(addr) {
    const until = this.locks.get(addr)
    if (until === undefined) return 0
    const left = until - this.now()
    if (left <= 0) { this.locks.delete(addr); return 0 }
    return Math.ceil(left / 1000)
  }
}
