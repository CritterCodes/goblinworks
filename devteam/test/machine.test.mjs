// A2, unknown is not none: every read the runner makes on its machine — git, GitHub, /proc, a log, a saved body — says
// "unknown" (it throws, with what the command said) when it fails, and only a read that worked may say "nothing there".
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { mkdirSync, mkdtempSync, rmSync, symlinkSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { sessionDeps, liveSessions, tail, logAt, bytesOf, latestLog } from '../src/machine.mjs'

const TOP = mkdtempSync(join(tmpdir(), 'gw-machine-'))
after(() => rmSync(TOP, { recursive: true, force: true }))
const job = { id: 'req_000000000001', n: 1, branch: 'work/2026-12-12-request-1', base: 'main', words: 'x' }
/** A stand-in for commands: `answers[cmd + ' ' + first arg]` → { code, out, err }. */
const runOf = (answers) => (cwd, cmd, args) => answers[`${cmd} ${args[0]}`] ?? answers[cmd] ?? { code: 0, out: '', err: '' }
const deps = (answers, o = {}) => sessionDeps({ repo: TOP, project: 'demo', job, log: o.log ?? null, stateDir: o.stateDir ?? TOP, run: runOf(answers) })
const FAIL = { code: 128, out: '', err: 'fatal: unable to access origin: Could not resolve host' }
const GH_FAIL = { code: 1, out: '', err: 'HTTP 502: Bad Gateway (https://api.github.com/graphql)' }

test('A2: a failed git ls-remote is unknown — never "not pushed" (a pushed request was rebuilt)', async () => {
  await assert.rejects(deps({ 'git ls-remote': FAIL }).pushedSha(), /ls-remote.*Could not resolve host/s)
  assert.equal(await deps({ 'git ls-remote': { code: 0, out: '', err: '' } }).pushedSha(), null) // read, and not there
  assert.equal(await deps({ 'git ls-remote': { code: 0, out: 'abc123\trefs/heads/x', err: '' } }).pushedSha(), 'abc123')
})

test('A2: a failed gh call is unknown, said with what gh said; an empty list is none', async () => {
  const d = deps({ 'gh pr': GH_FAIL })
  await assert.rejects(d.pullCount(), /gh pr list.*502/s)
  await assert.rejects(d.newestPull(), /gh pr list.*502/s)
  await assert.rejects(deps({ 'gh pr': { code: 0, out: 'not json', err: '' } }).pullCount(), /gh pr list/)
  const ok = deps({ 'gh pr': { code: 0, out: '[]', err: '' } })
  assert.equal(await ok.pullCount(), 0); assert.equal(await ok.newestPull(), null)
  await assert.rejects(d.openPull({ branch: job.branch, base: 'main', title: 't', body: 'SECRET-BODY' }), (e) => /gh pr create.*502/s.test(e.message) && !/SECRET-BODY/.test(e.message))
})

test('A2: a saved body or a log that cannot be read is unknown; one that is not there is none', async () => {
  const stateDir = join(TOP, 'state1')
  assert.equal(await deps({}, { stateDir }).savedBody(), null)
  mkdirSync(join(stateDir, 'bodies', 'demo', 'pr-body-request-1.md'), { recursive: true }) // a folder where the body should be
  await assert.rejects(deps({}, { stateDir }).savedBody(), /body/)
  assert.equal(tail(null), '')
  const dir = join(TOP, 'a-folder'); mkdirSync(dir)
  assert.throws(() => tail(dir), /log/)
  await assert.rejects(deps({}, { log: dir }).tail(), /log/)
  assert.equal(logAt(join(TOP, 'nothing.log')), null) // unknown: never "silent since 1970"
})

test('A2: /proc that cannot be listed is unknown — never "no session runs here"', () => {
  assert.throws(() => liveSessions(join(TOP, 'wt'), { proc: join(TOP, 'no-proc'), bootMs: 0 }), /no-proc/)
  const proc = join(TOP, 'proc'), root = join(TOP, 'wt')
  mkdirSync(join(root, 'demo', 'request-5'), { recursive: true }); mkdirSync(join(proc, '4242'), { recursive: true })
  symlinkSync(join(root, 'demo', 'request-5'), join(proc, '4242', 'cwd'))
  writeFileSync(join(proc, '4242', 'stat'), `4242 (claude) S 1 4242 4242 0 -1 0 0 0 0 0 0 0 0 0 20 0 1 0 100 0 0`)
  assert.deepEqual(liveSessions(root, { proc, bootMs: 0, now: 0 }).map((s) => [s.project, s.n, s.pid]), [['demo', 5, 4242]])
})

test('review: a request\'s logs folder that cannot be listed is unknown; one not there is none', async () => {
  const stateDir = join(TOP, 'state-logs')
  assert.equal(latestLog(stateDir, 'demo', 1), null)
  mkdirSync(join(stateDir, 'logs'), { recursive: true }); writeFileSync(join(stateDir, 'logs', 'demo'), 'a file, not a folder')
  assert.throws(() => latestLog(stateDir, 'demo', 1), /logs\/demo.*cannot be listed/)
  await assert.rejects(deps({}, { stateDir }).tail(), /cannot be listed/)
})

test('A2: a folder du cannot measure has no size (null), never 0', () => {
  assert.equal(bytesOf(TOP, runOf({ du: { code: 1, out: '', err: 'du: cannot read' } })), null)
  assert.equal(bytesOf(TOP, runOf({ du: { code: 0, out: '4096\t.', err: '' } })), 4096)
})
