// The runner on one machine (job 2i, with 2h's adoption): every pass it tidies each project's stops, clears disk when
// short, and — when no session of its own is running, usage is not paused and there is room — claims the oldest filed
// request of its projects and starts a build session for it (launch.mjs); when the session ends, afterSession.mjs. On
// start it adopts the sessions still running from before it (runnerRules.mjs `sessionsOnRestart`).
//
// One session at a time per machine unless `maxSessions` says more. Kept across restarts, in <stateDir>/runner-state.json:
// the usage pause (a restart never forgets it, or every session started at once dies on the limit again).
// Everything outside — the hub, git, the disk, processes — comes in `hub` and `sys`; bin/runner.mjs gives the real ones.
import { join } from 'node:path'
import { readState, writeState } from '../../harness/src/state.mjs'
import { branchOf, pickedUpOn } from './requests.mjs'
import { buildPrompt, sessionEnv } from './session.mjs'
import { sessionMayStart, diskPlan, sessionsOnRestart } from './runnerRules.mjs'
import { afterSession } from './afterSession.mjs'

/**
 * `o`: { machine, projects: [{ name, dir }], stateDir, hubUrl, reportCommand, maxSessions = 1, env = process.env,
 *        hub, sys, now = () => new Date(), log }
 * hub (as this machine's runner): queue(p), list(p), claim(p, n) → { status, request?, sessionToken? },
 *   report(p, id, body) → { status }, tidy(p, { usagePaused })
 * sys: freeBytes(root), folders(root) → [{ name, project, dir, running, settled, bytes, at }], removeFolder(project, f),
 *   runnerSettings(dir), worktreeFor(o), startSession(o) → child, liveSessions(root) → [{ project, n, pid, ageMin }],
 *   alive(pid), stop(pid), sessionDeps(project, job, log) → afterSession's deps less hub, pause and now
 */
