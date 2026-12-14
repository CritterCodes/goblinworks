// S1c: the Goblinworks MCP — sign-in refused without a token, with a bad one or a withdrawn one; the hub's role checks
// passed on; each tool's happy path, against the hub's real API in this process (memory storage, a project repo).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer, request } from 'node:http'
import { connect as netConnect } from 'node:net'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync, readFileSync, statSync, existsSync, chmodSync, readdirSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createRequestsApi } from '../../devteam/src/api.mjs'
import { TokenBook, hubSecret } from '../../devteam/src/tokens.mjs'
import { RequestStore } from '../../devteam/src/store.mjs'
import { AnswerStore } from '../../devteam/src/answers.mjs'
import { readBoard } from '../../devteam/src/board.mjs'
import { openStorage, StorageError } from '../../devteam/src/storage/index.mjs'
import { createMcpHandler, createMcpHttpServer, viaOf, unspecified, clientAddress, addressKey } from '../src/server.mjs'
import { KnownTokens } from '../src/known.mjs'
import { createHash } from 'node:crypto'
import { hubClient, HubError } from '../src/hub.mjs'
import { INSTRUCTIONS } from '../src/tools.mjs'

const TOP = mkdtempSync(join(tmpdir(), 'gw-mcp-'))
const OWNER = 'o'.repeat(20) + 'wner-token-for-mcp-tests-0123456789'
const REGISTER = `# Open questions
**Kind:** register

## Open
| # | Question | Kind | Status | Defined in |
|---|---|---|---|---|
| Q1 | **Which licence?** MIT is likely. | owner | not asked yet | [goal](GOAL-A.md) |
| Q2 | **Who pays?** | team | open | [goal](GOAL-A.md) |

## Parked
| # | Question | Kind | Status | Defined in |
|---|---|---|---|---|
| Q3 | **A second app?** | owner | parked 2026-12-01 | [goal](GOAL-A.md) |
`
const CLOSED = '# C\n**Kind:** register\n\n| # | Question | Closed | Answer |\n|---|---|---|---|\n| Q10 | **The name?** | 2026-12-09 | *"Goblin Works"* |\n'

function repo() {
  const d = join(TOP, 'demo'); mkdirSync(d)
  const git = (...a) => execFileSync('git', a, { cwd: d, stdio: ['ignore', 'pipe', 'pipe'] })
  git('init', '-q', '-b', 'main'); git('config', 'user.email', 't@t'); git('config', 'user.name', 't')
  for (const [p, t] of Object.entries({ 'docs/OPEN-QUESTIONS.md': REGISTER, 'docs/CLOSED-QUESTIONS.md': CLOSED, 'docs/GOAL-A.md': '# A\n**Kind:** plan\n' })) {
    mkdirSync(dirname(join(d, p)), { recursive: true }); writeFileSync(join(d, p), t)
  }
  git('add', '-A'); git('commit', '-qm', 'docs')
  return d
}

let hub, mcp, book, closeAll, clock = 0   // clock: added to the MCP's time, to pass its sign-in cache
let bookBroken = null   // set: the token book's storage fails with this error (its words name the hub's files)
before(async () => {
  const dir = repo()
  const storage = await openStorage({ kind: 'memory' })
  // the hub's storage (S1f): tokens, requests and answers in one place; the book's can be broken on demand
  book = new TokenBook({ storage: () => (bookBroken ? Promise.reject(bookBroken) : storage) })
  const stores = new Map(), answers = new Map()
  const projects = [{ name: 'demo', dir }, { name: 'other', dir: null }]
  const api = createRequestsApi({
    book, secret: hubSecret(join(TOP, 'state', 'secret')), owner: { token: OWNER, name: 'The owner' },
    listProjects: () => projects,
    storeFor: (p) => {
      if (!projects.some((x) => x.name === p)) return null
      if (!stores.has(p)) stores.set(p, new RequestStore({ storage, project: p }))
      return stores.get(p)
    },
    boardFor: (p) => {
      const x = projects.find((y) => y.name === p)
      if (!x?.dir) return null
      if (!answers.has(p)) answers.set(p, new AnswerStore({ storage, project: p }))
      return { read: () => readBoard(x.dir), answers: answers.get(p) }
    },
  })
  const hs = createServer(async (req, res) => { if (!(await api(req, res, new URL(req.url, 'http://x')))) { res.writeHead(404); res.end() } })
  await new Promise((r) => hs.listen(0, '127.0.0.1', r))
  hub = `http://127.0.0.1:${hs.address().port}`
  const handle = createMcpHandler({ hubUrl: hub, now: () => Date.now() + clock })
  const ms = createServer((req, res) => { handle(req, res) })
  await new Promise((r) => ms.listen(0, '127.0.0.1', r))
  mcp = `http://127.0.0.1:${ms.address().port}`
  closeAll = () => { hs.close(); ms.close(); hs.closeAllConnections(); ms.closeAllConnections(); storage.close() }
})
const clients = []   // closed at the end even when a test fails, so a failure never hangs the run
after(async () => { for (const c of clients) await c.close().catch(() => {}); closeAll?.(); rmSync(TOP, { recursive: true, force: true }) })

const INIT = { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2025-06-18', capabilities: {}, clientInfo: { name: 'raw', version: '0' } } }
const raw = (token, { method = 'POST', body = INIT, path = '/mcp' } = {}) => fetch(`${mcp}${path}`, {
  method, headers: { 'content-type': 'application/json', accept: 'application/json, text/event-stream', ...(token ? { authorization: `Bearer ${token}` } : {}) },
  body: method === 'POST' ? JSON.stringify(body) : undefined,
})

async function connect(token, ua = 'TestApp/1.0') {
  const client = new Client({ name: 'test', version: '0' })
  clients.push(client)
  await client.connect(new StreamableHTTPClientTransport(new URL(`${mcp}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}`, 'user-agent': ua } } }))
  const call = async (name, args = {}) => {
    const r = await client.callTool({ name, arguments: args })
    return { error: !!r.isError, text: r.content[0].text, value: r.isError ? null : JSON.parse(r.content[0].text) }
  }
  return { client, call, close: () => client.close() }
}

