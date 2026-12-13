// The questions board (S1b, DECISIONS 46): a project's open-questions register as the last commit on its main has it —
// the docs are the truth, the hub only shows them — and which answers the docs already record. An answer given on the
// board is recorded once a records session writes it into the owning document with its marker, `<!-- answer:ans_… -->`,
// and that reaches main: the hub never edits a project's docs itself.
//
// Read from main as the harness reads its settings (harness/src/config.mjs): origin's main when the project has a remote
// named origin — never a local main a session can move — else the local main. Never the working folder or a branch, so
// what a session has not merged is not yet on the board. A marker counts only in the docs (under the docs root, a
// Markdown file, outside code fences and comments): one in code, a log or an example is not a record. A register that
// cannot be read is said (code missing or broken), never shown as an empty board. Git runs off the event loop, and what
// one commit says is kept (keyed by the commit), so reading the board again costs one ref lookup.
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { realpathSync } from 'node:fs'
import { parseRegister, parseClosed, parseDocsSettings, proseOf, globTest, GIT_ENV, DOCS_DEFAULTS, DOCS_SETTINGS } from '../../harness/src/docs.mjs'
import { MAIN_REFS } from '../../harness/src/config.mjs'
import { RequestError } from './store.mjs'
import { hasOrigin } from './launch.mjs'
import { recordGroup } from './groups.mjs'

const fail = (code, message) => { throw new RequestError(code, message) }
const MARK = /<!-- answer:(ans_[0-9a-f]{12}) -->/g
const MAX_DOCS = 5000, MAX_DOCS_BYTES = 32 << 20

/** The marker a records session writes beside an answer in the docs. */
export const answerMarker = (id) => `<!-- answer:${id} -->`

/** git in `dir`, read-only: its stdout, or null for an exit code in `no`; anything else fails (broken). */
function git(dir, args, { no = [], input = null, maxBuffer = 8 << 20 } = {}) {
  return new Promise((resolve, reject) => {
    const child = execFile('git', ['--no-optional-locks', '--no-replace-objects', '--literal-pathspecs', ...args], {
      cwd: dir, encoding: 'buffer', timeout: 10_000, maxBuffer,
      env: { ...GIT_ENV(), GIT_OPTIONAL_LOCKS: '0', GIT_NO_REPLACE_OBJECTS: '1', GIT_NO_LAZY_FETCH: '1', GIT_TERMINAL_PROMPT: '0' },
    }, (e, stdout, stderr) => {
      if (!e) return resolve(stdout)
      if (typeof e.code === 'number' && !e.killed && !e.signal && no.includes(e.code) && !/dubious ownership/.test(String(stderr))) return resolve(null)
      reject(new RequestError('broken', `git could not read the project's docs (${String(stderr || e.message).trim().split('\n')[0] || 'timed out'})`))
    })
    if (input !== null) child.stdin.end(input); else child.stdin.end()
  })
}

/** main's ref and commit, by the harness's rule; null when there is none to trust. */
async function mainOf(dir) {
  const listed = (await git(dir, ['for-each-ref', '--format=%(refname)%00%(objectname)%00%(*objectname)', ...MAIN_REFS])).toString('utf8')
  const refs = new Map(listed.split('\n').filter(Boolean).map((l) => { const [r, sha, peeled] = l.split('\0'); return [r, peeled || sha] }))
  const ref = MAIN_REFS.find((r) => refs.get(r))
  if (!ref) fail('missing', `The project has no main branch yet (${MAIN_REFS.join(', ')}).`)
  if (ref.startsWith('refs/heads/') && (await git(dir, ['config', '--get', 'remote.origin.url'], { no: [1] })) !== null)
    fail('missing', 'The project has a remote (origin) whose main is not fetched here: run `git fetch origin && git remote set-head origin -a` in its folder.')
  return { ref, commit: refs.get(ref) }
}

