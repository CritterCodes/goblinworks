// Job 2i (and 2h's adoption; S1e): the runner's passes, with a stand-in hub, disk and processes.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { mkdtempSync, rmSync, readFileSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createRunner } from '../src/runner.mjs'

const TOP = mkdtempSync(join(tmpdir(), 'gw-runner-'))
after(() => rmSync(TOP, { recursive: true, force: true }))
const G = 1024 ** 3
const NOW = '2026-12-10T18:00:00Z'
let k = 0
const req = (n, o = {}) => ({ id: `req_${String(n).padStart(12, '0')}`, n, state: 'filed', words: `Build thing ${n}`, byName: 'Sam', updates: [], updatedAt: NOW, ...o })
const tick = () => new Promise((r) => setTimeout(r, 20))
const SETTINGS = { settings: { permissionMode: 'acceptEdits', model: null, base: 'main', identity: null, readyList: false } }

function world(o = {}) {
  const calls = [], children = []
  const queues = { demo: o.queue ?? [req(1), req(2)] }
  let nextN = 50
  const hub = {
    tidy: async (p, x) => { calls.push(['tidy', p, x.usagePaused]); if (x.merged) calls.push(['tidyMerged', p, x.merged]); return { status: 200, done: o.tidyDone?.() ?? [] } },
    queue: async (p) => queues[p] ?? [],
    list: async (p) => { if (o.listFails?.()) throw new Error('the hub did not answer'); return o.list ?? [] },
    claim: async (p, n) => { calls.push(['claim', p, n]); if (o.claimGate) await o.claimGate; const s = (o.claims ?? {})[n] ?? 200; return s === 200 ? { status: 200, request: { ...(o.filedReq?.[n] ?? req(n)), state: 'working', ...(o.claimAt ? { claim: { machine: 'bench', k: 1, at: o.claimAt } } : {}) }, sessionToken: `gws_tok_${n}` } : { status: s } },
    report: async (p, id, body) => { calls.push(['report', p, id, body]); if (o.reportFails?.()) throw new Error('hub down'); return { status: o.reportStatus?.() ?? 200 } },
    // the hub reads the row from main itself (api.mjs fileRow): the stand-in answers per row id
    fileRow: async (p, id) => {
      calls.push(['fileRow', p, id])
      const a = (o.rowAnswers ?? {})[id]
      if (a && a.status !== 201) return a
      const n = nextN++; o.filedReq = { ...(o.filedReq ?? {}), [n]: req(n, { words: `Ready-list job ${id} (docs/READY.md on main at abcdef012345): x`, openKey: `ready:${id}`, key: `ready:${id}:0123456789ab`, state: a?.state ?? 'filed' }) }
      return { status: 201, request: o.filedReq[n] }
    },
    // S1e review 2: the hub checks a ready row on its own fetched main before the session starts
    rowCheck: async (p, n) => { calls.push(['rowCheck', p, n]); const a = (o.rowChecks ?? {})[n]; if (a instanceof Error) throw a; return a ?? { status: 200, go: true, file: o.ready?.file ?? 'docs/READY.md' } },
    // A4: each session noted on its request (model, tokens, exit code)
    // as bin/runner.mjs's call does: a refusal (401, 403) throws, carrying its status; other answers come back
    noteSession: async (p, id, body) => {
      calls.push(['note', p, id, body])
      if (body.endedAt && o.noteGate) await o.noteGate
      if (o.noteFails?.()) throw new Error('hub down')
      const st = o.noteStatus?.() ?? 200
      if (st === 401 || st === 403) throw Object.assign(new Error(`the hub refused this runner (${st}: not yours)`), { status: st })
      return { status: st }
    },
    // the owner told through the hub (a GitHub sign-in that does not work, a state file not read)
    notice: async (p, body) => { calls.push(['notice', p, body]); return { status: 200 } },
    // A7: requests that finished with no pull request, closed (api.mjs close-finished)
    // review 2 of #18: a Ship hold after a fix push (the hub's POST …/ship/<n>/hold)
    hold: async (p, n, reason) => { calls.push(['hold', p, n, reason]); return { status: o.holdStatus ?? 200 } },
    closeFinished: async (p, body) => { calls.push(['closeFinished', p, body]); const st = o.closeStatus?.() ?? 200; return st === 200 ? { status: 200, closed: o.closed ?? [] } : { status: st, error: 'no' } },
  }
  const procOf = (pid) => (o.procs ?? {})[pid] ?? (pid >= 1000 && pid < 1100 && !(o.dead ?? []).includes(pid) ? `t${pid}` : null)
  const sys = {
    freeBytes: () => o.free ?? 100 * G,
    folders: () => { calls.push(['folders']); return o.folders ?? [] },
    removeFolder: (p, f) => calls.push(['remove', f.name]),
    trees: () => o.trees ?? [],
    // A7 review: the processes working in each worktree, read from /proc (machine.mjs liveSessions) — records aside
    busy: () => { if (o.busyFails) throw new Error('/proc cannot be listed'); return o.busy ?? [] },
    runnerSettings: () => o.settings ?? SETTINGS,
    identity: () => o.identity ?? { name: 'Pat Example', email: 'pat@example.com' },
    worktreeFor: (x) => { if (o.wtBusy) throw Object.assign(new Error('a process still works in it (pid 77)'), { busy: true }); if (o.wtFails) throw new Error('git said no'); if (x.onto && o.ontoGone) throw Object.assign(new Error(`origin has no branch ${x.onto}`), { gone: true }); calls.push(['worktree', x.n, x.branch, ...(x.onto ? [x.onto] : [])]); return { dir: join(TOP, `wt${x.n}`), ...(x.onto ? { head: 'aaa111' } : {}) } },
    // DECISIONS 85: the pull request a fix request names, read from GitHub (machine.mjs pullHead)
    pullHead: (p, n) => { calls.push(['pullHead', p, n]); if (o.pullHeadFails) throw new Error('gh pr view: HTTP 502'); return o.pullHead ? o.pullHead(n) : null },
    startSession: (x) => { if (o.startFails) throw new Error('no log folder'); const c = new EventEmitter(); c.pid = 1000 + children.length; c.args = x; children.push(c); return c },
    procStart: (pid) => { if (o.procFails?.()) throw new Error('/proc/1011/stat cannot be read: EMFILE'); return procOf(pid) },
    logAt: () => (o.logAt === undefined ? 0 : o.logAt),
    stop: (pid, start) => calls.push(['stop', pid, start]),
    readyList: async () => o.ready ?? { problem: 'none' },
    // A4: what the session's streamed log says (stream.mjs readStream), and its end marker
    readStream: (log) => { calls.push(['readStream', log]); return typeof o.stream === 'function' ? o.stream(log) : o.stream ?? { model: null, models: [], output: false, tokens: null, result: null, words: '' } },
    endMarker: (m) => { calls.push(['marker', m?.file]); return o.marker ? o.marker(m) : null },
    // A6: the env files the project lists, its setup command, the GitHub sign-in that works
    copyEnvFiles: (x) => { calls.push(['envFiles', x.files, x.dir]); if (o.envFails) throw new Error(o.envFails) },
    runSetup: async (x) => { calls.push(['setup', x.command, x.minutes, x.env, x.cwd]); return o.setupResult ?? { ok: true, code: 0 } },
    // request 41: a pull request's state (machine.mjs pullState), and the pull requests naming a request (pullsOfRequest)
    pullState: async (p, n) => { calls.push(['pullState', p, n]); if (o.pullStateFails) throw new Error('gh pr view: HTTP 502'); return (o.pullStates ?? {})[n] ?? 'OPEN' },
    pullsOfRequest: async (p, id) => { calls.push(['pullsOfRequest', p, id]); return (o.requestPulls ?? {})[id] ?? [] },
    pullsNaming: async (p, only) => { calls.push(['pulls', p, only?.id ?? null]); const f = o.pullsFail?.(); if (f) throw Object.assign(new Error(typeof f === 'string' ? f : 'gh pr list: HTTP 502'), f === 'many' ? { tooMany: true } : {}); return o.pulls ?? { ids: ['req_000000000009'], ns: [9] } },
    // DECISIONS 88: Claude Swap's listing, one per read (an Error: the read fails); absent: no Claude Swap here
    ...(o.usage ? { usageListing: async () => { calls.push(['usage']); const x = o.usage.shift(); if (x instanceof Error) throw x; return x } } : {}),
    githubToken: () => { calls.push(['github']); return o.gh ?? { token: 'ghp_good', from: 'GH_TOKEN', login: 'bot' } },
    sessionDeps: (p, job, log) => (calls.push(['deps', job.n, log]), { tail:async () => o.tail ?? 'Done.', pushedSha: async () => null, pullCount: async () => 0, newestPull: async () => null, savedBody: async () => null, openPull: async (x) => { calls.push(['openPull', x.base]); return { number: 9 } }, ...(o.deps?.(job) ?? {}) }),
  }
  const stateDir = o.stateDir ?? mkdtempSync(join(TOP, `s${k++}-`))
  if (o.mem) writeFileSync(join(stateDir, 'runner-state.json'), JSON.stringify(o.mem))
  const clock = { t: Date.parse(o.now ?? NOW) }
  const logs = []
  const beats = []
  const runner = createRunner({ machine: 'bench', beat: (what) => beats.push(what), projects: [{ name: 'demo', dir: join(TOP, 'demo') }], stateDir, hubUrl: 'http://hub:8790/', reportCommand: 'node /opt/gw/devteam/bin/report.mjs', hub, sys, env: { PATH: '/bin', GOBLIN_RUNNER_TOKEN: 'secret', GIT_AUTHOR_EMAIL: 'runner@host', ...(o.env ?? {}) }, now: () => new Date(clock.t), maxSessions: o.max, watchEveryMs: o.watchEveryMs, runnerRoot: o.runnerRoot ?? '/opt/gw', holdNew: o.holdNew, log: (m) => logs.push(m) })
  return { runner, calls, children, stateDir, clock, o, logs, beats, reports: () => calls.filter((x) => x[0] === 'report') }
}

test('a pass claims the oldest filed request and starts its session, with only its own token and words', async () => {
  const w = world()
  assert.deepEqual(await w.runner.pass(), { did: 'started', project: 'demo', n: 1 })
  const c = w.children[0].args
  assert.equal(c.env.GOBLIN_HUB_TOKEN, 'gws_tok_1'); assert.equal(c.env.GOBLIN_HUB_URL, 'http://hub:8790/projects/demo')
  assert.equal(c.env.GOBLIN_RUNNER_TOKEN, undefined) // the runner's own token never reaches a session
  assert.match(c.prompt, /> Build thing 1/); assert.equal(c.settings.permissionMode, 'acceptEdits')
  assert.deepEqual(w.calls.find((x) => x[0] === 'worktree'), ['worktree', 1, 'work/2026-12-10-request-1'])
  assert.deepEqual(await w.runner.pass(), { did: 'busy' }) // one at a time
  w.children[0].emit('close', 0)
  await tick()
  assert.ok(w.reports().some((x) => x[3].stop?.why === 'ended')) // ended without a word: handed back
  assert.equal(w.runner.live.size, 0)
})