test('sign-in: no token, a malformed one, an unknown one or a withdrawn one is refused 401 before any tool runs', async () => {
  for (const t of [null, 'nonsense', 'gw_000000000000_' + 'a'.repeat(32)]) {
    const r = await raw(t)
    assert.equal(r.status, 401, String(t))
    assert.match(r.headers.get('www-authenticate'), /^Bearer /)
  }
  const { token } = await book.issue({ name: 'Gone', role: 'filer' })
  assert.equal((await raw(token)).status, 200)
  await book.revoke('Gone')
  clock += 6_000   // past the few seconds a good sign-in is kept
  const r = await raw(token)
  assert.equal(r.status, 401); assert.match(r.headers.get('www-authenticate'), /invalid_token/)
  await assert.rejects(connect(token))
})

test('a token withdrawn while an app is connected is refused on its next call', async () => {
  const { token } = await book.issue({ name: 'Brief', role: 'filer' })
  const c = await connect(token)
  assert.equal((await c.call('list_projects')).error, false)
  await book.revoke('Brief')
  clock += 6_000
  await assert.rejects(c.call('list_projects'), /401|Unauthorized|withdrawn/i)
  await c.close().catch(() => {})
})

test('the hub down: 503, not a sign-in failure; only POST; /health; other paths 404', async (t) => {
  const down = createMcpHandler({ hubUrl: 'http://127.0.0.1:9' })
  const s = createServer((req, res) => { down(req, res) }); await new Promise((r) => s.listen(0, '127.0.0.1', r))
  t.after(() => { s.close(); s.closeAllConnections() })
  const r = await fetch(`http://127.0.0.1:${s.address().port}/mcp`, { method: 'POST', headers: { authorization: `Bearer ${OWNER}`, 'content-type': 'application/json' }, body: JSON.stringify(INIT) })
  assert.equal(r.status, 503)
  assert.equal((await raw(OWNER, { method: 'GET' })).status, 405)
  assert.equal((await raw(null, { method: 'GET', path: '/health' })).status, 200)
  assert.equal((await raw(OWNER, { path: '/elsewhere' })).status, 404)
})

test('the tools, and the spoken rules in the server\'s instructions, with no project\'s names', async () => {
  const c = await connect(OWNER)
  const names = (await c.client.listTools()).tools.map((t) => t.name).sort()
  assert.deepEqual(names, ['build_status', 'list_projects', 'list_questions', 'read_question', 'record_answer', 'request_build', 'take_back_answer'])
  const ins = c.client.getInstructions()
  assert.equal(ins, INSTRUCTIONS)
  for (const rule of [/one question at a time/i, /read your wording back/i, /clear yes/i, /their own words/i, /never suggest what they/i]) assert.match(ins, rule)
  await c.close()
})

test('the owner: projects, the board, an answer saved as theirs via the app, taken back; build this, and its status', async () => {
  const c = await connect(OWNER, 'Claude-User (+https://example.invalid)')
  const ps = (await c.call('list_projects')).value
  assert.deepEqual(ps, { you: { name: 'The owner', role: 'owner' }, projects: [{ name: 'demo', board: true }, { name: 'other', board: false }] })

  const open = (await c.call('list_questions', { project: 'demo' })).value
  assert.deepEqual(open.questions.map((q) => [q.id, q.title, q.answers, q.answeredByYou]), [['Q1', 'Which licence?', 0, false], ['Q2', 'Who pays?', 0, false]])
  assert.equal((await c.call('list_questions', { project: 'demo', include_parked: true })).value.questions.length, 3)

  const q1 = (await c.call('read_question', { project: 'demo', question_id: 'Q1' })).value.question
  assert.equal(q1.body, 'MIT is likely.'); assert.deepEqual(q1.answers, [])
  const closed = (await c.call('read_question', { project: 'demo', question_id: 'Q10' })).value.question
  assert.equal(closed.state, 'closed')

  const saved = (await c.call('record_answer', { project: 'demo', question_id: 'Q1', stance: 'agree', words: 'yeah MIT, go with it' })).value
  assert.equal(saved.saved, true); assert.equal(saved.answer.by, 'The owner'); assert.equal(saved.answer.words, 'yeah MIT, go with it')
  const after1 = (await c.call('list_questions', { project: 'demo' })).value.questions[0]
  assert.equal(after1.answers, 1); assert.equal(after1.answeredByYou, true)
  const onHub = await hubClient({ url: hub }).call(OWNER, 'GET', '/projects/demo/questions/Q1')
  assert.equal(onHub.question.answers[0].via, 'mcp:Claude-User')

  const back = (await c.call('take_back_answer', { project: 'demo', answer_id: saved.answer.id })).value
  assert.equal(back.takenBack, true)
  assert.deepEqual((await c.call('read_question', { project: 'demo', question_id: 'Q1' })).value.question.answers, [])
  assert.match((await c.call('take_back_answer', { project: 'demo', answer_id: saved.answer.id })).text, /already taken back/)

  const filed = (await c.call('request_build', { project: 'demo', words: 'Add a dark mode to the settings page' })).value
  assert.equal(filed.filed, true); assert.equal(filed.request.state, 'filed'); assert.equal(filed.request.by, 'The owner')
  const list = (await c.call('build_status', { project: 'demo' })).value
  assert.deepEqual(list.requests.map((r) => [r.n, r.state]), [[filed.request.n, 'filed']])
  const one = (await c.call('build_status', { project: 'demo', request: filed.request.n })).value.request
  assert.equal(one.words, 'Add a dark mode to the settings page'); assert.deepEqual(one.updates, [])

  assert.match((await c.call('read_question', { project: 'demo', question_id: 'Q99' })).text, /No question Q99/)
  assert.match((await c.call('list_questions', { project: 'other' })).text, /no questions board/)
  const bad = await c.client.callTool({ name: 'record_answer', arguments: { project: 'demo', question_id: 'Q1', stance: 'maybe', words: 'x' } })
  assert.equal(bad.isError, true)
  await c.close()
})