/** The entries of `commit` at `paths`: Map path → { mode, type, sha }. */
async function entries(dir, commit, paths) {
  const out = (await git(dir, ['ls-tree', '-z', '--full-tree', commit, '--', ...paths])).toString('utf8')
  return new Map(out.split('\0').filter(Boolean).map((l) => { const t = l.indexOf('\t'), meta = l.slice(0, t), path = l.slice(t + 1); const [mode, type, sha] = meta.split(' '); return [path, { mode, type, sha }] }))
}

/** Blobs by sha, in one git call: Map sha → text. */
async function blobs(dir, shas) {
  if (!shas.length) return new Map()
  const raw = await git(dir, ['cat-file', '--batch'], { input: shas.join('\n') + '\n', maxBuffer: MAX_DOCS_BYTES + shas.length * 64 + (1 << 20) })
  const out = new Map()
  let at = 0
  for (const sha of shas) {
    const nl = raw.indexOf(10, at)
    const head = raw.subarray(at, nl).toString('utf8').split(' ')
    if (head[1] !== 'blob') { at = nl + 1; continue }
    const size = Number(head[2])
    out.set(sha, raw.subarray(nl + 1, nl + 1 + size).toString('utf8'))
    at = nl + 1 + size + 1
  }
  return out
}

const fetched = new Map()    // dir → { at, failing } — the last fetch of origin, and whether it failed
const fetching = new Map()   // dir → the fetch in flight
// S1e review 3: no prompt of any kind, no hooks, no housekeeping in the project's folder
const FETCH_CONFIG = ['-c', 'core.hooksPath=/dev/null', '-c', 'gc.auto=0', '-c', 'maintenance.auto=false']
const fetchEnv = (ssh) => {
  const env = { ...GIT_ENV(), GIT_TERMINAL_PROMPT: '0', GCM_INTERACTIVE: 'never', SSH_ASKPASS_REQUIRE: 'never', GIT_SSH_COMMAND: ssh }
  delete env.GIT_ASKPASS; delete env.SSH_ASKPASS
  return env
}
/**
 * git in `dir` for a fetch: null when it worked, else the first line of what went wrong ("timed out after N s" when it
 * did). It runs in its own process group, and a timeout stops the whole group — the ssh or http transport with it.
 */
const gitRun = (dir, args, timeout, env) => new Promise((resolve) => {
  let err = '', done = false, exited = false, grace = null
  const child = spawn('git', [...FETCH_CONFIG, ...args], { cwd: dir, env: env ?? fetchEnv(process.env.GIT_SSH_COMMAND), detached: true, stdio: ['ignore', 'ignore', 'pipe'] })
  const signal = (sig) => { try { process.kill(-child.pid, sig) } catch {} }
  const unrecord = recordGroup(child.pid, 'fetch') // A9 re-review: in the runner, a watchdog kill stops it too (groups.mjs)
  const stopGroup = () => signal('SIGKILL') // after git's exit: what the transport left
  // a timeout: SIGTERM first, so git removes its lock files; SIGKILL to what is left after a grace (S1e review 6)
  const stopGit = () => { signal('SIGTERM'); setTimeout(() => signal('SIGKILL'), KILL_GRACE_MS).unref?.() }
  const end = (v) => { if (done) return; done = true; clearTimeout(timer); clearTimeout(grace); child.stderr.destroy(); unrecord(); resolve(v) }
  // S1e review 4: settled by git's own exit (or the timer), never by its output closing — a transport's leftover that
  // holds stderr open cannot keep the fetch, or the project's next one, waiting
  const timer = setTimeout(() => { if (exited) { stopGroup(); end(said(err, 'failed')) } else { stopGit(); end(`timed out after ${timeout / 1000} s`) } }, timeout)
  child.stderr.on('data', (b) => { if (err.length < 4096) err += b })
  child.on('error', (e) => end(e.message))
  child.on('exit', (code, signal) => {
    exited = true
    const v = code === 0 ? null : () => said(err, `failed (${signal ?? code})`)
    grace = setTimeout(() => { stopGroup(); end(typeof v === 'function' ? v() : v) }, 200) // its last words, a moment more
    child.on('close', () => end(typeof v === 'function' ? v() : v))
  })
})
const KILL_GRACE_MS = 5_000
const BUSY_RETRY_MS = 2_000
// a branch-name clash: origin has foo/bar where this folder still tracks foo (or the other way round). The hub does not
// fetch with --prune: the runner's disk clean-up counts a worktree's commits as pushed by origin's remote-tracking refs
// (launch.mjs unsavedIn, `--not --remotes`), and pruning one could hide that. So it is said, with the command that clears it.
const CLASH = /exists; cannot create|'refs\/remotes\/[^']*' exists/i
const LOCKED = /cannot lock ref|unable to update local ref|Unable to create '[^']*\.lock'|\.lock': File exists/i
const said = (err, or) => err.trim().split('\n')[0] || or
const gitOut = (dir, args) => new Promise((resolve) => {
  execFile('git', args, { cwd: dir, timeout: 10_000, env: GIT_ENV(), maxBuffer: 1 << 16 }, (e, out) => resolve(e ? null : String(out).trim() || null))
})
/** The ssh command a fetch uses: GIT_SSH_COMMAND, else the project's core.sshCommand (a deploy key), else ssh — made non-interactive. */
async function sshFor(dir) {
  const own = process.env.GIT_SSH_COMMAND || (await gitOut(dir, ['config', '--get', 'core.sshCommand'])) || 'ssh'
  return `${own} -o BatchMode=yes`
}

