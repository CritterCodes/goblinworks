// What the runner does when a build session ends (job 2g). Each step records a failure of the system this generalises:
// - Claude's usage ran out (the session's last line says so): the runner pauses every session until it returns
//   (runnerRules.mjs `usageWait`), and the request is stopped for usage — tidied back to filed once usage is back, never
//   counted as a crash.
// - The session pushed its branch but no pull request was opened (its GitHub sign-in failed): the runner opens it from
//   the body the session saved, when that body names this request, and the request moves on to ready.
// - The session ended without saying where it got to: the request is stopped for the runner ("ended") — tried once
//   more by the tidy, then set aside. A session that did report (ready, stuck) is left as it said: the hub refuses the
//   stop with 409 (`onlyFrom: working`), which is the answer wanted.
// Everything outside — the hub, git, GitHub, the log — comes in `deps`, so each path is tested without them.
import { usageLimitLine, usageWait } from './runnerRules.mjs'
import { leftPullPlan, requestTitle } from './requests.mjs'

/**
 * `job`: { id, n, branch, base, words }. `code`: the session's exit code (null when it was adopted, not our child).
 * `deps`:
 *   hub.report(id, body) → { status }       POST …/requests/<id>/report (as the runner)
 *   tail() → the end of the session's log (text)
 *   pushedSha(branch) → the sha origin has for the branch, or null
 *   pullCount(branch) → how many pull requests (any state) the branch has, or null when it could not be counted
 *   savedBody() → the pull request body the session saved, or null
 *   openPull({ branch, base, title, body }) → { number, url }
 *   pause(until: Date) — the usage pause, remembered by the runner across restarts
 *   now() → Date
 * Returns { did, ... } for the runner's log.
 */
export async function afterSession(job, code, deps) {
  const ended = code === null ? 'ended' : `ended (exit code ${code})`

  const line = usageLimitLine(await deps.tail())
  if (line) {
    const w = usageWait(deps.now(), line)
    await deps.pause(w.until)
    await deps.hub.report(job.id, { state: 'blocked', words: `The build session stopped: Claude's usage ran out ("${line.slice(0, 160)}"). ${w.words}`, stop: { for: 'runner', why: 'usage' }, onlyFrom: ['working'] })
    return { did: 'usage', until: w.until }
  }

  const sha = await deps.pushedSha(job.branch)
  if (sha) {
    const pulls = await deps.pullCount(job.branch)
    const body = pulls === 0 ? await deps.savedBody() : null
    const plan = leftPullPlan({ id: job.id, pushed: sha, pulls, body })
    if (plan.do === 'open') {
      const pr = await deps.openPull({ branch: job.branch, base: job.base, title: requestTitle(job.words), body })
      await deps.hub.report(job.id, { state: 'ready', commit: sha, words: `The build session pushed its branch but did not open its pull request; the runner opened it from the body the session saved: #${pr.number}.`, onlyFrom: ['working', 'blocked'] })
      return { did: 'opened', pull: pr.number }
    }
    if (plan.do === 'cannot') {
      const r = await deps.hub.report(job.id, { state: 'blocked', words: `The build session ${ended} with its branch pushed but no pull request, and the runner could not open one: ${plan.why}. A person opens it from the branch ${job.branch}.`, stop: { for: 'owner', why: 'other' }, onlyFrom: ['working'] })
      return { did: r.status === 409 ? 'left' : 'cannot', why: plan.why }
    }
  }

  const r = await deps.hub.report(job.id, { state: 'blocked', words: `The build session ${ended} without saying it was done or stuck. The runner tries it once more; its log is on the runner.`, stop: { for: 'runner', why: 'ended' }, onlyFrom: ['working'] })
  return { did: r.status === 409 ? 'left' : 'handedBack' } // 409: it had said where it got to
}
