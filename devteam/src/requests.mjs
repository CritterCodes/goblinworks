// The request rules (job 2a): pure — states, who may move a request where, whom a stop is for, what the runner does with
// its own stops, and the words a request is said in. The store (2b), the hub (2c) and the runner (2f–2i) build on these.
// Generalised from the build system this port comes from, with its tests: each rule records a failure it had.
//
// A request: filed → working → blocked/ready → shipping → shipped, or withdrawn.
// - `proposed` comes before filed (DECISIONS 87, 2026-12-13): a proposer's request, never picked up; the owner approves it
//   (→ filed) or declines it (→ withdrawn). No report moves it: approve and decline are the owner's, through the hub.
// - `ready → shipping` is the owner's "ship it", never the runner's.
// - `ready → shipped` is the merge queue's, once it merged a change that needed no "ship it".
// - `blocked → ready` is the queue's too: a check green again after a red one (else nothing is left for anyone to press).

export const STATES = Object.freeze(['proposed', 'filed', 'working', 'blocked', 'ready', 'shipping', 'shipped', 'withdrawn'])
/** Each state as said — on a screen and out loud. */
export const STATE_WORD = Object.freeze({ proposed: 'proposed — waiting for the owner\'s yes', filed: 'waiting to be picked up', working: 'being built', blocked: 'stuck — it needs an answer', ready: 'ready to ship', shipping: 'shipping', shipped: 'shipped', withdrawn: 'withdrawn' })
const NEXT = Object.freeze({ proposed: [], filed: ['working'], working: ['working', 'blocked', 'ready'], blocked: ['working', 'blocked', 'ready'], ready: ['working', 'blocked', 'ready', 'shipped'], shipping: ['shipping', 'shipped', 'blocked'], shipped: [], withdrawn: [] })
const isState = (s) => typeof s === 'string' && Object.hasOwn(NEXT, s)

/** Why a request may not be reported moving from `from` to `to` — null when it may. */
export function reportProblem(from, to) {
  const said = (v) => (typeof v === 'string' ? `"${v.slice(0, 40)}"` : `A ${typeof v}`)
  if (!isState(from)) return `${said(from)} is not a state.`
  if (!isState(to)) return `${said(to)} is not a state; one of: ${STATES.join(', ')}.`
  if (NEXT[from].includes(to)) return null
  if (from === 'withdrawn') return 'That request was withdrawn.'
  if (from === 'shipped') return 'That request has shipped; file a new one.'
  if (from === 'proposed') return 'It is a proposal: only the owner\'s approval files it.'
  if (to === 'shipped' || to === 'shipping') return 'Only the owner\'s "ship it" sends a change; it is not shipping yet.'
  if (from === 'filed') return 'It has not been picked up yet: report working first.'
  return `A request ${STATE_WORD[from]} cannot be reported ${STATE_WORD[to]}.`
}

