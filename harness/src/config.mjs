// A project's harness settings: .goblinworks/harness.json as the last commit on the project's main has it (the
// remote's default branch, or main — DECISIONS 37), over these defaults. Every rule is a setting, so a project takes what fits it. A settings file that is broken, unknown or of the wrong type is refused
// with the reason: a guard that quietly ran on half its settings would protect less than its owner thinks.
import { execFileSync } from 'node:child_process'
import { lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { posix, isAbsolute, join } from 'node:path'

const freeze = o => Object.freeze(Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? Object.freeze([...v]) : v])))

export const DEFAULTS = freeze({
  /** Branches a session never pushes to (a name, or a pattern with *, e.g. "release/*"); it pushes its own and opens a
   *  pull request. An empty list switches the push rule off: the project's choice, said in its settings file. */
  protectedBranches: ['main'],
  /** Whether a session may merge a pull request itself; by default the merge queue (or a person) does. */
  sessionsMayMerge: false,
  /** The owner's words a session must never write on a pull request or issue (his "yes"); whole words, any case. */
  ownerPhrases: ['ship it'],
  /** Files only the merge queue changes (generated files; paths or git globs from the project root): left out of
   *  every session's commit. A spec covering the whole project is refused. */
  leaveOut: [],
  /** A command whose output the session-start summary adds (e.g. "npm run status"); none by default. */
  statusCommand: null,
})

const KINDS = {
  protectedBranches: 'list', sessionsMayMerge: 'bool', ownerPhrases: 'list', leaveOut: 'list', statusCommand: 'text',
}
const SAY = { list: 'a list of non-empty texts', bool: 'true or false', text: 'a text or null' }
const fits = (kind, v) => kind === 'list' ? Array.isArray(v) && v.every(x => typeof x === 'string' && x.trim() !== '')
  : kind === 'bool' ? typeof v === 'boolean' : v === null || (typeof v === 'string' && v.trim() !== '')

export const CONFIG_PATH = '.goblinworks/harness.json'
export const SMALL_FILE = 64 * 1024

/** A small regular file's text (links followed); a device, pipe or anything over SMALL_FILE is refused unread (a
 *  settings file pointing at /dev/zero or a pipe would otherwise hang the hook or fill its memory). */
export function readSmall(file, name = file) {
  let st
  try { st = statSync(file) } catch (e) {                              // follows links
    if (e.code === 'ENOENT') { try { lstatSync(file) } catch { throw e } const l = new Error(`${name} is a link that points to nothing`); l.code = 'DANGLING'; throw l }
    throw e
  }
  if (!st.isFile()) { const e = new Error(`${name} is not a regular file (a pipe or device); refused unread`); e.code = 'NOTFILE'; throw e }
  if (st.size > SMALL_FILE) { const e = new Error(`${name} is too big (${st.size} bytes; at most ${SMALL_FILE})`); e.code = 'TOOBIG'; throw e }
  return readFileSync(file, 'utf8')
}

/** The refs that are "main", best first (DECISIONS 37): the remote's default branch, the remote's main (or master, for
 *  projects that still call it that), then the local one. */
export const MAIN_REFS = ['refs/remotes/origin/HEAD', 'refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/heads/main', 'refs/heads/master']
const copy = o => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, Array.isArray(v) ? [...v] : v]))
const withSource = (cfg, source, text = null, blob = null) => Object.defineProperties(cfg, { source: { value: source }, text: { value: text }, blob: { value: blob } })
const fail = (message, code) => Object.assign(new Error(message), { code })

/**
 * git in `dir`, read-only, replace objects ignored: its output (Buffer); null only for an exit code listed in `no`
 * (git's own "no"); anything else — another exit code, a timeout, a signal — throws (code GITLATE when out of time,
 * GITFAIL otherwise), so the guard refuses rather than guessing. Each call gets the time left before `deadline`.
 */
function gitRead(dir, deadline) {
  return (args, { no = [] } = {}) => {
    const left = deadline - Date.now()
    if (left <= 0) throw fail(`git did not answer in time in ${dir}; the settings on main cannot be read`, 'GITLATE')
    try {
      return execFileSync('git', ['--no-optional-locks', '--no-replace-objects', ...args],
        { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], timeout: left, maxBuffer: 1 << 20, env: { ...process.env, GIT_NO_REPLACE_OBJECTS: '1', GIT_OPTIONAL_LOCKS: '0', GIT_NO_LAZY_FETCH: '1' } })
    } catch (e) {
      if (typeof e.status === 'number' && !e.signal && no.includes(e.status)) return null
      if (e.signal || e.code === 'ETIMEDOUT') throw fail(`git did not answer in time in ${dir}; the settings on main cannot be read`, 'GITLATE')
      throw fail(`git failed in ${dir} (${String(e.stderr ?? e.message).trim().split('\n')[0] || `exit ${e.status}`}); the settings on main cannot be read`, 'GITFAIL')
    }
  }
}

