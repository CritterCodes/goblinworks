// The runner's self-update (A9, job 2j). The runner never runs from a person's working checkout: it runs from a pinned
// copy of main, a git worktree at one commit in <state>/code/<commit>, with `current` (a relative symlink) naming the
// one systemd starts (devteam/systemd/goblinworks-runner.service runs bin/runner-start.mjs from it). Then:
// - When main has a commit that changes the runner's own code (`runnerCodeChanged`), the runner holds: nothing new is
//   claimed, and once its sessions have ended it installs that commit in a new copy (`git worktree add`, `npm ci`, the
//   copy's own --self-test), switches `current` to it and exits, for its service to start it on the new code. A drain
//   that takes over 20 minutes is said once, to the owner. An install that fails is said, the hold ends (building goes
//   on on the code it has: an update that cannot happen never stops all building), and that commit is not tried again.
// - Local edits in the runner's copy (changed or new files, commits of its own) are kept on a branch,
//   kept/runner-<machine>-<time>, in the repository the copies come from, and said: the new copy has none of them.
// - The launcher (bin/runner-start.mjs) starts the runner as its child and counts its crashes on start (an exit before
//   its first pass that is neither clean nor a stop): the third for a copy switches `current` back to the previous one,
//   records that commit as bad (never installed again) and leaves a word for the owner, which the runner on the
//   previous copy tells through the hub (the launcher has no hub of its own).
// What it keeps is in <state>/code/copies.json: current, previous, failed and bad commits, crash counts, words to tell.
// A file that cannot be read is unknown, never empty (A2): the self-update waits, said, and no crash is counted.
// Its imports are node's and the harness's state file only: the launcher loads it, so it must load whole.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, realpathSync, renameSync, rmSync, symlinkSync } from 'node:fs'
import { homedir, tmpdir } from 'node:os'
import { basename, dirname, join, resolve } from 'node:path'
import { readState, writeState } from '../../harness/src/state.mjs'

/** Runs `cmd` in `cwd` without blocking: { code (null when it did not run or was killed), out, err }; never rejects. */
export function run(cwd, cmd, args, timeout = 60_000, env = process.env) {
  return new Promise((done) => execFile(cmd, args, { cwd, env, encoding: 'utf8', timeout, maxBuffer: 32 * 1024 * 1024 }, (e, out, err) => {
    const code = !e ? 0 : Number.isSafeInteger(e.code) && !e.killed ? e.code : null
    done({ code, out: String(out ?? '').trim(), err: String(err ?? '').trim() || (e && code === null ? e.message : '') })
  }))
}
const need = (r, what) => {
  if (r.code === 0) return r.out
  const err = String(r.err ?? '').trim().split('\n').slice(0, 3).join(' / ').slice(0, 400)
  throw new Error(`${what} failed (${r.code === null ? 'it did not finish' : `exit ${r.code}`})${err ? `: ${err}` : ''}`)
}

/** What the runner runs: a change to any of these on main is a change to the runner (docs, tests and other pieces are not). */
// voice/server/src/usage.mjs: the usage reader the runner shares with the hub's dashboard (DECISIONS 88)
export const RUNNER_CODE = [/^devteam\/(?:bin|src)\//, /^devteam\/package(?:-lock)?\.json$/, /^harness\/src\//, /^harness\/package(?:-lock)?\.json$/, /^voice\/server\/src\/usage\.mjs$/]
export const runnerCodeChanged = (files) => (files ?? []).some((f) => RUNNER_CODE.some((r) => r.test(f)))

export const DRAIN_SAY_MIN = 20
/** Whether a hold that began at `sinceMs` (null: none) has gone on past DRAIN_SAY_MIN. */
export const drainTooLong = (sinceMs, nowMs) => sinceMs !== null && nowMs - sinceMs > DRAIN_SAY_MIN * 60_000
export const CRASHES_TO_SWITCH_BACK = 3
/** A failed install (npm, the disk: often passing) is tried once more this long after, with the same code. */
export const INSTALL_RETRY_MS = 6 * 3_600_000
const INSTALL_MS = 10 * 60_000

/** The branch local edits in a runner's copy are kept on. */
export const keptBranch = (machine, at) => `kept/runner-${String(machine).toLowerCase().replace(/[^a-z0-9-]+/g, '-').replace(/^-+|-+$/g, '') || 'machine'}-${at.toISOString().slice(0, 16).replace(/[-:T]/g, '')}`

/** The runner's state folder (DECISIONS 43): GOBLIN_RUNNER_STATE, else ~/.local/state/goblinworks-runner. */
export const stateDirOf = (env = process.env) => resolve((env.GOBLIN_RUNNER_STATE || join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'goblinworks-runner')).replace(/^~(?=\/|$)/, homedir()))
/** Where the pinned copies live. */
export const codeDirOf = (stateDir) => join(stateDir, 'code')
const copiesFile = (codeDir) => join(codeDir, 'copies.json')
const SHA = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const short = (sha) => String(sha).slice(0, 8)
const real = (p) => { try { return realpathSync(p) } catch { return resolve(p) } }

