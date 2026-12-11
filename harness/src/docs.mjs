// The docs kit: the rules a project's documents keep, read and checked by machine (DECISIONS 46, S1a). The research
// behind it: docs/research/DEVTEAM-BACKBONE-2026-12-10.md. Every rule here has a planted violation in test/docs.test.mjs.
//
//  - Every document says its kind near the top (`**Kind:** descriptive|decided|proposed|plan|register|view|generated|
//    template`); a descriptive or decided one carries an absolute date on that line.
//  - The open-questions register: one table per `## Open` / `## Parked` section, columns # · Question · Kind · Status ·
//    Defined in; ids Q<n>, once each; kinds owner|team|developer|todo; each row links to the document that owns it.
//  - Closed questions: # · Question · Closed (a date) · Answer.
//  - The ready list of decided jobs: # · Job · Goal (a link) · Decided (a DECISIONS number or a date) · State.
//  - Goal files say their status from a fixed list.
// The parsers are what the board and the runner read; the check is what a session, a hook or the merge queue runs.
import { existsSync, lstatSync, readdirSync, readFileSync, realpathSync, statSync, writeFileSync, mkdirSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { dirname, join, normalize, posix, relative, resolve, sep } from 'node:path'
import { fileURLToPath } from 'node:url'
import { readSmall } from './config.mjs'

export const KINDS = ['descriptive', 'decided', 'proposed', 'plan', 'register', 'view', 'generated', 'template']
const DATED = new Set(['descriptive', 'decided'])
export const QUESTION_KINDS = ['owner', 'team', 'developer', 'todo']
export const JOB_STATES = ['ready', 'building', 'built', 'held']
export const GOAL_STATUSES = ['proposed', 'approved', 'built', 'deferred', 'withdrawn']
const HEAD_LINES = 15
const DATE = /\b\d{4}-\d{2}-\d{2}\b/
/** A YYYY-MM-DD that is a real day. */
const realDate = (s) => { const d = new Date(`${s}T00:00:00Z`); return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === s }
/** Today's date where the machine is (not UTC: an evening in America is already tomorrow in UTC). */
export const localDate = (d = new Date()) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
const MAX_GLOB = 200

export const DOCS_SETTINGS = '.goblinworks/docs.json'
export const DOCS_DEFAULTS = Object.freeze({
  root: 'docs', register: 'docs/OPEN-QUESTIONS.md', closed: 'docs/CLOSED-QUESTIONS.md', ready: 'docs/READY.md',
  goals: 'docs/GOAL-*.md', exclude: Object.freeze([]),
})
const PATHS = ['root', 'register', 'closed', 'ready']

/** A settings path as the check compares it: no leading ./, no doubled or trailing slashes ('.' stays the project root). */
const tidyPath = (p) => p.replace(/\/{2,}/g, '/').replace(/^(\.\/)+/, '').replace(/(.)\/+$/, '$1') || '.'
const inside = p => typeof p === 'string' && p.trim() !== '' && !p.startsWith('/') && !normalize(p).split(sep).includes('..')

/** The project's docs settings (.goblinworks/docs.json in the working folder) over the defaults; a broken file is
 *  refused with the reason. */
export function loadDocsSettings(root) {
  const file = join(root, DOCS_SETTINGS)
  if (!existsSync(file)) return { ...DOCS_DEFAULTS }
  let text
  try { text = readSmall(file, DOCS_SETTINGS) } catch (e) { throw new Error(`${DOCS_SETTINGS}: ${e.message}`) }
  return parseDocsSettings(text)
}

/** Docs settings from the text of a .goblinworks/docs.json (as a commit has it, say) over the defaults. */
export function parseDocsSettings(text) {
  let raw
  try { raw = JSON.parse(text) } catch (e) { throw new Error(`${DOCS_SETTINGS} is not valid JSON: ${e.message}`) }
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) throw new Error(`${DOCS_SETTINGS} must hold an object`)
  const out = { ...DOCS_DEFAULTS }
  for (let [k, v] of Object.entries(raw)) {
    if (typeof v === 'string' && v.length > MAX_GLOB) throw new Error(`${DOCS_SETTINGS}: "${k}" is over ${MAX_GLOB} characters`)
    if (Array.isArray(v) && v.some((g) => typeof g === 'string' && g.length > MAX_GLOB)) throw new Error(`${DOCS_SETTINGS}: "${k}" holds a pattern over ${MAX_GLOB} characters`)
    if (PATHS.includes(k) || k === 'goals') {
      if (!inside(v)) throw new Error(`${DOCS_SETTINGS}: "${k}" must be a path inside the project`)
      v = tidyPath(v)
      if (k === 'goals') { try { globTest(v) } catch (e) { throw new Error(`${DOCS_SETTINGS}: ${e.message}`) } out.goalsSet = true }
      out[k] = v
    }
    else if (k === 'exclude') {
      if (!Array.isArray(v) || !v.every(inside)) throw new Error(`${DOCS_SETTINGS}: "exclude" must be a list of paths inside the project`)
      for (const g of v) { try { globTest(g) } catch (e) { throw new Error(`${DOCS_SETTINGS}: ${e.message}`) } }
      out.exclude = v.map(tidyPath)
    } else throw new Error(`${DOCS_SETTINGS}: unknown setting "${k}" (known: ${[...PATHS, 'goals', 'exclude'].join(', ')})`)
  }
  return out
}

