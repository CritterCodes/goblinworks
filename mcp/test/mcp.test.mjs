// S1c: the Goblinworks MCP — sign-in refused without a token, with a bad one or a withdrawn one; the hub's role checks
// passed on; each tool's happy path, against the hub's real API in this process (memory storage, a project repo).
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { createServer } from 'node:http'
import { execFileSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { createRequestsApi } from '../../devteam/src/api.mjs'
import { TokenBook, hubSecret } from '../../devteam/src/tokens.mjs'
import { RequestStore } from '../../devteam/src/store.mjs'
import { AnswerStore } from '../../devteam/src/answers.mjs'
import { readBoard } from '../../devteam/src/board.mjs'
import { openStorage } from '../../devteam/src/storage/index.mjs'
import { createMcpHandler, viaOf } from '../src/server.mjs'
import { hubClient } from '../src/hub.mjs'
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

let hub, mcp, book, closeAll
before(async () => {
  const dir = repo()
  book = new TokenBook({ file: join(TOP, 'state', 'tokens.json') })
  const storage = await openStorage({ kind: 'memory' })
  const stores = new Map(), answers = new Map()
  const projects = [{ name: 'demo', dir }, { name: 'other', dir: null }]
  const api = createRequestsApi({
    book, secret: hubSecret(join(TOP, 'state', 'secret')), owner: { token: OWNER, name: 'The owner' },
    listProjects: () => projects,
    storeFor: (p) => {
      if (!projects.some((x) => x.name === p)) return null
      if (!stores.has(p)) stores.set(p, new RequestStore({ file: join(TOP, 'state', p, 'requests.json') }))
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
  const handle = createMcpHandler({ hubUrl: hub })
  const ms = createServer((req, res) => { handle(req, res) })
  await new Promise((r) => ms.listen(0, '127.0.0.1', r))
  mcp = `http://127.0.0.1:${ms.address().port}`
  closeAll = () => { hs.close(); ms.close(); hs.closeAllConnections(); ms.closeAllConnections(); for (const s of stores.values()) s.close() }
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
  const { token } = book.issue({ name: 'Gone', role: 'filer' })
  assert.equal((await raw(token)).status, 200)
  book.revoke('Gone')
  const r = await raw(token)
  assert.equal(r.status, 401); assert.match(r.headers.get('www-authenticate'), /invalid_token/)
  await assert.rejects(connect(token))
})

test('a token withdrawn while an app is connected is refused on its next call', async () => {
  const { token } = book.issue({ name: 'Brief', role: 'filer' })
  const c = await connect(token)
  assert.equal((await c.call('list_projects')).error, false)
  book.revoke('Brief')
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
  const { token } = book.issue({ name: 'Sam', role: 'filer', projects: ['demo'] })
  const c = await connect(token)
  assert.deepEqual((await c.call('list_projects')).value, { you: { name: 'Sam', role: 'filer' }, projects: [{ name: 'demo', board: true }] })
  assert.equal((await c.call('list_questions', { project: 'demo' })).error, false)
  const no = await c.call('record_answer', { project: 'demo', question_id: 'Q2', stance: 'answer', words: 'the team pays' })
  assert.equal(no.error, true); assert.match(no.text, /^Not for this token: Answering is not for a filer token/)
  const filed = (await c.call('request_build', { project: 'demo', words: 'Fix the login page' })).value
  assert.equal(filed.request.by, 'Sam')
  assert.match((await c.call('build_status', { project: 'other' })).text, /^Not for this token: .*not for other/)

  // the owner's answer is not a filer's to take back
  const o = await connect(OWNER)
  const ans = (await o.call('record_answer', { project: 'demo', question_id: 'Q2', stance: 'talk', words: 'not sure who pays, let us talk' })).value.answer
  assert.match((await c.call('take_back_answer', { project: 'demo', answer_id: ans.id })).text, /No answer .* of yours/)
  await o.close(); await c.close()

  const runner = book.issue({ name: 'bench runner', role: 'runner', machine: 'bench' }).token
  const r = await connect(runner)
  assert.match((await r.call('request_build', { project: 'demo', words: 'x' })).text, /^Not for this token: Filing is not for a runner token/)
  await r.close()
})

test('via: the app\'s name from its User-Agent, kept to what the hub takes', () => {
  assert.equal(viaOf('Claude-User (+https://example.invalid)'), 'mcp:Claude-User')
  assert.equal(viaOf('claude-code/2.1.0 (cli)'), 'mcp:claude-code')
  assert.equal(viaOf(undefined), 'mcp')
  assert.equal(viaOf('  '), 'mcp')
  assert.equal(viaOf('"><script>'), 'mcp:script')
})