/** The commit of the pinned copy `runnerRoot` is, or null when it is not one (a person's checkout, say). */
export function pinnedOf(runnerRoot, codeDir) {
  const r = real(runnerRoot)
  return dirname(r) === real(codeDir) && SHA.test(basename(r)) ? basename(r) : null
}

/** copies.json, whole: { current, previous, failed, bad, crashes, toTell }. Missing: an empty one. Broken: a throw. */
export function readCopies(codeDir) {
  const r = readState(copiesFile(codeDir))
  if (r.state === 'broken') throw new Error(r.why)
  const v = r.state === 'ok' && r.value && typeof r.value === 'object' ? r.value : {}
  const shaOr = (x) => (typeof x === 'string' && SHA.test(x) ? x : null)
  const mark = (x) => (x && typeof x === 'object' && shaOr(x.sha) ? { sha: x.sha, why: String(x.why ?? ''), at: Number.isFinite(x.at) ? x.at : 0, retried: x.retried === true } : null)
  const crashes = {}
  for (const [k, n] of Object.entries(v.crashes && typeof v.crashes === 'object' ? v.crashes : {})) if (SHA.test(k) && Number.isSafeInteger(n) && n > 0) crashes[k] = n
  const toTell = Array.isArray(v.toTell) ? v.toTell.filter((x) => x && typeof x.speak === 'string') : []
  return { current: shaOr(v.current), previous: shaOr(v.previous), failed: mark(v.failed), bad: mark(v.bad), crashes, toTell }
}
const writeCopies = (codeDir, c) => writeState(copiesFile(codeDir), c, 2)

/** Points `current` at the copy `sha` (a relative symlink, swapped in by a rename: never missing). */
function pointCurrent(codeDir, sha) {
  mkdirSync(codeDir, { recursive: true })
  const tmp = join(codeDir, `.current-${process.pid}-${Math.random().toString(36).slice(2)}`)
  symlinkSync(sha, tmp)
  try { renameSync(tmp, join(codeDir, 'current')) } catch (e) { rmSync(tmp, { force: true }); throw e }
}

/** Whether `sha` is the copy `current` points at — the link, which is what runs, not what copies.json says. */
export function installedAlready(codeDir, sha) {
  try { return basename(realpathSync(join(codeDir, 'current'))) === sha } catch { return false }
}

/** Switches to the copy `sha`: `current` points at it; the copy it pointed at (or `previous`) becomes the way back. */
export function switchCurrent(codeDir, sha, { previous } = {}) {
  const c = readCopies(codeDir)
  const back = previous !== undefined ? previous : c.current
  if (back !== sha) c.previous = back ?? null
  c.current = sha
  delete c.crashes[sha]
  writeCopies(codeDir, c) // first (review): a crash between leaves the file ahead of the link, and the link is what runs (pinnedOf)
  pointCurrent(codeDir, sha)
}

/** The launcher heard the runner's first pass: its crash count is cleared. */
export function markHealthy(codeDir, sha) {
  const c = readCopies(codeDir)
  if (!c.crashes[sha]) return
  delete c.crashes[sha]
  writeCopies(codeDir, c)
}

/**
 * The launcher's count, after the runner on copy `sha` exited: a crash on start is an exit before its first pass
 * (`healthy`) that is neither clean (0) nor after a stop. The third in a row for the copy `current` names switches back
 * to the previous copy, records `sha` as bad and leaves the owner's word in toTell. { switchedBack: sha | null, words }.
 */
