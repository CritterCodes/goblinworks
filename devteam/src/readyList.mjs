// The runner's jobs from a project's ready list (S1e): the rows of docs/READY.md (or where the project's
// .goblinworks/docs.json puts it) in state "ready", in the table's order, as the last commit on main has them — read as
// the questions board reads the register (board.mjs: origin's main, never the working folder or a branch).
//
// Each row is keyed by its id and a hash of its words (job, goal, decided; not its state): the hub files a key once ever,
// and one request per row at a time (store.mjs `file`), so two runners on two machines never take the same row, and a row
// edited later is a new job. A row that names an open or parked question (Q<n>) waits on it: a session never answers an
// open question (docs/README.md), so the runner files it stopped for the owner, saying which (runner.mjs).
import { execFile } from 'node:child_process'
import { createHash } from 'node:crypto'
import { parseReady, GIT_ENV } from '../../harness/src/docs.mjs'
import { readBoard } from './board.mjs'

const ROW_ID = /^[A-Za-z0-9][\w.-]{0,31}$/
const Q = /\bQ[1-9]\d{0,8}\b/g

/** A row's key: `ready:<id>:<12 hex>` from its words. */
export const readyKey = (row) => `ready:${row.id}:${createHash('sha256').update(`${row.job}\n${row.goal}\n${row.decided}`).digest('hex').slice(0, 12)}`

/**
 * The rows to build from the ready list's text: state ready (any case, any words after it), in order —
 * [{ id, job, goal, decided, key, openKey, needs: the open or parked questions it names }] — and the problems (a table
 * the docs kit would refuse, a row id the hub cannot key). `questions`: the register's, [{ id, state: open | parked }].
 */
export function readyRows(text, questions = []) {
  const { jobs, problems } = parseReady(String(text ?? ''))
  const open = new Set(questions.filter((q) => q.state === 'open' || q.state === 'parked').map((q) => q.id))
  const rows = []
  for (const j of jobs) {
    if (j.state !== 'ready') continue
    if (!ROW_ID.test(j.id)) { problems.push({ line: j.line, message: `row "${j.id.slice(0, 40)}" has an id the runner cannot key (letters, digits, . _ -)` }); continue }
    const needs = [...new Set(`${j.job}\n${j.goal}\n${j.decided}`.match(Q) ?? [])].filter((q) => open.has(q))
    rows.push({ id: j.id, job: j.job, goal: j.goal, decided: j.decided, line: j.line, key: readyKey(j), openKey: `ready:${j.id}`, needs })
  }
  return { rows, problems }
}

/** The words a row is filed with. */
export function readyWords(row, file, commit) {
  return `Ready-list job ${row.id} (${file} on main at ${String(commit).slice(0, 12)}): ${row.job}\n\nGoal: ${row.goal || '—'}\nDecided: ${row.decided || '—'}`
}

const show = (dir, spec) => new Promise((resolve, reject) => {
  execFile('git', ['--no-optional-locks', '--no-replace-objects', 'cat-file', 'blob', spec], { cwd: dir, encoding: 'utf8', timeout: 10_000, maxBuffer: 4 << 20, env: { ...GIT_ENV(), GIT_OPTIONAL_LOCKS: '0', GIT_TERMINAL_PROMPT: '0' } },
    (e, out) => (e ? (e.code === 128 && !e.killed ? resolve(null) : reject(new Error(`git could not read ${spec}: ${String(e.message).split('\n')[0]}`))) : resolve(out)))
})

/**
 * The ready list of the project checked out at `dir`, from main: { file, commit, rows, problems }, or { problem } when
 * there is none to read (no main, no register, no ready list) — said, never read as an empty list.
 */
export async function readReady(dir) {
  let board
  try { board = await readBoard(dir) } catch (e) { return { problem: e.message } }
  const file = board.settings.ready
  const text = await show(dir, `${board.commit}:${file}`)
  if (text === null) return { problem: `There is no ready list on main (${file}).` }
  const { rows, problems } = readyRows(text, board.questions)
  return { file, commit: board.commit, rows, problems }
}