/**
 * Where git is for `dir`: { gitDir, commonDir, root } (root null inside .git or a bare repo), or null when `dir` is not in a git
 * repository — only git's own "not a git repository" answer counts as that; any other failure throws.
 */
export function repoAt(dir, { deadline = Date.now() + 3000 } = {}) {
  if (!dir) return null
  const left = deadline - Date.now()
  let gitDir, commonDir
  try {
    ;[gitDir, commonDir] = execFileSync('git', ['rev-parse', '--absolute-git-dir', '--git-common-dir'], { cwd: dir, stdio: ['ignore', 'pipe', 'pipe'], timeout: Math.max(1, left), encoding: 'utf8' }).trim().split('\n')
  } catch (e) {
    if (e.code === 'ENOENT' && !e.status && !e.signal) {
      // either git is missing, or the folder is: a folder that is not there is not a repo; git missing is a failure
      try { statSync(dir) } catch { return null }
      throw fail(`git could not be run (${e.message})`, 'GITFAIL')
    }
    if (e.status === 128 && /not a git repository/i.test(String(e.stderr))) return null
    if (e.signal || e.code === 'ETIMEDOUT') throw fail(`git did not answer in time in ${dir}`, 'GITLATE')
    throw fail(`git failed in ${dir} (${String(e.stderr ?? e.message).trim().split('\n')[0]})`, 'GITFAIL')
  }
  const top = gitRead(dir, deadline)(['rev-parse', '--show-toplevel'], { no: [128] })
  // the project's own git folder, shared by its worktrees (resolved: git may print it relative to `dir`)
  const common = realpathSync(isAbsolute(commonDir) ? commonDir : join(dir, commonDir))
  return { gitDir, commonDir: common, root: top ? top.toString('utf8').trim() || null : null }
}

/** The text of `path` in commit `sha` (`name` for messages), a link inside the commit followed once; null when none. */
function readFromCommit(git, sha, name, path) {
  for (let hop = 0; hop < 2; hop++) {
    const entry = git(['ls-tree', '-z', '-l', '--full-tree', sha, '--', path]).toString('utf8').replace(/\0$/, '')
    if (!entry) { if (hop) throw fail(`${CONFIG_PATH} on ${name} is a link that points to nothing`, 'DANGLING'); return null }
    const [, mode, type, blob, size] = /^(\d+) (\w+) ([0-9a-f]+) +(\S+)\t/.exec(entry) ?? []
    if (type !== 'blob') throw fail(`${CONFIG_PATH} on ${name} is not a file`, 'NOTFILE')
    if (!(Number(size) <= SMALL_FILE)) throw fail(`${CONFIG_PATH} on ${name} is too big (${size} bytes; at most ${SMALL_FILE})`, 'TOOBIG')
    const text = git(['cat-file', 'blob', blob]).toString('utf8')
    if (mode !== '120000') return { text, blob }
    if (hop) throw fail(`${CONFIG_PATH} on ${name} is a link to a link; refused`, 'NOTFILE')
    const target = posix.normalize(posix.join(posix.dirname(path), text))
    if (text.startsWith('/') || target.startsWith('..')) throw fail(`${CONFIG_PATH} on ${name} is a link to outside the project (${text}); refused`, 'NOTFILE')
    path = target
  }
}

/**
 * The settings for the project `dir` is in, from the last commit on main (DECISIONS 37: a session's edit to its
 * working folder does nothing until it is merged), over the defaults; a fresh copy each time. `source` says where they
 * came from, `text` is the file as main has it. Not in a git repository, no main yet, or no settings on main: the
 * defaults. A file that is broken, too big or a link out of the project, or git failing or out of time: a throw
 * (code GITLATE, GITFAIL, …), so the guard refuses rather than guessing. Every git call shares `deadline`.
 *
 * Known limits: a session that can run git can still move these refs by ways the guard does not see (a script, a raw
 * edit of .git, `git config` through an include); the plain ways are refused by the guard (movesRulesRef). A repo with
 * no remote trusts its local main; a session's commit of a settings change there is refused (DECISIONS 39, hook.mjs). A folder deleted
 * under the session is "not a git checkout" (the defaults).
 */
