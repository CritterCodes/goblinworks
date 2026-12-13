// Job 2d: how a build session reports.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { spawn } from 'node:child_process'
import { fileURLToPath } from 'node:url'
import { parseArgs } from '../src/reportArgs.mjs'

const ID = 'req_0a1b2c3d4e5f'
const BIN = fileURLToPath(new URL('../bin/report.mjs', import.meta.url))

test('the words a session says become what the hub is sent', () => {
  assert.deepEqual(parseArgs([ID, 'working', 'Picked up — tests first']), { id: ID, body: { state: 'working', words: 'Picked up — tests first' } })
  assert.deepEqual(parseArgs([ID, 'ready', 'Done; pull request #4', 'abc1234']), { id: ID, body: { state: 'ready', words: 'Done; pull request #4', commit: 'abc1234' } })
  assert.deepEqual(parseArgs([ID, 'blocked', 'Which tab?']).body, { state: 'blocked', words: 'Which tab?', stop: { for: 'owner' } })
  assert.deepEqual(parseArgs([ID, 'blocked', 'Needs 12 first', '--waiting-on', '12']).body.stop, { for: 'waiting', onRequest: 12 })
  assert.deepEqual(parseArgs([ID, 'blocked', 'Needs #34', '--waiting-on=#34']).body.stop, { for: 'waiting', onPull: 34 })
})

test('a wrong command is said plainly, before anything is sent', () => {
  for (const [argv, re] of [
    [[], /request id/], [['12', 'working', 'x'], /request id/], [[ID, 'shipped', 'x', 'abc1234'], /state/], [[ID, 'shipping', 'x'], /state/],
    [[ID, 'working', ' '], /say what/], [[ID, 'ready', 'done'], /commit sha/], [[ID, 'working', 'two', 'words', 'unquoted'], /too many|not a commit/],
    [[ID, 'working', 'two', 'words'], /only ready carries a commit/], [[ID, 'ready', 'two', 'words'], /not a commit/], [[ID, 'working', 'x', '--waiting-on', '3'], /goes with blocked/],
    [[ID, 'blocked', 'x', '--waiting-on'], /needs/], [[ID, 'blocked', 'x', '--waiting-on', 'soon'], /request number/], [[ID, 'blocked', 'x', '--waiting-on', '0'], /request number/],
    [[ID, 'working', 'x', '--force'], /unknown option/],
  ]) assert.match(parseArgs(argv).error ?? '', re, argv.join(' '))
  assert.match(parseArgs([ID, 'working', 'x'], { GOBLIN_REQUEST_ID: 'req_ffffffffffff' }).error, /this session builds req_ffffffffffff/)
})

// The command end to end, against a stand-in hub.
function hub(answer) {
  const seen = []
  const server = createServer((req, res) => {
    let body = ''
    req.on('data', (d) => { body += d })
    req.on('end', () => { seen.push({ url: req.url, auth: req.headers.authorization, body: JSON.parse(body || 'null') }); const [code, json] = answer(seen.length); res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(json)) })
  })
  return new Promise((r) => server.listen(0, '127.0.0.1', () => r({ server, seen, url: `http://127.0.0.1:${server.address().port}/projects/demo` })))
}
const report = (argv, env) => new Promise((resolve) => {
  const k = spawn(process.execPath, [BIN, ...argv], { env: { PATH: process.env.PATH, GOBLIN_REPORT_WAIT_MS: '20', ...env } })
  let out = '', err = ''
  k.stdout.on('data', (d) => { out += d }); k.stderr.on('data', (d) => { err += d })
  const t = setTimeout(() => k.kill(), 20_000)
  k.on('close', (code) => { clearTimeout(t); resolve({ code, out, err }) })
})

test('a report reaches the hub, with the token, at the request\'s address', async () => {
  const h = await hub(() => [200, { request: { n: 3, state: 'working' } }])
  try {
    const r = await report([ID, 'working', 'Picked up'], { GOBLIN_HUB_URL: `${h.url}/`, GOBLIN_HUB_TOKEN: 'tok', GOBLIN_REQUEST_ID: ID })
    assert.equal(r.code, 0, r.err); assert.match(r.out, /request 3 is working/)
    assert.deepEqual(h.seen, [{ url: `/projects/demo/requests/${ID}/report`, auth: 'Bearer tok', body: { state: 'working', words: 'Picked up' } }])
  } finally { h.server.close() }
})

test('a refusal is said with its reason and not tried again; a hub that is down is tried a few times', async () => {
  const no = await hub(() => [409, { error: 'It has not been picked up yet: report working first.' }])
  try {
    const r = await report([ID, 'ready', 'done', 'abc1234'], { GOBLIN_HUB_URL: no.url, GOBLIN_HUB_TOKEN: 'tok' })
    assert.equal(r.code, 3); assert.match(r.err, /refused it \(409\): It has not been picked up yet/); assert.equal(no.seen.length, 1)
  } finally { no.server.close() }
  const flaky = await hub((n) => (n < 3 ? [503, { error: 'busy' }] : [200, { request: { n: 3, state: 'blocked' } }]))
  try {
    const r = await report([ID, 'blocked', 'Which tab?'], { GOBLIN_HUB_URL: flaky.url, GOBLIN_HUB_TOKEN: 'tok' })
    assert.equal(r.code, 0, r.err); assert.equal(flaky.seen.length, 3)
  } finally { flaky.server.close() }
  const down = await report([ID, 'working', 'x'], { GOBLIN_HUB_URL: 'http://127.0.0.1:9/projects/demo', GOBLIN_HUB_TOKEN: 'tok', GOBLIN_REPORT_TRIES: '2' })
  assert.equal(down.code, 4); assert.match(down.err, /could not reach the hub/)
  const unset = await report([ID, 'working', 'x'], {})
  assert.equal(unset.code, 2); assert.match(unset.err, /GOBLIN_HUB_URL/)
})

