// Job 2i (and 2h's adoption): the runner's passes, with a stand-in hub, disk and processes.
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
let k = 0
const req = (n, o = {}) => ({ id: `req_${String(n).padStart(12, '0')}`, n, state: 'filed', words: `Build thing ${n}`, byName: 'Sam', updates: [], ...o })

function world(o = {}) {
  const calls = [], children = []
  const queues = { demo: o.queue ?? [req(1), req(2)] }
  const hub = {
    tidy: async (p, x) => { calls.push(['tidy', p, x.usagePaused]) },
    queue: async (p) => queues[p] ?? [],
    list: async (p) => o.list ?? [],
    claim: async (p, n) => { calls.push(['claim', p, n]); const s = (o.claims ?? {})[n] ?? 200; return s === 200 ? { status: 200, request: { ...req(n), state: 'working' }, sessionToken: `gws_tok_${n}` } : { status: s } },
    report: async (p, id, body) => { calls.push(['report', p, id, body]); return { status: 200 } },
  }
  const sys = {
    freeBytes: () => o.free ?? 100 * G,
    folders: () => o.folders ?? [],
    removeFolder: (p, f) => calls.push(['remove', f.name]),
    runnerSettings: () => o.settings ?? { settings: { permissionMode: 'acceptEdits', model: null, base: 'main' } },
    worktreeFor: (x) => { if (o.wtFails) throw new Error('git said no'); calls.push(['worktree', x.n, x.branch]); return { dir: join(TOP, `wt${x.n}`) } },
    startSession: (x) => { const c = new EventEmitter(); c.pid = 1000 + children.length; c.args = x; children.push(c); return c },
    liveSessions: () => o.live ?? [],
    alive: () => false,
    stop: (pid) => calls.push(['stop', pid]),
    sessionDeps: () => ({ tail: async () => o.tail ?? 'Done.', pushedSha: async () => null, pullCount: async () => 0, savedBody: async () => null, openPull: async () => ({}) }),
  }
  const stateDir = mkdtempSync(join(TOP, `s${k++}-`))
  const runner = createRunner({ machine: 'bench', projects: [{ name: 'demo', dir: join(TOP, 'demo') }], stateDir, hubUrl: 'http://hub:8790/', reportCommand: 'node /opt/gw/devteam/bin/report.mjs', hub, sys, env: { PATH: '/bin', GOBLIN_RUNNER_TOKEN: 'secret' }, now: () => o.now ?? new Date('2026-12-10T18:00:00Z'), maxSessions: o.max })
  return { runner, calls, children, stateDir }
}

test('a pass claims the oldest filed request and starts its session, with only its own token and words', async () => {
  const w = world()
  assert.deepEqual(await w.runner.pass(), { did: 'started', project: 'demo', n: 1 })
  const c = w.children[0].args
  assert.equal(c.env.GOBLIN_HUB_TOKEN, 'gws_tok_1'); assert.equal(c.env.GOBLIN_HUB_URL, 'http://hub:8790/projects/demo')
  assert.equal(c.env.GOBLIN_RUNNER_TOKEN, undefined) // the runner's own token never reaches a session
  assert.match(c.prompt, /> Build thing 1/); assert.deepEqual(c.settings, { permissionMode: 'acceptEdits', model: null, base: 'main' })
  assert.deepEqual(w.calls.find((x) => x[0] === 'worktree'), ['worktree', 1, 'work/2026-12-10-request-1'])
  assert.deepEqual(await w.runner.pass(), { did: 'busy' }) // one at a time
  w.children[0].emit('close', 0)
  await new Promise((r) => setTimeout(r, 20))
  assert.ok(w.calls.some((x) => x[0] === 'report' && x[3].stop?.why === 'ended')) // ended without a word: handed back
  assert.equal(w.runner.live.size, 0)
})

test('a claim another runner won is passed over; a project with no settings is stopped for its user', async () => {
  const w = world({ claims: { 1: 409 } })
  assert.equal((await w.runner.pass()).n, 2)
  const s = world({ settings: { problem: 'runner.json is missing' } })
  assert.deepEqual(await s.runner.pass(), { did: 'idle' })
  const r = s.calls.find((x) => x[0] === 'report')
  assert.equal(r[3].stop.for, 'owner'); assert.match(r[3].words, /runner.json is missing/)
  const g = world({ wtFails: true })
  await g.runner.pass()
  assert.match(g.calls.find((x) => x[0] === 'report')[3].words, /could not make its worktree: git said no/)
})

test('usage out: the pause is kept across a restart, and nothing starts until it ends', async () => {
  const w = world({ tail: "You've hit your 5-hour limit · resets 3pm (America/Chicago)" })
  await w.runner.pass()
  w.children[0].emit('close', 1)
  await new Promise((r) => setTimeout(r, 20))
  assert.equal(JSON.parse(readFileSync(join(w.stateDir, 'runner-state.json'), 'utf8')).pausedUntil, Date.parse('2026-12-10T21:01:00Z'))
  const again = createRunner({ ...{ machine: 'bench', projects: [{ name: 'demo', dir: '/x' }], stateDir: w.stateDir, hubUrl: 'http://h', reportCommand: 'r' }, hub: { tidy: async (p, x) => w.calls.push(['tidy2', x.usagePaused]) }, sys: {}, now: () => new Date('2026-12-10T19:00:00Z') })
  assert.equal((await again.pass()).did, 'usage')
  assert.deepEqual(w.calls.at(-1), ['tidy2', true]) // stops for usage are not refiled while it lasts
  writeFileSync(join(w.stateDir, 'runner-state.json'), '{broken')
  const fresh = createRunner({ machine: 'bench', projects: [], stateDir: w.stateDir, hubUrl: 'http://h', reportCommand: 'r', hub: {}, sys: { freeBytes: () => 100 * G, folders: () => [] } })
  assert.equal(fresh.mem.pausedUntil, 0) // unreadable: no pause for ever
})

test('disk short: finished worktrees cleared; still short, nothing starts', async () => {
  const folders = [{ name: 'request-9', project: 'demo', running: false, settled: true, bytes: 3 * G, at: 1 }]
  const w = world({ free: 18 * G, folders })
  assert.equal((await w.runner.pass()).did, 'started'); assert.ok(w.calls.some((x) => x[0] === 'remove' && x[1] === 'request-9'))
  const s = world({ free: 5 * G, folders })
  assert.equal((await s.runner.pass()).did, 'disk'); assert.equal(s.children.length, 0)
})

test('at a restart: a young session adopted, an old one stopped and handed back, a gone one handed back', async () => {
  const list = [req(1, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T17:00:00Z' } }), req(2, { state: 'working', claim: { machine: 'bench', k: 1, at: '2026-12-10T01:00:00Z' } }), req(3, { state: 'working', claim: { machine: 'bench', k: 1 } }), req(4, { state: 'working', claim: { machine: 'laptop', k: 1 } })]
  const live = [{ project: 'demo', n: 1, pid: 11, ageMin: 60 }, { project: 'demo', n: 2, pid: 12, ageMin: 17 * 60 }]
  const w = world({ list, live, folders: [1, 2, 3].map((n) => ({ name: `request-${n}`, project: 'demo' })) })
  assert.deepEqual(await w.runner.adopt(), { adopted: [1], stopped: [2], ended: [3] })
  assert.ok(w.calls.some((x) => x[0] === 'stop' && x[1] === 12))
  assert.deepEqual(w.calls.filter((x) => x[0] === 'report').map((x) => x[2]), [req(2).id, req(3).id]) // 4 is the laptop's
  assert.equal((await w.runner.pass()).did, 'busy') // the adopted one counts
})