export function loadConfig(dir, { deadline = Date.now() + 3000, repo, localOnly = false } = {}) {
  const where = repo !== undefined ? repo : repoAt(dir, { deadline })
  if (!where) return withSource(copy(DEFAULTS), 'defaults (not a git checkout)')
  const git = gitRead(where.gitDir, deadline)
  // localOnly: the local main as if there were no remote (DECISIONS 54: a new remote with no main yet keeps the rules pinned here)
  const listed = git(['for-each-ref', '--format=%(refname)%00%(objectname)%00%(symref)', ...MAIN_REFS.filter(r => !localOnly || r.startsWith('refs/heads/'))]).toString('utf8')
  const refs = new Map(listed.split('\n').filter(Boolean).map(l => { const [r, sha, sym] = l.split('\0'); return [r, { sha, sym }] }))
  let ref = MAIN_REFS.find(r => refs.get(r)?.sha)
  // with a remote named origin, only its refs count: a local main is the session's to move (deleting origin's refs
  // would otherwise hand the rules to it). Origin set but none of its refs here: the defaults until it is fetched.
  if (!localOnly && ref?.startsWith('refs/heads/') && git(['config', '--get', 'remote.origin.url'], { no: [1] }) !== null)
    return withSource(copy(DEFAULTS), 'defaults (origin\'s main is not fetched here; run `git fetch origin && git remote set-head origin -a`)')
  if (!ref) return withSource(copy(DEFAULTS), 'defaults (no main yet)')
  const { sha, sym } = refs.get(ref)
  const name = (sym || ref).replace(/^refs\/(heads|remotes)\//, '')
  const found = readFromCommit(git, sha, name, CONFIG_PATH)
  if (found === null) return withSource(copy(DEFAULTS), `defaults (no settings on ${name})`)
  return withSource(parseConfig(found.text), name, found.text, found.blob)
}

/** Settings text checked and over the defaults (a fresh copy). Throws, saying what is wrong. */
export function parseConfig(text) {
  let own
  try { own = JSON.parse(text) } catch (e) { throw new Error(`${CONFIG_PATH} is not valid JSON: ${e.message}`) }
  if (own === null || typeof own !== 'object' || Array.isArray(own)) throw new Error(`${CONFIG_PATH} must hold one object ({ "setting": value, … })`)
  const unknown = Object.keys(own).filter(k => !Object.hasOwn(KINDS, k))
  if (unknown.length) throw new Error(`${CONFIG_PATH}: unknown setting ${unknown.join(', ')} (known: ${Object.keys(KINDS).join(', ')})`)
  for (const [k, v] of Object.entries(own)) if (!fits(KINDS[k], v)) throw new Error(`${CONFIG_PATH}: ${k} must be ${SAY[KINDS[k]]}`)
  for (const spec of own.leaveOut ?? []) {
    const p = spec.trim()
    // pathspec magic: only top, literal and glob; exclusion (":!x", ":(exclude)x") means "everything but x"
    const m = /^:(?:\(([^)]*)\)|([!^\/]*))(.*)$/.exec(p)
    const magic = m ? (m[1] !== undefined ? m[1].split(',').map(w => w.trim().split(':')[0]) : [...m[2]].map(c => ({ '/': 'top', '!': 'exclude', '^': 'exclude' })[c])) : []
    const bad = magic.find(w => !['top', 'literal', 'glob'].includes(w))
    if (bad) throw new Error(`${CONFIG_PATH}: leaveOut "${spec}": the pathspec magic "${bad}" is not allowed here (only top, literal and glob)`)
    const rest = m ? (m[1] === undefined ? m[3].replace(/^:/, '') : m[3]) : p     // the short form ends its magic with ":"
    if (rest.split('/').includes('..')) throw new Error(`${CONFIG_PATH}: leaveOut "${spec}": ".." is not allowed (paths are from the project root)`)
    if (!magic.includes('literal') && /^[.\/*?]*$/.test(rest))
      throw new Error(`${CONFIG_PATH}: leaveOut "${spec}" covers the whole project: it would undo all of a session's work before each commit. List the generated files.`)
  }
  return copy({ ...DEFAULTS, ...own })
}