test('role checks are the hub\'s: a filer reads and files as itself but does not answer; a token stays in its projects', async () => {
  const { token } = await book.issue({ name: 'Sam', role: 'filer', projects: ['demo'] })
  const c = await connect(token)
  assert.deepEqual((await c.call('list_projects')).value, { you: { name: 'Sam', role: 'filer' }, projects: [{ name: 'demo', board: true }] })
  assert.equal((await c.call('list_questions', { project: 'demo' })).error, false)
  const no = await c.call('record_answer', { project: 'demo', question_id: 'Q2', stance: 'answer', words: 'the team pays' })
  assert.equal(no.error, true); assert.match(no.text, /^Not for this token: Answering is not for a filer token/)
  const filed = (await c.call('request_build', { project: 'demo', words: 'Fix the login page' })).value
  assert.equal(filed.request.by, 'Sam')
  // DECISIONS 99: a kind and a model may be named; a bad one is refused before the hub
  const checked = (await c.call('request_build', { project: 'demo', words: 'Review the login page', kind: 'check', model: 'claude-fable-5-2' })).value
  assert.equal(checked.request.kind, 'check'); assert.equal(checked.request.model, 'claude-fable-5-2')
  assert.equal((await c.call('request_build', { project: 'demo', words: 'x', kind: 'deploy' })).error, true)
  assert.equal((await c.call('request_build', { project: 'demo', words: 'x', model: 'two words' })).error, true)
  assert.match((await c.call('build_status', { project: 'other' })).text, /^Not for this token: .*not for other/)
  // DECISIONS 99: a request's detail says which model each session ran on, and where that came from
  const bench = hubClient({ url: hub })
  const rt = (await book.issue({ name: 'bench runner 99', role: 'runner', machine: 'bench99' })).token
  await bench.call(rt, 'POST', `/projects/demo/requests/${checked.request.n}/claim`, {})
  await bench.call(rt, 'POST', `/projects/demo/requests/${checked.request.n}/session`, { key: '0123456789abcdef', model: 'claude-fable-5-2', modelFrom: 'the request', kind: 'check', startedAt: '2026-12-14T20:00:00.000Z' })
  const shown = (await c.call('build_status', { project: 'demo', request: checked.request.n })).value.request
  assert.deepEqual(shown.sessions, [{ model: 'claude-fable-5-2', modelFrom: 'the request', kind: 'check', started: '2026-12-14T20:00:00.000Z', ended: null }])

  // the owner's answer is not a filer's to take back
  const o = await connect(OWNER)
  const ans = (await o.call('record_answer', { project: 'demo', question_id: 'Q2', stance: 'talk', words: 'not sure who pays, let us talk' })).value.answer
  assert.match((await c.call('take_back_answer', { project: 'demo', answer_id: ans.id })).text, /No answer .* of yours/)
  await o.close(); await c.close()

  const runner = (await book.issue({ name: 'bench runner', role: 'runner', machine: 'bench' })).token
  const r = await connect(runner)
  assert.match((await r.call('request_build', { project: 'demo', words: 'x' })).text, /^Not for this token: A runner files only ready-list rows/)
  await r.close()
})

test('via: the app\'s name from its User-Agent, kept to what the hub takes', () => {
  assert.equal(viaOf('Claude-User (+https://example.invalid)'), 'mcp:Claude-User')
  assert.equal(viaOf('claude-code/2.1.0 (cli)'), 'mcp:claude-code')
  assert.equal(viaOf(undefined), 'mcp')
  assert.equal(viaOf('  '), 'mcp')
  assert.equal(viaOf('"><script>'), 'mcp:script')
})

// ── review 1 ──────────────────────────────────────────────────────────────────────────────────────────────────────