/**
 * S1e review 2: fetches `dir`'s origin, at most once per `every` ms, never blocking for more than `timeoutMs`; then
 * `git remote set-head origin -a`, so origin/HEAD is origin's own default branch again even if a session moved it. A
 * project with no origin is not fetched. When origin cannot be reached, `log` says once (not on every pass) that the
 * last-fetched main is in use, and once more when it is back. Returns { ok, fetched, problem }.
 */
export async function fetchOrigin(dir, { every = 60_000, timeoutMs = 60_000, log = (m) => console.error(m), now = Date.now, origin = hasOrigin } = {}) {
  const last = fetched.get(dir)
  if (last && (last.busy ? now() < last.retryAt : now() - last.at < every)) return { ok: !last.failing && !last.busy, fetched: false, problem: last.failing ?? last.busy ?? null, ...(last.busy ? { busy: true } : {}) }
  if (fetching.has(dir)) return fetching.get(dir)
  const p = (async () => {
    const top = await gitOut(dir, ['rev-parse', '--show-toplevel'])
    let own = false
    try { own = top !== null && realpathSync(top) === realpathSync(dir) } catch {}
    if (!own) return { ok: false, fetched: false, problem: `${dir} is not a git repository of its own: not fetched` }
    // only git saying there is no origin is "none" (review, A2): a check that failed is said, and nothing is fetched
    let has
    try { has = origin(dir) } catch (e) {
      const problem = e.message
      if ((last?.failing ?? null) !== problem) log(`${dir}: ${problem} — the last-fetched main (its runner.json and ready list) is used until it is known`)
      fetched.set(dir, { at: now(), failing: problem })
      return { ok: false, fetched: false, problem }
    }
    if (!has) { fetched.set(dir, { at: now(), failing: null }); return { ok: true, fetched: false, problem: null } }
    const env = fetchEnv(await sshFor(dir))
    const began = now() // a busy fetch is tried again two seconds after this one began
    const attempt = async () => { const x = await gitRun(dir, ['fetch', '-q', 'origin'], timeoutMs, env); return x ?? gitRun(dir, ['remote', 'set-head', 'origin', '-a'], timeoutMs, env) }
    let problem = await attempt()
    const lockedBefore = !!last?.busy || !!(last?.failing && LOCKED.test(last.failing)) // a lock seen just before: no longer "busy"
    if (problem && !CLASH.test(problem) && LOCKED.test(problem) && !lockedBefore) { await new Promise((r) => setTimeout(r, 500)); problem = await attempt() } // another fetch of this folder (the runner's, say): once more
    if (problem && !CLASH.test(problem) && LOCKED.test(problem) && !lockedBefore) {
      // busy, not out of reach: nothing said, and tried again in about two seconds — once; held twice in a row, it is a
      // lock that stays (a git killed mid-fetch), said below and tried at the normal pace (S1e review 6)
      const busy = `git could not fetch origin: another fetch holds its refs (${problem})`
      fetched.set(dir, { at: last?.at ?? 0, failing: last?.failing ?? null, busy, retryAt: began + BUSY_RETRY_MS })
      return { ok: false, fetched: false, busy: true, problem: busy }
    }
    if (problem && CLASH.test(problem)) problem = `a branch-name clash in its remote-tracking refs: ${problem}. Run \`git remote prune origin\` in ${dir}`
    else if (problem && LOCKED.test(problem)) problem = `${problem} — a lock file left behind? If no git runs in ${dir}, remove it`
    problem = problem && `git could not fetch origin (${problem})`
    const was = last?.failing ?? null
    if (problem && !was) log(`${dir}: ${problem} — the last-fetched main (its runner.json and ready list) is used until it can be reached`)
    if (!problem && was) log(`${dir}: origin can be reached again`)
    fetched.set(dir, { at: now(), failing: problem })
    if (!problem) { cache.delete(dir); gens.set(dir, (gens.get(dir) ?? 0) + 1) } // the board read before it is old now
    return { ok: !problem, fetched: !problem, problem }
  })()
  fetching.set(dir, p)
  try { return await p } finally { fetching.delete(dir) }
}