/** One path piece against one glob piece (`*` any run of characters), without backtracking blow-ups. */
function pieceMatch(p, t) {
  let i = 0, j = 0, star = -1, mark = 0
  while (j < t.length) {
    if (i < p.length && p[i] !== '*' && p[i] === t[j]) { i++; j++ }
    else if (i < p.length && p[i] === '*') { star = i++; mark = j }
    else if (star >= 0) { i = star + 1; j = ++mark }
    else return false
  }
  while (i < p.length && p[i] === '*') i++
  return i === p.length
}

/** A glob (`*` within a folder, `**` any number of folders) as a test on a project-relative path with forward slashes.
 *  Matched piece by piece with a table, so no pattern can make it slow; patterns over MAX_GLOB characters are refused. */
export { GIT_ENV }
export function globTest(glob) {
  if (glob.length > MAX_GLOB) throw new Error(`A path pattern over ${MAX_GLOB} characters: ${glob.slice(0, 40)}…`)
  const g = glob.replace(/\/+$/, '').split('/').filter((x, i, all) => !(x === '**' && all[i - 1] === '**'))
  return (path) => {
    const t = path.replace(/\/+$/, '').split('/')
    const memo = new Map()
    const m = (i, j) => {
      const key = `${i},${j}`
      if (memo.has(key)) return memo.get(key)
      let r
      if (i === g.length) r = j === t.length
      else if (g[i] === '**') r = m(i + 1, j) || (j < t.length && m(i, j + 1))
      else r = j < t.length && pieceMatch(g[i], t[j]) && m(i + 1, j + 1)
      memo.set(key, r)
      return r
    }
    return m(0, 0)
  }
}

/** The fixed folder a glob starts in ('' for the project root) and how deep it may reach (Infinity with `**`). */
function globBase(glob) {
  const parts = glob.split('/')
  const k = parts.findIndex((x) => x.includes('*'))
  const base = (k < 0 ? parts.slice(0, -1) : parts.slice(0, k)).join('/')
  return { base, depth: glob.includes('**') ? Infinity : parts.length - (base ? base.split('/').length : 0) }
}

