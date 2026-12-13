// What the runner does when a build session ends (job 2g). Each step records a failure of the system this generalises:
// - Claude's usage ran out (the session's last line says so): the runner pauses every session until it returns
//   (runnerRules.mjs `usageWait`), and the request is stopped for usage — tidied back to filed once usage is back, never
//   counted as a crash.
// - The session pushed its branch but no pull request was opened (its GitHub sign-in failed): the runner opens it from
//   the body the session saved, when that body names this request, and the request moves on to ready.
// - The session opened its pull request but never reported ready (review 1, 2026-12-10: it was rebuilt over its own
//   pull request): the request is marked ready with the pushed commit. A pull request closed unmerged, or one the runner
//   cannot see, is a person's call, never rebuilt over.
// - The session ended without saying where it got to: the request is stopped for the runner ("ended") — tried once
//   more by the tidy, then set aside. A session that did report (ready, stuck) is left as it said: the hub refuses the
//   stop with 409 (`onlyFrom: working`), which is the answer wanted. The same for a session that opened its pull request
//   and then stopped for the owner or for another job (S1e review 7): it stays stopped, never made ready over its question.
// Everything outside — the hub, git, GitHub, the log — comes in `deps`, so each path is tested without them.
import { usageLimitLine, usageWait } from './runnerRules.mjs'
import { leftPullPlan, requestTitle } from './requests.mjs'
import { plainLines } from './stream.mjs'

/**
 * `job`: { id, n, branch, base, words, fixes? (DECISIONS 85: { pull, branch, from }) }. `code`: the session's exit code (null when it was adopted, not our child).
 * `deps`:
 *   hub.report(id, body) → { status }       POST …/requests/<id>/report (as the runner)
 *   hub.hold(n, reason) → { status }        POST …/ship/<n>/hold (review 2 of #18: after a fix push; 404, no holds there)
 *   tail() → the end of the session's log (text)
 *   pushedSha(branch) → the sha origin has for the branch, or null
 *   pullCount(branch) → how many pull requests (any state) the branch has, or null when it could not be counted
 *   newestPull(branch) → the branch's newest pull request { number, state: OPEN | MERGED | CLOSED }, or null
 *   pullState(n) → pull request n { number, state, headRefOid }, or null when there is none (DECISIONS 85: a fix's)
 *   localSha() → the session's own branch's sha in the checkout, or null (review 1 of #18: a fix's)
 *   madeCommits() → the shas of the commits the session itself made, from its branch's and its worktree HEAD's reflogs
 *                   (`madeInReflog`; review 2 of #18: a fix's)
 *   isAncestor(a, b) → whether commit a is in b's history (a commit the checkout does not have: false)
 *   pullComments(n) → the bodies of pull request n's comments; savedComment() → the fix comment the session saved, or null
 *   postComment(n, body) — a comment on pull request n
 *   savedBody() → the pull request body the session saved, or null
 *   openPull({ branch, base, title, body }) → { number, url }
 *   pause(until: Date) — the usage pause, remembered by the runner across restarts
 *   now() → Date
 * `o`: { stopped } — why the runner stopped the session, or { said } — how its end is told (an orphan, a restart).
 * Returns { did, ... } for the runner's log.
 */