export function afterRunnerExit({ codeDir, sha, code, signal, healthy, stopped, machine = 'this machine' }) {
  if (healthy || stopped || code === 0) return { switchedBack: null, words: null }
  const c = readCopies(codeDir) // broken: a throw, and nothing counted (A2)
  const n = (c.crashes[sha] ?? 0) + 1
  c.crashes[sha] = n
  const how = signal ? `signal ${signal}` : `exit ${code}`
  const prev = c.previous
  if (n >= CRASHES_TO_SWITCH_BACK && prev && prev !== sha && existsSync(join(codeDir, prev))) { // `sha`: what the link named at start (re-review)
    const words = `the runner's code at ${short(sha)} crashed on start ${n} times (last: ${how}): switched back to the previous copy, ${short(prev)}; ${short(sha)} is not installed again`
    delete c.crashes[sha]
    c.bad = { sha, why: `it crashed on start ${n} times (last: ${how})` }
    c.current = prev; c.previous = null
    c.toTell.push({ speak: `The runner on ${machine} crashed on start ${n} times on its new code, so it switched back to its previous copy.`, text: `${words}. Its log (journalctl --user -u goblinworks-runner) says why.`, event: { type: 'runner.rolledBack', data: { commit: prev, from: sha } } })
    writeCopies(codeDir, c)
    pointCurrent(codeDir, prev)
    return { switchedBack: prev, words }
  }
  writeCopies(codeDir, c)
  return { switchedBack: null, words: n >= CRASHES_TO_SWITCH_BACK && !(prev && prev !== sha) ? `the runner crashed on start ${n} times (last: ${how}), with no previous copy to go back to` : `the runner crashed on start (${how}; ${n} of ${CRASHES_TO_SWITCH_BACK} before it switches back)` }
}

/** The environment an install runs in: the runner's own, less its secrets and its watchdog (review). */
const SECRET_ENV = /^GOBLIN_|TOKEN|SECRET|PASSW|CREDENTIAL|_KEY$|^NOTIFY_SOCKET$|^WATCHDOG_/i
export const installEnv = (env = process.env) => Object.fromEntries(Object.entries(env).filter(([k]) => !SECRET_ENV.test(k)))
/**
 * `npm ci` where the copy has a lock file the runner needs: without install scripts (the runner's dependencies need
 * none: the storage drivers are plain JavaScript) and without the runner's secrets.
 */
export async function npmInstall(dir, { runner = run } = {}) {
  for (const sub of ['devteam', 'harness']) {
    if (!existsSync(join(dir, sub, 'package-lock.json'))) continue
    need(await runner(join(dir, sub), 'npm', ['ci', '--ignore-scripts', '--no-audit', '--no-fund'], INSTALL_MS, installEnv()), `npm ci in ${sub}`)
  }
}
/** The copy's launcher and runner load whole (their --self-test), with no settings. */
export async function selfTestCopy(dir, { runner = run } = {}) {
  const r = await runner(dir, process.execPath, [join(dir, 'devteam', 'bin', 'runner-start.mjs'), '--self-test'], 120_000, { PATH: process.env.PATH ?? '', HOME: process.env.HOME ?? '' })
  if (r.code !== 0 || !/\bok\b/.test(r.out)) need({ ...r, code: r.code === 0 ? 1 : r.code }, 'its --self-test')
}

/** A copy's folder removed, and git told (a half-made one, or an old one). */
async function clearCopy(from, dir, runner) {
  if (existsSync(dir)) await runner(from, 'git', ['worktree', 'remove', '--force', dir], 120_000)
  rmSync(dir, { recursive: true, force: true })
  await runner(from, 'git', ['worktree', 'prune'], 60_000)
}

/**
 * The copy of `sha` made in <codeDir>/<sha> (a detached git worktree of the repository `from` belongs to), installed and
 * self-tested. Any failure clears the half-made copy and throws. Returns its folder.
 */
export async function installCopy({ from, codeDir, sha, install = npmInstall, selfTest = selfTestCopy, runner = run }) {
  if (!SHA.test(sha)) throw new Error(`${sha} is not a commit`)
  const dir = join(codeDir, sha)
  if (real(join(codeDir, 'current')) === real(dir)) throw new Error(`${dir} is the copy in use (current): it is never made again under the runner`)
  mkdirSync(codeDir, { recursive: true })
  await clearCopy(from, dir, runner)
  need(await runner(from, 'git', ['worktree', 'add', '--detach', dir, sha], 120_000), `git worktree add ${short(sha)}`)
  try { await install(dir); await selfTest(dir) } catch (e) { await clearCopy(from, dir, runner); throw e }
  return dir
}