/** Lines outside fenced code blocks (``` or ~~~), as [index, line] — examples in a fence are not the document's own. */
function unfenced(lines, { comments = false } = {}) {
  const out = []; let fence = null, comment = false
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i]
    if (comment) {                                                     // inside a comment block: until a line with -->
      const e = line.indexOf('-->')
      if (e >= 0) { comment = false; const after = line.slice(e + 3); if (after.trim() && !comments) out.push([i, hideComments(after)]) }
      continue
    }
    const f = /^[ \t]*(`{3,}|~{3,})(.*)$/.exec(line)                   // fences in list items are indented too
    if (fence) {                                                       // a closer: the same character, at least as long, nothing after
      if (f && f[1][0] === fence[0] && f[1].length >= fence.length && !f[2].trim()) fence = null
      continue
    }
    if (f && !(f[1][0] === '`' && f[2].includes('`'))) { fence = f[1]; continue }
    if (comments === true) { out.push([i, line]); continue }
    const open = /^ {0,3}<!--/.exec(line)                             // a comment block opens only at the start of a line
    if (open && !closesAt(line, open[0].length)) { comment = true; continue }
    out.push([i, comments === 'inline' ? line : hideComments(line)])     // 'inline': one-line comments kept (the answer markers)
  }
  return out
}

/** Where a comment opened before `from` closes on this line (CommonMark: `-->`, or `<!-->` / `<!--->` at once), or null. */
function closesAt(line, from) {
  if (line.startsWith('>', from) || line.startsWith('->', from)) return true
  return line.indexOf('-->', from) >= 0
}
/** The line with its complete inline comments taken out (an unclosed `<!--` mid-line is plain text). */
function hideComments(line) {
  let out = '', at = 0
  for (;;) {
    const o = line.indexOf('<!--', at)
    if (o < 0) return out + line.slice(at)
    const quick = line.startsWith('>', o + 4) ? o + 5 : line.startsWith('->', o + 4) ? o + 6 : -1
    const c = quick >= 0 ? quick : (() => { const e = line.indexOf('-->', o + 4); return e < 0 ? -1 : e + 3 })()
    if (c < 0) return out + line.slice(at)                            // never closes on this line: the rest is text
    out += line.slice(at, o); at = c
  }
}

/**
 * A document's text where an answer's marker counts as written: outside code fences (in a quote or a list too),
 * comment blocks and inline code spans (indented lines count: in a nested list they are text a reader sees) — the lines a reader sees, with their one-line comments kept.
 */
export function proseOf(text) {
  const lines = text.split('\n').map((l) => l.replace(/^(?: {0,3}>[ ]?)+/, ''))          // a quote's text, as its own lines
  return unfenced(lines, { comments: 'inline' })
    .map(([, l]) => l.replace(/(`+)[^`]*?\1/g, ''))                                     // inline code
    .join('\n')
}

/** A heading on `line` (ATX, up to three spaces in): { level, text } or null — written without a backtracking regex. */
function headingOf(line) {
  line = line.trimEnd()
  if (line.length > 2000) return null
  const t = line.replace(/^ {0,3}/, '')
  let k = 0
  while (k < t.length && t[k] === '#') k++
  if (k < 1 || k > 6 || (t.length > k && t[k] !== ' ' && t[k] !== '\t')) return null
  let text = t.slice(k).trim()
  let e = text.length
  while (e > 0 && text[e - 1] === '#') e--
  if (e < text.length && (e === 0 || text[e - 1] === ' ' || text[e - 1] === '\t')) text = text.slice(0, e).trim()
  return { level: k, text }
}

const decodeSafe = (t) => { try { return decodeURI(t) } catch { return t } }

/** The document's kind, from its first lines: { kind, line, dated } (kind null when it says none). */
export function kindOf(text) {
  for (const [i, line] of unfenced(text.split('\n').slice(0, HEAD_LINES))) {
    const m = /^\s*\*\*Kind(?::\*\*|\*\*:|:)\s*([A-Za-z-]+)/.exec(line)
    if (m) return { kind: m[1].toLowerCase(), line: i + 1, dated: [...line.matchAll(new RegExp(DATE, 'g'))].some((d) => realDate(d[0])) }
  }
  return { kind: null, line: 1, dated: false }
}

/** A goal file's status, from its first lines: { status, line } (status null when it says none). */
export function goalStatus(text) {
  for (const [i, line] of unfenced(text.split('\n').slice(0, HEAD_LINES))) {
    const m = /^\s*\*\*Status(?::\*\*|\*\*:|:)\s*([A-Za-z-]+)/.exec(line)
    if (m) return { status: m[1].toLowerCase(), line: i + 1 }
  }
  return { status: null, line: 1 }
}

/** A markdown table row's cells (`\|` is a bar inside a cell). */
function cells(line) {
  const out = []; let cur = ''
  const s = line.trim().replace(/^\|/, '').replace(/\|$/, '')
  for (let i = 0; i < s.length; i++) {
    if (s[i] === '\\' && s[i + 1] === '|') { cur += '|'; i++ } else if (s[i] === '|') { out.push(cur.trim()); cur = '' } else cur += s[i]
  }
  out.push(cur.trim())
  return out
}

/** How many columns a table's separator row has (`|---|:--:|`), or 0 when the line is not one — no backtracking regex. */
function separatorWidth(line) {
  if (line.length > 4000 || /^ {4}|^\t/.test(line)) return 0
  const cs = cells(line)
  return cs.length && cs.every((c) => /^:?-+:?$/.test(c)) ? cs.length : 0
}
/** Whether a line starts a block that ends a table: a heading, quote, list item, comment or thematic break. */
const startsBlock = (l) => headingOf(l) !== null || /^ {0,3}(>|<!--)/.test(l) || LIST_ITEM.test(l) || /^ {0,3}([-*_])(?:[ \t]*\1){2,}[ \t]*$/.test(l)
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])(?:\s|$)/
/** Every table in the text with the `## ` section it sits under: { section, line, header, rows: [{ line, cells }] }.
 *  Tables in code fences are examples, not read; a `# ` heading ends a section. */
function tables(text) {
  const lines = unfenced(text.split('\n')), out = []
  let section = null, listPara = false
  for (let n = 0; n < lines.length; n++) {
    const [i, line] = lines[n]
    const next = lines[n + 1]
    // a list item's paragraph runs on through its continuation lines, until a blank line
    if (!line.trim() || (n > 0 && lines[n - 1][0] !== i - 1)) listPara = false
    if (LIST_ITEM.test(line)) listPara = true
    else if (listPara && startsBlock(line)) listPara = false             // a heading or another block ends the list's paragraph
    const h = headingOf(line)
    if (h) { if (h.level <= 2) section = h.level === 1 ? null : h.text; continue }
    // a heading underlined with === or --- (no bars on either line)
    if (next && next[0] === i + 1 && line.trim() && !line.includes('|') && !listPara && !/^ {4}|^\t/.test(line) && /^ {0,3}(=+|-+)[ \t]*$/.test(next[1])) {
      section = next[1].trim()[0] === '=' ? null : line.trim(); n++; continue
    }
    const width = line.includes('|') && !/^ {4}|^\t/.test(line) && next && next[0] === i + 1 ? separatorWidth(next[1]) : 0
    if (width) {
      const header = cells(line).map((c) => c.toLowerCase())
      const t = { section, line: i + 1, header, rows: [], narrow: width !== header.length }
      n += 2
      // rows run on until a blank line or another block starts (a line without bars is a row too, as on GitHub)
      for (; n < lines.length && lines[n][1].trim() !== '' && lines[n][0] === lines[n - 1][0] + 1 && !startsBlock(lines[n][1]); n++) t.rows.push({ line: lines[n][0] + 1, cells: cells(lines[n][1]) })
      n--
      out.push(t)
    }
  }
  return out
}

/** The row as an object keyed by the required columns (lower case), or the missing columns. */
function columns(t, required) {
  const at = required.map(c => t.header.indexOf(c.toLowerCase()))
  const missing = required.filter((_, i) => at[i] < 0)
  return { mismatched: t.narrow, missing, read: row => Object.fromEntries(required.map((c, i) => [c.toLowerCase(), row.cells[at[i]] ?? ''])) }
}

const titled = cell => {
  const m = /^\*\*(.+?)\*\*\s*(.*)$/s.exec(cell)
  return m ? { title: m[1].trim(), body: m[2].trim() } : { title: cell.trim(), body: '' }
}

const REGISTER_COLS = ['#', 'Question', 'Kind', 'Status', 'Defined in']
const REGISTER_SECTIONS = { open: 'open', parked: 'parked' }

/** The open-questions register: { questions: [{ id, state, kind, title, body, status, definedIn, line }], problems }. */
export function parseRegister(text) {
  const questions = [], problems = []
  const ts = tables(text)
  if (!ts.some((t) => (t.section ?? '').toLowerCase() === 'open')) problems.push({ line: 1, message: 'no table under "## Open": the register keeps its open questions there (the docs kit\'s template has it)' })
  for (const t of ts) {
    const state = REGISTER_SECTIONS[(t.section ?? '').toLowerCase()]
    if (!state) { problems.push({ line: t.line, message: `a table under "${t.section ?? '(no section)'}", which the register does not read (its sections: Open, Parked)` }); continue }
    const { mismatched, missing, read } = columns(t, REGISTER_COLS)
    if (mismatched) { problems.push({ line: t.line, message: 'a table whose separator row has a different number of columns from its header (GitHub shows it as plain text)' }); continue }
    if (missing.length) { problems.push({ line: t.line, message: `the ${t.section} table is missing the columns ${missing.join(', ')}` }); continue }
    for (const row of t.rows) {
      const r = read(row)
      questions.push({ id: r['#'], state, kind: r.kind.toLowerCase(), ...titled(r.question), question: r.question, status: r.status, definedIn: r['defined in'], line: row.line })
    }
  }
  return { questions, problems }
}

/** The closed-questions list: { questions: [{ id, title, body, closed, answer, line }], problems }. */
export function parseClosed(text) {
  const questions = [], problems = []
  const ts = tables(text)
  if (!ts.length) problems.push({ line: 1, message: 'no table of closed questions (# · Question · Closed · Answer)' })
  for (const t of ts) {
    if (t.section && !/^closed/i.test(t.section)) { problems.push({ line: t.line, message: `a table under "${t.section}", which the closed list does not read (closed questions sit in its first table, or under a "## Closed…" heading)` }); continue }
    const { mismatched, missing, read } = columns(t, ['#', 'Question', 'Closed', 'Answer'])
    if (mismatched) { problems.push({ line: t.line, message: 'a table whose separator row has a different number of columns from its header (GitHub shows it as plain text)' }); continue }
    if (missing.length) { problems.push({ line: t.line, message: `a table missing the columns ${missing.join(', ')}` }); continue }
    for (const row of t.rows) {
      const r = read(row)
      questions.push({ id: r['#'], ...titled(r.question), question: r.question, closed: [...r.closed.matchAll(new RegExp(DATE, 'g'))].map((d) => d[0]).find(realDate) ?? null, closedCell: r.closed, answer: r.answer, line: row.line })
    }
  }
  return { questions, problems }
}

/** The ready list: { jobs: [{ id, job, goal, decided, state, line }], problems }. */
export function parseReady(text) {
  const jobs = [], problems = []
  const ts = tables(text)
  if (!ts.length) problems.push({ line: 1, message: 'no table of jobs (# · Job · Goal · Decided · State)' })
  for (const t of ts) {
    const { mismatched, missing, read } = columns(t, ['#', 'Job', 'Goal', 'Decided', 'State'])
    if (mismatched) { problems.push({ line: t.line, message: 'a table whose separator row has a different number of columns from its header (GitHub shows it as plain text)' }); continue }
    if (missing.length) { problems.push({ line: t.line, message: `a table missing the columns ${missing.join(', ')}` }); continue }
    for (const row of t.rows) {
      const r = read(row)
      jobs.push({ id: r['#'], job: r.job, goal: r.goal, decided: r.decided, state: r.state.toLowerCase().split(/\s/)[0], line: row.line })
    }
  }
  return { jobs, problems }
}

/** The links in a cell, each with whether it is a file inside the project (`dir`: allow a folder). Targets in <…>
 *  may hold spaces; a "title" after the target is allowed. */
function links(cell, fromFile, root) {
  const out = []
  for (const m of cell.slice(0, 2000).matchAll(/\[([^\]\[]{0,200})\]\(\s*(<[^>]{0,500}>|[^)\s]{1,500})(?:\s+(?:"[^"]{0,200}"|'[^']{0,200}'))?\s*\)/g)) {
    const target = m[2].replace(/^<|>$/g, '')
    if (/^[a-z][a-z0-9+.-]*:/i.test(target) || target.startsWith('#')) { out.push({ target, ok: true, external: true }); continue }
    let decoded
    try { decoded = decodeURI(target.split('#')[0]) } catch { out.push({ target, ok: false, why: 'cannot be read as a path (a stray %?)' }); continue }
    out.push({ target, ...insideFile(root, decoded.startsWith('/') ? decoded.slice(1) : join(dirname(fromFile), decoded)) })
  }
  return out
}

/** Whether `rel` is a regular file whose real path (links followed) is inside the project: { ok, why }. */
function insideFile(root, rel) {
  try {
    const real = realpathSync(resolve(root, rel)), top = realpathSync(root)
    if (real !== top && !real.startsWith(top + sep)) return { ok: false, why: 'leads outside the project' }
    return statSync(real).isFile() ? { ok: true } : { ok: false, why: 'is not a file' }
  } catch { return { ok: false, why: 'does not exist in the project' } }
}

/** Markdown files under `dir` ('' the project root), at most `depth` folders down, links never followed and the folder
 *  itself refused if it leads outside the project; project-relative paths with forward slashes. Stops at `deadline`. */
/** git's environment without what would point it at another repository (a hook or a queue step may set these). */
const GIT_ENV = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !/^GIT_(DIR|WORK_TREE|INDEX_FILE|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|COMMON_DIR|NAMESPACE|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM)$/.test(k)))

function markdownUnder(root, dir, skip, { depth = Infinity, deadline = Infinity } = {}) {
  const out = []
  const start = dir === '.' ? '' : dir.replace(/\/+$/, '')
  // a folder excluded excludes everything in it
  const skipped = (rel) => { if (skip(rel)) return true; const parts = rel.split('/'); for (let k = 1; k < parts.length; k++) if (skip(parts.slice(0, k).join('/'))) return true; return false }
  try {
    const real = realpathSync(join(root, start)), top = realpathSync(root)
    if (real !== top && !real.startsWith(top + sep)) return { files: out, outside: true }
  } catch { return { files: out } }
  let late = false
  // in a git checkout of this very project: the files git knows or would add (what .gitignore leaves out is not read).
  // A docs folder that is a link, a project with submodules, or one inside another repository is walked instead.
  const left = deadline === Infinity ? 5000 : Math.min(5000, deadline - Date.now())
  let viaGit = left > 0 && !existsSync(join(root, '.gitmodules'))
  try { if (start && lstatSync(join(root, start)).isSymbolicLink()) viaGit = false } catch { /* checked above */ }
  if (viaGit) {
    const opts = { cwd: root, encoding: 'utf8', timeout: left, maxBuffer: 64 << 20, stdio: ['ignore', 'pipe', 'ignore'], env: GIT_ENV() }
    try {
      const topLevel = execFileSync('git', ['rev-parse', '--show-toplevel'], opts).trim()
      if (realpathSync(topLevel) !== realpathSync(root)) throw Object.assign(new Error('not its own repository'), { walk: true })
      const listed = execFileSync('git', ['--no-optional-locks', '--literal-pathspecs', 'ls-files', '-co', '--exclude-standard', '-z', '--', start || '.'], { ...opts, timeout: Math.max(1, Math.min(5000, deadline - Date.now())) })
      for (const rel of listed.split('\0')) {
        if (!rel.endsWith('.md') || skipped(rel)) continue
        const level = (start ? rel.slice(start.length + 1) : rel).split('/').length - 1
        if (level >= depth) continue
        try { if (lstatSync(join(root, rel)).isFile()) out.push(rel) } catch { /* gone */ }
      }
      return { files: out.sort(), late: Date.now() > deadline }
    } catch (e) { if (!e.walk && (e.code === 'ETIMEDOUT' || e.signal)) return { files: out, late: true } /* not a git checkout of its own: walk it */ }
  }
  const walk = (d, level) => {
    if (Date.now() > deadline) { late = true; return }
    let entries
    try { entries = readdirSync(join(root, d), { withFileTypes: true }) } catch { return }
    for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
      const rel = d ? `${d}/${e.name}` : e.name
      if (skipped(rel)) continue
      if (e.isDirectory()) { if (level < depth - 1 && e.name !== '.git' && e.name !== 'node_modules') walk(rel, level + 1) }
      else if (e.isFile() && e.name.endsWith('.md')) out.push(rel)
    }
  }
  walk(start, 0)
  return { files: out, late }
}

