// Ship (DECISIONS 80, 2026-12-13): each project's open pull requests, read on GitHub with the hub's own sign-in (`gh`, as
// the hub's user is signed in: `gh auth login`, or GH_TOKEN in the hub's environment), each with a plain verdict —
// **safe to merge** = checks green AND mergeable AND no hold; otherwise what it is waiting on. Holds: a `hold` label on
// the pull request, and the hub's own record of who put it and why (ship-holds.json, 0600). Merge and Close are the
// phone's (its own key, src/api.mjs). Nothing of the hub's sign-in is ever sent on: only the fields read here.
import { execFile } from 'node:child_process'
import { readFileSync, writeFileSync, renameSync, mkdirSync, chmodSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'

export const HOLD_LABEL = 'hold'
export const PR_FIELDS = 'number,title,url,author,body,headRefName,headRefOid,baseRefName,isCrossRepository,isDraft,mergeable,mergeStateStatus,reviewDecision,statusCheckRollup,labels,updatedAt,state'
const OK_RUN = ['SUCCESS', 'NEUTRAL', 'SKIPPED']
const RED_STATE = ['FAILURE', 'ERROR']
const RUNNING_STATE = ['PENDING', 'EXPECTED']

/** A pull request's checks: green, running, red or none, and which are failing or running (by name). */
export function checksOf(rollup) {
  const failing = [], running = []
  const list = Array.isArray(rollup) ? rollup : []
  for (const c of list) {
    if (!c || typeof c !== 'object') continue
    const name = String(c.name || c.context || 'a check')
    if (c.__typename === 'StatusContext' || (c.state && !c.status)) {
      if (RED_STATE.includes(c.state)) failing.push(name)
      else if (RUNNING_STATE.includes(c.state)) running.push(name)
    } else if (c.status !== 'COMPLETED') running.push(name)
    else if (!OK_RUN.includes(c.conclusion)) failing.push(name)
  }
  const state = !list.length ? 'none' : failing.length ? 'red' : running.length ? 'running' : 'green'
  return { state, failing, running, total: list.length }
}

/** The runner's request it was built for: its body's `Request: req_…` line (devteam/src/session.mjs), or null. */
export function requestOf(body) {
  return /^Request: (req_[0-9a-f]{12})\s*$/m.exec(String(body ?? ''))?.[1] ?? null
}

const hasHoldLabel = (pr) => (pr.labels ?? []).some((l) => String(l?.name ?? '').toLowerCase() === HOLD_LABEL)

/**
 * The verdict: { safe, line, waitingOn: [{ kind, words }] }. `hold`: the hub's record ({ by, reason }) or null. Safe needs
 * checks green (or none), mergeable, no hold; also not a draft, no review asking for changes, nothing else GitHub blocks it
 * on — each of those would make the merge fail, so each is said as what it waits on. `trusted`: the logins with write
 * access to the repository (null: not known). No checks at all is safe only from one of them, never from a fork (the
 * security review, 2026-12-13: an outside contributor's checks may simply not have been let run). BEHIND: GitHub says it
 * only when the repository wants branches up to date with their base, so it waits.
 */
export function verdict(pr, hold, { trusted = null } = {}) {
  const waits = []
  const add = (kind, words) => waits.push({ kind, words })
  const checks = checksOf(pr.statusCheckRollup)
  if (pr.isDraft) add('draft', 'it being a draft')
  if (checks.state === 'red') add('checks-red', `checks red: ${checks.failing.join(', ')}`)
  else if (checks.state === 'running') add('checks-running', 'checks running')
  else if (checks.state === 'none' && (pr.isCrossRepository === true || !trusted || !trusted.has(pr.author?.login))) add('checks-outside', 'checks not run (outside contributor)')
  if (pr.mergeable === 'CONFLICTING') add('conflicts', 'conflicts')
  else if (pr.mergeable !== 'MERGEABLE') add('mergeable-unknown', 'GitHub working out whether it merges')
  if (pr.mergeStateStatus === 'BEHIND') add('behind', `behind ${pr.baseRefName || 'main'} (the repository wants branches up to date)`)
  if (hold) add('hold', `a hold: ${hold.by}, ${hold.reason}`)
  else if (hasHoldLabel(pr)) add('hold', 'a hold: the hold label on GitHub (no reason given on the hub)')
  if (pr.reviewDecision === 'CHANGES_REQUESTED') add('review', 'changes asked for in a review')
  else if (pr.reviewDecision === 'REVIEW_REQUIRED') add('review', 'a review')
  else if (pr.mergeStateStatus === 'BLOCKED' && !waits.length) add('blocked', 'the branch\'s protection rules')
  const safe = !waits.length
  // GitHub's UNKNOWN is transient (the owner's screenshot, 2026-12-13): not something to wait on in amber, a grey
  // "Checking…" when it is all; with anything else, the amber line says only the rest. Still never safe.
  const checking = waits.some((w) => w.kind === 'mergeable-unknown')
  const rest = waits.filter((w) => w.kind !== 'mergeable-unknown')
  const line = safe ? (checks.state === 'none' ? 'Safe to merge (no checks run on it)' : 'Safe to merge')
    : rest.length ? `Waiting on ${rest.map((w) => w.words).join(', ')}` : CHECKING
  return { safe, checking, line, waitingOn: waits }
}

export const CHECKING = 'Checking…'
/** GitHub's UNKNOWN is read again once, this long after (then the card settles; still unknown: still "Checking…"). */
export const RECHECK_MS = 10_000

/** What the phone gets for one pull request: the fields read, the verdict, the hold. */
export function card(pr, hold, { trusted = null } = {}) {
  const v = verdict(pr, hold, { trusted })
  const checks = checksOf(pr.statusCheckRollup)
  return {
    number: pr.number, title: String(pr.title ?? ''), url: pr.url ?? null, author: pr.author?.login ?? null, fork: pr.isCrossRepository === true, request: requestOf(pr.body),
    branch: pr.headRefName ?? null, head: pr.headRefOid ?? null, draft: !!pr.isDraft, checks, review: pr.reviewDecision ?? '',
    mergeable: pr.mergeable ?? 'UNKNOWN', hold: hold ?? (hasHoldLabel(pr) ? { by: 'the hold label on GitHub', reason: null, token: null, at: null } : null),
    safe: v.safe, checking: v.checking, line: v.line, waitingOn: v.waitingOn, updatedAt: pr.updatedAt ?? null,
  }
}

/** The hub's holds: who and why, by project and pull request number. A file the hub writes whole (0600). */
export class ShipHolds {
  constructor({ file = null } = {}) {
    this.file = file
    this.holds = {}
    // a broken file stops Ship only (the security review, 2026-12-13): every use says so; the rest of the API serves
    this.broken = null
    if (file) {
      try {
        const v = JSON.parse(readFileSync(file, 'utf8'))
        if (!v || typeof v !== 'object' || (v.holds !== undefined && (typeof v.holds !== 'object' || v.holds === null))) throw new Error('no holds in it')
        this.holds = v.holds ?? {}
      } catch (e) {
        if (e.code !== 'ENOENT') this.broken = `Ship is off: its holds file ${file} is broken (${e.message}); look at it, then fix or remove it.`
      }
    }
  }
  ok() { if (this.broken) throw new ShipError('broken', this.broken) }
  key(project, n) { return `${project}#${n}` }
  get(project, n) { this.ok(); return this.holds[this.key(project, n)] ?? null }
  set(project, n, hold) { this.ok(); this.holds[this.key(project, n)] = hold; this.write() }
  delete(project, n) { this.ok(); if (this.holds[this.key(project, n)]) { delete this.holds[this.key(project, n)]; this.write() } }
  write() {
    if (!this.file) return
    mkdirSync(dirname(this.file), { recursive: true, mode: 0o700 })
    const tmp = `${this.file}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`
    try {
      writeFileSync(tmp, JSON.stringify({ holds: this.holds }, null, 2) + '\n', { mode: 0o600 })
      chmodSync(tmp, 0o600)
      renameSync(tmp, this.file)
    } catch (e) { rmSync(tmp, { force: true }); throw e }
  }
}

/** `gh` run in the project's folder, without a shell; its first stderr line as the error. */
export function runGh(args, { cwd } = {}) {
  return new Promise((resolve, reject) => execFile('gh', args, { cwd, timeout: 60_000, maxBuffer: 8 << 20, env: { ...process.env, GH_PROMPT_DISABLED: '1', NO_COLOR: '1' } },
    (e, out, err) => (e ? reject(new Error(String(err || e.message).trim().split('\n')[0] || 'gh failed')) : resolve(String(out)))))
}

export class ShipError extends Error { constructor(code, message, extra = {}) { super(message); this.code = code; Object.assign(this, extra) } }

/** Ship's work for the API: `gh(args, { cwd })` → stdout (src: runGh), `holds` a ShipHolds. */
export class Ship {
  constructor({ gh = runGh, holds = new ShipHolds(), now = () => Date.now(), cacheMs = 10_000, later = (fn, ms) => setTimeout(fn, ms).unref?.() } = {}) {
    this.gh = gh; this.holds = holds; this.now = now; this.cacheMs = cacheMs; this.later = later
    this.cache = new Map() // project → { at, pulls }
    this.rechecked = new Set() // `project#n@head` read again once already (never a loop)
  }

  /** A card still "Checking…" (GitHub's UNKNOWN): read again once, RECHECK_MS later, into the cached list. Quiet on failure. */
  recheck(project, dir, pulls, trusted) {
    for (const c of pulls) {
      if (!c.checking) continue
      const key = `${project}#${c.number}@${c.head}`
      if (this.rechecked.has(key)) continue
      this.rechecked.add(key)
      this.later(async () => {
        try {
          const p = await this.view(project, dir, c.number)
          const entry = this.cache.get(project)
          const i = entry?.pulls.findIndex((x) => x.number === c.number) ?? -1
          if (p.state !== 'OPEN' || i < 0) return
          entry.pulls = entry.pulls.map((x, j) => (j === i ? card(p, this.holds.get(project, c.number), { trusted }) : x))
        } catch { /* the card stays as it was */ }
      }, RECHECK_MS)
    }
  }

  /** The logins with write access to the repository, or null when GitHub would not say (then no-checks is never safe). */
  async trusted(dir) {
    try {
      const out = await this.gh(['api', 'repos/{owner}/{repo}/collaborators?affiliation=all&per_page=100', '--paginate', '--jq', '.[] | select(.permissions.push or .permissions.admin or .permissions.maintain) | .login'], { cwd: dir })
      const set = new Set(String(out).split('\n').map((s) => s.trim()).filter(Boolean))
      return set.size ? set : null
    } catch { return null }
  }

  /** The hub's hold on #n (null: none); Ship off with a broken holds file. */
  holdOf(project, n) { return this.holds.get(project, n) }

  async call(args, dir, what) {
    try { return await this.gh(args, { cwd: dir }) } catch (e) { throw new ShipError('github', `GitHub could not be read for ${what}: ${e.message}`) }
  }
  async json(args, dir, what) {
    const out = await this.call(args, dir, what)
    try { return JSON.parse(out) } catch { throw new ShipError('github', `GitHub's answer for ${what} could not be read.`) }
  }

  /** The open pull requests of the project (its folder `dir`), as cards, newest first as GitHub lists them. */
  async list(project, dir) {
    this.holds.ok()
    const c = this.cache.get(project)
    if (c && this.now() - c.at < this.cacheMs) return c.pulls
    const raw = await this.json(['pr', 'list', '--state', 'open', '--limit', '100', '--json', PR_FIELDS], dir, `${project}'s pull requests`)
    if (!Array.isArray(raw)) throw new ShipError('github', `GitHub's list of ${project}'s pull requests could not be read.`)
    const trusted = await this.trusted(dir)
    const pulls = raw.filter((p) => Number.isInteger(p?.number)).map((p) => card(p, this.holds.get(project, p.number), { trusted }))
    this.cache.set(project, { at: this.now(), pulls })
    this.recheck(project, dir, pulls, trusted)
    return pulls
  }

  async view(project, dir, n) {
    const p = await this.json(['pr', 'view', String(n), '--json', PR_FIELDS], dir, `${project} #${n}`)
    if (!p || p.number !== n) throw new ShipError('missing', `No pull request #${n} in ${project}.`)
    return p
  }

  /** A hold: the hub's record first (it stops the app's Merge by itself), then the label; a label that failed is said. */
  async hold(project, dir, n, { by, reason, token }) {
    this.holds.ok()
    const p = await this.view(project, dir, n)
    if (p.state !== 'OPEN') throw new ShipError('conflict', `#${n} is ${String(p.state).toLowerCase()}, not open.`)
    this.holds.set(project, n, { by, reason, token, at: new Date(this.now()).toISOString() })
    this.cache.delete(project)
    let labelled = true, labelProblem = null
    try { await this.gh(['pr', 'edit', String(n), '--add-label', HOLD_LABEL], { cwd: dir }) } catch (e) {
      // a repository with no such label yet: made once, then put on
      try {
        await this.gh(['label', 'create', HOLD_LABEL, '--color', 'D93F0B', '--description', 'Not to be merged yet (Goblinworks: see the hold on the hub)'], { cwd: dir })
        await this.gh(['pr', 'edit', String(n), '--add-label', HOLD_LABEL], { cwd: dir })
      } catch (e2) { labelled = false; labelProblem = `The hold is kept on the hub, but the label could not be put on: ${e2.message || e.message}` }
    }
    return { card: card({ ...p, labels: labelled ? [...(p.labels ?? []), { name: HOLD_LABEL }] : p.labels }, this.holds.get(project, n)), labelled, ...(labelProblem ? { problem: labelProblem } : {}) }
  }

  async unhold(project, dir, n) {
    this.holds.delete(project, n)
    this.cache.delete(project)
    let problem = null
    try { await this.gh(['pr', 'edit', String(n), '--remove-label', HOLD_LABEL], { cwd: dir }) } catch (e) { problem = `The hub's hold is gone, but the label could not be taken off: ${e.message}` }
    return { unheld: true, ...(problem ? { problem } : {}) }
  }

  /** The repository's merge method: a merge commit if allowed, else squash, else rebase. */
  async method(project, dir) {
    const m = await this.json(['repo', 'view', '--json', 'mergeCommitAllowed,squashMergeAllowed,rebaseMergeAllowed'], dir, `${project}'s merge settings`)
    if (m?.mergeCommitAllowed) return 'merge'
    if (m?.squashMergeAllowed) return 'squash'
    if (m?.rebaseMergeAllowed) return 'rebase'
    throw new ShipError('conflict', `${project}'s repository allows no way to merge.`)
  }

  /**
   * Merge: read afresh and judged; not safe → refused with what it waits on, unless `anyway` (his deliberate "merge
   * anyway"). Only the head that was judged is merged (`--match-head-commit`): a push meanwhile makes GitHub refuse it.
   */
  async merge(project, dir, n, { anyway = false } = {}) {
    const p = await this.view(project, dir, n)
    if (p.state !== 'OPEN') throw new ShipError('conflict', `#${n} is ${String(p.state).toLowerCase()}, not open.`)
    const trusted = await this.trusted(dir)
    const v = verdict(p, this.holds.get(project, n), { trusted })
    if (!v.safe && !anyway) throw new ShipError('conflict', `Not safe to merge: waiting on ${v.waitingOn.map((w) => w.words).join(', ')}. Merge anyway only if you mean to.`, { card: card(p, this.holds.get(project, n), { trusted }) })
    const method = await this.method(project, dir)
    await this.call(['pr', 'merge', String(n), `--${method}`, '--match-head-commit', p.headRefOid], dir, `merging ${project} #${n}`)
    this.holds.delete(project, n)
    this.cache.delete(project)
    return { merged: true, number: n, method, anyway: !v.safe, line: v.line }
  }

  async close(project, dir, n, reason) {
    const p = await this.view(project, dir, n)
    if (p.state !== 'OPEN') throw new ShipError('conflict', `#${n} is ${String(p.state).toLowerCase()}, not open.`)
    await this.call(['pr', 'close', String(n), '--comment', `Closed from the Goblinworks app: ${reason}`], dir, `closing ${project} #${n}`)
    this.holds.delete(project, n)
    this.cache.delete(project)
    return { closed: true, number: n }
  }
}