const isFile = (e) => e && e.type === 'blob' && (e.mode === '100644' || e.mode === '100755')
const cache = new Map()      // dir → { commit, board, at }
const reading = new Map()    // dir → the read in flight, shared by everyone who asks meanwhile
const ROW_CHECK_FETCH_MS = 2_000
const gens = new Map()       // dir → how many fetches have brought something in: a read begun before one is not cached

/**
 * The board of the project checked out at `dir`: { ref, commit, settings, questions (open and parked), closed, readyText,
 * recorded (a Set of answer ids whose marker is in the docs on main), problems (the register's own) }. Reads of one
 * folder at once share one read; `fresh`: give a board read this many ms ago again. Origin is fetched at most once per
 * `fetchEvery` ms (null: never), in the background (S1e review 3): the read never waits on it, and gives the main
 * fetched last. `waitFetchMs` (a row check): wait that long, at most 10 s, for the fetch before reading.
 */
export async function readBoard(dir, { fresh = 0, now = Date.now, fetchEvery = 60_000, waitFetchMs = 0, log } = {}) {
  if (fetchEvery !== null && dir && existsSync(dir)) { // in the background: the main fetched last is read at once
    // a row check (waitFetchMs) fetches again when the last fetch is over two seconds old, sharing one already running
    const f = fetchOrigin(dir, { every: waitFetchMs > 0 ? Math.min(fetchEvery, ROW_CHECK_FETCH_MS) : fetchEvery, ...(log ? { log } : {}) }).catch(() => null)
    if (waitFetchMs > 0) { let t; await Promise.race([f, new Promise((r) => { t = setTimeout(r, Math.min(waitFetchMs, 10_000)) })]); clearTimeout(t) }
  }
  const exact = waitFetchMs > 0 // a row check: never a board cached, or a read begun, before the fetch it waited for
  const kept = cache.get(dir)
  if (!exact && kept && now() - kept.at < fresh) return kept.board      // `fresh` ms: the hub's polling costs no git at all
  if (!exact && reading.has(dir)) return reading.get(dir)
  const gen = gens.get(dir) ?? 0
  const p = (async () => {
    if (!dir || !existsSync(dir)) fail('missing', `The project's folder (${dir}) is not on this machine.`)
    const top = await git(dir, ['rev-parse', '--show-toplevel'], { no: [128] })
    if (top === null || realpathSync(top.toString('utf8').trim()) !== realpathSync(dir)) fail('missing', `${dir} is not a git repository of its own.`)
    const { ref, commit } = await mainOf(dir)
    const board = kept?.commit === commit ? kept.board : await boardAt(dir, ref, commit)
    if ((gens.get(dir) ?? 0) === gen) cache.set(dir, { commit, board, at: now() }) // a fetch since: not kept as fresh
    return board
  })()
  if (!exact) reading.set(dir, p)
  try { return await p } finally { if (reading.get(dir) === p) reading.delete(dir) }
}