test('DECISIONS 52: the session commits as the project\'s identity, never the runner\'s; none at all stops it for its user', async () => {
  const w = world()
  await w.runner.pass()
  const c = w.children[0].args
  assert.equal(c.env.GIT_AUTHOR_EMAIL, 'pat@example.com'); assert.equal(c.env.GIT_COMMITTER_NAME, 'Pat Example')
  assert.match(c.prompt, /Commits here are made as Pat Example <pat@example\.com>/)
  const none = world({ identity: { problem: 'There is no git identity for its commits' } })
  assert.deepEqual(await none.runner.pass(), { did: 'idle' })
  const r = none.reports()[0][3]
  assert.equal(r.stop.for, 'owner'); assert.match(r.words, /no git identity/); assert.equal(none.children.length, 0)
})

test('a claim another runner won is passed over; a project with no settings is stopped for its user', async () => {
  const w = world({ claims: { 1: 409 } })
  assert.equal((await w.runner.pass()).n, 2)
  const s = world({ settings: { problem: 'runner.json is missing' } })
  assert.deepEqual(await s.runner.pass(), { did: 'idle' })
  const r = s.reports()[0]
  assert.equal(r[3].stop.for, 'owner'); assert.match(r[3].words, /runner.json is missing/)
  const g = world({ wtFails: true })
  await g.runner.pass()
  assert.match(g.reports()[0][3].words, /could not make its worktree: git said no/)
})

test('usage out: the pause is kept across a restart, and nothing starts until it ends', async () => {
  const w = world({ tail: "You've hit your 5-hour limit · resets 3pm (America/Chicago)" })
  await w.runner.pass()
  w.children[0].emit('close', 1)
  await tick()
  assert.equal(JSON.parse(readFileSync(join(w.stateDir, 'runner-state.json'), 'utf8')).pausedUntil, Date.parse('2026-12-10T21:01:00Z'))
  const again = world({ stateDir: w.stateDir, now: '2026-12-10T19:00:00Z' })
  assert.equal((await again.runner.pass()).did, 'usage')
  assert.deepEqual(again.calls.find((x) => x[0] === 'tidy'), ['tidy', 'demo', true]) // stops for usage are not refiled while it lasts
})

test('disk short: finished worktrees cleared; still short, nothing starts; with room, the worktrees are not looked at', async () => {
  const folders = [{ name: 'request-9', project: 'demo', running: false, settled: true, bytes: 3 * G, at: 1 }]
  const w = world({ free: 18 * G, folders })
  assert.equal((await w.runner.pass()).did, 'started'); assert.ok(w.calls.some((x) => x[0] === 'remove' && x[1] === 'request-9'))
  assert.equal(w.calls.filter((x) => x[0] === 'folders').length, 1) // looked at once, not again to remove
  const s = world({ free: 5 * G, folders })
  assert.equal((await s.runner.pass()).did, 'disk'); assert.equal(s.children.length, 0)
  const roomy = world({ free: 100 * G, folders }) // review 1: du and git on every worktree, every pass
  await roomy.runner.pass()
  assert.equal(roomy.calls.filter((x) => x[0] === 'folders').length, 0)
})

const rec = (n, pid, at, o = {}) => ({ project: 'demo', n, pid, start: `t${pid}`, at: Date.parse(at), log: null, job: { id: req(n).id, n, branch: `work/2026-12-10-request-${n}`, base: 'main', words: `Build thing ${n}` }, ...o })

test('at a restart: the sessions it recorded — a young one adopted, an old one stopped and handed back, a gone one handed back', async () => {
  const list = [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T17:00:00Z' } }), req(2, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T01:00:00Z' } }), req(3, { state: 'working', claim: { machine: 'bench', k: 1 } }), req(4, { state: 'working', claim: { machine: 'laptop', k: 1 } })]
  const mem = { sessions: { [req(1).id]: rec(1, 1011, '2026-12-10T17:00:00Z'), [req(2).id]: rec(2, 1012, '2026-12-10T01:00:00Z'), [req(3).id]: rec(3, 1013, '2026-12-10T17:00:00Z') } }
  const w = world({ list, mem, dead: [1013], trees: [1, 2, 3].map((n) => ({ project: 'demo', n })) })
  assert.deepEqual(await w.runner.adopt(), { adopted: [1], stopped: [2], ended: [3] })
  assert.ok(w.calls.some((x) => x[0] === 'stop' && x[1] === 1012))
  assert.deepEqual(w.reports().map((x) => x[2]), [req(2).id, req(3).id]) // 4 is the laptop's
  assert.match(w.reports()[0][3].words, /ran past eight hours/); assert.match(w.reports()[1][3].words, /gone when the runner restarted/)
  assert.equal((await w.runner.pass()).did, 'busy') // the adopted one counts
})