export async function afterSession(job, code, deps, o = {}) {
  const ended = code === null ? 'ended' : `ended (exit code ${code})`
  const said = o.said ?? (o.stopped ? `The runner stopped its build session: ${o.stopped}.` : `The build session ${ended} without saying it was done or stuck.`)

  const line = usageLimitLine(plainLines(await deps.tail()).join('\n')) // A4: the log is streamed JSON; its words are read
  let usage = null
  if (line) { usage = usageWait(deps.now(), line); await deps.pause(usage.until) } // every session waits, whatever this one left
  const usageStop = async () => {
    await deps.hub.report(job.id, { state: 'blocked', words: `The build session stopped: Claude's usage ran out ("${line.slice(0, 160)}"). ${usage.words}`, stop: { for: 'runner', why: 'usage' }, onlyFrom: ['working'] })
    return { did: 'usage', until: usage.until }
  }

  if (job.fixes) return afterFix(job, { ended, said, usage, usageStop }, deps)

  // A7 review: what it pushed and opened is read first, usage or not — a request whose pull request is open is ready on
  // it; stopped for usage, it was built again (on another day's branch) into a second pull request
  const sha = await deps.pushedSha(job.branch)
  if (sha) {
    const pulls = await deps.pullCount(job.branch)
    const body = pulls === 0 ? await deps.savedBody() : null
    const plan = leftPullPlan({ id: job.id, pushed: sha, pulls, body })
    if (plan.do === 'open') {
      // A2: the base comes from the project's settings; when they were not read it is not known, and nothing is opened
      // against a guess — this throws, and the runner tries again when it is known
      if (!job.base) throw new Error(`the base branch of ${job.branch} is not known (the project's runner settings were not read); its pull request waits`)
      const pr = await deps.openPull({ branch: job.branch, base: job.base, title: requestTitle(job.words), body })
      await deps.hub.report(job.id, { state: 'ready', commit: sha, words: `The build session pushed its branch but did not open its pull request; the runner opened it from the body the session saved: #${pr.number}.`, onlyFrom: ['working'] })
      return { did: 'opened', pull: pr.number }
    }
    if (plan.do === 'nothing' && pulls > 0) { // it opened its own pull request and never said so
      const pr = await deps.newestPull(job.branch)
      if (pr && (pr.state === 'OPEN' || pr.state === 'MERGED') && Number.isSafeInteger(pr.number)) {
        const r = await deps.hub.report(job.id, { state: 'ready', commit: sha, words: `The build session opened pull request #${pr.number} but did not report; the runner marks it ready.`, onlyFrom: ['working'] })
        return { did: r.status === 409 ? 'left' : 'ready', pull: pr.number, ...hubSaid(r) }
      }
      const why = pr ? `its pull request #${pr.number} was closed without merging` : 'its pull request could not be read'
      const r = await deps.hub.report(job.id, { state: 'blocked', words: `The build session ${ended}; ${why}. A person looks at the branch ${job.branch} — it is not rebuilt over it.`, stop: { for: 'owner', why: 'other' }, onlyFrom: ['working'] })
      return { did: r.status === 409 ? 'left' : pr ? 'closedPull' : 'cannot', why, ...hubSaid(r) }
    }
    if (usage) return usageStop() // its pull request not opened or not readable: built again once usage is back
    if (plan.do === 'cannot') {
      const r = await deps.hub.report(job.id, { state: 'blocked', words: `The build session ${ended} with its branch pushed but no pull request, and the runner could not open one: ${plan.why}. A person opens it from the branch ${job.branch}.`, stop: { for: 'owner', why: 'other' }, onlyFrom: ['working'] })
      return { did: r.status === 409 ? 'left' : 'cannot', why: plan.why, ...hubSaid(r) }
    }
  }

  if (usage) return usageStop()
  const r = await deps.hub.report(job.id, { state: 'blocked', words: `${said} The runner tries it once more; its log is on the runner.`, stop: { for: 'runner', why: 'ended' }, onlyFrom: ['working'] })
  return { did: r.status === 409 ? 'left' : 'handedBack', ...hubSaid(r) } // 409: it had said where it got to
}