async function boardAt(dir, ref, commit) {
  const fileAt = async (path, what) => {
    const e = (await entries(dir, commit, [path])).get(path)
    if (!e) return null
    if (!isFile(e)) fail('broken', `${path} on main is ${e.type === 'tree' ? 'a folder' : e.mode === '120000' ? 'a link' : 'not a plain file'}, not ${what}.`)
    return (await blobs(dir, [e.sha])).get(e.sha) ?? fail('broken', `${path} could not be read from main.`)
  }
  let settings = { ...DOCS_DEFAULTS }
  const st = await fileAt(DOCS_SETTINGS, 'the docs settings')
  if (st !== null) { try { settings = parseDocsSettings(st) } catch (e) { fail('broken', `${e.message} (on ${ref})`) } }
  const reg = await fileAt(settings.register, 'the questions register')
  if (reg === null) fail('missing', `The project keeps no questions register on main: ${settings.register} is not there (the docs kit's \`docs init\` makes one).`)
  const open = parseRegister(reg)
  const closedText = await fileAt(settings.closed, 'the closed questions')
  let readyText = null, readyProblem = null // the ready list as main has it (S1e: the hub files a runner's row from it)
  try { readyText = await fileAt(settings.ready, 'the ready list') } catch (e) { readyProblem = e.message } // a link or a folder, said as it is
  const closed = closedText === null ? { questions: [], problems: [{ line: 1, message: `${settings.closed} is not on main` }] } : parseClosed(closedText)

  // the markers in the docs: Markdown files under the docs root, read as prose
  const excluded = settings.exclude.map(globTest)
  const skip = (path) => { const parts = path.split('/'); for (let k = 1; k <= parts.length; k++) { const p = parts.slice(0, k).join('/'); if (excluded.some((t) => t(p))) return true } return false }
  const listed = (await git(dir, ['ls-tree', '-r', '-z', '--full-tree', commit, '--', settings.root === '.' ? '.' : settings.root], { maxBuffer: 64 << 20 })).toString('utf8')
  const docs = listed.split('\0').filter(Boolean).map((l) => { const t = l.indexOf('\t'), meta = l.slice(0, t), path = l.slice(t + 1); const [mode, type, sha] = meta.split(' '); return { path, mode, type, sha } })
    .filter((e) => isFile(e) && e.path.endsWith('.md') && !skip(e.path))
  if (docs.length > MAX_DOCS) fail('broken', `${docs.length} documents under ${settings.root} on main, more than the board reads (${MAX_DOCS}): narrow "root" or "exclude" in ${DOCS_SETTINGS}.`)
  const recorded = new Set()
  const texts = await blobs(dir, [...new Set(docs.map((e) => e.sha))])
  for (const text of texts.values()) for (const m of proseOf(text).matchAll(MARK)) recorded.add(m[1])
  const qid = (q) => /^Q[1-9]\d*$/.test(q.id)
  return {
    ref, commit, settings, recorded, readyText, readyProblem,
    questions: open.questions.filter(qid),
    closed: closed.questions.filter(qid),
    problems: [...open.problems.map((p) => ({ file: settings.register, ...p })), ...closed.problems.map((p) => ({ file: settings.closed, ...p }))],
  }
}