test('review 1: only the session it recorded is adopted — never a tool command, never a pid now another process\'s', async () => {
  const list = [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T17:00:00Z' } })]
  // the recorded pid now belongs to another process (its start differs): not adopted; the request is handed back
  const reused = world({ list, mem: { sessions: { [req(1).id]: rec(1, 1011, '2026-12-10T17:00:00Z') } }, procs: { 1011: 'tOTHER' }, trees: [{ project: 'demo', n: 1 }] })
  assert.deepEqual(await reused.runner.adopt(), { adopted: [], stopped: [], ended: [1] })
  // a tool command running in the worktree is not a session: only records count, so nothing is adopted and none stopped
  const tool = world({ list, procs: { 1050: 't1050' }, trees: [{ project: 'demo', n: 1 }] })
  assert.deepEqual(await tool.runner.adopt(), { adopted: [], stopped: [], ended: [1] })
  assert.equal(tool.calls.filter((x) => x[0] === 'stop').length, 0)
  // what it starts is recorded, with the process's start, for the next runner
  const w = world()
  await w.runner.pass()
  const kept = JSON.parse(readFileSync(join(w.stateDir, 'runner-state.json'), 'utf8')).sessions[req(1).id]
  assert.equal(kept.pid, 1000); assert.equal(kept.start, 't1000')
})

test('review 1: a failure after the claim hands the request back; an end the hub was not told is told on a later pass', async () => {
  const s = world({ startFails: true })
  assert.equal((await s.runner.pass()).did, 'idle')
  const r = s.reports()[0][3]
  assert.deepEqual(r.stop, { for: 'runner', why: 'ended' }); assert.match(r.words, /could not start its build session \(no log folder\)/)
  let down = true
  const w = world({ reportFails: () => down })
  await w.runner.pass()
  w.children[0].emit('close', 0)
  await tick()
  assert.ok(w.runner.mem.finishing[req(1).id]) // kept, not lost
  assert.ok(JSON.parse(readFileSync(join(w.stateDir, 'runner-state.json'), 'utf8')).finishing[req(1).id])
  down = false
  await w.runner.pass()
  assert.equal(Object.keys(w.runner.mem.finishing).length, 0)
  assert.match(w.reports().at(-1)[3].words, /without saying it was done or stuck/)
})

test('review 1: a working request of this machine with no session, silent two hours, is taken up while the runner runs', async () => {
  const list = [req(7, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T14:00:00Z' }, updatedAt: '2026-12-10T15:00:00Z' }), req(8, { state: 'working', claim: { machine: 'bench', k: 1 }, updatedAt: '2026-12-10T17:30:00Z' }), req(9, { state: 'working', claim: { machine: 'laptop', k: 1 }, updatedAt: '2026-12-10T10:00:00Z' })]
  const w = world({ list, queue: [] })
  await w.runner.pass()
  assert.deepEqual(w.reports().map((x) => x[2]), [req(7).id])
  assert.match(w.reports()[0][3].words, /gone and nothing was heard from it for two hours/)
  // one whose recorded session still runs is watched again, not handed back
  const alive = world({ list, queue: [], mem: { sessions: { [req(7).id]: rec(7, 1017, '2026-12-10T14:00:00Z') } } })
  assert.equal((await alive.runner.pass()).did, 'busy'); assert.equal(alive.reports().length, 0)
})

test('review 1: a hung session is stopped — past eight hours, or silent two — and handed back saying so', async () => {
  const w = world()
  await w.runner.pass()
  w.clock.t += 9 * 3_600_000
  w.o.logAt = w.clock.t; w.o.list = [req(1, { state: 'working', updatedAt: new Date(w.clock.t).toISOString() })]
  assert.equal((await w.runner.pass()).did, 'busy')
  assert.ok(w.calls.some((x) => x[0] === 'stop' && x[1] === 1000))
  assert.equal(w.calls.filter((x) => x[0] === 'stop').length, 1)
  await w.runner.pass(); assert.equal(w.calls.filter((x) => x[0] === 'stop').length, 1) // once
  w.children[0].emit('close', null)
  await tick()
  assert.match(w.reports().at(-1)[3].words, /The runner stopped its build session: it ran past eight hours/)
  const quiet = world()
  await quiet.runner.pass()
  quiet.clock.t += 2.5 * 3_600_000
  await quiet.runner.pass()
  assert.ok(quiet.calls.some((x) => x[0] === 'stop'))
})

const READY_ON = { settings: { ...SETTINGS.settings, readyList: true } }
const row = (id, needs = [], key = `ready:${id}:0123456789ab`) => ({ id, job: `**Job ${id}**`, goal: 'g', decided: 'DECISIONS 46', key, openKey: `ready:${id}`, needs })
const READY = { file: 'plan/JOBS.md', commit: 'abcdef0123456789', rows: [row('R6'), row('R3', ['Q5'])] }

test('S1e: with no filed request, the next ready row is named to the hub, claimed and built — its session told to mark the row', async () => {
  const w = world({ queue: [], settings: READY_ON, ready: READY })
  const r = await w.runner.pass()
  assert.deepEqual(r, { did: 'started', project: 'demo', n: 50, row: 'R6' })
  assert.deepEqual(w.calls.find((x) => x[0] === 'fileRow'), ['fileRow', 'demo', 'R6']) // only the row's id: its words are the hub's to read
  // the ready list's path is the project's (from main), never read from the request's words
  assert.match(w.children[0].args.prompt, /row R6 of the project's ready list \(plan\/JOBS\.md\)/)
  const off = world({ queue: [], ready: READY })
  assert.deepEqual(await off.runner.pass(), { did: 'idle' }); assert.equal(off.calls.filter((x) => x[0] === 'fileRow').length, 0)
  const both = world({ settings: READY_ON, ready: READY })
  assert.equal((await both.runner.pass()).n, 1); assert.equal(both.calls.filter((x) => x[0] === 'fileRow').length, 0)
})

test('S1e: a row the hub has (409) is not asked again; one it filed stopped on a question is left; a row the hub holds is not named again', async () => {
  const w = world({ queue: [], settings: READY_ON, ready: READY, rowAnswers: { R6: { status: 409 }, R3: { status: 201, state: 'blocked' } } })
  assert.deepEqual(await w.runner.pass(), { did: 'idle' })
  assert.equal(w.calls.filter((x) => x[0] === 'claim').length, 0); assert.equal(w.children.length, 0)
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'fileRow' && x[2] === 'R6').length, 1) // remembered
  const held = world({ queue: [], settings: READY_ON, ready: { ...READY, rows: [row('R6')] }, list: [req(5, { state: 'working', openKey: 'ready:R6', key: 'ready:R6:0123456789ab' })] })
  await held.runner.pass(); assert.equal(held.calls.filter((x) => x[0] === 'fileRow').length, 0)
})

test('S1e review 1: a row stopped on a question that main has closed, or edited while it waits, is named again — by any runner', async () => {
  const blocked = (o = {}) => req(5, { state: 'blocked', openKey: 'ready:R3', key: 'ready:R3:0123456789ab', stop: { for: 'owner', why: 'waiting' }, waitsOn: ['Q5'], claim: null, ...o })
  const closed = world({ queue: [], settings: READY_ON, ready: { ...READY, rows: [row('R3')] }, list: [blocked()], rowAnswers: { R3: { status: 200, did: 'refiled' } } })
  await closed.runner.pass(); assert.deepEqual(closed.calls.filter((x) => x[0] === 'fileRow').map((x) => x[2]), ['R3'])
  const still = world({ queue: [], settings: READY_ON, ready: READY, list: [blocked()] })
  await still.runner.pass(); assert.equal(still.calls.filter((x) => x[0] === 'fileRow' && x[2] === 'R3').length, 0) // Q5 still open
  const edited = world({ queue: [], settings: READY_ON, ready: { ...READY, rows: [row('R3', [], 'ready:R3:ffffffffffff')] }, list: [blocked()] })
  await edited.runner.pass(); assert.deepEqual(edited.calls.filter((x) => x[0] === 'fileRow').map((x) => x[2]), ['R3'])
  const asked = world({ queue: [], settings: READY_ON, ready: { ...READY, rows: [row('R3')] }, list: [blocked({ stop: { for: 'owner', why: 'asked' }, waitsOn: null })] })
  await asked.runner.pass(); assert.equal(asked.calls.filter((x) => x[0] === 'fileRow').length, 0) // a session's own question is the owner's
  // review 2: the same for/why from a session's report, without the hub's mark, is the owner's too
  const lookalike = world({ queue: [], settings: READY_ON, ready: { ...READY, rows: [row('R3')] }, list: [blocked({ waitsOn: null })] })
  await lookalike.runner.pass(); assert.equal(lookalike.calls.filter((x) => x[0] === 'fileRow').length, 0)
  // review 3: its questions changed on main (Q5 closed, Q6 opened) — named again so the hub's mark follows; the same: not
  const moved = world({ queue: [], settings: READY_ON, ready: { ...READY, rows: [row('R3', ['Q6'])] }, list: [blocked()], rowAnswers: { R3: { status: 200, did: 'rewaited' } } })
  await moved.runner.pass(); assert.deepEqual(moved.calls.filter((x) => x[0] === 'fileRow').map((x) => x[2]), ['R3'])
  const same = world({ queue: [], settings: READY_ON, ready: { ...READY, rows: [row('R3', ['Q5'])] }, list: [blocked()] })
  await same.runner.pass(); assert.equal(same.calls.filter((x) => x[0] === 'fileRow').length, 0)
})

test('S1e review 2: before a ready row is built the hub checks it on its own main — the runner\'s own copy never strands it', async () => {
  const filed = req(7, { openKey: 'ready:R3', key: 'ready:R3:0123456789ab', words: 'Ready-list job R3 (x on main at abc): y' })
  // the hub moved it (a question, an edit, gone): no worktree, and nothing for the runner to stop — the hub said it
  for (const did of ['waiting', 'replaced', 'gone']) {
    const w = world({ queue: [filed], filedReq: { 7: filed }, settings: READY_ON, ready: { file: 'docs/READY.md', commit: 'a', rows: [] }, rowChecks: { 7: { status: 200, go: false, did } } })
    await w.runner.pass()
    assert.deepEqual(w.calls.find((x) => x[0] === 'rowCheck'), ['rowCheck', 'demo', 7])
    assert.equal(w.calls.some((x) => x[0] === 'worktree' && x[1] === 7), false); assert.equal(w.reports().length, 0)
  }
  // main not readable, or the hub not reached: stopped for later (tidy tries it again) — never counted toward setting it aside
  for (const a of [{ status: 503, error: 'git could not fetch origin' }, new Error('hub down')]) {
    const w = world({ queue: [filed], filedReq: { 7: filed }, settings: READY_ON, ready: { file: 'docs/READY.md', commit: 'a', rows: [] }, rowChecks: { 7: a } })
    await w.runner.pass()
    assert.equal(w.calls.some((x) => x[0] === 'worktree' && x[1] === 7), false)
    assert.deepEqual(w.reports()[0][3].stop, { for: 'runner', why: 'later' })
  }
  // go: the ready list's path is the hub's
  const go = world({ queue: [filed], filedReq: { 7: filed }, settings: READY_ON, ready: { file: 'x.md', commit: 'a', rows: [] }, rowChecks: { 7: { status: 200, go: true, file: 'plan/JOBS.md' } } })
  await go.runner.pass(); assert.match(go.children[0].args.prompt, /row R3 of the project's ready list \(plan\/JOBS\.md\)/)
})

test('review 1 nits: a non-200 answer to a stop report is retried like a throw; a stop names the process\'s start', async () => {
  let status = 503
  const w = world({ reportStatus: () => status })
  await w.runner.pass()
  w.children[0].emit('close', 0)
  await tick()
  assert.ok(w.runner.mem.finishing[req(1).id]) // not told: kept
  status = 200
  await w.runner.pass()
  assert.equal(Object.keys(w.runner.mem.finishing).length, 0)
  const h = world()
  await h.runner.pass()
  h.clock.t += 9 * 3_600_000
  await h.runner.pass()
  assert.deepEqual(h.calls.find((x) => x[0] === 'stop'), ['stop', 1000, 't1000']) // the stop checks it is still that process
})

test('S1e review 6: the runner names a noted row again when the hub\'s question rules apply, and a started request\'s row edited in any open state', async () => {
  const started = (o = {}) => req(5, { openKey: 'ready:R3', key: 'ready:R3:0123456789ab', startedAt: '2026-12-10T10:00:00.000Z', claim: null, ...o })
  // noted for the edited words, stopped on Q5 by the hub; Q5 now closed on main
  const closed = world({ queue: [], settings: READY_ON, ready: { ...READY, rows: [row('R3', [], 'ready:R3:ffffffffffff')] }, list: [started({ state: 'blocked', waitsOn: ['Q5'], editedOnMain: 'ready:R3:ffffffffffff', stop: { for: 'owner', why: 'waiting' } })], rowAnswers: { R3: { status: 200, did: 'refiled' } } })
  await closed.runner.pass(); assert.deepEqual(closed.calls.filter((x) => x[0] === 'fileRow').map((x) => x[2]), ['R3'])
  // ready, its row edited, not yet noted
  const ready = world({ queue: [], settings: READY_ON, ready: { ...READY, rows: [row('R3', [], 'ready:R3:ffffffffffff')] }, list: [started({ state: 'ready' })], rowAnswers: { R3: { status: 200, did: 'noted' } } })
  await ready.runner.pass(); assert.deepEqual(ready.calls.filter((x) => x[0] === 'fileRow').map((x) => x[2]), ['R3'])
  // noted already, nothing new: not named
  const noted = world({ queue: [], settings: READY_ON, ready: { ...READY, rows: [row('R3', [], 'ready:R3:ffffffffffff')] }, list: [started({ state: 'ready', editedOnMain: 'ready:R3:ffffffffffff' })] })
  await noted.runner.pass(); assert.equal(noted.calls.filter((x) => x[0] === 'fileRow').length, 0)
})

test('S1e review 7: a row edited back to the words its request was built on is named, so the hub clears the mark', async () => {
  const held = req(5, { state: 'ready', openKey: 'ready:R3', key: 'ready:R3:0123456789ab', startedAt: '2026-12-10T10:00:00.000Z', editedOnMain: 'ready:R3:ffffffffffff' })
  const w = world({ queue: [], settings: READY_ON, ready: { ...READY, rows: [row('R3')] }, list: [held], rowAnswers: { R3: { status: 200, did: 'unedited' } } })
  await w.runner.pass(); assert.deepEqual(w.calls.filter((x) => x[0] === 'fileRow').map((x) => x[2]), ['R3'])
})

test('S1e final check (pH7): the row check found the edit — the session is told, from the request as the hub now has it', async () => {
  const filed = req(7, { openKey: 'ready:R3', key: 'ready:R3:0123456789ab', words: 'Ready-list job R3 (x on main at abc): y', startedAt: '2026-12-10T10:00:00.000Z' })
  const w = world({ queue: [filed], filedReq: { 7: filed }, settings: READY_ON, ready: { file: 'docs/READY.md', commit: 'a', rows: [] }, rowChecks: { 7: { status: 200, go: true, noted: true, file: 'docs/READY.md', request: { ...filed, state: 'working', editedOnMain: 'ready:R3:ffffffffffff' } } } })
  await w.runner.pass()
  assert.match(w.children[0].args.prompt, /Row R3 was edited on main since an earlier session/)
})

test('S1e final check 2 (pR): a row edited back is named again, at most every 5 minutes, until the hub clears the mark', async () => {
  const held = req(5, { state: 'ready', openKey: 'ready:R3', key: 'ready:R3:0123456789ab', startedAt: '2026-12-10T10:00:00.000Z', editedOnMain: 'ready:R3:ffffffffffff' })
  const o = { queue: [], settings: READY_ON, ready: { ...READY, commit: 'c1', rows: [row('R3')] }, list: [held], rowAnswers: { R3: { status: 409 } } }
  const w = world(o)
  const named = () => w.calls.filter((x) => x[0] === 'fileRow').length
  await w.runner.pass(); await w.runner.pass()
  assert.equal(named(), 1) // the hub's main not caught up: not asked every pass
  w.clock.t += 4 * 60_000; await w.runner.pass(); assert.equal(named(), 1)
  w.clock.t += 60_000; await w.runner.pass(); assert.equal(named(), 2) // the same copy of main, asked again after 5 minutes
  o.rowAnswers = { R3: { status: 200, did: 'unedited', request: { ...held, editedOnMain: null } } }
  w.clock.t += 5 * 60_000; await w.runner.pass(); assert.equal(named(), 3)
  w.clock.t += 10 * 60_000; await w.runner.pass(); assert.equal(named(), 3) // cleared: not asked again for that mark
})

test('S1e final check 2: the row check cleared the mark — the session is not told of an edit', async () => {
  const filed = req(7, { openKey: 'ready:R3', key: 'ready:R3:0123456789ab', words: 'Ready-list job R3 (x on main at abc): y', startedAt: '2026-12-10T10:00:00.000Z', editedOnMain: 'ready:R3:ffffffffffff' })
  const w = world({ queue: [filed], filedReq: { 7: filed }, settings: READY_ON, ready: { file: 'docs/READY.md', commit: 'a', rows: [] }, rowChecks: { 7: { status: 200, go: true, file: 'docs/READY.md', request: { ...filed, state: 'working', editedOnMain: null } } } })
  await w.runner.pass()
  assert.equal(w.children.length, 1)
  assert.doesNotMatch(w.children[0].args.prompt, /edited on main/)
})

// ── A2: unknown is not none ──

test('A2: a broken runner-state.json is unknown — nothing starts, it is said and kept as it is for a person', async () => {
  const stateDir = mkdtempSync(join(TOP, 'broken-'))
  writeFileSync(join(stateDir, 'runner-state.json'), '{broken')
  const w = world({ stateDir })
  assert.equal((await w.runner.pass()).did, 'unknown')
  assert.equal(w.children.length, 0); assert.equal(w.calls.filter((x) => x[0] === 'claim').length, 0)
  assert.match(w.logs.join('\n'), /runner-state\.json.*not whole JSON.*nothing new starts/s)
  assert.equal(readFileSync(join(stateDir, 'runner-state.json'), 'utf8'), '{broken') // never written over as if empty
  await w.runner.pass()
  assert.equal(w.logs.filter((l) => /runner-state\.json/.test(l)).length, 1) // said once, not every pass
})

test('A broken runner-state.json is told to the owner through the hub, once — a stopped runner nobody reads is heard', async () => {
  const stateDir = mkdtempSync(join(TOP, 'broken-told-'))
  writeFileSync(join(stateDir, 'runner-state.json'), '{broken')
  const w = world({ stateDir })
  await w.runner.adopt(); await w.runner.pass(); await w.runner.pass(); await tick()
  const told = w.calls.filter((x) => x[0] === 'notice')
  assert.equal(told.length, 1)
  assert.equal(told[0][1], 'demo')
  assert.match(told[0][2].speak, /runner on bench .*state file/i)
  assert.match(told[0][2].text, /runner-state\.json/)
  // fixed by a person: read again by the next pass, and the runner goes on — nothing more is told
  writeFileSync(join(stateDir, 'runner-state.json'), '{}'); await w.runner.pass(); await tick()
  assert.equal(w.calls.filter((x) => x[0] === 'notice').length, 1)
  assert.match(w.logs.join('\n'), /whole again: the runner goes on/)
})

test('A2: sessions that cannot be looked for (/proc unreadable) at a restart: nothing starts until they are', async () => {
  const list = [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T17:00:00Z' } })]
  let broken = true
  const w = world({ list, mem: { sessions: { [req(1).id]: rec(1, 1011, '2026-12-10T17:00:00Z') } }, procFails: () => broken, queue: [req(2)] })
  await assert.rejects(w.runner.adopt(), /EMFILE/)
  assert.ok(w.runner.mem.sessions[req(1).id]) // not forgotten as gone
  assert.equal(w.reports().length, 0) // nor handed back
  assert.equal((await w.runner.pass()).did, 'unknown')
  assert.equal(w.children.length, 0)
  broken = false
  assert.equal((await w.runner.pass()).did, 'busy') // adopted now: it counts
  assert.equal(w.runner.live.size, 1)
})

test('A2: the hub not read at a restart: the recorded sessions are still watched, and nothing starts until it is read', async () => {
  let down = true
  const w = world({ listFails: () => down, mem: { sessions: { [req(1).id]: rec(1, 1011, '2026-12-10T17:00:00Z') } } })
  await w.runner.adopt()
  assert.notEqual((await w.runner.pass()).did, 'started')
  assert.equal(w.children.length, 0)
  down = false
  w.o.list = [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T17:00:00Z' } })]
  assert.equal((await w.runner.pass()).did, 'busy')
})

test('A2: an adopted session whose process cannot be read is not taken for ended; one gone is', async () => {
  const list = [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T17:00:00Z' } })]
  let broken = false
  const w = world({ list, mem: { sessions: { [req(1).id]: rec(1, 1011, '2026-12-10T17:00:00Z') } }, procFails: () => broken, watchEveryMs: 5 })
  await w.runner.adopt()
  broken = true; await tick()
  assert.equal(w.reports().length, 0); assert.equal(w.runner.live.size, 1)
  broken = false; w.o.dead = [1011]; await tick()
  assert.equal(w.runner.live.size, 0)
  assert.equal(w.reports().length, 1)
})

test('A2: a base not known (settings unread) is never guessed as main for the pull request the runner opens', async () => {
  const id = req(7).id
  const list = [req(7, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T14:00:00Z' }, updatedAt: '2026-12-10T15:00:00Z' })]
  const w = world({ list, queue: [], settings: { problem: 'git could not read the project' }, deps: () => ({ pushedSha: async () => 'abc1234', pullCount: async () => 0, savedBody: async () => `Request: ${id}\n` }) })
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'openPull').length, 0)
  assert.ok(w.runner.mem.finishing[id]) // kept, tried again when the base is known
  w.o.settings = { settings: { ...SETTINGS.settings, base: 'staging' } }
  w.o.list = [] // the hub has it as ready after this pass's report: not an orphan again
  await w.runner.pass()
  assert.deepEqual(w.calls.filter((x) => x[0] === 'openPull'), [['openPull', 'staging']])
})

test('A2: a session whose log cannot be read is not called silent; past eight hours it still stops', async () => {
  const w = world({ logAt: null })
  await w.runner.pass()
  w.clock.t += 3 * 3_600_000
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'stop').length, 0)
  w.clock.t += 6 * 3_600_000
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'stop').length, 1)
})

// ── A3: one runner per machine, a gentle stop ──

test('A3: stopped once mid-claim, the runner drains — the claim it holds is started, never left; nothing more is claimed', async () => {
  let open; const gate = new Promise((r) => { open = r })
  const w = world({ claimGate: gate })
  const p = w.runner.pass()
  await tick()
  w.runner.drain()
  open()
  assert.deepEqual(await p, { did: 'started', project: 'demo', n: 1 })
  assert.ok(w.runner.mem.sessions[req(1).id]) // recorded: the next runner adopts it
  w.o.claimGate = null
  assert.equal((await w.runner.pass()).did, 'draining')
  assert.equal(w.calls.filter((x) => x[0] === 'claim').length, 1)
  assert.equal(w.calls.filter((x) => x[0] === 'stop').length, 0) // its session is left running
  // the session outlives the stop: a new runner on this machine adopts it
  const next = world({ stateDir: w.stateDir, list: [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: NOW } })] })
  assert.deepEqual(await next.runner.adopt(), { adopted: [1], stopped: [], ended: [] })
})