/** An MCP in front of a fake hub: `answer(token, method, path)` gives the hub's answer or throws a HubError. */
async function fakeMcp(t, answer, { listen = '127.0.0.1', ...opts } = {}) {
  const calls = [], logged = []
  const fake = { url: 'http://fake', call: async (token, method, path, body) => { calls.push([method, path]); return answer(token, method, path, body) } }
  let time = 0
  const handle = createMcpHandler({ hub: fake, log: (m) => logged.push(m), now: () => time, ...opts })
  const s = createServer((req, res) => { handle(req, res) }); await new Promise((r) => s.listen(0, listen, r))
  t.after(() => { s.close(); s.closeAllConnections() })
  const port = s.address().port
  const send = (token, { headers = {}, body = INIT, method = 'POST', from = undefined } = {}) => new Promise((resolve, reject) => {
    const data = JSON.stringify(body)
    const r = request({ host: listen, port, path: '/mcp', method, localAddress: from, agent: false, headers: { host: `${listen}:${port}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'content-length': Buffer.byteLength(data), ...(token ? { authorization: `Bearer ${token}` } : {}), ...headers } }, (res) => {
      let text = ''; res.on('data', (c) => { text += c }); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text }))
    })
    r.on('error', reject); r.end(data)
  })
  return { calls, logged, send, port, handle, tick: (ms) => { time += ms } }
}
const ME = { you: { name: 'The owner', role: 'owner' }, projects: [{ name: 'demo', board: true }] }
const TOOL = (name, args) => ({ jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name, arguments: args } })

test('review 1: a hub that cannot serve says nothing of itself to callers (a broken token book); it is logged', async (t) => {
  const f = await fakeMcp(t, () => { throw new HubError(503, '/home/someone/.local/state/x/tokens.json is broken (Unexpected token)') })
  const r = await f.send('gw_000000000000_' + 'a'.repeat(32))
  assert.equal(r.status, 503)
  assert.doesNotMatch(r.text, /tokens\.json|someone|Unexpected/)
  assert.match(r.text, /can't serve just now/)
  assert.match(f.logged.join('\n'), /tokens\.json is broken/)

  // a tool's 5xx too
  const g = await fakeMcp(t, (tok, m, path) => { if (path === '/projects') return ME; throw new HubError(503, 'git could not read /srv/secret/repo') })
  const tr = await g.send('tok-1234567890', { body: TOOL('build_status', { project: 'demo' }) })
  assert.equal(tr.status, 200); assert.doesNotMatch(tr.text, /secret/); assert.match(tr.text, /can't serve just now/)
  assert.match(g.logged.join('\n'), /\/srv\/secret/)

  // and for real: the hub's token book broken (on the S1f storage, the storage cannot read it whole)
  bookBroken = new StorageError('broken', '/home/someone/.local/state/x/tokens is broken (Unexpected token)')
  try {
    const rr = await raw('gw_000000000000_' + 'b'.repeat(32))
    const text = await rr.text()
    assert.equal(rr.status, 503); assert.doesNotMatch(text, /tokens|state|someone|Unexpected/)
  } finally { bookBroken = null }
})

test('review 1: the hub\'s 429 is passed on as 429 with Retry-After, at sign-in and in a tool', async (t) => {
  const f = await fakeMcp(t, () => { throw new HubError(429, 'Too many reads in a minute; wait a little.') })
  const r = await f.send('tok-1234567890')
  assert.equal(r.status, 429); assert.ok(Number(r.headers['retry-after']) > 0)
  const g = await fakeMcp(t, (tok, m, path) => { if (path === '/projects') return ME; throw new HubError(429, 'Too many in a minute; wait a little.') })
  const tr = await g.send('tok-1234567890', { body: TOOL('build_status', { project: 'demo' }) })
  assert.match(tr.text, /wait/i); assert.match(tr.text, /"isError":true/)
})

test('review 1: a good sign-in is kept a few seconds per token, so a tool call costs one check; a withdrawn token stops after them', async (t) => {
  let live = true
  const f = await fakeMcp(t, (tok, m, path) => { if (!live) throw new HubError(401, 'withdrawn'); if (path === '/projects') return ME; return { questions: [], closed: 0, problems: [] } })
  for (let i = 0; i < 3; i++) assert.equal((await f.send('tok-1234567890', { body: TOOL('list_questions', { project: 'demo' }) })).status, 200)
  assert.equal(f.calls.filter(([, p]) => p === '/projects').length, 1)   // list_questions uses the sign-in's answer
  live = false
  assert.equal((await f.send('tok-1234567890')).status, 200)             // within the few seconds
  f.tick(6_000)
  assert.equal((await f.send('tok-1234567890')).status, 401)
})

test('review 1: Host and Origin are checked (DNS rebinding): this machine\'s names and the public address only', async (t) => {
  const f = await fakeMcp(t, () => ME, { publicUrl: 'https://mcp.example.com' })
  assert.equal((await f.send('tok-1234567890', { headers: { host: 'evil.example:' + f.port } })).status, 403)
  assert.equal((await f.send('tok-1234567890', { headers: { origin: 'http://evil.example' } })).status, 403)
  assert.equal(f.calls.length, 0)                                        // refused before the hub is asked
  for (const host of [`localhost:${f.port}`, `127.0.0.1:${f.port}`, 'mcp.example.com', 'MCP.example.com']) assert.equal((await f.send('tok-1234567890', { headers: { host } })).status, 200, host)
  assert.equal((await f.send('tok-1234567890', { headers: { host: 'mcp.example.com', origin: 'https://mcp.example.com' } })).status, 200)
})

test('review 1: the token is never in an error body; a token that is not plain text is refused 401, not "unreachable"', async (t) => {
  const secret = 'gw_000000000000_' + 'z'.repeat(32)
  const r = await raw(secret); const text = await r.text()
  assert.equal(r.status, 401); assert.equal(text.includes('zzzz'), false)
  const f = await fakeMcp(t, () => ME)
  const odd = await new Promise((resolve) => {
    const body = JSON.stringify(INIT)
    const c = netConnect(f.port, '127.0.0.1', () => c.end(Buffer.concat([Buffer.from(`POST /mcp HTTP/1.1\r\nHost: 127.0.0.1:${f.port}\r\nContent-Type: application/json\r\nAuthorization: Bearer `), Buffer.from([0x61, 0xff, 0x62]), Buffer.from(`\r\nContent-Length: ${body.length}\r\nConnection: close\r\n\r\n${body}`)])))
    let out = ''; c.on('data', (d) => { out += d }); c.on('end', () => resolve(out))
  })
  assert.match(odd, /^HTTP\/1\.1 401/)
  assert.equal(f.calls.length, 0)
})

test('review 1: a hub without GET /projects (not restarted, or no dev team piece) is said plainly', async (t) => {
  const f = await fakeMcp(t, () => { throw new HubError(404, 'No such address.') })
  const r = await f.send('tok-1234567890')
  assert.equal(r.status, 503); assert.match(r.text, /restart|dev team/)
})

test('review 1: an address that means every address is never listened on, however it is spelled', () => {
  for (const a of ['0.0.0.0', '::', '0:0:0:0:0:0:0:0', '::0', '::ffff:0.0.0.0', '::ffff:0:0', '0000::']) assert.equal(unspecified(a), true, a)
  for (const a of ['127.0.0.1', '::1', '100.64.0.1', 'fd7a:115c:a1e0::1']) assert.equal(unspecified(a), false, a)
})

// ── review 2 ──────────────────────────────────────────────────────────────────────────────────────────────────────

const good = (tok) => tok.startsWith('good-')
const slowHub = () => {
  let inflight = 0, peak = 0
  const answer = async (tok) => {
    inflight++; peak = Math.max(peak, inflight)
    await new Promise((r) => setTimeout(r, 20))
    inflight--
    if (!good(tok)) throw new HubError(401, 'unknown')
    return ME
  }
  return { answer, peak: () => peak }
}

test('review 2: junk tokens never lock real ones out: one unseen for over 5 s and one never seen both get in during a flood', async (t) => {
  const h = slowHub()
  const f = await fakeMcp(t, h.answer)                                    // the defaults
  assert.equal((await f.send('good-token-seen')).status, 200)
  f.tick(6_000)                                                           // its 5 s are over: it is asked about again
  const flood = Array.from({ length: 200 }, (_, i) => f.send(`junk-token-${i}xxxx`, { from: '127.0.0.2' }))
  const [seen, elsewhere, sameAddress] = await Promise.all([f.send('good-token-seen', { from: '127.0.0.2' }), f.send('good-token-fresh', { from: '127.0.0.3' }), f.send('good-token-new-on-flood', { from: '127.0.0.2' }), ...flood])
  assert.equal(seen.status, 200)                                          // known: never waits, whatever the flood
  assert.equal(elsewhere.status, 200)                                     // new, from another address: under its own limit
  assert.ok([200, 429].includes(sameAddress.status), String(sameAddress.status))   // new, from the flood's address: may wait it out
  assert.ok(h.peak() <= 4 + 1, `at most the slots for unknown tokens at the hub at once (and the known one): ${h.peak()}`)
  for (let i = 0; i < 40; i++) await f.send(`junk-again-${i}xxxx`)      // a long run of failures, one after another
  f.tick(6_000)
  assert.equal((await f.send('good-token-seen')).status, 200)
  assert.equal((await f.send('good-token-never-before')).status, 200)
})

test('review 2: a known token is still asked about every 5 s, so withdrawing it works; then it is unknown again', async (t) => {
  let live = true
  const f = await fakeMcp(t, (tok) => { if (!live) throw new HubError(401, 'withdrawn'); return ME })
  assert.equal((await f.send('good-token-w')).status, 200)
  f.tick(6_000); assert.equal((await f.send('good-token-w')).status, 200)
  assert.equal(f.calls.length, 2)
  live = false; f.tick(6_000)
  assert.equal((await f.send('good-token-w')).status, 401)
  f.tick(25 * 3600_000)                                                   // known lasts 24 h after the last good check
  live = true
  assert.equal((await f.send('good-token-w')).status, 200)
})

test('review 2: unknown tokens are checked a few at a time, the slot taken before the wait; past the queue, 429', async (t) => {
  const h = slowHub()
  const f = await fakeMcp(t, h.answer, { unknownMax: 3, unknownQueue: 10 })
  const rs = await Promise.all(Array.from({ length: 60 }, (_, i) => f.send(`junk-burst-${i}xxxx`)))
  assert.ok(h.peak() <= 3, `peak at the hub ${h.peak()}`)
  const by = {}; for (const r of rs) by[r.status] = (by[r.status] ?? 0) + 1
  // 3 checking and 10 waiting at a time; the rest refused at once, never reaching the hub (how many get a slot depends
  // on how the 60 arrive)
  assert.equal(by[401] + by[429], 60); assert.ok(by[429] >= 20, JSON.stringify(by))
  assert.ok(rs.filter((r) => r.status === 429).every((r) => Number(r.headers['retry-after']) > 0))
  assert.equal(f.calls.length, by[401])
})

test('review 2: Host may be the socket\'s own address and port (a proxy that rewrites it), and a default port is the same host', async (t) => {
  const f = await fakeMcp(t, () => ME, { listen: '127.0.0.2', publicUrl: 'https://mcp.example.com' })
  assert.equal((await f.send('tok-1234567890', { headers: { host: `127.0.0.2:${f.port}` } })).status, 200)
  const other = await f.send('tok-1234567890', { headers: { host: `127.0.0.3:${f.port}` } })
  assert.equal(other.status, 403); assert.match(other.text, /Host/)
  assert.equal((await f.send('tok-1234567890', { headers: { host: 'mcp.example.com:443', origin: 'https://mcp.example.com:443' } })).status, 200)
  assert.equal((await f.send('tok-1234567890', { headers: { host: 'mcp.example.com:8443' } })).status, 403)
  const p = await fakeMcp(t, () => ME, { publicUrl: 'http://mcp.example.com' })
  assert.equal((await p.send('tok-1234567890', { headers: { host: 'mcp.example.com:80' } })).status, 200)
})

// ── review 3 ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('review 3: one address holds at most a few unknown-token checks; another address still gets a place', async (t) => {
  const h = slowHub()
  const f = await fakeMcp(t, h.answer, { unknownPerAddress: 3 })
  const flood = await Promise.all(Array.from({ length: 30 }, (_, i) => f.send(`junk-addr-${i}xxxx`, { from: '127.0.0.2' })))
  const by = {}; for (const r of flood) by[r.status] = (by[r.status] ?? 0) + 1
  assert.ok(by[429] >= 20, JSON.stringify(by)); assert.equal(by[401] + by[429], 30)
  assert.equal((await f.send('good-token-other', { from: '127.0.0.3' })).status, 200)
})

test('review 3: the client\'s address is the socket\'s; a forwarded one only from a proxy named in GOBLIN_MCP_TRUST_PROXY', () => {
  const req = (remoteAddress, xff) => ({ socket: { remoteAddress }, headers: xff ? { 'x-forwarded-for': xff } : {} })
  assert.equal(clientAddress(req('::ffff:192.0.2.7', '198.51.100.1'), []), '192.0.2.7')
  assert.equal(clientAddress(req('127.0.0.1', '198.51.100.1'), []), '127.0.0.1')
  assert.equal(clientAddress(req('127.0.0.1', '198.51.100.1'), ['127.0.0.1']), '198.51.100.1')
  assert.equal(clientAddress(req('127.0.0.1', '203.0.113.5, 198.51.100.1'), ['127.0.0.1']), '198.51.100.1')   // the hop the proxy saw
  assert.equal(clientAddress(req('127.0.0.1', '203.0.113.5, 127.0.0.1'), ['127.0.0.1']), '203.0.113.5')
  assert.equal(clientAddress(req('127.0.0.1', 'nonsense'), ['127.0.0.1']), '127.0.0.1')
  assert.equal(clientAddress(req('127.0.0.1'), ['127.0.0.1']), '127.0.0.1')
})

test('review 3: known tokens are kept on disk (hashes only, private, 24 h) across a restart and shared with another process', async (t) => {
  const dir = mkdtempSync(join(TOP, 'known-'))
  const file = join(dir, 'state', 'known.json')
  // a hub that holds every junk-hold check until the test lets it go, so a slot stays taken as long as needed
  let open = () => {}, gate = new Promise((r) => { open = r })
  const h = { answer: async (tok) => { if (tok.startsWith('junk-hold')) { await gate; throw new HubError(401, 'unknown') } if (!good(tok)) throw new HubError(401, 'unknown'); return ME } }
  const reopen = () => { open(); gate = new Promise((r) => { open = r }) }
  const a = await fakeMcp(t, h.answer, { knownFile: file })
  const b = await fakeMcp(t, h.answer, { knownFile: file, unknownPerAddress: 1, unknownMax: 1, unknownQueue: 0 })   // the "second process", already running
  assert.equal((await a.send('good-token-persist')).status, 200)
  a.handle.flush()
  const text = readFileSync(file, 'utf8')
  assert.equal(text.includes('good-token-persist'), false)
  assert.equal(statSync(file).mode & 0o077, 0); assert.equal(statSync(dirname(file)).mode & 0o077, 0)
  // b: its one slot taken by a slow junk check, so only a known token gets in now
  const junk = b.send('junk-hold-xxxxxx', { from: '127.0.0.1' })
  await new Promise((r) => setTimeout(r, 5))
  assert.equal((await b.send('good-token-persist', { from: '127.0.0.1' })).status, 200)
  assert.equal((await b.send('good-token-never-xx', { from: '127.0.0.1' })).status, 429)
  reopen(); await junk
  // a restart: a new handler on the same file knows it too
  const c = await fakeMcp(t, h.answer, { knownFile: file, unknownMax: 1, unknownQueue: 0 })
  const junk2 = c.send('junk-hold-2xxxxx'); await new Promise((r) => setTimeout(r, 5))
  assert.equal((await c.send('good-token-persist')).status, 200)
  reopen(); await junk2
  // 24 h later the file's entry no longer counts
  const d = await fakeMcp(t, h.answer, { knownFile: file, unknownMax: 1, unknownQueue: 0, now: () => Date.now() + 25 * 3600_000 })
  const junk3 = d.send('junk-hold-3xxxxx'); await new Promise((r) => setTimeout(r, 5))
  assert.equal((await d.send('good-token-persist')).status, 429)
  reopen(); await junk3
  // a broken file is said in the log and read as empty, never a crash
  writeFileSync(file, '{ broken')
  const e = await fakeMcp(t, h.answer, { knownFile: file })
  assert.equal((await e.send('good-token-persist')).status, 200)
  assert.match(e.logged.join('\n'), /known/)
})

test('review 3: a waiter whose caller went away is not checked with the hub', async (t) => {
  const h = slowHub()
  const f = await fakeMcp(t, h.answer, { unknownMax: 1 })
  const first = f.send('junk-first-xxxx')
  await new Promise((r) => setTimeout(r, 2))
  await new Promise((resolve) => {   // a caller that gives up while waiting
    const data = JSON.stringify(INIT)
    const r = request({ host: '127.0.0.1', port: f.port, path: '/mcp', method: 'POST', agent: false, headers: { host: `127.0.0.1:${f.port}`, 'content-type': 'application/json', accept: 'application/json, text/event-stream', 'content-length': Buffer.byteLength(data), authorization: 'Bearer junk-gone-xxxxx' } })
    r.on('error', () => resolve()); r.end(data)
    setTimeout(() => { r.destroy(); resolve() }, 5)
  })
  await first
  await new Promise((r) => setTimeout(r, 60))
  assert.equal(f.calls.length, 1)
})

test('review 3: an unset ${VARIABLE} sent as the token is said as such, without asking the hub', async (t) => {
  const f = await fakeMcp(t, () => ME)
  const r = await f.send('${GOBLIN_MCP_TOKEN}')
  assert.equal(r.status, 401); assert.match(r.text, /GOBLIN_MCP_TOKEN.*not set/)
  assert.equal(f.calls.length, 0)
})

test('review 3: the HTTP server has a request deadline, a headers deadline and a cap on connections', () => {
  const s = createMcpHttpServer(() => {}, {})
  assert.equal(s.requestTimeout, 30_000); assert.equal(s.headersTimeout, 10_000); assert.equal(s.maxConnections, 256)
  const o = createMcpHttpServer(() => {}, { requestTimeoutMs: 5_000, headersTimeoutMs: 2_000, maxConnections: 10 })
  assert.equal(o.requestTimeout, 5_000); assert.equal(o.headersTimeout, 2_000); assert.equal(o.maxConnections, 10)
})

// ── review 4 ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('review 4: X-Forwarded-For is walked back unfiltered; an entry that is not a bare IP ends the walk at the socket\'s address', () => {
  const req = (xff) => ({ socket: { remoteAddress: '127.0.0.1' }, headers: { 'x-forwarded-for': xff } })
  const T = ['127.0.0.1']
  assert.equal(clientAddress(req('192.0.2.66, 203.0.113.9:5555'), T), '127.0.0.1')   // never the made-up 192.0.2.66
  assert.equal(clientAddress(req('unknown'), T), '127.0.0.1')
  assert.equal(clientAddress(req('192.0.2.66, unknown'), T), '127.0.0.1')
  assert.equal(clientAddress(req('[2001:db8::1]:443'), T), '127.0.0.1')
  assert.equal(clientAddress(req('192.0.2.66, 198.51.100.1, 127.0.0.1'), T), '198.51.100.1')
  assert.equal(clientAddress(req('2001:DB8::1'), T), '2001:db8::1')
})

test('review 4: GOBLIN_MCP_TRUST_PROXY is normalised, and a value that can never match is refused', () => {
  assert.throws(() => createMcpHandler({ hubUrl: 'http://127.0.0.1:9', trustProxy: ['proxy'] }), /TRUST_PROXY/)
  assert.throws(() => createMcpHandler({ hubUrl: 'http://127.0.0.1:9', trustProxy: ['127.0.0.1:8080'] }), /TRUST_PROXY/)
  assert.throws(() => createMcpHandler({ hubUrl: 'http://127.0.0.1:9', trustProxy: ['0.0.0.0'] }), /TRUST_PROXY/)
  createMcpHandler({ hubUrl: 'http://127.0.0.1:9', trustProxy: ['::FFFF:127.0.0.1', ' ::1 '] })
})

test('review 4: IPv6 callers are counted by their /64', () => {
  assert.equal(addressKey('2001:db8:1:2:3:4:5:6'), addressKey('2001:db8:1:2::9'))
  assert.notEqual(addressKey('2001:db8:1:2::1'), addressKey('2001:db8:1:3::1'))
  assert.equal(addressKey('192.0.2.7'), '192.0.2.7')
  assert.equal(addressKey('::1'), addressKey('::2'))
})

test('review 4: known.json keys are an HMAC under a secret made on first run, in its own private file', async (t) => {
  const dir = mkdtempSync(join(TOP, 'hmac-'))
  const f = await fakeMcp(t, () => ME, { knownFile: join(dir, 'known.json'), now: Date.now })
  assert.equal((await f.send('good-token-hmac')).status, 200); f.handle.flush()
  const key = join(dir, 'key')
  assert.ok(existsSync(key)); assert.equal(statSync(key).mode & 0o077, 0)
  const text = readFileSync(join(dir, 'known.json'), 'utf8')
  assert.equal(text.includes(createHash('sha256').update('good-token-hmac').digest('hex')), false)
  assert.equal(text.includes(createHash('sha256').update('goblinworks-mcp known\ngood-token-hmac').digest('hex')), false)
  const a = new KnownTokens({ file: join(dir, 'known.json') })
  const other = new KnownTokens({ file: join(mkdtempSync(join(TOP, 'hmac2-')), 'known.json') })
  assert.ok(a.has(a.keyOf('good-token-hmac')))
  assert.notEqual(a.keyOf('good-token-hmac'), other.keyOf('good-token-hmac'))   // another install, another key
})

test('review 4: a state folder, key or known file others may write (or read, for the key) is refused at start', () => {
  const mk = () => { const d = mkdtempSync(join(TOP, 'perm-')); new KnownTokens({ file: join(d, 'known.json') }).flush(); return d }
  let d = mk(); chmodSync(d, 0o777)
  assert.throws(() => new KnownTokens({ file: join(d, 'known.json') }), /others/)
  d = mk(); chmodSync(join(d, 'key'), 0o644)
  assert.throws(() => new KnownTokens({ file: join(d, 'known.json') }), /others/)
  d = mk(); writeFileSync(join(d, 'known.json'), '{"version":1,"known":{}}'); chmodSync(join(d, 'known.json'), 0o666)
  assert.throws(() => new KnownTokens({ file: join(d, 'known.json') }), /others/)
  d = mk(); writeFileSync(join(d, 'key'), 'not a key\n', { mode: 0o600 })
  assert.throws(() => new KnownTokens({ file: join(d, 'known.json') }), /key/)
})

test('review 4: a key removed by one copy stays removed when another copy writes; entries dated after now are clamped', () => {
  const d = mkdtempSync(join(TOP, 'gone-')), file = join(d, 'known.json')
  const A = new KnownTokens({ file }), B = new KnownTokens({ file })
  const k = A.keyOf('good-token-gone')
  A.add(k); A.flush()
  assert.ok(B.has(k))
  B.delete(k); B.flush()
  A.add(A.keyOf('good-token-other')); A.flush()   // A still holds k, from before B removed it
  assert.equal(new KnownTokens({ file }).has(k), false)
  assert.equal(A.has(k), false)
  // an entry from the future counts from now, never for longer than a day
  let now = Date.now()
  const C = new KnownTokens({ file, now: () => now })
  const fk = C.keyOf('good-token-future')
  const v = JSON.parse(readFileSync(file, 'utf8')); v.known[fk] = now + 1e12; writeFileSync(file, JSON.stringify(v), { mode: 0o600 })
  const D = new KnownTokens({ file, now: () => now })
  assert.ok(D.has(fk))
  now += 25 * 3600_000
  assert.equal(D.has(fk), false)
})

test('review 4: one address holds at most a few connections; another still gets in; silent sockets are cut within seconds', async (t) => {
  const s = createMcpHttpServer(async (req, res) => { res.writeHead(200); res.end('ok') }, { maxConnectionsPerAddress: 2, headersTimeoutMs: 1_000, requestTimeoutMs: 1_000 })
  await new Promise((r) => s.listen(0, '127.0.0.1', r))
  t.after(() => { s.close(); s.closeAllConnections() })
  const port = s.address().port
  const sock = (from) => { const c = netConnect({ port, host: '127.0.0.1', localAddress: from }); c.on('error', () => {}); c.gone = new Promise((r) => c.on('close', () => r(Date.now()))); return c }
  const held = [sock('127.0.0.2'), sock('127.0.0.2')]
  await new Promise((r) => setTimeout(r, 100))
  const third = sock('127.0.0.2')
  const cut = await Promise.race([third.gone.then(() => true), new Promise((r) => setTimeout(() => r(false), 500))])
  assert.equal(cut, true, 'a third connection from one address is closed')
  const ok = await new Promise((res) => { const q = request({ host: '127.0.0.1', port, path: '/', localAddress: '127.0.0.3', agent: false }, (r) => { r.resume(); res(r.statusCode) }); q.on('error', (e) => res(e.code)); q.end() })
  assert.equal(ok, 200)
  const t0 = Date.now()
  const closedAt = await Promise.race([Promise.all(held.map((c) => c.gone)), new Promise((r) => setTimeout(() => r(null), 5_000))])
  assert.ok(closedAt && Math.max(...closedAt) - t0 < 4_000, 'silent sockets closed within a few seconds')
})

// ── review 5 ──────────────────────────────────────────────────────────────────────────────────────────────────────

test('review 5: many copies starting at once on a fresh state folder all start, and all with the same key', async () => {
  const { spawn } = await import('node:child_process')
  const known = new URL('../src/known.mjs', import.meta.url).href
  const child = `import { KnownTokens } from '${known}'; try { const k = new KnownTokens({ file: process.argv[1] + '/known.json' }); console.log('ok ' + k.secret.toString('hex')) } catch (e) { console.log('REFUSED ' + e.message) }`
  for (let round = 0; round < 12; round++) {
    const dir = join(mkdtempSync(join(TOP, 'race-')), 'state')
    const outs = await Promise.all(Array.from({ length: 8 }, () => new Promise((res) => {
      let o = ''; const p = spawn(process.execPath, ['--input-type=module', '-e', child, dir]); p.stdout.on('data', (d) => { o += d }); p.on('close', () => res(o.trim()))
    })))
    assert.deepEqual(outs.filter((o) => !o.startsWith('ok ')), [], `round ${round}`)
    assert.equal(new Set(outs).size, 1, `round ${round}: one key`)
    assert.equal(readdirSync(dir).filter((f) => f.endsWith('.tmp')).length, 0)   // no temporary files left behind
  }
})

test('review 5: a key file that stays empty is refused (after one more look); only the state folder itself is made private', () => {
  const d = mkdtempSync(join(TOP, 'empty-'))
  writeFileSync(join(d, 'key'), '', { mode: 0o600 })
  assert.throws(() => new KnownTokens({ file: join(d, 'known.json') }), /key/)
  const top = mkdtempSync(join(TOP, 'parents-'))
  new KnownTokens({ file: join(top, 'a', 'b', 'state', 'known.json') })
  assert.equal(statSync(join(top, 'a', 'b', 'state')).mode & 0o777, 0o700)
  const umask = process.umask(); process.umask(umask)
  assert.equal(statSync(join(top, 'a')).mode & 0o777, 0o777 & ~umask)            // parents at the normal mode
  assert.equal(statSync(join(top, 'a', 'b')).mode & 0o777, 0o777 & ~umask)
})

// ── final check ───────────────────────────────────────────────────────────────────────────────────────────────────

test('final: on a filesystem without hard links the key is written directly', () => {
  for (const code of ['EPERM', 'ENOTSUP', 'ENOSYS', 'EXDEV']) {
    const d = mkdtempSync(join(TOP, 'nolink-'))
    const k = new KnownTokens({ file: join(d, 'known.json'), link: () => { throw Object.assign(new Error(code), { code }) } })
    assert.equal(readFileSync(join(d, 'key'), 'utf8').trim(), k.secret.toString('hex'), code)
    assert.equal(statSync(join(d, 'key')).mode & 0o077, 0)
    assert.deepEqual(readdirSync(d).filter((f) => f.endsWith('.tmp')), [])
  }
  const d = mkdtempSync(join(TOP, 'linkfail-'))
  assert.throws(() => new KnownTokens({ file: join(d, 'known.json'), link: () => { throw Object.assign(new Error('EIO'), { code: 'EIO' }) } }), /EIO/)
})

test('final: leftover key temporary files older than a minute are removed at start; newer ones are left', () => {
  const d = mkdtempSync(join(TOP, 'leftover-'))
  const old = join(d, 'key.123.abcd1234.tmp'), fresh = join(d, 'key.456.ef567890.tmp'), other = join(d, 'notes.tmp')
  for (const f of [old, fresh, other]) writeFileSync(f, 'x', { mode: 0o600 })
  const then = (Date.now() - 120_000) / 1000
  utimesSync(old, then, then); utimesSync(other, then, then)
  new KnownTokens({ file: join(d, 'known.json') })
  assert.equal(existsSync(old), false); assert.equal(existsSync(fresh), true); assert.equal(existsSync(other), true)
})

// ── PR #1 review (2026-12-10): "answered by you" from the hub's `yours` (the stored caller), never by display name ──
test('PR 1: answeredByYou follows the answer\'s yours: the owner\'s display name changed since, still theirs', async (t) => {
  const answers = [{ id: 'ans_000000000001', question: 'Q1', stance: 'agree', words: 'yes', byName: 'Old name', via: null, at: '2026-12-01T00:00:00.000Z', recorded: false, yours: true }]
  const board = { questions: [{ id: 'Q1', title: 'Which licence?', kind: 'question', state: 'open', status: '', answers }], closed: 0, problems: [] }
  const f = await fakeMcp(t, (tok, m, path) => (path === '/projects' ? { you: { name: 'New name', role: 'owner' }, projects: [{ name: 'demo', board: true }] } : board))
  const r = await f.send('tok-1234567890', { body: TOOL('list_questions', { project: 'demo' }) })
  assert.match(r.text, /answeredByYou\\": true/)
})

test('PR 1: a filer who has the owner\'s name has not answered what the owner answered', async () => {
  const o = await connect(OWNER)
  const before = (await o.call('list_questions', { project: 'demo' })).value.questions.find((q) => q.id === 'Q2').answers   // earlier tests may have left some
  const saved = (await o.call('record_answer', { project: 'demo', question_id: 'Q2', stance: 'agree', words: 'the owner pays' })).value
  try {
    const { token } = await book.issue({ name: 'The owner', role: 'filer' })
    const c = await connect(token)
    const q2 = (await c.call('list_questions', { project: 'demo' })).value.questions.find((q) => q.id === 'Q2')
    assert.equal(q2.answers, before + 1); assert.equal(q2.answeredByYou, false)
    assert.equal((await o.call('list_questions', { project: 'demo' })).value.questions.find((q) => q.id === 'Q2').answeredByYou, true)
    await c.close()
  } finally {
    await book.revoke('The owner').catch(() => {})
    await o.call('take_back_answer', { project: 'demo', answer_id: saved.answer.id }); await o.close()
  }
})