/**
 * Local edits in the copy `dir` (changed or new files, git-ignored ones aside, and commits of its own past `pinned`) kept
 * as a commit on a new branch, kept/runner-<machine>-<time>, in the repository; the copy itself is left as it is. Null
 * when there are none. A failure throws (the edits stay where they are).
 */
export async function keepLocalEdits({ dir, pinned, machine, at = new Date(), runner = run }) {
  const head = need(await runner(dir, 'git', ['rev-parse', 'HEAD']), 'git rev-parse HEAD')
  const dirty = need(await runner(dir, 'git', ['status', '--porcelain', '--untracked-files=all']), 'git status') !== ''
  if (!dirty && head === pinned) return null
  let tip = head
  if (dirty) {
    const tmp = mkdtempSync(join(tmpdir(), 'gw-kept-'))
    try {
      const env = { ...process.env, GIT_INDEX_FILE: join(tmp, 'index') }
      if ((await runner(dir, 'git', ['config', 'user.email'])).code !== 0) Object.assign(env, { GIT_AUTHOR_NAME: env.GIT_AUTHOR_NAME || 'Goblinworks runner', GIT_AUTHOR_EMAIL: env.GIT_AUTHOR_EMAIL || 'runner@localhost', GIT_COMMITTER_NAME: env.GIT_COMMITTER_NAME || 'Goblinworks runner', GIT_COMMITTER_EMAIL: env.GIT_COMMITTER_EMAIL || 'runner@localhost' })
      need(await runner(dir, 'git', ['read-tree', 'HEAD'], 60_000, env), 'git read-tree')
      need(await runner(dir, 'git', ['add', '-A'], 120_000, env), 'git add')
      const tree = need(await runner(dir, 'git', ['write-tree'], 60_000, env), 'git write-tree')
      tip = need(await runner(dir, 'git', ['commit-tree', tree, '-p', 'HEAD', '-m', `kept(runner): local edits in the runner's copy on ${machine}, kept by its self-update`], 60_000, env), 'git commit-tree')
    } finally { rmSync(tmp, { recursive: true, force: true }) }
  }
  const base = keptBranch(machine, at)
  let branch = null
  for (let i = 1; i <= 20 && !branch; i++) {
    const b = i === 1 ? base : `${base}-${i}`
    if ((await runner(dir, 'git', ['update-ref', `refs/heads/${b}`, tip, ''])).code === 0) branch = b // created only when new
  }
  if (!branch) throw new Error(`no branch ${base} could be made`)
  const files = need(await runner(dir, 'git', ['diff', '--name-only', pinned, tip]), 'git diff').split('\n').filter(Boolean)
  return { branch, files, commits: head !== pinned }
}

/**
 * The self-update, run by the runner between passes. `tick({ idle })` — idle: no session of its own runs or is recorded,
 * and it is not being stopped — returns { did }: 'off' (not a pinned copy), 'unknown' (something could not be read:
 * said once), 'current', 'skipped' (main's runner code failed to install or crashed: not again), 'holding' (it waits
 * for its sessions), 'failed' (its install failed: building goes on), or 'restart' (switched: the runner exits for its
 * service to start it on the new code). `holding` is the reason no new work starts, or null.
 * `tell(speak, text)` → the hub's answer status (200: taken); a word not taken is tried again at the next tick.
 * `event(type, data)` (DECISIONS 82): a word that is also an event for the hub's history (a switch back:
 * runner.rolledBack) is sent with it, once, when the word is taken.
 */