test('A3: the loop ends after the pass under way once drained, and tells the hub what it still owes', async () => {
  const w = world({ queue: [] })
  let passes = 0
  const done = w.runner.run({ everyMs: 5, onPass: () => { passes++; if (passes === 2) w.runner.drain() } })
  await done
  assert.equal(passes, 2)
  const after = passes; await tick(); assert.equal(passes, after) // no pass after the drain
})

test('A9: while its own code waits to be installed, a pass claims nothing and starts nothing; the loop is given each pass\'s result', async () => {
  let hold = 'the runner\'s own code changed on main (0123abcd): it updates once its sessions end'
  const w = world({ holdNew: () => hold })
  assert.deepEqual(await w.runner.pass(), { did: 'updating', words: hold })
  assert.equal(w.calls.filter((x) => x[0] === 'claim').length, 0)
  assert.ok(w.calls.some((x) => x[0] === 'tidy')) // the rest of the pass still runs
  hold = null
  assert.equal((await w.runner.pass()).did, 'started')
  const seen = []
  const r = world({ queue: [] })
  await r.runner.run({ everyMs: 5, onPass: async (x) => { seen.push(x?.did); await tick(); if (seen.length === 2) r.runner.drain() } })
  assert.deepEqual(seen, ['idle', 'idle'])
})

test('A3: stopped twice, the runner hands back — its sessions stopped, their requests told once, the runner\'s own words', async () => {
  const w = world()
  await w.runner.pass()
  w.runner.drain()
  const handed = await w.runner.handBack()
  assert.deepEqual(handed, [1])
  assert.deepEqual(w.calls.filter((x) => x[0] === 'stop'), [['stop', 1000, 't1000']])
  assert.equal(w.runner.live.size, 0)
  const r = w.reports()
  assert.equal(r.length, 1); assert.deepEqual(r[0][3].stop, { for: 'runner', why: 'ended' }); assert.match(r[0][3].words, /stopped twice/)
  w.children[0].emit('close', null) // the session's own end, after: not told again
  await tick()
  assert.equal(w.reports().length, 1)
})

test('A3: a stop that did not take is sent again after five minutes, said', async () => {
  const w = world()
  await w.runner.pass()
  w.clock.t += 9 * 3_600_000
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'stop').length, 1)
  w.clock.t += 2 * 60_000; await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'stop').length, 1) // not yet
  w.clock.t += 4 * 60_000; await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'stop').length, 2)
  assert.match(w.logs.join('\n'), /still running .* stopped again/)
  w.o.dead = [1000]; w.clock.t += 6 * 60_000; await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'stop').length, 2) // gone: not again
})

test('A3: three starts in fifteen minutes are said once — a runner starting over and over', async () => {
  const stateDir = mkdtempSync(join(TOP, 'starts-'))
  const at = (min) => { const w = world({ stateDir, now: new Date(Date.parse(NOW) + min * 60_000).toISOString() }); return w.runner.noteStart() }
  assert.equal(at(0), null); assert.equal(at(4), null)
  assert.match(at(8), /started 3 times in 15 minutes/)
  assert.equal(at(10), null) // said once
  assert.equal(at(60), null); assert.equal(at(61), null) // calm again
  assert.match(at(62), /started 3 times in 15 minutes/)
})

const STREAM = { model: 'claude-opus-5-5', models: ['claude-opus-5-5'], output: true, tokens: { input: 10, output: 20, cacheRead: 30, cacheWrite: 40 }, result: { ok: true, text: 'done', turns: 3, costUsd: 0.5 }, words: 'done' }

test('A4: each session is noted on its request — the model named at its start; at its end the model that ran, its tokens, its exit code', async () => {
  const w = world({ settings: { settings: { ...SETTINGS.settings, model: 'opus' } }, stream: STREAM })
  await w.runner.pass()
  const c = w.children[0].args
  assert.match(c.marker.file, /request-1-.*\.log\.end$/); assert.match(c.marker.nonce, /^[0-9a-f]{16}$/)
  assert.equal(c.marker.file, `${c.log}.end`)
  const rec = JSON.parse(readFileSync(join(w.stateDir, 'runner-state.json'), 'utf8')).sessions[req(1).id]
  assert.deepEqual(rec.marker, c.marker) // kept: a restarted runner reads the same marker
  const notes = () => w.calls.filter((x) => x[0] === 'note')
  assert.equal(notes().length, 1)
  assert.deepEqual(notes()[0].slice(1, 3), ['demo', req(1).id])
  const start = notes()[0][3]
  assert.equal(start.key, c.marker.nonce); assert.equal(start.model, 'opus'); assert.equal(start.startedAt, NOW.replace('Z', '.000Z'))
  assert.match(w.logs.join('\n'), /request 1 in demo: build session started .* on opus/)
  w.children[0].emit('close', 0)
  await tick()
  const end = notes()[1][3]
  assert.deepEqual(end, { key: c.marker.nonce, model: 'claude-opus-5-5', endedAt: NOW.replace('Z', '.000Z'), exitCode: 0, tokens: STREAM.tokens, costUsd: 0.5, turns: 3 })
  assert.ok(w.calls.some((x) => x[0] === 'readStream' && x[1] === c.log))
  assert.match(w.logs.join('\n'), /request 1 in demo: session ended \(exit code 0, claude-opus-5-5, 10 in \/ 20 out tokens, API-equivalent \$0\.50\)/)
})