export function createRunner(o) {
  const { machine, projects, stateDir, hub, sys, log = () => {} } = o
  const now = o.now ?? (() => new Date())
  const max = o.maxSessions ?? 1
  const memFile = join(stateDir, 'runner-state.json')
  const root = join(stateDir, 'worktrees')
  const live = new Map() // request id → { project, n, pid }
  let lastDiskWords = 0

  const mem = (() => {
    const r = readState(memFile)
    const v = r.state === 'ok' ? r.value : null
    return { pausedUntil: Number.isFinite(v?.pausedUntil) ? v.pausedUntil : 0 } // unreadable: nothing remembered, never a pause for ever
  })()
  const pause = (until) => { mem.pausedUntil = Math.max(mem.pausedUntil, until.getTime()); writeState(memFile, mem) }

  async function finish(project, job, code, logFile) {
    live.delete(job.id)
    try {
      const r = await afterSession(job, code, {
        ...sys.sessionDeps(project, job, logFile),
        hub: { report: (id, body) => hub.report(project, id, body) },
        pause: async (until) => pause(until),
        now,
      })
      log(`request ${job.n} in ${project}: session ended — ${r.did}`)
    } catch (e) { log(`request ${job.n} in ${project}: after its session, ${e.message}`) }
  }

  /** Watches a session this runner did not start (adopted): its end is read as any other's, with no exit code. */
  function watch(project, job, pid) {
    live.set(job.id, { project, n: job.n, pid })
    const t = setInterval(() => { if (!sys.alive(pid)) { clearInterval(t); finish(project, job, null, null) } }, 30_000)
    t.unref?.()
  }

  async function launch(project, r, sessionToken) {
    const p = projects.find((x) => x.name === project)
    const block = (words, stop) => hub.report(project, r.id, { state: 'blocked', words, stop, onlyFrom: ['working'] })
    const got = sys.runnerSettings(p.dir)
    if (got.problem) { await block(`The runner cannot build it: ${got.problem}`, { for: 'owner', why: 'other' }); return false }
    const today = now()
    const job = { id: r.id, n: r.n, branch: branchOf(r.n, today), base: got.settings.base, words: r.words }
    let wt
    try { wt = sys.worktreeFor({ repo: p.dir, n: r.n, branch: job.branch, base: job.base, root: join(root, project) }) } catch (e) {
      await block(`The runner could not make its worktree: ${e.message}`, { for: 'runner', why: 'other' }); return false
    }
    const logFile = join(stateDir, 'logs', project, `request-${r.n}-${today.toISOString().replace(/[:.]/g, '-')}.log`)
    const prompt = buildPrompt(r, { report: o.reportCommand, bodyDir: join(stateDir, 'bodies', project), base: job.base, today })
    const env = sessionEnv(o.env ?? process.env, { requestId: r.id, hubUrl: `${o.hubUrl.replace(/\/+$/, '')}/projects/${project}`, hubToken: sessionToken })
    const child = sys.startSession({ cwd: wt.dir, prompt, settings: got.settings, env, log: logFile })
    live.set(r.id, { project, n: r.n, pid: child.pid })
    child.on('error', (e) => log(`request ${r.n} in ${project}: claude did not start: ${e.message}`))
    child.on('close', (code) => finish(project, job, code ?? 1, logFile))
    log(`request ${r.n} in ${project}: build session started in ${wt.dir}; log ${logFile}`)
    return true
  }

  /** One pass of the loop. Returns what it did, for the log and the tests. */
  async function pass() {
    const t = now().getTime()
    const usagePaused = !sessionMayStart(t, mem.pausedUntil)
    for (const p of projects) {
      try { await hub.tidy(p.name, { usagePaused }) } catch (e) { log(`${p.name}: tidy failed: ${e.message}`) }
    }
    if (live.size >= max) return { did: 'busy' }
    if (usagePaused) return { did: 'usage', until: new Date(mem.pausedUntil) }
    const plan = diskPlan(sys.freeBytes(root), sys.folders(root))
    for (const name of plan.remove) {
      const f = sys.folders(root).find((x) => x.name === name)
      try { if (f) sys.removeFolder(f.project, f) } catch (e) { log(`could not clear ${name}: ${e.message}`) }
    }
    if (!plan.start) {
      if (t - lastDiskWords > 3_600_000) { log(plan.words); lastDiskWords = t }
      return { did: 'disk', words: plan.words }
    }
    for (const p of projects) {
      let queue
      try { queue = await hub.queue(p.name) } catch (e) { log(`${p.name}: the hub did not answer: ${e.message}`); continue }
      for (const r of queue.filter((x) => x.state === 'filed')) {
        const c = await hub.claim(p.name, r.n)
        if (c.status === 409) continue // another runner took it
        if (c.status !== 200) { log(`${p.name}: claiming request ${r.n} answered ${c.status}`); break }
        if (await launch(p.name, c.request, c.sessionToken)) return { did: 'started', project: p.name, n: r.n }
      }
    }
    return { did: 'idle' }
  }

  /** At start: the sessions still running from before this runner, adopted, stopped or handed back. */
  async function adopt() {
    const found = sys.liveSessions(root)
    const folders = sys.folders(root)
    const done = { adopted: [], stopped: [], ended: [] }
    for (const p of projects) {
      let list
      try { list = await hub.list(p.name) } catch (e) { log(`${p.name}: the hub did not answer at start: ${e.message}`); continue }
      const working = list.filter((r) => r.state === 'working').map((r) => ({ ...r, host: r.claim?.machine ?? pickedUpOn(r.updates) }))
      const here = found.filter((s) => s.project === p.name)
      const trees = folders.filter((f) => f.project === p.name).map((f) => Number(/^request-(\d+)$/.exec(f.name)?.[1])).filter(Number.isSafeInteger)
      const plan = sessionsOnRestart(working, here, trees, new Set(live.keys()), machine)
      for (const a of plan.adopt) { watch(p.name, { id: a.id, n: a.n, branch: branchOf(a.n, new Date(a.claim?.at ?? a.updatedAt)), base: sys.runnerSettings(p.dir).settings?.base ?? 'main', words: a.words }, a.pid); done.adopted.push(a.n) }
      for (const s of plan.stop) {
        sys.stop(s.pid)
        if (s.id && !s.again) await hub.report(p.name, s.id, { state: 'blocked', words: 'Its build session ran past eight hours from before the runner restarted; the runner stopped it. It goes back to be built.', stop: { for: 'runner', why: 'ended' }, onlyFrom: ['working'] })
        done.stopped.push(s.n)
      }
      for (const e of plan.ended) {
        await hub.report(p.name, e.id, { state: 'blocked', words: 'Its build session was gone when the runner restarted. The runner tries it once more.', stop: { for: 'runner', why: 'ended' }, onlyFrom: ['working'] })
        done.ended.push(e.n)
      }
    }
    return done
  }

  return { pass, adopt, live, mem }
}