/**
 * Checks a project's documents. Returns { problems: [{ file, line, message }], counts: { open, parked, closed, ready,
 * building } }; throws only when the settings themselves are broken.
 */
export function checkDocs(root, settings = loadDocsSettings(root), { deadline = Infinity } = {}) {
  const problems = [], counts = { open: 0, parked: 0, closed: 0, ready: 0, building: 0 }
  const plainName = (t) => String(t).replace(/[\u0000-\u001f\u007f]/g, '?')
  const add = (file, line, message) => { message = plainName(message); problems.push({ file: plainName(file), line, message: message.length > 400 ? `${message.slice(0, 400)}…` : message }) }
  const excluded = settings.exclude.map(globTest)
  const isGoal = globTest(settings.goals)
  const skip = p => excluded.some(t => t(p) || t(p.replace(/\/$/, '')))
  const read = file => {
    const where = insideFile(root, file)
    if (!where.ok) { add(file, 1, where.why === 'does not exist in the project' ? `${file} does not exist — \`docs init\` makes one` : `${file} ${where.why}`); return null }
    try { return readSmall(join(root, file), file) } catch (e) { add(file, 1, e.message); return null }
  }

  // kinds, on every document under the docs folder
  const docs = markdownUnder(root, settings.root, skip, { deadline })
  if (docs.outside) add(settings.root, 1, `${settings.root} leads outside the project; the docs check reads only inside it`)
  if (docs.late) add(settings.root, 1, 'the check ran out of time reading the documents; run it by hand')
  for (const file of docs.files) {
    if (Date.now() > deadline) { add(settings.root, 1, `the check ran out of time after ${docs.files.indexOf(file)} of ${docs.files.length} documents; run it by hand`); break }
    let text
    try { text = readSmall(join(root, file), file) } catch (e) { add(file, 1, e.message); continue }
    const k = kindOf(text)
    if (!k.kind) add(file, 1, `says no kind: add \`**Kind:** …\` near the top (${KINDS.join(', ')})`)
    else if (!KINDS.includes(k.kind)) add(file, k.line, `"${k.kind}" is not a kind (${KINDS.join(', ')})`)
    else if (DATED.has(k.kind) && !k.dated) add(file, k.line, `a ${k.kind} document carries an absolute date on its kind line (as of, or decided from, YYYY-MM-DD)`)
  }

  // the register and the closed list
  const seen = new Map()
  const regText = read(settings.register)
  if (regText !== null) {
    const { questions, problems: p } = parseRegister(regText)
    for (const x of p) add(settings.register, x.line, x.message)
    for (const q of questions) {
      const f = settings.register
      if (!/^Q[1-9]\d*$/.test(q.id)) { add(f, q.line, `"${q.id}" is not a question id (Q and a number, no leading zero)`); continue }
      if (seen.has(q.id)) add(f, q.line, `${q.id} appears twice (also line ${seen.get(q.id)})`); else seen.set(q.id, q.line)
      if (!q.title) add(f, q.line, `${q.id} has no question`)
      if (!QUESTION_KINDS.includes(q.kind.toLowerCase())) add(f, q.line, `${q.id}: "${q.kind}" is not a question kind (${QUESTION_KINDS.join(', ')})`)
      const ls = links(q.definedIn, f, root)
      if (!ls.some((l) => !l.external)) add(f, q.line, `${q.id} links to no document in the project that owns it (Defined in)`)
      for (const l of ls) if (!l.ok) add(f, q.line, `${q.id}: its link ${l.target} ${l.why}`)
      counts[q.state]++
    }
  }
  const closedText = read(settings.closed)
  if (closedText !== null) {
    const { questions, problems: p } = parseClosed(closedText)
    const f = settings.closed
    for (const x of p) add(f, x.line, x.message)
    const closedSeen = new Map()
    for (const q of questions) {
      if (!/^Q[1-9]\d*$/.test(q.id)) { add(f, q.line, `"${q.id}" is not a question id (Q and a number, no leading zero)`); continue }
      if (seen.has(q.id)) add(f, q.line, `${q.id} is closed but still open in ${settings.register} (line ${seen.get(q.id)}): move it, don't copy it`)
      if (closedSeen.has(q.id)) add(f, q.line, `${q.id} appears twice (also line ${closedSeen.get(q.id)})`); else closedSeen.set(q.id, q.line)
      if (!q.closed) add(f, q.line, `${q.id}: Closed needs the absolute date it was answered (YYYY-MM-DD)`)
      if (!q.answer.trim()) add(f, q.line, `${q.id} has no answer`)
      counts.closed++
    }
  }

  // the ready list
  const readyText = read(settings.ready)
  if (readyText !== null) {
    const { jobs, problems: p } = parseReady(readyText)
    const f = settings.ready, ids = new Map()
    for (const x of p) add(f, x.line, x.message)
    for (const j of jobs) {
      if (!/^R[1-9]\d*$/.test(j.id)) { add(f, j.line, `"${j.id}" is not a job id (R and a number, no leading zero)`); continue }
      if (ids.has(j.id)) add(f, j.line, `${j.id} appears twice (also line ${ids.get(j.id)})`); else ids.set(j.id, j.line)
      if (!/DECISIONS\s+\d+/.test(j.decided) && ![...j.decided.matchAll(new RegExp(DATE, 'g'))].some((d) => realDate(d[0]))) add(f, j.line, `${j.id} names no decision: a DECISIONS number, or the owner's words with their date`)
      if (!JOB_STATES.includes(j.state)) add(f, j.line, `${j.id}: "${j.state}" is not a job state (${JOB_STATES.join(', ')})`)
      const ls = links(j.goal, f, root)
      const goalFile = (l) => !l.external && isGoal(((t) => posix.normalize(t.startsWith('/') ? t.slice(1) : posix.join(posix.dirname(f), t)))(decodeSafe(l.target.split('#')[0])))
      if (!ls.some(goalFile)) add(f, j.line, `${j.id} links to no goal file (${settings.goals})`)
      for (const l of ls) if (!l.ok) add(f, j.line, `${j.id}: its link ${l.target} ${l.why}`)
      if (j.state in counts) counts[j.state]++
    }
  }

  // goal files
  const { base, depth } = globBase(settings.goals)
  const listedGoals = markdownUnder(root, base, skip, { depth, deadline })
  const goalFiles = listedGoals.files.filter(isGoal)
  if (listedGoals.late) add(settings.goals, 1, 'the check ran out of time listing the goal files; run it by hand')
  else if (!goalFiles.length && settings.goalsSet) add(settings.goals, 1, `no goal file matches ${settings.goals}: check the "goals" setting`)
  for (const file of goalFiles) {
    if (Date.now() > deadline) { add(settings.goals, 1, 'the check ran out of time reading the goal files; run it by hand'); break }
    let text
    try { text = readSmall(join(root, file), file) } catch { continue }
    const g = goalStatus(text)
    if (!g.status) add(file, 1, `a goal file that says no status: add \`**Status:** …\` near the top (${GOAL_STATUSES.join(', ')})`)
    else if (!GOAL_STATUSES.includes(g.status)) add(file, g.line, `"${g.status}" is not a goal status (${GOAL_STATUSES.join(', ')})`)
  }
  return { problems, counts }
}

const TEMPLATES = join(dirname(fileURLToPath(import.meta.url)), '..', 'templates', 'docs')

/** Makes a project's docs skeleton from the templates, and a router CLAUDE.md at the root if it has none; never overwrites. Returns the project-relative paths it made. */
export function initDocs(root, settings = loadDocsSettings(root)) {
  const today = localDate()
  const place = { 'OPEN-QUESTIONS.md': settings.register, 'CLOSED-QUESTIONS.md': settings.closed, 'READY.md': settings.ready, 'CLAUDE-TEMPLATE.md': 'CLAUDE.md' }
  const made = []
  for (const name of readdirSync(TEMPLATES).sort()) {
    const to = place[name] ?? posix.join(settings.root, name)
    if (existsSync(join(root, to))) continue
    mkdirSync(dirname(join(root, to)), { recursive: true })
    writeFileSync(join(root, to), readFileSync(join(TEMPLATES, name), 'utf8').replaceAll('{{today}}', today), { flag: 'wx' })
    made.push(to)
  }
  return made
}