/** A made-up `claude-swap list --json` with one active account. */
const swap = (five, week, { email = 'pat@example.com', alias = 'work' } = {}) => ({ accounts: [{ number: 1, email, alias, active: true, usage: { fiveHour: { pct: five, resetsAt: '2026-12-10T23:30:00Z' }, sevenDay: { pct: week, resetsAt: '2026-12-15T09:00:00Z' } } }] })
const HOUR = 3600_000

test('DECISIONS 88: usage is read at a job\'s start and end and noted on its end; dollars from GOBLIN_SUBSCRIPTIONS, the API price second', async () => {
  const w = world({ stream: STREAM, usage: [swap(10, 20), swap(22, 30)], env: { GOBLIN_SUBSCRIPTIONS: '3x40' } })
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'usage').length, 1) // read before the session started
  w.clock.t += HOUR
  w.children[0].emit('close', 0); await tick()
  const end = w.calls.filter((x) => x[0] === 'note')[1][3]
  assert.deepEqual(end.usage, { account: 'Account 1', fiveHourPts: 12, weekPts: 10, dollars: 0.92 })
  assert.equal(end.costUsd, 0.5)
  assert.match(w.logs.join('\n'), /session ended \(exit code 0, claude-opus-5-5, 10 in \/ 20 out tokens, 10 weekly points \(\$0\.92\), 12 5-hour points, API-equivalent \$0\.50\)/)
  assert.deepEqual(w.runner.mem.usage, { readings: [], spans: {} }) // nothing kept once no session runs
})

test('DECISIONS 88: no setting, only points; a failed read is said; no Claude Swap, no usage at all', async () => {
  const a = world({ stream: STREAM, usage: [swap(10, 20), swap(12, 23)] })
  await a.runner.pass(); a.clock.t += HOUR; a.children[0].emit('close', 0); await tick()
  assert.deepEqual(a.calls.filter((x) => x[0] === 'note')[1][3].usage, { account: 'Account 1', fiveHourPts: 2, weekPts: 3, dollars: null })
  const b = world({ stream: STREAM, usage: [new Error('cswap: not signed in'), swap(12, 23)] })
  await b.runner.pass(); b.clock.t += HOUR; b.children[0].emit('close', 0); await tick()
  assert.equal(b.calls.filter((x) => x[0] === 'note')[1][3].usage.note, 'unknown: usage was not read at the job\'s start')
  const c = world({ stream: STREAM })
  await c.runner.pass(); c.children[0].emit('close', 0); await tick()
  assert.equal('usage' in c.calls.filter((x) => x[0] === 'note')[1][3], false)
})

test('review 1 of #23: the account noted and kept is "Account <n>"; a failed read is logged in fixed words, never claude-swap\'s text', async () => {
  const w = world({ stream: STREAM, usage: [new Error('cswap: pat@example.com is not signed in {"email":"pat@example.com"'), swap(12, 23)] })
  await w.runner.pass()
  assert.ok(!JSON.stringify(w.runner.mem.usage).includes('@'))
  w.clock.t += HOUR; w.children[0].emit('close', 0); await tick()
  const logs = w.logs.filter((l) => /usage|session ended/.test(l)).join('\n') // (the session's git identity is the test's own)
  assert.ok(!logs.includes('@') && !logs.includes('pat'), logs)
  assert.match(logs, /the Claude account's usage was not read \(it could not be read\)/)
  const kept = readFileSync(join(w.stateDir, 'runner-state.json'), 'utf8')
  assert.ok(!kept.includes('@') && !kept.includes('work'))
  const x = world({ stream: STREAM, usage: [swap(10, 20), swap(10, 20)] })
  await x.runner.pass()
  assert.deepEqual(x.runner.mem.usage.readings.map((r) => [r.key, r.label]), [['Account 1', 'Account 1']])
})

test('review 1 of #23: readings kept by the version before (keyed by email) are dropped when the state is read', async () => {
  const at = Date.parse(NOW) - HOUR
  const win = { fiveHour: { pct: 1, resetsAt: null }, week: { pct: 2, resetsAt: null } }
  const mem = { usage: { readings: [{ at, key: 'pat@example.com|', label: 'pat', ...win }, { at: at + 1, key: 'Account 2', label: 'Account 2', ...win }, { at: at + 2, failed: true }], spans: {} } }
  const w = world({ mem })
  assert.deepEqual(w.runner.mem.usage.readings.map((r) => r.key ?? 'failed'), ['Account 2', 'failed'])
})

test('DECISIONS 88: a session that never started leaves no span to share a later job\'s usage', async () => {
  const w = world({ startFails: true, usage: [swap(0, 10)] })
  await w.runner.pass()
  assert.equal(w.children.length, 0)
  assert.deepEqual(w.runner.mem.usage.spans, {})
})

test('DECISIONS 88: two sessions at once share the rise over their overlap evenly', async () => {
  const queue = [req(1), req(2)]
  const w = world({ max: 2, queue, stream: STREAM, usage: [swap(0, 10), swap(4, 12), swap(10, 18), swap(12, 19)] })
  await w.runner.pass()                    // request 1 at 18:00
  queue.shift()                            // claimed: no longer filed
  w.clock.t += HOUR; await w.runner.pass() // request 2 at 19:00
  assert.deepEqual(w.children.map((c) => c.args.cwd), [join(TOP, 'wt1'), join(TOP, 'wt2')])
  w.clock.t += HOUR; w.children[0].emit('close', 0); await tick() // 1 ends at 20:00
  assert.equal(Object.keys(w.runner.mem.usage.spans).length, 2) // 1's span kept: 2 still runs beside it
  w.clock.t += HOUR; w.children[1].emit('close', 0); await tick() // 2 ends at 21:00
  const ends = Object.fromEntries(w.calls.filter((x) => x[0] === 'note' && x[3].endedAt).map((x) => [x[2], x[3].usage]))
  assert.deepEqual(ends[req(1).id], { account: 'Account 1', fiveHourPts: 7, weekPts: 5, dollars: null })
  assert.deepEqual(ends[req(2).id], { account: 'Account 1', fiveHourPts: 5, weekPts: 4, dollars: null })
})

test('A4: no model named by the project: Claude Code\'s own, named from its stream once it starts', async () => {
  const w = world({ stream: STREAM })
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'note')[0][3].model, null)
  assert.match(w.logs.join('\n'), /on Claude Code's default model/)
  w.children[0].emit('close', 0); await tick()
  assert.equal(w.calls.filter((x) => x[0] === 'note')[1][3].model, 'claude-opus-5-5')
})

test('A4: a note the hub did not take is tried again with the end when the end is not told either', async () => {
  let down = true
  const w = world({ stream: STREAM, noteFails: () => down, reportFails: () => down })
  await w.runner.pass() // the note at the start failing does not stop the session
  assert.equal(w.children.length, 1)
  w.children[0].emit('close', 0); await tick()
  assert.ok(w.runner.mem.finishing[req(1).id]) // the hub down: kept
  down = false
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'note' && x[3].endedAt).at(-1)[3].exitCode, 0)
  assert.deepEqual(w.runner.mem.finishing, {})
})