// Whom a stop is for. What needs the owner is on his list, and nothing else is: stored by whoever stops it — the build
// session (a question, a decision, a credential only he has: owner; a job it waits on: waiting), the merge queue (a
// conflict, a red check: runner) or the runner (a session that ended early, a full disk, usage out: runner). Screens read
// this field, never the wording.
export const STOP_FOR = Object.freeze(['owner', 'runner', 'waiting'])
/** Why it stopped — what the runner does with its own (`stopsToTidy`). */
export const STOP_WHY = Object.freeze(['asked', 'conflict', 'red', 'ended', 'waiting', 'usage', 'later', 'other'])
const DEFAULT_WHY = Object.freeze({ owner: 'asked', runner: 'other', waiting: 'waiting' })
const posInt = (v) => (Number.isSafeInteger(v) && v > 0 ? v : null)
/** A request or pull number from the wire: a positive integer, or its digits as text ("128", "#7"). */
const numberOf = (v) => (typeof v === 'string' && /^#?\d{1,15}$/.test(v.trim()) ? posInt(Number(v.trim().replace('#', ''))) : posInt(v))
const time = (d) => { const t = d instanceof Date ? d.getTime() : typeof d === 'string' || typeof d === 'number' ? new Date(d).getTime() : NaN; return Number.isFinite(t) ? t : NaN }

/** A stop from the wire (the report command, the queue, the runner); null when there is none or it is not one. */
export function stopGivenFrom(v) {
  if (!v || typeof v !== 'object') return null
  if (!STOP_FOR.includes(v.for)) return null
  const why = STOP_WHY.includes(v.why) ? v.why : DEFAULT_WHY[v.for]
  return { for: v.for, why, onRequest: numberOf(v.onRequest), onPull: numberOf(v.onPull) }
}

/** A stored stop, read safely: null when it says no valid whom-for (then it is read from the words, as one stored without). */
function storedStop(s) {
  const g = stopGivenFrom(s)
  if (!g) return null
  return { ...g, retried: Number.isSafeInteger(s.retried) && s.retried > 0 ? s.retried : 0 }
}

/** Whether words ask something — how a stop stored without the field is read. */
const asks = (words) => /\?|\bdecision\b|\bon the (?:questions )?board\b/i.test(String(words ?? ''))

/**
 * The stop to store. With none given, it is read as stored ones are: the owner's when the words ask, else the runner's.
 * The same stop again counts one more (`retried`) — an early end or a red check the runner already had a go at.
 */
export function stopWhen(prev, given, words, now) {
  const g = stopGivenFrom(given)
  const p = storedStop(prev)
  const f = g?.for ?? (asks(words) ? 'owner' : 'runner')
  const why = g?.why ?? DEFAULT_WHY[f]
  const again = p && p.why === why && (why === 'ended' || why === 'red')
  const out = { for: f, why, onRequest: g?.onRequest ?? null, onPull: g?.onPull ?? null, retried: again ? p.retried + 1 : 0, at: now }
  // "later": a run of them goes on while the stop before was "later" too; reaching ready clears `since`, ending it
  if (why === 'later') out.since = p?.why === 'later' && typeof prev.since === 'string' ? prev.since : now
  return out
}

/** Whom a request's stop is for — null when it is not stopped. */
export function stopFor(r) {
  if (r.state !== 'blocked') return null
  const s = storedStop(r.stop)
  if (s) return s.for
  const last = [...(Array.isArray(r.updates) ? r.updates : [])].reverse().find((u) => u?.state === 'blocked')
  return last && asks(last.words) ? 'owner' : 'runner'
}

const WEEK_MS = 7 * 86_400_000
/** How long a stop for "later" (the runner could not read what it needed — the hub's main, say) waits before it is tried again. */
export const LATER_MS = 10 * 60_000
/**
 * What the runner does with the stops that are not the owner's, each time it looks: a session that ended without a report
 * is tried once more, then set aside; a job waiting on another goes back to be built when that one merges; a red check
 * gets one rebuild, then is set aside; conflicts keep being rebuilt; a job stopped because usage ran out waits while the
 * pause is on and goes back once usage returns (else a night of them is set aside at once and filed again); any of them
 * untouched a week is set aside — never left on screen. The owner's are never touched.
 * `merged`: the request numbers and pull requests merged since — and (request 41) `closedRequests`, `closedPulls`: those
 * withdrawn or closed without merging, which send a wait back too (it is never coming). Each action: { id, n, do:
 * 'refile' | 'setAside', words }.
 */
export function stopsToTidy(rs, merged, now, o = {}) {
  const nums = (v) => (Array.isArray(v) ? v : [])
  const mergedRequests = nums(merged?.requests), mergedPulls = nums(merged?.pulls)
  const closedRequests = nums(merged?.closedRequests), closedPulls = nums(merged?.closedPulls)
  const out = []
  const act = (r, d, words) => out.push({ id: String(r.id), n: r.n, do: d, words })
  for (const r of rs) {
    const f = stopFor(r)
    if (!f || f === 'owner') continue
    const s = storedStop(r.stop)
    if (s?.why === 'usage') { if (!o.usagePaused) act(r, 'refile', 'Usage is back; this goes back to be built.'); continue }
    if (s?.why === 'later') { // never counted toward setting it aside: what failed was a read, not the build
      const age = now.getTime() - time(r.updatedAt)
      const began = time(r.stop?.since ?? r.updatedAt)
      if (now.getTime() - (Number.isFinite(began) ? began : time(r.updatedAt)) >= WEEK_MS) act(r, 'setAside', 'Set aside: what it needed could not be read for a week. The runner\'s log says why.')
      else if (age >= LATER_MS) act(r, 'refile', 'Tried again: what the runner could not read before may be readable now.')
      continue
    }
    if (s?.why === 'ended') {
      if (s.retried < 1) act(r, 'refile', 'The build session ended early; the runner tries it once more.')
      else act(r, 'setAside', 'Set aside: the build session ended early twice. Its logs are on the runner.')
      continue
    }
    if (s?.why === 'red' && s.retried > 0) { act(r, 'setAside', 'Set aside: the check stayed red after the runner\'s rebuild.'); continue }
    if (s && f === 'waiting' && ((s.onRequest !== null && mergedRequests.includes(s.onRequest)) || (s.onPull !== null && mergedPulls.includes(s.onPull)))) {
      act(r, 'refile', `${s.onRequest !== null ? `Request ${s.onRequest}` : `Pull request #${s.onPull}`} has merged; this goes back to be built.`)
      continue
    }
    if (s && f === 'waiting' && ((s.onRequest !== null && closedRequests.includes(s.onRequest)) || (s.onPull !== null && closedPulls.includes(s.onPull)))) {
      act(r, 'refile', `${s.onRequest !== null ? `Request ${s.onRequest} was withdrawn` : `Pull request #${s.onPull} was closed without merging`}; this goes back to be built — look first at whether it still needs what it waited for.`)
      continue
    }
    if (now.getTime() - time(r.updatedAt) >= WEEK_MS) act(r, 'setAside', 'Set aside: stopped a week with nothing for the owner to do; back on its list.')
  }
  return out
}

/**
 * Request 41 (2026-12-15): the waits the runner looks up on GitHub at each tidy, from the project's list `rs` — each
 * request stopped waiting (`for: 'waiting'`) on a pull request ({ n, pull }), or on a request on the list ({ n, request,
 * id }: its pull requests are found by its id). A waited request not on the list (shipped long ago, withdrawn) the hub
 * reads itself (store.mjs tidy). The owner's stops are never looked up.
 */
export function waitsToLook(rs) {
  const list = Array.isArray(rs) ? rs.filter((r) => r && typeof r === 'object') : []
  const out = []
  for (const r of list) {
    if (stopFor(r) !== 'waiting') continue
    const s = storedStop(r.stop)
    if (s?.onPull) { out.push({ n: r.n, pull: s.onPull }); continue }
    const target = s?.onRequest ? list.find((x) => x.n === s.onRequest) : null
    if (target && typeof target.id === 'string') out.push({ n: r.n, request: s.onRequest, id: target.id })
  }
  return out
}

/**
 * A stopped request whose pull request is open moves on (a pull request opened by hand left one "stopped"): only a stop
 * that is the runner's — the owner's question stays his, a wait goes back when its job merges, and the queue's own red
 * check or conflict on this pull request stays until the queue says it is green.
 */
export function movesOnWithPull(r, pull) {
  if (stopFor(r) !== 'runner') return false
  const s = storedStop(r.stop)
  return !(s && (s.why === 'red' || s.why === 'conflict') && (s.onPull === null || s.onPull === pull))
}

/** How long a request said ready stands before the runner's sweep reads it as finished with no pull request. */
export const NO_PULL_SETTLE_MS = 2 * 3_600_000
const PULL_NAMED = /github\.com\/\S+\/pull\/\d+|\b(?:pull request|PR) #\d+/i
/**
 * A request that finished with no pull request closes itself (jobs found already built, routines that found nothing — else
 * "ready" for ever): ready, named by no pull request (`pulled`: request ids and numbers named by any pull request), its
 * words naming none. The closing words, or null when it stays. At its session's end (`ended`) at once; by the sweep only
 * once it has stood ready NO_PULL_SETTLE_MS.
 */
export function closesWithoutPull(r, pulled, now, o = {}) {
  if (r.state !== 'ready') return null
  if (!Array.isArray(pulled?.ids) || !Array.isArray(pulled?.ns)) return null // which pull requests exist is not known: it stays
  if (pulled.ids.includes(r.id) || pulled.ns.includes(r.n)) return null
  const updates = Array.isArray(r.updates) ? r.updates : []
  if (updates.some((u) => PULL_NAMED.test(String(u?.words ?? '')))) return null
  if (!o.ended && !(now.getTime() - time(r.updatedAt) >= NO_PULL_SETTLE_MS)) return null // a date it cannot read never counts as settled
  const last = String([...updates].reverse().find((u) => u?.state === 'ready')?.words ?? '').trim() || 'it said it was done'
  return cutAtWord(`Closed — it finished with nothing to release: ${last}`, 2_000)
}

/** Who handles a stopped build, as a short badge — the owner's says so. */
export function stopBadge(r) {
  const f = stopFor(r)
  if (f === 'owner') return 'Stopped · it needs your answer'
  const s = storedStop(r.stop)
  if (f === 'waiting') return s?.onRequest ? `Waiting on request ${s.onRequest}` : s?.onPull ? `Waiting on #${s.onPull}` : 'Waiting on another job'
  if (s?.why === 'conflict') return 'Conflict · runner rebuilds it'
  if (s?.why === 'red') return 'Red check · runner fixes it'
  if (s?.why === 'ended') return 'Ended early · runner tries again'
  if (s?.why === 'usage') return 'Usage out · back when it returns'
  return 'Stopped · the runner handles it'
}

const isoOf = (d) => { const t = time(d); return Number.isFinite(t) ? new Date(t).toISOString() : null }
const day = (d) => isoOf(d)?.slice(0, 10) ?? 'an unknown day'
const quoted = (v, max = 120) => { const w = String(v ?? ''); return `“${w.length > max ? `${w.slice(0, max - 1)}…` : w}”` }
const updatesOf = (r) => (Array.isArray(r.updates) ? r.updates.filter((u) => u && typeof u === 'object') : [])
const where = (r) => `${r.state === 'blocked' && stopFor(r) !== 'owner' ? `stopped — ${stopBadge(r).toLowerCase()}` : STATE_WORD[r.state] ?? String(r.state)}${typeof r.commit === 'string' && r.commit && ['ready', 'shipping', 'shipped'].includes(r.state) ? ` (${r.commit.slice(0, 8)})` : ''}`

/** A ready-list request whose row was edited on main after its session ran (S1e review 6: said before it is shipped). */
const edited = (r) => typeof r.editedOnMain === 'string' && r.editedOnMain !== '' && !['shipped', 'withdrawn'].includes(r.state)

/** The requests given, each with where it stands and its latest word. */
export function statusText(rs) {
  const list = Array.isArray(rs) ? rs.filter((r) => r && typeof r === 'object') : []
  if (!list.length) return 'No build requests.'
  return list.map((r) => { const last = updatesOf(r).at(-1); return `Request ${r.n} — ${quoted(r.words)} — ${where(r)}${edited(r) ? ' (its row was edited on main since its session ran)' : ''}${last ? `: ${String(last.words ?? '')}` : ''}` }).join('\n')
}

/** One request in full: what was asked, by whom, and every update in order. */
export function requestText(r) {
  return [
    `Request ${r.n}, asked by ${r.byName} on ${day(r.createdAt)}: ${quoted(r.words, 2_000)}`,
    `Now: ${where(r)}.`,
    ...(edited(r) ? ['Its row was edited on main since its session ran: what is built is the old words.'] : []),
    ...(updatesOf(r).length
      ? ['What the build session said:', ...updatesOf(r).map((u) => { const t = isoOf(u.at); return `- ${t ? `${t.slice(0, 10)} ${t.slice(11, 16)} UTC` : 'at an unknown time'}, ${STATE_WORD[u.state] ?? String(u.state)}: ${String(u.words ?? '')}` })]
      : ['The build session has not picked it up yet.']),
  ].join('\n')
}

/** A request's branch, `work/<date>-request-<n>`: the runner makes it in its own worktree, and the session stays on it. */
export function branchOf(n, today) {
  if (!posInt(n)) throw new Error(`Not a request number: ${n}`)
  return `work/${day(today)}-request-${n}`
}

/** Words cut at a word, with "…", no longer than `max`. */
export function cutAtWord(s, max) {
  const t = String(s ?? '').trim()
  if (t.length <= max) return t
  if (max < 2) return '…'
  const cut = t.slice(0, max - 1)
  const space = cut.lastIndexOf(' ')
  return `${(space > max / 3 ? cut.slice(0, space) : cut).replace(/[\s,;:.—-]+$/, '')}…`
}

/**
 * A request's title: its first sentence or line, without a leading quotation of who said it (`The owner, 2026-12-01:
 * "…"`), cut at a word by 80 characters. The whole request is one tap away.
 */
export function requestTitle(v) {
  const words = String(v ?? '')
  const rest = words.trim().replace(/^the owner[^:]{0,40}:\s*["“][^"”]*["”]\s*/i, '') || words.trim()
  const first = (rest.split(/\n|(?<=[a-z0-9)])\.\s/)[0] ?? '').trim().replace(/\.$/, '')
  return cutAtWord(first, 80)
}

/** The machine that took a request last — its latest "Picked up by the runner/builder on <host>"; null before any. */
export function pickedUpOn(updates) {
  const said = (Array.isArray(updates) ? updates : []).map((x) => String(x?.words ?? ''))
  const u = said.reverse().find((w) => /^Picked up by the (?:runner|builder) on /.test(w))
  return u ? /^Picked up by the (?:runner|builder) on ([\w-]+(?:\.[\w-]+)*)/.exec(u)?.[1] ?? null : null
}

const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/**
 * A build session has ended: its branch pushed (`pushed`, the sha) with no pull request of any state (`pulls`, how many),
 * and its saved body naming its request, is opened by the runner — as if the session had (pushed branches were lost when
 * a session's GitHub sign-in failed). Not pushed, or a pull request already there: nothing. No usable body: cannot.
 */
export function leftPullPlan(x) {
  if (typeof x.id !== 'string' || !x.id) return { do: 'cannot', why: 'it has no request id' }
  if (!x.pushed) return { do: 'nothing', why: 'its branch is not pushed' }
  if (!Number.isSafeInteger(x.pulls) || x.pulls < 0) return { do: 'cannot', why: 'its pull requests could not be counted' } // never a second one on a failed look
  if (x.pulls > 0) return { do: 'nothing', why: 'it has a pull request' }
  if (typeof x.body !== 'string') return { do: 'cannot', why: 'no saved body' }
  if (!new RegExp(`^Request: ${escapeRe(x.id)}\\s*$`, 'm').test(x.body)) return { do: 'cannot', why: 'its saved body names another request' }
  return { do: 'open' }
}

/**
 * A7: the requests pull requests name (`prs`: [{ body, branch, title }], any state) — for `closesWithoutPull`. A pull
 * request names a request by its body's own `Request: <id>` line (the body a session saves, session.mjs) or by the
 * runner's branch for it (`branchOf`, a `-rebuild` after it too). Nothing else counts: a sentence that mentions an id,
 * or a title, is not read as naming it. Returns { ids, ns }.
 */
export function requestsPulled(prs) {
  const ids = new Set(), ns = new Set()
  for (const p of prs ?? []) {
    for (const m of String(p?.body ?? '').matchAll(/^Request: (req_[0-9a-f]{12})\s*$/gm)) ids.add(m[1])
    const b = /^work\/\d{4}-\d{2}-\d{2}-request-(\d+)(?:-rebuild)?$/.exec(String(p?.branch ?? ''))
    if (b && posInt(Number(b[1]))) ns.add(Number(b[1]))
  }
  return { ids: [...ids], ns: [...ns].sort((a, b) => a - b) }
}

/** One line for every pushed branch the runner could not open (once, not as many silent stopped requests); null when none. */
export function leftPullNote(cannot) {
  if (!cannot.size) return null
  const ns = [...cannot.keys()].sort((a, b) => a - b)
  const names = ns.length === 1 ? `request ${ns[0]} — its branch is` : `requests ${ns.slice(0, -1).join(', ')} and ${ns.at(-1)} — their branches are`
  return `The runner could not open the pull request of ${names} pushed. ${ns.map((n) => `Request ${n}: ${cannot.get(n)}.`).join(' ')}`
}

// DECISIONS 85 (owner, 2026-12-13, by voice): "Yes, review fixes should go on the same pull request." A request that
// fixes an open pull request is built on that pull request's branch and pushed there, so it updates; it opens no new one.
// Which one, from its words (review 1 of #18): every "PR #13", "pull request #13" and "#13's" outside quotations is
// counted, and more than one is not knowing which. The one fixed has the fix word right before it — "fixes for/on/to
// PR #13", "fix PR #13", "branch from/on #13's head" — and no "not", "never" or "don't" before it in its clause: "the
// crash PR #13 introduced", "a regression from PR #13" and "do not branch from #13's head" fix nothing. Quotations of
// every kind are passed over — double, single and curly quotes, backticks, fenced code, "> " blockquote lines: an
// example quoted is not a request to fix it. An apostrophe ("#13's", "don't") is not a quotation mark.
const QUOTED = [
  /```[\s\S]*?(?:```|$)/g, // fenced code
  /^[ \t]*>.*$/gm, // blockquote lines
  /`[^`\n]*`/g,
  /"[^"\n]*"|“[^”\n]*”|‘[^’\n]*’/g,
  /(^|[\s([{])'[^'\n]*'(?=$|[\s.,;:!?)\]}])/gm, // a single quote opens after a space, never inside a word
]
const MENTION = /(?:\b(?:PR|pull request)\s*#(\d{1,7})\b)|(?:(?:^|[^\w#])#(\d{1,7})['’]s\b)/gi
// review 2: the common wordings too — "fix the review comments on PR #13" (a few words, then for/on/to/in right before
// it), "fixes for #13" (the number alone after for/on/to/in). Never across a sentence or a clause: no "that", "from"
const FIX_OF = /\bfix(?:es|ing)?(?:(?:\s+(?!(?:that|which|from)\b)[\w'’-]+){0,4}?\s+(?:for|on|to|in))?\s+(?:(?:PR|pull request)\s*)?#(\d{1,7})\b/gi
const HEAD_OF = /\b(?:from|on|onto)\s+(?:(?:PR|pull request)\s*)?#(\d{1,7})['’]s\s+(?:head|branch)\b/gi
const NEGATED = /\b(?:not|never|no|without)\b|n['’]t\b/i
/** The pull request request words fix: { pull }, { many: [n, …] } when they name more than one, or null for none. */
export function pullFixed(words) {
  let t = String(words ?? '')
  // review 2: a word stands where the quotation was, never a space — 'Fix "the" PR #13 introduced' does not read "Fix PR #13"
  for (const q of QUOTED) t = t.replace(q, (m, lead) => (typeof lead === 'string' ? lead : '') + ' quoted ')
  const named = new Set()
  for (const m of t.matchAll(MENTION)) { const n = Number(m[1] ?? m[2]); if (posInt(n)) named.add(n) }
  let fixed = null
  for (const re of [FIX_OF, HEAD_OF]) {
    for (const m of t.matchAll(re)) {
      const clause = t.slice(0, m.index).split(/[.;:!?\n]/).at(-1)
      if (NEGATED.test(clause)) continue
      const n = Number(m[1]); if (posInt(n)) fixed = n
    }
  }
  if (fixed === null) return null
  named.add(fixed)
  const all = [...named].sort((a, b) => a - b)
  return all.length === 1 ? { pull: all[0] } : { many: all }
}

// a branch git takes and no option can be read from (as launch.mjs and session.mjs check)
const HEAD_BRANCH = /^(?![-/.])(?!.*(?:\.\.|\/\/|@\{|\/\.|\.lock(?:\/|$)))[A-Za-z0-9._/-]{1,100}(?<![/.])$/
const NEVER_PUSHED = new Set(['main', 'master'])
/**
 * DECISIONS 85: whether the fixes go onto pull request `pull` — `pr` as GitHub has it ({ number, state, headRefName,
 * isCrossRepository }, or null when there is none), `base` the project's base branch. { on: { pull, branch } }, or
 * { fallback: why } — built as before, a new pull request, saying why. Never the base or main, whatever a head says.
 */
/** Review 1 nit: GitHub's (or git's) own words, one line and cut at `max`, before they reach a note or a prompt. */
export const shortWords = (w, max = 160) => { const t = String(w ?? '').replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t }

export function fixPlan({ pull, pr, base }) {
  if (!pr) return { fallback: 'it was not found on GitHub' }
  if (pr.number !== pull) return { fallback: `GitHub answered for another pull request (#${pr.number})` }
  const state = String(pr.state ?? '').toUpperCase()
  if (state === 'MERGED') return { fallback: 'it is merged already' }
  if (state === 'CLOSED') return { fallback: 'it is closed' }
  if (state !== 'OPEN') return { fallback: `it is not open (${shortWords(state, 40) || 'its state not said'})` }
  if (pr.isCrossRepository !== false) return { fallback: 'its branch is in another repository (a fork), which the runner does not push to' }
  const head = pr.headRefName
  if (typeof head !== 'string' || !HEAD_BRANCH.test(head)) return { fallback: 'its branch name is not one the runner takes' }
  if (head === base || NEVER_PUSHED.has(head)) return { fallback: `its branch is ${head}, which is never pushed to` }
  return { on: { pull, branch: head } }
}