/**
 * DECISIONS 85: the end of a session fixing an open pull request (`job.fixes`: { pull, branch — its head, from — the sha it
 * began at }). Pushed onto that branch past where it began and never said: ready on the pull request (still open, or merged
 * meanwhile), or a person looks (closed, or not readable). Nothing pushed: as any session that ended without a word.
 * Never a pull request opened: the fixes have theirs. Where it began not known is never read as pushed.
 *
 * Review 1 of #18: origin's head moving is not proof the session pushed — another fix request, or the owner, may have
 * pushed meanwhile while the session's own push was rejected. It is the session's push only when it is in the session's
 * own history and past where it began (`from` ⊂ pushed ⊂ the session's branch). Merged meanwhile: ready only when what
 * it pushed is the head that merged — else its push made the branch again, after GitHub deleted it, with no pull request:
 * a person looks. And the pull request carries a comment naming the request; one the session did not post, the runner
 * posts (the session's saved one when it names the request, else its own short one) before it marks it ready.
 */
async function afterFix(job, { ended, said, usage, usageStop }, deps) {
  const { pull, branch, from } = job.fixes
  let sha = await deps.pushedSha(branch), pr
  // review 2 of #18: no branch on origin — pushed, merged, and deleted by GitHub. The merged head is what it pushed when
  // that head is its own (below); else nothing pushed is known, and it is handed back as before
  if (!sha && from) { pr = await deps.pullState(pull); if (pr?.state === 'MERGED' && typeof pr.headRefOid === 'string') sha = pr.headRefOid }
  if (sha && from && sha !== from && (await ownPush(deps, { sha, from }))) {
    pr ??= await deps.pullState(pull)
    if (pr?.state === 'MERGED' && pr.headRefOid !== sha) {
      const r = await deps.hub.report(job.id, { state: 'blocked', words: `The build session ${ended} after pushing its fixes (${sha.slice(0, 12)}) to ${branch}, but pull request #${pull} merged without them${pr.headRefOid ? ` (its merged head is ${String(pr.headRefOid).slice(0, 12)})` : ''}: the push may have made the branch again with no pull request. A person looks — it is not rebuilt over it.`, stop: { for: 'owner', why: 'other' }, onlyFrom: ['working'] })
      return { did: r.status === 409 ? 'left' : 'mergedWithout', ...hubSaid(r) }
    }
    if (pr && (pr.state === 'OPEN' || pr.state === 'MERGED')) {
      await commentNamed(job, { pull, sha }, deps)
      const hold = pr.state === 'OPEN' ? await holdFor(job, pull, deps) : null
      const holdWords = hold === 'held' ? ` A Ship hold is on it until it is reviewed.` : hold === 'none' ? ' The hub has no Ship holds (it answered 404), so none was put.' : ''
      const r = await deps.hub.report(job.id, { state: 'ready', commit: sha, words: `The build session pushed its fixes onto pull request #${pull} but did not report; the runner marks it ready.${holdWords}`, onlyFrom: ['working'] })
      return { did: r.status === 409 ? 'left' : 'ready', pull, ...(hold ? { hold } : {}), ...hubSaid(r) }
    }
    const why = pr ? `pull request #${pull} was closed without merging` : `pull request #${pull} could not be read`
    const r = await deps.hub.report(job.id, { state: 'blocked', words: `The build session ${ended} after pushing its fixes onto ${branch}; ${why}. A person looks — it is not rebuilt over it.`, stop: { for: 'owner', why: 'other' }, onlyFrom: ['working'] })
    return { did: r.status === 409 ? 'left' : pr ? 'closedPull' : 'cannot', why, ...hubSaid(r) }
  }
  if (usage) return usageStop()
  const r = await deps.hub.report(job.id, { state: 'blocked', words: `${said} The runner tries it once more; its log is on the runner.`, stop: { for: 'runner', why: 'ended' }, onlyFrom: ['working'] })
  return { did: r.status === 409 ? 'left' : 'handedBack', ...hubSaid(r) }
}

/**
 * Review 1 and 2 of #18: `sha` on origin is the session's own push — past where it began, in the session's history (its
 * branch, or a commit it made on a detached HEAD), and holding at least one commit the session itself made (from its
 * reflogs, `madeInReflog`). A session that only fast-forwarded to someone else's newer push (`git pull origin <head>`)
 * has `from` ⊂ sha ⊂ its branch, but made nothing: not its push.
 */