test('A4: a session that ended while the runner was down reports its real exit code, from its end marker', async () => {
  const list = [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T17:00:00Z' } })]
  const marker = { file: '/state/logs/demo/request-1-x.log.end', nonce: '0123456789abcdef' }
  const mem = { sessions: { [req(1).id]: rec(1, 1011, '2026-12-10T17:00:00Z', { log: '/state/logs/demo/request-1-x.log', marker }) } }
  const w = world({ list, mem, dead: [1011], trees: [{ project: 'demo', n: 1 }], marker: (m) => (m.nonce === marker.nonce ? { code: 0 } : null), stream: STREAM })
  assert.deepEqual(await w.runner.adopt(), { adopted: [], stopped: [], ended: [1] })
  const r = w.reports()[0][3]
  assert.match(r.words, /ended \(exit code 0\) while the runner was not running/)
  assert.ok(w.calls.some((x) => x[0] === 'deps' && x[2] === '/state/logs/demo/request-1-x.log')) // its own log read: a usage end is seen
  assert.equal(w.calls.filter((x) => x[0] === 'note').at(-1)[3].exitCode, 0)
  // no marker (killed with the runner's own stop, or the machine went down): said as not known
  const k = world({ list, mem, dead: [1011], trees: [{ project: 'demo', n: 1 }] })
  await k.runner.adopt()
  assert.match(k.reports()[0][3].words, /gone when the runner restarted/)
})

const MODELS = { settings: { ...SETTINGS.settings, model: 'opus', models: { ready: 'sonnet' }, fallbackModel: 'haiku', readyList: true } }

test('A5: a request\'s kind picks its model — named in the log and on the request, with where it came from', async () => {
  const w = world({ settings: MODELS })
  await w.runner.pass()
  assert.equal(w.children[0].args.settings.model, 'opus')
  const start = w.calls.find((x) => x[0] === 'note')[3]
  assert.equal(start.model, 'opus'); assert.equal(start.kind, 'build'); assert.equal(start.modelFrom, 'runner.json model')
  assert.match(w.logs.join('\n'), /request 1 in demo: build session started .* on opus \(runner\.json model\)/)
  // a ready-list row: its kind's model
  const r = world({ queue: [], settings: MODELS, ready: { file: 'docs/READY.md', commit: 'c', rows: [{ id: 'R1', key: 'ready:R1:0123456789ab', openKey: 'ready:R1', needs: [] }] } })
  assert.equal((await r.runner.pass()).did, 'started')
  assert.equal(r.children[0].args.settings.model, 'sonnet')
  const rs = r.calls.find((x) => x[0] === 'note')[3]
  assert.equal(rs.kind, 'ready'); assert.equal(rs.modelFrom, 'runner.json models.ready')
})

test('DECISIONS 99: a filed kind picks its kind\'s model; a model the request names wins, noted as from the request', async () => {
  const models = { settings: { ...MODELS.settings, models: { build: 'opus', check: 'sonnet', ready: 'sonnet', text: 'haiku' } } }
  const t = world({ settings: models, queue: [req(1, { kind: 'text' })], filedReq: { 1: req(1, { kind: 'text' }) } })
  await t.runner.pass()
  assert.equal(t.children[0].args.settings.model, 'haiku')
  const ts = t.calls.find((x) => x[0] === 'note')[3]
  assert.equal(ts.kind, 'text'); assert.equal(ts.model, 'haiku'); assert.equal(ts.modelFrom, 'runner.json models.text')
  const f = world({ settings: models, queue: [req(1, { kind: 'check', model: 'claude-fable-5-2' })], filedReq: { 1: req(1, { kind: 'check', model: 'claude-fable-5-2' }) } })
  await f.runner.pass()
  assert.equal(f.children[0].args.settings.model, 'claude-fable-5-2')
  const fs = f.calls.find((x) => x[0] === 'note')[3]
  assert.equal(fs.kind, 'check'); assert.equal(fs.model, 'claude-fable-5-2'); assert.equal(fs.modelFrom, 'the request')
})

test('A5: a session that failed before any output is started again once on the fallback model; one that had output is not', async () => {
  const outputs = []
  const w = world({ settings: MODELS, stream: () => ({ ...STREAM, output: outputs.shift() ?? false, words: 'API Error: 404 model not found' }) })
  await w.runner.pass()
  outputs.push(false)
  w.children[0].emit('close', 1); await tick()
  assert.equal(w.children.length, 2) // the same request, again, on the fallback
  assert.equal(w.children[1].args.settings.model, 'haiku'); assert.equal(w.children[1].args.cwd, w.children[0].args.cwd)
  assert.notEqual(w.children[1].args.log, w.children[0].args.log)
  assert.equal(w.reports().length, 0) // not handed back: it goes on
  const notes = w.calls.filter((x) => x[0] === 'note').map((x) => x[3])
  assert.equal(notes.find((n) => n.endedAt).exitCode, 1) // the failed one noted as it ended
  const second = notes.filter((n) => n.startedAt).at(-1)
  assert.equal(second.model, 'haiku'); assert.equal(second.fallbackFrom, 'opus')
  assert.match(w.logs.join('\n'), /failed before any output .* started again on haiku/)
  assert.equal(w.runner.live.size, 1)
  // the fallback fails too: no third — handed back as any other
  outputs.push(false)
  w.children[1].emit('close', 1); await tick()
  assert.equal(w.children.length, 2); assert.equal(w.reports().length, 1)
  // a session that had begun to work is never started again on another model
  const o = world({ settings: MODELS, stream: { ...STREAM, output: true } })
  await o.runner.pass()
  o.children[0].emit('close', 1); await tick()
  assert.equal(o.children.length, 1); assert.equal(o.reports().length, 1)
})

test('A4: an adopted session that ends later reports its exit code from its marker', async () => {
  const list = [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T17:00:00Z' } })]
  const marker = { file: '/x.end', nonce: 'aaaaaaaaaaaaaaaa' }
  const w = world({ list, mem: { sessions: { [req(1).id]: rec(1, 1011, '2026-12-10T17:00:00Z', { log: '/x', marker }) } }, watchEveryMs: 5, marker: () => ({ code: 3 }) })
  await w.runner.adopt()
  w.o.dead = [1011]; await tick(); await tick()
  assert.match(w.reports()[0][3].words, /exit code 3/)
})

const A6 = { settings: { ...SETTINGS.settings, repository: 'owner/project', setup: { command: 'npm ci', minutes: 20 }, envFiles: ['.env.local'], check: 'npm test', env: { '*': { NODE_ENV: 'test' }, build: { DB_URI: 'mongodb://localhost/readonly' }, ready: { ONLY_READY: '1' } } } }

test('A6: the session gets what the project says — its env files, its setup first, the check, its job\'s env, the repository, the GitHub sign-in', async () => {
  const w = world({ settings: A6 })
  assert.equal((await w.runner.pass()).did, 'started')
  const order = w.calls.map((x) => x[0]).filter((x) => ['worktree', 'envFiles', 'setup'].includes(x))
  assert.deepEqual(order, ['worktree', 'envFiles', 'setup']) // the env files before the setup that may need them
  assert.deepEqual(w.calls.find((x) => x[0] === 'envFiles')[1], ['.env.local'])
  const setup = w.calls.find((x) => x[0] === 'setup')
  assert.equal(setup[1], 'npm ci'); assert.equal(setup[2], 20); assert.equal(setup[4], join(TOP, 'wt1'))
  assert.equal(setup[3].GOBLIN_HUB_TOKEN, undefined) // the setup never gets the session's hub token
  assert.equal(setup[3].NODE_ENV, 'test'); assert.equal(setup[3].GH_TOKEN, 'ghp_good')
  const c = w.children[0].args
  assert.match(c.prompt, /Check what your change touches with `npm test`/)
  assert.match(c.prompt, /never `git stash`/i) // the general working rules
  assert.equal(c.env.NODE_ENV, 'test'); assert.equal(c.env.DB_URI, 'mongodb://localhost/readonly'); assert.equal(c.env.ONLY_READY, undefined)
  assert.equal(c.env.GH_REPO, 'owner/project'); assert.equal(c.env.GH_TOKEN, 'ghp_good')
  assert.equal(c.runnerRoot, '/opt/gw') // the session refuses the runner's own checkout (launch.mjs)
  // nothing listed: no env files, no setup
  const none = world()
  await none.runner.pass()
  assert.deepEqual(none.calls.find((x) => x[0] === 'envFiles')?.[1] ?? [], [])
  assert.equal(none.calls.filter((x) => x[0] === 'setup').length, 0)
})

test('A6: a failed setup stops the job — no session, the request handed back saying why; a missing env file stops it for its user', async () => {
  const w = world({ settings: A6, setupResult: { ok: false, code: 1, words: 'exit 1' } })
  assert.equal((await w.runner.pass()).did, 'setup')
  assert.equal(w.children.length, 0)
  const r = w.reports()[0][3]
  assert.match(r.words, /setup command \(npm ci\) failed \(exit 1\)\. Its output is in its log on bench/);
  assert.doesNotMatch(r.words, /\/logs\//) // the setup's lines and the log's path stay on the machine assert.deepEqual(r.stop, { for: 'runner', why: 'ended' })
  const e = world({ settings: A6, envFails: '.env.local is not in /p on this machine' })
  await e.runner.pass()
  assert.equal(e.children.length, 0); assert.equal(e.calls.filter((x) => x[0] === 'setup').length, 0)
  const r2 = e.reports()[0][3]
  assert.match(r2.words, /\.env\.local is not in/); assert.equal(r2.stop.for, 'owner')
})

test('A6: no GitHub sign-in works — said once in the log and to the owner; the session starts without one', async () => {
  const w = world({ gh: { problem: 'No GitHub sign-in works (GH_TOKEN: HTTP 401: Bad credentials).' }, queue: [req(1), req(2)] })
  await w.runner.pass()
  assert.equal(w.children[0].args.env.GH_TOKEN, undefined)
  w.children[0].emit('close', 0); await tick()
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'github').length, 2) // checked at each start
  assert.equal(w.logs.filter((l) => /No GitHub sign-in works/.test(l)).length, 1)
  const told = w.calls.filter((x) => x[0] === 'notice')
  assert.equal(told.length, 1); assert.match(told[0][2].speak, /GitHub/); assert.match(told[0][2].text, /HTTP 401/)
})

test('A6: worktrees inside the runner\'s own checkout are refused — nothing is built there', async () => {
  const w = world({ runnerRoot: TOP }) // its state folder (and so its worktrees) inside the runner's checkout
  assert.equal((await w.runner.pass()).did, 'idle')
  assert.equal(w.children.length, 0); assert.equal(w.calls.filter((x) => x[0] === 'worktree').length, 0)
  const r = w.reports()[0][3]
  assert.match(r.words, /runner's own checkout/); assert.equal(r.stop.for, 'owner')
})

// ── review of the runner core (2026-12-12) ──

test('review: a session started whose process start cannot be read is still tracked — never handed back, never built twice', async () => {
  let fail = true
  const w = world({ procFails: () => fail })
  assert.deepEqual(await w.runner.pass(), { did: 'started', project: 'demo', n: 1 })
  assert.equal(w.reports().length, 0) // a child exists: never handed back
  assert.equal(w.runner.live.size, 1); assert.ok(w.runner.mem.sessions[req(1).id])
  assert.equal(w.runner.mem.sessions[req(1).id].start, null) // not known yet
  assert.equal((await w.runner.pass()).did, 'busy') // counts: no second session
  assert.equal(w.children.length, 1)
  fail = false
  await w.runner.pass()
  assert.equal(w.runner.mem.sessions[req(1).id].start, 't1000') // read again, and kept
  assert.equal(JSON.parse(readFileSync(join(w.stateDir, 'runner-state.json'), 'utf8')).sessions[req(1).id].start, 't1000')
})

test('review: stopped twice during a claim — the pass under way settles first; a claim it gets is handed back, no session starts', async () => {
  let open; const gate = new Promise((r) => { open = r })
  const w = world({ claimGate: gate })
  const p = w.runner.pass()
  await tick()
  const h = w.runner.handBack({ waitMs: 2000 })
  await tick()
  open()
  assert.deepEqual(await h, [])
  await p
  assert.equal(w.children.length, 0)
  const r = w.reports()
  assert.equal(r.length, 1); assert.equal(r[0][2], req(1).id); assert.deepEqual(r[0][3].stop, { for: 'runner', why: 'ended' }); assert.match(r[0][3].words, /stopped twice/)
})

test('review: stopped twice while a claim hangs past the bound — handed back after it, and the late claim never starts a session', async () => {
  let open; const gate = new Promise((r) => { open = r })
  const w = world({ claimGate: gate })
  const p = w.runner.pass()
  await tick()
  assert.deepEqual(await w.runner.handBack({ waitMs: 30 }), [])
  open(); await p
  assert.equal(w.children.length, 0)
  assert.match(w.reports().at(-1)[3].words, /stopped twice/)
})

test('review: a broken runner-state.json is read again each pass — fixed or removed, the runner goes on without a restart', async () => {
  const stateDir = mkdtempSync(join(TOP, 'fixed-'))
  writeFileSync(join(stateDir, 'runner-state.json'), '{broken')
  const list = [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T17:00:00Z' } })]
  const w = world({ stateDir, list })
  assert.equal((await w.runner.pass()).did, 'unknown')
  writeFileSync(join(stateDir, 'runner-state.json'), JSON.stringify({ sessions: { [req(1).id]: rec(1, 1011, '2026-12-10T17:00:00Z') } }))
  assert.equal((await w.runner.pass()).did, 'busy') // its recorded session adopted
  assert.equal(w.runner.live.size, 1)
  const gone = mkdtempSync(join(TOP, 'removed-'))
  writeFileSync(join(gone, 'runner-state.json'), '{broken')
  const v = world({ stateDir: gone })
  assert.equal((await v.runner.pass()).did, 'unknown')
  rmSync(join(gone, 'runner-state.json'))
  assert.equal((await v.runner.pass()).did, 'started')
})

test('review: while the state file is broken, the sessions it would record cannot be watched — said', async () => {
  const stateDir = mkdtempSync(join(TOP, 'blind-'))
  writeFileSync(join(stateDir, 'runner-state.json'), '{broken')
  const w = world({ stateDir })
  await w.runner.pass()
  assert.match(w.logs.join('\n'), /cannot be watched/)
})

// ── review of A4–A6 (2026-12-12) ──

test('review: a note the hub refuses (403: the request is no longer this runner\'s; 404; 409) is nothing to note — the end is told at once', async () => {
  for (const st of [403, 404, 409]) {
    const w = world({ stream: STREAM, noteStatus: () => st })
    await w.runner.pass()
    w.children[0].emit('close', 0); await tick()
    assert.equal(w.reports().length, 1, String(st)) // told in the same settle, never retried for a day
    assert.deepEqual(w.runner.mem.finishing, {}, String(st))
  }
})

test('review: a note the hub did not take never holds up telling the end', async () => {
  const w = world({ stream: STREAM, noteFails: () => true })
  await w.runner.pass()
  w.children[0].emit('close', 0); await tick()
  assert.equal(w.reports().length, 1)
  assert.deepEqual(w.runner.mem.finishing, {})
  assert.match(w.logs.join('\n'), /its session was not noted on it \(hub down\)/)
})

test('review: at most one setup a pass — after one fails the pass ends, so failing setups never chain past the stall limit', async () => {
  const w = world({ settings: A6, setupResult: { ok: false, code: null, timedOut: true, words: 'it did not finish in 20 minutes' }, queue: [req(1), req(2), req(3)] })
  assert.deepEqual(await w.runner.pass(), { did: 'setup', project: 'demo', n: 1 })
  assert.equal(w.calls.filter((x) => x[0] === 'setup').length, 1)
  assert.equal(w.calls.filter((x) => x[0] === 'claim').length, 1)
  assert.match(w.reports()[0][3].words, /setup command \(npm ci\) failed \(it did not finish in 20 minutes\)/)
})

test('review: the runner beats during a start\'s long steps — the stall timer and the watchdog count from the last beat', async () => {
  const w = world({ settings: A6 })
  await w.runner.pass()
  for (const step of ['github', 'worktree', 'setup', 'session']) assert.ok(w.beats.includes(step), `${step}: ${w.beats.join(', ')}`)
})

test('review: a GitHub problem is said once for its kind, not once for each wording; told again after one worked', async () => {
  const w = world({ queue: [req(1), req(2), req(3), req(4)] })
  const answers = [{ problem: 'No GitHub sign-in works (GH_TOKEN: HTTP 401: Bad credentials).', kind: 'refused' }, { problem: 'No GitHub sign-in works (GH_TOKEN: HTTP 401: Bad credentials, again).', kind: 'refused' }, { token: 'ghp_good', from: 'GH_TOKEN', login: 'bot' }, { problem: 'No GitHub sign-in works (GH_TOKEN: HTTP 401).', kind: 'refused' }]
  let i = 0
  Object.defineProperty(w.o, 'gh', { get: () => answers[i++] })
  for (let n = 0; n < 4; n++) { await w.runner.pass(); w.children[n].emit('close', 0); await tick() }
  assert.equal(w.logs.filter((l) => /No GitHub sign-in works/.test(l)).length, 2)
  assert.equal(w.calls.filter((x) => x[0] === 'notice').length, 2)
})

test('review: no fallback starts once the runner drains while the failed session\'s end was being noted', async () => {
  let release
  const w = world({ settings: MODELS, stream: { ...STREAM, output: false, words: 'API Error: 404 model not found' }, noteGate: new Promise((r) => { release = r }) })
  await w.runner.pass()
  w.children[0].emit('close', 1); await tick()
  w.runner.drain()
  release(); await tick()
  assert.equal(w.children.length, 1) // drained: no fallback started
  assert.equal(w.reports().length, 1) // its end told as usual
  assert.deepEqual(w.runner.mem.sessions, {})
})

// ── A7: requests that finished with no pull request ──

test('A7: at start, each project\'s ready requests no pull request names are swept once — never on a list not read', async () => {
  const w = world({ closed: [4, 6] })
  await w.runner.pass()
  assert.deepEqual(w.calls.filter((x) => x[0] === 'closeFinished'), [['closeFinished', 'demo', { pulled: { ids: ['req_000000000009'], ns: [9] } }]])
  assert.match(w.logs.join('\n'), /closed 2 request\(s\) that finished with no pull request: 4, 6/)
  w.children[0].emit('close', 0); await tick()
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'closeFinished' && !x[2].only).length, 1) // once a start
})

test('A7: a sweep whose pull requests were not read, or the hub did not take, is tried again an hour on (not each pass), said once', async () => {
  let down = true
  const w = world({ pullsFail: () => down, queue: [] })
  await w.runner.pass(); await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'pulls').length, 1) // not again at once
  assert.equal(w.calls.filter((x) => x[0] === 'closeFinished').length, 0) // nothing closed on a guess
  assert.equal(w.logs.filter((l) => /finished with no pull request.*HTTP 502/.test(l)).length, 1)
  down = false
  let st = 500
  w.o.closeStatus = () => st
  w.clock.t += 3_600_000
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'closeFinished').length, 1)
  st = 200
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'closeFinished').length, 1)
  w.clock.t += 3_600_000
  await w.runner.pass(); await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'closeFinished').length, 2)
})