export function createSelfUpdater({ runnerRoot, codeDir, machine, tell, event = null, log = () => {}, now = Date.now, fetchEveryMs = 5 * 60_000, install = npmInstall, selfTest = selfTestCopy, runner = run, stopping = () => false }) {
  const pinned = pinnedOf(runnerRoot, codeDir)
  const said = new Set()
  const sayOnce = (k, m) => { if (!said.has(k)) { said.add(k); log(m) } }
  const pending = []
  let holding = null, holdingSince = null, drainSaid = false, fetchedAt = -Infinity, checked = null, origin = null
  const sameCode = new Map() // "<failed>..<target>" → main's runner code is still the failed commit's
  const release = () => { holding = null; holdingSince = null; drainSaid = false }
  const notify = (speak, text) => { pending.push({ speak, text }) }

  const tryTell = async (x) => { try { return (await tell(x.speak, x.text)) === 200 } catch (e) { sayOnce(`tell:${e.message}`, `the owner was not told (${e.message}); tried again`); return false } }
  async function flush() {
    for (const x of [...pending]) if (await tryTell(x)) pending.splice(pending.indexOf(x), 1)
    let c; try { c = readCopies(codeDir) } catch { return }
    if (!c.toTell.length) return
    const left = []
    for (const x of c.toTell) {
      if (!(await tryTell(x))) { left.push(x); continue }
      if (event && x.event && typeof x.event.type === 'string') { try { await event(x.event.type, x.event.data ?? {}) } catch (e) { log(`the ${x.event.type} event was not sent (${e.message})`) } }
    }
    if (left.length === c.toTell.length) return
    try { const now2 = readCopies(codeDir); now2.toTell = now2.toTell.filter((x) => left.some((y) => y.speak === x.speak && y.text === x.text)); writeCopies(codeDir, now2) } catch (e) { log(`could not keep ${copiesFile(codeDir)}: ${e.message}`) }
  }

  /** Old copies (not the new one, not the way back) removed, their local edits kept first. */
  async function clearOld(keep) {
    let names = []; try { names = readdirSync(codeDir).filter((x) => SHA.test(x) && !keep.includes(x)) } catch { return }
    for (const name of names) {
      const dir = join(codeDir, name)
      try {
        const kept = await keepLocalEdits({ dir, pinned: name, machine, at: new Date(now()), runner })
        if (kept) notify(`The runner on ${machine} kept local edits from an old copy of its code on a branch.`, `Local edits in the old copy ${dir} (${kept.files.slice(0, 5).join(', ')}${kept.files.length > 5 ? `, and ${kept.files.length - 5} more` : ''}) were kept on the branch ${kept.branch} before the copy was removed.`)
        need(await runner(runnerRoot, 'git', ['worktree', 'remove', '--force', dir], 120_000), `git worktree remove ${short(name)}`)
      } catch (e) { log(`the old copy ${dir} was left (${e.message})`) }
    }
  }

  async function step(idle) {
    if (!pinned) { sayOnce('off', `${real(runnerRoot)} is not a pinned copy (${codeDir}/<commit>): the self-update is off (make one: node devteam/bin/runner-start.mjs --install)`); return { did: 'off' } }
    let copies
    try { copies = readCopies(codeDir) } catch (e) { release(); sayOnce('copies', `${e.message} — the self-update waits until it is fixed`); return { did: 'unknown' } }
    said.delete('copies')
    const t = now()
    if (origin === null) { const r = await runner(runnerRoot, 'git', ['remote']); if (r.code !== 0) { release(); sayOnce('remote', `the runner's copy: git remote failed (${r.err.split('\n')[0]})`); return { did: 'unknown' } } origin = r.out.split('\n').includes('origin') }
    if (origin && t - fetchedAt >= fetchEveryMs) {
      fetchedAt = t
      const r = await runner(runnerRoot, 'git', ['fetch', '-q', 'origin', 'main'], 120_000)
      if (r.code !== 0) sayOnce('fetch', `fetching main for the runner's own code failed (${r.err.split('\n')[0] || 'it did not finish'}): the last fetched main is used`)
      else said.delete('fetch')
    }
    const ref = origin ? 'refs/remotes/origin/main' : 'refs/heads/main'
    const tr = await runner(runnerRoot, 'git', ['rev-parse', '--verify', '-q', `${ref}^{commit}`])
    if (tr.code !== 0 || !SHA.test(tr.out)) { release(); sayOnce('target', `the runner's copy: ${ref} cannot be read: the self-update waits`); return { did: 'unknown' } }
    said.delete('target')
    const target = tr.out
    if (target === pinned) { release(); return { did: 'current' } }
    if (checked?.target !== target) {
      const d = await runner(runnerRoot, 'git', ['diff', '--name-only', pinned, target])
      if (d.code !== 0) { release(); sayOnce(`diff:${target}`, `the runner's copy: what changed on main since ${short(pinned)} cannot be read (${d.err.split('\n')[0]})`); return { did: 'unknown' } }
      checked = { target, changed: runnerCodeChanged(d.out.split('\n').filter(Boolean)) }
    }
    if (!checked.changed) { release(); return { did: 'current' } }
    // review: a commit that failed or crashed stays skipped while main's runner code is still its (later commits that
    // change other things leave it so); main's runner code changed since it is tried
    let retrying = false
    for (const x of [copies.failed, copies.bad]) {
      if (!x) continue
      let same = x.sha === target
      // re-review: a commit no longer there (main rewritten) tells nothing about main's code now: tried
      if (!same && (await runner(runnerRoot, 'git', ['cat-file', '-e', `${x.sha}^{commit}`])).code !== 0) continue
      if (!same) {
        const k = `${x.sha}..${target}`
        if (!sameCode.has(k)) {
          const d = await runner(runnerRoot, 'git', ['diff', '--name-only', x.sha, target])
          if (d.code !== 0) { release(); sayOnce(`diff:${k}`, `the runner's copy: what changed on main since the commit that failed (${short(x.sha)}) cannot be read (${d.err.split('\n')[0]})`); return { did: 'unknown' } }
          sameCode.set(k, !runnerCodeChanged(d.out.split('\n').filter(Boolean)))
          if (sameCode.size > 100) sameCode.delete(sameCode.keys().next().value)
        }
        same = sameCode.get(k)
      }
      // re-review: a failed install (not a crash) is tried once more after INSTALL_RETRY_MS — npm or the disk may have
      // been the trouble; then held until main's runner code changes
      if (same && x === copies.failed && !x.retried && t - x.at >= INSTALL_RETRY_MS) { retrying = true; continue }
      if (same) { release(); sayOnce(`skip:${x.sha}`, `main's runner code at ${short(x.sha)} is not installed: ${x.why}`); return { did: 'skipped', why: x.why } }
    }
    if (!holding) {
      holdingSince = t; drainSaid = false
      holding = `the runner's own code changed on main (${short(target)}): nothing new starts; once its sessions end it installs it and restarts`
      log(holding)
    }
    if (!idle) {
      if (!drainSaid && drainTooLong(holdingSince, t)) {
        drainSaid = true
        const words = `The runner on ${machine} has waited over ${DRAIN_SAY_MIN} minutes to update itself to ${short(target)}: its sessions still run, and nothing new starts until they end.`
        log(words); notify(words, words)
      }
      return { did: 'holding' }
    }
    try {
      const kept = await keepLocalEdits({ dir: runnerRoot, pinned, machine, at: new Date(t), runner })
      if (kept) {
        const text = `The runner's copy of its code on ${machine} had local edits (${kept.files.slice(0, 5).join(', ')}${kept.files.length > 5 ? `, and ${kept.files.length - 5} more` : ''}${kept.commits ? '; commits of its own' : ''}): kept on the branch ${kept.branch}. The new copy (${short(target)}) does not have them; put them in a pull request if they are still wanted.`
        log(text); notify(`The runner on ${machine} had local edits in its code; they are kept on a branch, not in its new copy.`, text)
      }
    } catch (e) { log(`local edits in the runner's copy could not be kept on a branch (${e.message}); that copy is left as it is`) }
    try {
      await installCopy({ from: runnerRoot, codeDir, sha: target, install, selfTest, runner })
    } catch (e) {
      const why = `its install failed at ${short(target)} (${e.message})`
      try { const c = readCopies(codeDir); c.failed = { sha: target, why, at: t, retried: retrying }; writeCopies(codeDir, c) } catch (w) { log(`could not keep ${copiesFile(codeDir)}: ${w.message}`) }
      log(`the runner cannot update itself: ${why}; it goes on on its current code (${short(pinned)})`)
      notify(`The runner on ${machine} could not install its new code; it goes on building on its current code.`, `${why}. It goes on on ${short(pinned)}${retrying ? '' : ', tries once more in 6 hours'}, and tries again when main's runner code changes again.`)
      release()
      return { did: 'failed', why }
    }
    // review: a stop that came while it installed — the service may already have started a runner on this copy; a switch
    // now would leave `current` ahead of it (and its own update would then refuse the copy in use). Cleared; the next tries.
    if (stopping()) {
      await clearCopy(runnerRoot, join(codeDir, target), runner)
      log(`the runner was stopped while it installed ${short(target)}: not switched to; the next runner tries again`)
      release()
      return { did: 'stopped' }
    }
    switchCurrent(codeDir, target, { previous: pinned })
    await clearOld([target, pinned])
    log(`installed its new code (${short(target)}) in ${join(codeDir, target)}: restarting on it (the way back: ${short(pinned)})`)
    return { did: 'restart', sha: target }
  }

  return {
    get holding() { return holding },
    pinned,
    async tick({ idle = false } = {}) { try { return await step(idle) } finally { await flush() } },
  }
}