async function ownPush(deps, { sha, from }) {
  if (!(await deps.isAncestor(from, sha))) return false
  const made = (await deps.madeCommits()).filter((c) => c !== from)
  const local = await deps.localSha()
  let mine = false
  for (const tip of [local, ...made].filter(Boolean)) if (await deps.isAncestor(sha, tip)) { mine = true; break }
  if (!mine) return false
  for (const c of made) if ((await deps.isAncestor(from, c)) && (await deps.isAncestor(c, sha))) return true
  return false
}

/**
 * Review 2 of #18: after a fix push the pull request is held on Ship until it is reviewed (the hub's Ship holds; the runner
 * never takes one off). 'held'; 'none' when the hub has no such route (404: said, not a failure); anything else throws,
 * and the session's end is settled again next pass — never ready without its hold.
 */
async function holdFor(job, pull, deps) {
  const r = await deps.hub.hold(pull, `new commits from request ${job.n}, waiting for review`)
  if (r?.status === 404) return 'none'
  if (r?.status !== 200) throw new Error(`the hub did not put the Ship hold on pull request #${pull} (it answered ${r?.status}${r?.error ? `: ${r.error}` : ''})`)
  return 'held'
}

/**
 * Review 2 of #18: the commits a session made itself, from a reflog's lines (`git reflog show --format=%H%x09%gs`): a
 * commit (amend, merge), a cherry-pick, a revert, an am, a rebase's pick/reword/edit/squash/fixup/continue, a merge git
 * made ("Merge made by"), and a rebase's finish onto another commit than where it ended. A fast-forward, a reset, a
 * checkout, a branch made, a rebase that only fast-forwarded: none.
 */
export function madeInReflog(text) {
  const out = new Set()
  for (const line of String(text ?? '').split('\n')) {
    const m = /^([0-9a-f]{40}|[0-9a-f]{64})\t(.*)$/.exec(line)
    if (!m) continue
    const [, sha, subject] = m
    const i = subject.indexOf(': ')
    const action = i < 0 ? subject : subject.slice(0, i), detail = i < 0 ? '' : subject.slice(i + 2)
    let made = false
    if (/^(commit|cherry-pick|revert|am)( \(|$)/.test(action)) made = true
    else if (/\((pick|reword|edit|squash|fixup|continue)\)$/.test(action)) made = true
    else if (/^(merge|pull)\b/.test(action)) made = /^Merge made by\b/.test(detail)
    else if (/\(finish\)$/.test(action)) { const onto = /\bonto ([0-9a-f]{40,64})$/.exec(detail); made = !!onto && onto[1] !== sha }
    if (made) out.add(sha)
  }
  return [...out]
}

/** Review 1 of #18: the fix's pull request has a comment naming the request — posted by the runner when the session did not. */
async function commentNamed(job, { pull, sha }, deps) {
  const line = new RegExp(`^Request: ${job.id.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\s*$`, 'm')
  if ((await deps.pullComments(pull)).some((b) => line.test(String(b ?? '')))) return
  const saved = await deps.savedComment()
  const body = typeof saved === 'string' && line.test(saved) ? saved
    : `Request ${job.n}'s build session pushed its fixes onto this pull request (${sha}) but posted no comment listing them; the commits say what changed.\n\nRequest: ${job.id}\n`
  await deps.postComment(pull, body)
}

// A10: 'left' — the hub refused the runner's word (409) because the session had said where it got to; the hub's
// sentence ("… it is ready to ship.") names where, for the runner's log
const hubSaid = (r) => (r.status === 409 && typeof r.error === 'string' ? { now: /: it is ([^.:]{1,60})\.?$/.exec(r.error)?.[1] ?? null } : {})
/** How a session's end reads in the runner's log: 'left' in words, the rest as they are. */
export const outcomeWords = (r) => (r.did === 'left' ? `already reported ${r.now ? `${r.now} ` : ''}by its session` : r.did)