test('A7 re-review: a project with more pull requests than can be read whole is not swept, said once — never retried each hour', async () => {
  const w = world({ pullsFail: () => 'many', queue: [] })
  await w.runner.pass()
  w.clock.t += 2 * 3_600_000
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'pulls').length, 1)
  assert.equal(w.logs.filter((l) => /too many pull requests to read whole/.test(l)).length, 1)
})

test('A7: a session that said it was done with no pull request is closed at the next pass (GitHub\'s search catches up); one handed back is not looked at', async () => {
  const w = world({ reportStatus: () => 409, queue: [req(1)] }) // it reported itself: the runner's hand-back is refused
  await w.runner.pass()
  w.children[0].emit('close', 0); await tick()
  assert.equal(w.calls.filter((x) => x[0] === 'closeFinished' && x[2].only).length, 0) // not at once: a pull request just opened may not be searchable yet
  await w.runner.pass()
  const at = w.calls.filter((x) => x[0] === 'closeFinished' && x[2].only)
  assert.deepEqual(at.map((x) => x[2]), [{ pulled: { ids: ['req_000000000009'], ns: [9] }, only: req(1).id }])
  assert.ok(w.calls.some((x) => x[0] === 'pulls' && x[2] === req(1).id))
  const h = world()
  await h.runner.pass()
  h.children[0].emit('close', 0); await tick(); await h.runner.pass()
  assert.equal(h.calls.filter((x) => x[0] === 'closeFinished' && x[2].only).length, 0)
})

// ── A7: review of 2f–2i as combined (2026-12-12) ──

test('A7 review: with no record of it (state file removed), a request whose worktree a process still works in is neither handed back nor taken up', { timeout: 5000 }, async () => {
  const list = [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T17:00:00Z' }, updatedAt: '2026-12-10T17:00:00Z' })]
  const w = world({ list, queue: [], busy: [{ project: 'demo', n: 1, pid: 1050, ageMin: 60 }], trees: [{ project: 'demo', n: 1 }] })
  assert.deepEqual(await w.runner.adopt(), { adopted: [], stopped: [], ended: [] })
  assert.equal(w.reports().length, 0)
  assert.match(w.logs.join('\n'), /request 1 in demo: no session of it is recorded, but a process works in its worktree \(pid 1050\)/)
  w.clock.t += 3 * 3_600_000 // silent past the orphan limit, the process still there
  w.o.busy = [{ project: 'demo', n: 1, pid: 1050, ageMin: 240 }]
  await w.runner.pass()
  assert.equal(w.reports().length, 0)
  w.o.busy = [{ project: 'demo', n: 1, pid: 1050, ageMin: 9 * 60 }] // past eight hours: no session is that long; taken up
  await w.runner.pass()
  assert.equal(w.reports().length, 1)
  // /proc not read: unknown — nothing handed back, the adoption tried again
  const u = world({ list, queue: [], busyFails: true, trees: [{ project: 'demo', n: 1 }] })
  assert.deepEqual((await u.runner.adopt()).ended, [])
  assert.equal(u.reports().length, 0)
})

test('A7 review: the branch is the claim\'s day, so every later look (orphan, restart) finds the one the session pushed', { timeout: 5000 }, async () => {
  const w = world({ claimAt: '2026-12-09T23:59:50Z' }) // the runner's clock already past midnight
  await w.runner.pass()
  assert.deepEqual(w.calls.find((x) => x[0] === 'worktree'), ['worktree', 1, 'work/2026-12-09-request-1'])
  assert.match(w.children[0].args.prompt, /work\/2026-12-09-request-1/) // the session is told the same branch
  assert.doesNotMatch(w.children[0].args.prompt, /work\/2026-12-10-request-1/)
})

test('A7 review: a setup the runner stopped (it was being stopped) hands its request back at once, saying so', { timeout: 5000 }, async () => {
  const w = world({ settings: A6, setupResult: { ok: false, code: null, stopped: true, words: 'the runner stopped while it ran' } })
  assert.equal((await w.runner.pass()).did, 'setup')
  const r = w.reports()[0][3]
  assert.match(r.words, /The runner was stopped while the project's setup command ran/); assert.deepEqual(r.stop, { for: 'runner', why: 'later' }) // never counted against it
})

test('A7 review: while a failed session\'s end is noted before its fallback, it still counts — nothing else claimed, never lost', { timeout: 5000 }, async () => {
  let release
  const w = world({ settings: MODELS, stream: { ...STREAM, output: false, words: 'API Error: 404 model not found' }, noteGate: new Promise((r) => { release = r }) })
  await w.runner.pass()
  w.children[0].emit('close', 1); await tick()
  assert.equal(w.runner.live.size, 1)
  assert.ok(w.runner.mem.sessions[req(1).id])
  assert.deepEqual(await w.runner.pass(), { did: 'busy' })
  release(); await tick()
  assert.equal(w.children.length, 2) // its fallback
})

test('A7 review: a settings read that failed stops the request for later, never for its user', { timeout: 5000 }, async () => {
  const w = world({ settings: { problem: '.goblinworks/runner.json on origin/main could not be read (fatal: bad object)', unread: true } })
  await w.runner.pass()
  assert.deepEqual(w.reports()[0][3].stop, { for: 'runner', why: 'later' })
})

test('A7 review: an end is settled once at a time — a pass during its note does not tell it again', { timeout: 5000 }, async () => {
  let release
  const w = world({ stream: STREAM, noteGate: new Promise((r) => { release = r }) })
  await w.runner.pass()
  w.children[0].emit('close', 0); await tick()
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'note' && x[3].endedAt).length, 1)
  release(); await tick()
  assert.equal(w.reports().length, 1)
})