// Review 1 of job 2d.
test('the forms the prompt gives work through a real shell; words may start with a dash', async () => {
  const h = await hub(() => [200, { request: { n: 3, state: 'blocked' } }])
  try {
    // A10: never the GOBLIN_* settings these tests run under (inside a build session, its own request's)
    const env = { ...Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GOBLIN_'))), GOBLIN_HUB_URL: h.url, GOBLIN_HUB_TOKEN: 'tok', GOBLIN_REPORT_WAIT_MS: '20' }
    const sh = (line) => new Promise((resolve) => { const k = spawn('bash', ['-c', line], { env }); let stderr = ''; k.stderr.on('data', (d) => { stderr += d }); k.on('close', (status) => resolve({ status, stderr })) })
    assert.equal((await sh(`node ${BIN} ${ID} blocked 'needs it' --waiting-on='#34'`)).status, 0)
    assert.equal((await sh(`node ${BIN} ${ID} blocked 'needs it' --waiting-on=12`)).status, 0)
    assert.equal((await sh(`node ${BIN} ${ID} blocked 'can'\\''t tell which tab'`)).status, 0)
    assert.deepEqual(h.seen.map((x) => x.body.stop), [{ for: 'waiting', onPull: 34 }, { for: 'waiting', onRequest: 12 }, { for: 'owner' }])
    assert.equal(h.seen[2].body.words, "can't tell which tab")
    const bad = await sh(`node ${BIN} ${ID} blocked 'needs it' --waiting-on #34`)
    assert.equal(bad.status, 2); assert.match(bad.stderr, /'#34'/)
  } finally { h.server.close() }
  assert.equal(parseArgs([ID, 'working', '-x flag removed']).body.words, '-x flag removed')
  assert.deepEqual(parseArgs([ID, 'blocked', '--waiting-on', '12', 'needs 12']).body, { state: 'blocked', words: 'needs 12', stop: { for: 'waiting', onRequest: 12 } })
})

test('every try carries one report id; 429 is tried again; a refused token is said as such; the token is never printed', async () => {
  const h = await hub((n) => (n === 1 ? [429, { error: 'slow down' }] : n === 2 ? [401, { error: 'no' }] : [200, {}]))
  try {
    const r = await report([ID, 'working', 'x'], { GOBLIN_HUB_URL: h.url, GOBLIN_HUB_TOKEN: 'sekrit-token' })
    assert.equal(r.code, 3); assert.match(r.err, /did not take this session's token \(401\)/)
    assert.equal(h.seen.length, 2)
    assert.doesNotMatch(r.out + r.err, /sekrit-token/)
  } finally { h.server.close() }
  const seenIds = []
  const server = createServer((req, res) => { seenIds.push(req.headers['x-report-id']); req.resume(); req.on('end', () => { res.writeHead(seenIds.length < 3 ? 503 : 200); res.end('{}') }) })
  await new Promise((r) => server.listen(0, '127.0.0.1', r))
  try {
    const r = await report([ID, 'working', 'x'], { GOBLIN_HUB_URL: `http://127.0.0.1:${server.address().port}/projects/demo`, GOBLIN_HUB_TOKEN: 't' })
    assert.equal(r.code, 0, r.err); assert.equal(seenIds.length, 3); assert.equal(new Set(seenIds).size, 1); assert.match(seenIds[0], /^[0-9a-f]{16}$/)
  } finally { server.close() }
})

test('a hub address that is not http(s) is said at once; a password in it is never printed', async () => {
  const r = await report([ID, 'working', 'x'], { GOBLIN_HUB_URL: 'hub:8790/p', GOBLIN_HUB_TOKEN: 't' })
  assert.equal(r.code, 2); assert.match(r.err, /not an http/)
  const p = await report([ID, 'working', 'x'], { GOBLIN_HUB_URL: 'http://u:pw-secret@127.0.0.1:9/p', GOBLIN_HUB_TOKEN: 't', GOBLIN_REPORT_TRIES: '1' })
  assert.equal(p.code, 2); assert.match(p.err, /user or password/); assert.doesNotMatch(p.err, /pw-secret/)
})

test('what the command sends is what the store takes', async (t) => {
  const { RequestStore } = await import('../src/store.mjs')
  const { openStorage } = await import('../src/storage/index.mjs')
  const storage = await openStorage({ kind: 'memory' })
  t.after(() => storage.close())
  const s = new RequestStore({ storage, project: 'demo' })
  const r = await s.file({ words: 'x', byName: 'a' }); await s.claim(r.id, { machine: 'box' })
  for (const argv of [[r.id, 'working', 'step'], [r.id, 'blocked', 'Which?'], [r.id, 'blocked', 'needs', '--waiting-on=#4'], [r.id, 'ready', 'done', 'abc1234']]) {
    const p = parseArgs(argv); assert.ok(!p.error, p.error)
    assert.equal((await s.report(p.id, p.body)).state, argv[1])
  }
})