test('A7 review: a process that cannot be read while orphans are looked for is unknown — the pass goes on, nothing handed back', { timeout: 5000 }, async () => {
  const list = [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T12:00:00Z' }, updatedAt: '2026-12-10T12:00:00Z' })]
  const w = world({ list, queue: [], mem: { sessions: { [req(1).id]: rec(1, 1011, '2026-12-10T12:00:00Z') } }, procFails: () => true })
  assert.equal((await w.runner.pass()).did, 'idle')
  assert.equal(w.reports().length, 0)
  assert.match(w.logs.join('\n'), /request 1 in demo: whether its session still runs is not known/)
})

// ── A7 re-review (2026-12-12) ──

test('A7 re-review: a worktree some process still works in is tried again later, never stopped for good', { timeout: 5000 }, async () => {
  const w = world({ wtBusy: true })
  await w.runner.pass()
  assert.deepEqual(w.reports()[0][3].stop, { for: 'runner', why: 'later' })
})

test('A7 re-review: an identity git could not read is tried again later, never the user\'s to fix', { timeout: 5000 }, async () => {
  const w = world({ identity: { problem: 'git could not read user.email (fatal: bad config line 3)', unread: true } })
  await w.runner.pass()
  assert.deepEqual(w.reports()[0][3].stop, { for: 'runner', why: 'later' })
  const u = world({ identity: { problem: 'There is no git identity for its commits' } })
  await u.runner.pass()
  assert.deepEqual(u.reports()[0][3].stop, { for: 'owner', why: 'other' })
})

test('A10: the project\'s "deny" reaches its session with the rest of its settings', async () => {
  const w = world({ settings: { settings: { ...SETTINGS.settings, model: 'opus', deny: ['Edit(~/.config/goblinworks/**)'] } } })
  assert.deepEqual(await w.runner.pass(), { did: 'started', project: 'demo', n: 1 })
  assert.deepEqual(w.children[0].args.settings.deny, ['Edit(~/.config/goblinworks/**)'])
})

test('DECISIONS 87: a proposed request in the queue is never claimed — only the owner\'s approval makes it filed', async () => {
  const w = world({ queue: [req(1, { state: 'proposed', proposedBy: 'Bolin' })] })
  assert.deepEqual(await w.runner.pass(), { did: 'idle' })
  assert.equal(w.calls.filter((x) => x[0] === 'claim').length, 0)
  assert.equal(w.children.length, 0)
})

// DECISIONS 85 (owner, 2026-12-13): review fixes go onto the same pull request
const OPEN13 = (n) => ({ number: n, state: 'OPEN', headRefName: 'work/2026-12-13-request-7', isCrossRepository: false, baseRefName: 'main' })
const FIX11 = req(11, { words: 'Review 3 fixes for PR #13: the refresh race' })
const fixWorld = (o = {}) => world({ queue: [FIX11], filedReq: { 11: FIX11 }, pullHead: OPEN13, ...o })

test('DECISIONS 85: a request fixing an open pull request is built on its head and pushed there — no new pull request', async () => {
  const w = fixWorld()
  assert.equal((await w.runner.pass()).n, 11)
  assert.deepEqual(w.calls.find((x) => x[0] === 'pullHead'), ['pullHead', 'demo', 13])
  assert.deepEqual(w.calls.find((x) => x[0] === 'worktree'), ['worktree', 11, 'work/2026-12-10-request-11', 'work/2026-12-13-request-7'])
  const c = w.children[0].args
  assert.match(c.prompt, /git push origin HEAD:work\/2026-12-13-request-7/); assert.doesNotMatch(c.prompt, /gh pr create/)
  // the request links to the pull request at once, and its job keeps where it began (for its end, across a restart)
  const note = w.reports().find((x) => x[3].state === 'working')[3]
  assert.match(note.words, /pull request #13/); assert.deepEqual(note.onlyFrom, ['working'])
  assert.deepEqual(w.runner.live.get('req_000000000011').job.fixes, { pull: 13, branch: 'work/2026-12-13-request-7', from: 'aaa111', dir: join(TOP, 'wt11') })
  // review 2: the guard refuses a forced push in a fix session (its hooks read this from the session's environment)
  assert.equal(c.env.GOBLIN_GUARD_NO_FORCE, '1')
  assert.deepEqual(JSON.parse(readFileSync(join(w.stateDir, 'runner-state.json'), 'utf8')).sessions.req_000000000011.job.fixes.pull, 13)
})

test('DECISIONS 85: merged, closed, a fork\'s, or its branch gone — built as before, and why is said', async () => {
  for (const [o, why] of [
    [{ pullHead: (n) => ({ ...OPEN13(n), state: 'MERGED' }) }, /merged/],
    [{ pullHead: (n) => ({ ...OPEN13(n), state: 'CLOSED' }) }, /closed/],
    [{ pullHead: (n) => ({ ...OPEN13(n), isCrossRepository: true }) }, /fork/],
    [{ pullHead: () => null }, /not found/],
    [{ ontoGone: true }, /no branch work\/2026-12-13-request-7/],
  ]) {
    const w = fixWorld(o)
    assert.equal((await w.runner.pass()).n, 11, String(why))
    assert.deepEqual(w.calls.filter((x) => x[0] === 'worktree').at(-1), ['worktree', 11, 'work/2026-12-10-request-11'])
    const c = w.children[0].args
    assert.match(c.prompt, /gh pr create --base main/); assert.match(c.prompt, why)
    const note = w.reports().find((x) => x[3].state === 'working')[3]
    assert.match(note.words, why); assert.match(note.words, /new pull request/)
    assert.doesNotMatch(note.words, /\b(?:pull request|PR) #\d+/) // the fallback note never reads as the request's own pull request (closesWithoutPull)
    assert.equal(w.runner.live.get('req_000000000011').job.fixes, undefined)
  }
})

test('DECISIONS 85: the pull request not readable on GitHub — tried again later, never built into a new one on a guess', async () => {
  const w = fixWorld({ pullHeadFails: true })
  assert.deepEqual(await w.runner.pass(), { did: 'idle' })
  assert.equal(w.children.length, 0)
  const r = w.reports()[0][3]
  assert.deepEqual(r.stop, { for: 'runner', why: 'later' }); assert.match(r.words, /502/)
})

test('DECISIONS 85: a request naming no pull request to fix never asks GitHub for one', async () => {
  const w = world()
  await w.runner.pass()
  assert.equal(w.calls.some((x) => x[0] === 'pullHead'), false)
  assert.equal(w.reports().length, 0)
})

test('review 1: one fix request at a time for one pull request — a second waits, never pushed over the first', async () => {
  const FIX12 = req(12, { words: 'More fixes for PR #13' })
  const queue = [FIX11, FIX12]
  const w = fixWorld({ queue, filedReq: { 11: FIX11, 12: FIX12 }, max: 2 })
  assert.equal((await w.runner.pass()).n, 11)
  queue.shift() // claimed: the hub no longer queues it
  await w.runner.pass()
  assert.equal(w.children.length, 1)
  const r = w.reports().find((x) => x[2] === 'req_000000000012')[3]
  assert.equal(r.state, 'blocked'); assert.deepEqual(r.stop, { for: 'runner', why: 'later' })
  assert.match(r.words, /request 11/i); assert.match(r.words, /#13/)
})

test('review 1 nit: GitHub\'s words are cut short before they reach the request', async () => {
  const long = fixWorld({ pullHead: (n) => ({ ...OPEN13(n), state: 'Q'.repeat(3000) }) })
  await long.runner.pass()
  const note = long.reports().find((x) => x[3].state === 'working')[3]
  assert.ok(note.words.length < 400, String(note.words.length))
})

test('review 2: a fix whose session ended but whose end is not settled yet still holds its pull request — a second waits', async () => {
  const FIX12 = req(12, { words: 'More fixes for PR #13' })
  const queue = [FIX11, FIX12]
  // its end cannot be settled (GitHub's comments not read): it stays in mem.finishing
  const w = fixWorld({ queue, filedReq: { 11: FIX11, 12: FIX12 }, max: 2, deps: () => ({ pushedSha: async () => 'bbb222', localSha: async () => 'bbb222', madeCommits: async () => ['bbb222'], isAncestor: async (a, b) => a === b || a === 'aaa111', pullState: async (n) => ({ number: n, state: 'OPEN', headRefOid: 'bbb222' }), pullComments: async () => { throw new Error('gh pr view 13: HTTP 502') } }) })
  assert.equal((await w.runner.pass()).n, 11)
  queue.shift()
  w.children[0].emit('close', 0)
  await tick()
  assert.ok(w.runner.mem.finishing.req_000000000011)
  assert.equal(w.runner.live.size, 0)
  await w.runner.pass()
  assert.equal(w.children.length, 1)
  const r = w.reports().find((x) => x[2] === 'req_000000000012')?.[3]
  assert.equal(r?.state, 'blocked'); assert.deepEqual(r.stop, { for: 'runner', why: 'later' }); assert.match(r.words, /request 11/i)
})

test('review 2: a fix session that pushed its own commits — the runner puts a Ship hold on the pull request', async () => {
  const w = fixWorld({ deps: () => ({ pushedSha: async () => 'bbb222', localSha: async () => 'bbb222', madeCommits: async () => ['bbb222'], isAncestor: async (a, b) => a === b || a === 'aaa111', pullState: async (n) => ({ number: n, state: 'OPEN', headRefOid: 'bbb222' }), pullComments: async () => ['Request: req_000000000011'], savedComment: async () => null, postComment: async () => true }) })
  await w.runner.pass()
  w.children[0].emit('close', 0)
  await tick()
  assert.deepEqual(w.calls.find((x) => x[0] === 'hold'), ['hold', 'demo', 13, 'new commits from request 11, waiting for review'])
  assert.equal(w.reports().at(-1)[3].state, 'ready')
  // a session that fixes no pull request: its guard is as before
  const plain = world()
  await plain.runner.pass()
  assert.equal(plain.children[0].args.env.GOBLIN_GUARD_NO_FORCE, undefined)
})

test('request 41 (2026-12-15): a request waiting on a pull request that merged or closed, or on a request whose pull request merged, is told to the hub at tidy — looked up at most every few minutes', async () => {
  const waiting = (n, o) => req(n, { state: 'blocked', stop: { for: 'waiting', why: 'waiting', onRequest: null, onPull: null, ...o } })
  const list = [waiting(32, { onPull: 40 }), waiting(37, { onPull: 44 }), waiting(38, { onPull: 45 }), waiting(39, { onRequest: 20 }), req(20, { state: 'ready' }),
    req(41, { state: 'blocked', stop: { for: 'owner', why: 'asked', onPull: 46 } })]
  const w = world({ list, queue: [], pullStates: { 40: 'MERGED', 44: 'CLOSED' }, requestPulls: { req_000000000020: [{ number: 47, state: 'MERGED' }] } })
  await w.runner.pass()
  assert.deepEqual(w.calls.filter((x) => x[0] === 'tidyMerged'), [['tidyMerged', 'demo', { requests: [20], pulls: [40], closedRequests: [], closedPulls: [44] }]])
  assert.deepEqual(w.calls.filter((x) => x[0] === 'pullState').map((x) => x[2]), [40, 44, 45]) // never the owner's stop
  assert.ok(w.calls.findIndex((x) => x[0] === 'pullState') < w.calls.findIndex((x) => x[0] === 'tidy')) // looked up before the tidy
  w.calls.length = 0
  await w.runner.pass() // a minute on: #45, still open, is not asked again yet
  assert.equal(w.calls.filter((x) => x[0] === 'pullState' && x[2] === 45).length, 0)
  w.clock.t += 6 * 60_000
  await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'pullState' && x[2] === 45).length, 1)
})

test('request 41: GitHub not read — said once, the tidy still runs, and it is asked again next pass', async () => {
  const list = [req(32, { state: 'blocked', stop: { for: 'waiting', why: 'waiting', onRequest: null, onPull: 40 } })]
  const w = world({ list, queue: [], pullStateFails: true })
  await w.runner.pass(); await w.runner.pass()
  assert.equal(w.calls.filter((x) => x[0] === 'tidy').length, 2)
  assert.equal(w.calls.filter((x) => x[0] === 'pullState').length, 2)
  assert.equal(w.logs.filter((m) => /#40/.test(m) && /HTTP 502/.test(m)).length, 1)
})
