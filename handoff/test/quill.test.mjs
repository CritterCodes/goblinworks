// Quill, the advisor (DECISIONS 97): no states, reads the board, writes only messages (to bolin, owner or all), reviews
// and proposals; proposals stay pending until the owner settles them; Bolin's weekly reports; idempotent writes; the
// Goblinworks context from GitHub. Written before the code (the rule for anything touching rights).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { join } from 'node:path'
import { readFileSync } from 'node:fs'
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js'
import { openBoard, BoardError } from '../src/board.mjs'
import { loadConfig, findParty } from '../src/auth.mjs'
import { createHandoff } from '../src/server.mjs'
import { tmp, writeConfig, quillConfigObject, TOKENS, QUILL_TOKEN } from './helpers.mjs'

function setup() {
  const dir = tmp()
  const cfg = loadConfig(writeConfig(dir, quillConfigObject()))
  const board = openBoard({ file: join(dir, 'board.json'), workflow: cfg.workflow, parties: () => [...cfg.parties.keys()] })
  const p = (n) => cfg.parties.get(n)
  return { dir, cfg, board, bolin: p('bolin'), muse: p('muse'), owner: p('owner'), quill: p('quill') }
}
const refused = (fn, status, re) => assert.throws(fn, (e) => e instanceof BoardError && e.status === status && (!re || re.test(e.message)))

test('quill has its own token and no states: it may move nothing', () => {
  const { cfg, quill } = setup()
  assert.equal(findParty(cfg, QUILL_TOKEN).name, 'quill')
  assert.equal(quill.states.length, 0)
  for (const s of cfg.workflow.states) assert.equal(quill.may(s), false)
  assert.equal(quill.settle, false); assert.equal(quill.anyTransition, false); assert.equal(quill.ask, false); assert.equal(quill.report, false)
  for (const t of ['', 'quill', ...Object.values(TOKENS)]) assert.notEqual(findParty(cfg, t)?.name, 'quill')
})

test('sendTo must name parties (or all)', () => {
  const o = quillConfigObject(); o.parties.quill.sendTo = ['nobody']
  assert.throws(() => loadConfig(writeConfig(tmp(), o)), /sendTo/)
})

test('quill cannot put items, ask or settle decisions, settle proposals, post reports, or message muse', () => {
  const { board, bolin, quill, owner } = setup()
  board.put(bolin, 'pack-1', 'spec_ready', { title: 'Tiles' })
  refused(() => board.put(quill, 'pack-1', 'spec_ready', { title: 'Mine' }), 403)
  refused(() => board.put(quill, 'pack-2', 'spec_ready', {}), 403)
  refused(() => board.put(quill, 'pack-1', 'blocked', {}), 403)
  refused(() => board.addDecision(quill, 'pack-1', 'May I?'), 403)
  const d = board.addDecision(bolin, 'pack-1', 'Price?')
  refused(() => board.settle(quill, d.id, 'free'), 403)
  const p = board.submitProposal(quill, { title: 'Try bundles', body: 'Bundle three packs.' })
  refused(() => board.settleProposal(quill, p.id, { approve: true }), 403)
  refused(() => board.settleProposal(bolin, p.id, { approve: true }), 403)
  refused(() => board.submitReport(quill, { period: '2026-12-15..2026-12-21', metrics: {} }), 403)
  refused(() => board.send(quill, 'muse', 'hello'), 403)
  assert.equal(board.get('pack-1').fields.spec_ready.title, 'Tiles')
  assert.equal(board.decisions()[0].status, 'open')
  assert.equal(board.proposals()[0].status, 'pending')
  assert.equal(board.send(quill, 'bolin', 'hello Bolin').to, 'bolin')
  assert.equal(board.send(quill, 'all', 'hello all').to, 'all')
  assert.ok(owner)
})

test('cross-party writes are refused: a record is always the caller\'s, and only its own unread flags change', () => {
  const { board, bolin, quill } = setup()
  const m = board.send(bolin, 'owner', 'for the owner only')
  board.markRead(quill, [m.id])
  assert.equal(board.unread(quill).length, 0)
  const r = board.submitReview(quill, { title: 'T', findings: 'f', evidence: 'e', uncertainty: 'u', recommendations: 'r', by: 'bolin' })
  assert.equal(r.by, 'quill')
  const p = board.submitProposal(quill, { title: 'P', body: 'b', by: 'owner', status: 'approved' })
  assert.equal(p.by, 'quill'); assert.equal(p.status, 'pending')
})

test('reviews: stored with an id, actor, time and correlation id; listed for every party', () => {
  const { board, bolin, quill, muse } = setup()
  board.put(bolin, 'pack-1', 'spec_ready', {})
  const r = board.submitReview(quill, { item: 'pack-1', title: 'Week 1', findings: ['views up'], evidence: 'itch analytics', uncertainty: 'one week only', recommendations: ['try a bundle'] })
  assert.match(r.id, /^r\d+$/); assert.equal(r.by, 'quill'); assert.ok(r.at); assert.ok(r.correlation_id)
  assert.deepEqual(r.findings, ['views up'])
  assert.equal(board.reviews().length, 1)
  for (const p of [bolin, muse, quill]) assert.equal(board.reviews(p).length, 1)
  refused(() => board.submitReview(quill, { title: '' }), 400)
  assert.ok(board.log().some((e) => e.what === 'review' && e.id === r.id && e.correlation_id === r.correlation_id))
})

test('proposals stay pending until the owner approves or declines; the proposer hears', () => {
  const { board, quill, owner } = setup()
  const p = board.submitProposal(quill, { title: 'A pack a week', body: 'Ship one pack a week for a month.' })
  assert.equal(p.status, 'pending'); assert.ok(p.correlation_id)
  assert.deepEqual(board.proposals('pending').map((x) => x.id), [p.id])
  const s = board.settleProposal(owner, p.id, { approve: false, note: 'not yet' })
  assert.equal(s.status, 'declined'); assert.equal(s.settledBy, 'owner')
  refused(() => board.settleProposal(owner, p.id, { approve: true }), 409)
  assert.equal(board.proposals('pending').length, 0)
  assert.match(board.unread(quill).at(-1).text, /declined/)
})

test('reports: bolin and the owner post them; the observed, estimated and missing marks stay as written', () => {
  const { board, bolin, owner } = setup()
  const metrics = { views: { value: 120, mark: 'observed', source: 'itch dashboard' }, fees: { value: 1.2, mark: 'estimated' }, compute_usd: { value: null, mark: 'missing', why: 'no bill yet' } }
  const r = board.submitReport(bolin, { period: '2026-12-15..2026-12-21', metrics, notes: 'first week' })
  assert.deepEqual(r.metrics, metrics); assert.equal(r.by, 'bolin')
  board.submitReport(owner, { period: '2026-12-22..2026-12-28', metrics: { orders: { value: 0, mark: 'observed' } } })
  const latest = board.reports()
  assert.equal(latest[0].period, '2026-12-22..2026-12-28'); assert.deepEqual(latest[1].metrics, metrics)
  refused(() => board.submitReport(bolin, { period: '', metrics: {} }), 400)
  refused(() => board.submitReport(bolin, { period: 'w1', metrics: 'lots' }), 400)
})

test('idempotent writes: a retry with the same request_id returns the first record and adds nothing', () => {
  const { board, quill, bolin } = setup()
  const m1 = board.send(quill, 'bolin', 'hi', undefined, 'req-1')
  const m2 = board.send(quill, 'bolin', 'hi again', undefined, 'req-1')
  assert.equal(m2.id, m1.id); assert.equal(board.unread(bolin).length, 1)
  const r1 = board.submitReview(quill, { title: 'T', findings: 'f', request_id: 'req-2' })
  const r2 = board.submitReview(quill, { title: 'T2', findings: 'g', request_id: 'req-2' })
  assert.equal(r2.id, r1.id); assert.equal(r2.title, 'T'); assert.equal(board.reviews().length, 1)
  const p1 = board.submitProposal(quill, { title: 'P', body: 'b', request_id: 'req-3' })
  assert.equal(board.submitProposal(quill, { title: 'P', body: 'b', request_id: 'req-3' }).id, p1.id)
  assert.equal(board.proposals().length, 1)
  const k1 = board.submitReport(bolin, { period: 'w1', metrics: {}, request_id: 'req-4' })
  assert.equal(board.submitReport(bolin, { period: 'w1', metrics: {}, request_id: 'req-4' }).id, k1.id)
  // the same request_id for another kind of write is refused; another party's request_ids are its own
  refused(() => board.submitProposal(quill, { title: 'P', body: 'b', request_id: 'req-1' }), 409)
  assert.notEqual(board.send(bolin, 'owner', 'x', undefined, 'req-1').id, m1.id)
  refused(() => board.send(quill, 'bolin', 'x', undefined, 'bad id with spaces'), 400)
  const seq = board.log().length
  board.send(quill, 'bolin', 'hi', undefined, 'req-1')
  assert.equal(board.log().length, seq)
})

test('request_ids are kept per party for a day, not by count: a burst never evicts a recent one', () => {
  const dir = tmp()
  const cfg = loadConfig(writeConfig(dir, quillConfigObject()))
  let t = Date.parse('2026-12-14T00:00:00Z')
  const open = () => openBoard({ file: join(dir, 'board.json'), workflow: cfg.workflow, parties: () => [...cfg.parties.keys()],
    limits: { maxRequests: 5 }, now: () => new Date(t).toISOString() })
  let board = open()
  const quill = cfg.parties.get('quill'), bolin = cfg.parties.get('bolin')
  const first = board.send(quill, 'bolin', 'first', undefined, 'q-first')
  // another party's burst: with quill's below, past the old shared count of 5; quill's request_id stays
  for (let i = 0; i < 5; i++) { t += 1000; board.send(bolin, 'quill', `b${i}`, undefined, `b-${i}`) }
  // quill's own writes up to its limit within the day: still kept
  for (let i = 0; i < 4; i++) { t += 1000; board.send(quill, 'bolin', `q${i}`, undefined, `q-${i}`) }
  t += 3_600_000
  assert.equal(board.send(quill, 'bolin', 'first', undefined, 'q-first').id, first.id, 'a late retry still gets the first record')
  // one more new request_id from quill within the day: refused, never an eviction
  refused(() => board.send(quill, 'bolin', 'one too many', undefined, 'q-over'), 429, /request_id/)
  assert.ok(!board.unread(bolin).some((m) => m.text === 'one too many'))
  // a write without a request_id is not limited by this
  board.send(quill, 'bolin', 'plain')
  // kept across a restart
  board = open()
  assert.equal(board.send(quill, 'bolin', 'first', undefined, 'q-first').id, first.id)
  // past a day, the old ones are let go and new ones are taken again
  t += 24 * 3_600_000
  const again = board.send(quill, 'bolin', 'first', undefined, 'q-first')
  assert.notEqual(again.id, first.id, 'a retry after a day is a new write')
  board.send(quill, 'bolin', 'over is fine now', undefined, 'q-over')
})

test('the board file keeps reviews, proposals and reports across a restart', () => {
  const { dir, cfg, board, quill, bolin } = setup()
  board.submitReview(quill, { title: 'T', findings: 'f' })
  board.submitProposal(quill, { title: 'P', body: 'b' })
  board.submitReport(bolin, { period: 'w1', metrics: { a: 1 } })
  const again = openBoard({ file: join(dir, 'board.json'), workflow: cfg.workflow, parties: () => [...cfg.parties.keys()] })
  assert.equal(again.reviews().length, 1); assert.equal(again.proposals().length, 1); assert.equal(again.reports().length, 1)
  assert.ok(!readFileSync(join(dir, 'board.json'), 'utf8').includes('sha256'))
})

// --- over HTTP and MCP, with a fake GitHub ---

const DECISIONS_MD = ['# Decisions', '', ...Array.from({ length: 14 }, (_, i) => [`${i + 1}. **Decision ${i + 1}** (2026-12-${String(i + 1).padStart(2, '0')}). First line ${i + 1}.`, `    second line ${i + 1}`, `    third line ${i + 1}`, `    fourth line ${i + 1}`]).flat()].join('\n')

function fakeGitHub({ down = false } = {}) {
  const calls = []
  const f = async (url) => {
    calls.push(String(url))
    if (down) throw new Error('getaddrinfo ENOTFOUND')
    const u = String(url)
    const res = (status, body, type = 'text/plain') => new Response(typeof body === 'string' ? body : JSON.stringify(body), { status, headers: { 'content-type': type } })
    if (u.includes('/pulls')) return res(200, [{ number: 40, title: 'Quill joins', html_url: 'https://github.com/CritterCodes/goblinworks/pull/40', updated_at: '2026-12-14T10:00:00Z', body: 'long body', user: { login: 'x' } }], 'application/json')
    if (u.endsWith('docs/DECISIONS.md')) return res(200, DECISIONS_MD)
    if (u.endsWith('docs/OPEN-QUESTIONS.md')) return res(200, '# Open questions\n| Q2 | names? |')
    if (u.endsWith('docs/READY.md')) return res(200, '# Ready\n1. the next job')
    return res(404, 'no')
  }
  return { f, calls }
}

async function start({ github = fakeGitHub() } = {}) {
  const dir = tmp()
  const h = createHandoff({ configFile: writeConfig(dir, quillConfigObject()), dataFile: join(dir, 'board.json'), log: () => {}, fetch: github.f, guard: { rate: 1000, burst: 1000 } })
  await new Promise((r) => h.server.listen(0, '127.0.0.1', r))
  const url = `http://127.0.0.1:${h.server.address().port}`
  const clients = []
  const mcp = async (token) => {
    const c = new Client({ name: 'test', version: '0' })
    await c.connect(new StreamableHTTPClientTransport(new URL(`${url}/mcp`), { requestInit: { headers: { authorization: `Bearer ${token}` } } }))
    clients.push(c)
    return c
  }
  const api = async (method, path, token, body) => {
    const r = await fetch(url + path, { method, headers: { authorization: `Bearer ${token}`, ...(body ? { 'content-type': 'application/json' } : {}) }, body: body ? JSON.stringify(body) : undefined })
    return { status: r.status, json: await r.json().catch(() => null) }
  }
  return { h, url, mcp, api, github, close: async () => { for (const c of clients) await c.close(); h.server.closeAllConnections?.(); await new Promise((r) => h.server.close(r)) } }
}
const data = (r) => JSON.parse(r.content[0].text)
const call = (c, name, args = {}) => c.callTool({ name, arguments: args })

test('quill over MCP: reads the board, writes only its own records, and cannot reach anything else', async () => {
  const s = await start()
  try {
    const quill = await s.mcp(QUILL_TOKEN)
    const bolin = await s.mcp(TOKENS.bolin)
    const owner = await s.mcp(TOKENS.owner)
    const muse = await s.mcp(TOKENS.muse)
    await call(bolin, 'board_put', { id: 'pack-1', state: 'spec_ready', fields: { title: 'Tiles' } })
    const me = data(await call(quill, 'whoami'))
    assert.equal(me.name, 'quill'); assert.deepEqual(me.states, [])
    assert.equal(data(await call(quill, 'board_items')).items[0].id, 'pack-1')
    assert.equal(data(await call(quill, 'board_get', { id: 'pack-1' })).item.id, 'pack-1')
    assert.ok(Array.isArray(data(await call(quill, 'log')).log))
    assert.ok(Array.isArray(data(await call(quill, 'decisions_list')).decisions))
    for (const [name, args] of [
      ['board_put', { id: 'pack-1', state: 'blocked' }],
      ['board_put', { id: 'pack-9', state: 'spec_ready' }],
      ['decision_add', { item: 'pack-1', question: 'q' }],
      ['report_submit', { period: 'w1', metrics: {} }],
      ['message_send', { to: 'muse', text: 'hi' }],
    ]) assert.equal((await call(quill, name, args)).isError, true, `${name} should be refused`)
    const d = data(await call(bolin, 'decision_add', { item: 'pack-1', question: 'Price?' })).decision
    assert.equal((await call(quill, 'decision_settle', { id: d.id, answer: 'free' })).isError, true)
    const p = data(await call(quill, 'proposal_submit', { title: 'Bundles', body: 'Try a bundle.', request_id: 'p-1' })).proposal
    assert.equal(data(await call(quill, 'proposal_submit', { title: 'Bundles', body: 'Try a bundle.', request_id: 'p-1' })).proposal.id, p.id)
    assert.equal((await call(quill, 'proposal_settle', { id: p.id, approve: true })).isError, true)
    assert.equal(data(await call(owner, 'proposal_settle', { id: p.id, approve: true, note: 'go' })).proposal.status, 'approved')
    const rv = data(await call(quill, 'review_submit', { item: 'pack-1', title: 'Spec review', findings: 'ok', evidence: 'the spec', uncertainty: 'none', recommendations: 'ship' })).review
    assert.equal(rv.by, 'quill')
    assert.equal(data(await call(bolin, 'reviews_list')).reviews[0].id, rv.id)
    assert.equal(data(await call(muse, 'proposals_list')).proposals.length, 1)
    const sent = data(await call(quill, 'message_send', { to: 'bolin', text: 'test message from Quill', request_id: 'm-1' })).message
    await call(quill, 'message_send', { to: 'bolin', text: 'test message from Quill', request_id: 'm-1' })
    const inbox = data(await call(bolin, 'messages_unread')).messages.filter((m) => m.from === 'quill')
    assert.deepEqual(inbox.map((m) => m.id), [sent.id])
    await call(bolin, 'message_send', { to: 'quill', text: 'got it' })
    assert.equal(data(await call(quill, 'messages_unread')).messages.at(-1).text, 'got it')
    // nothing quill can read carries a token, a hash or the config
    const seen = []
    for (const name of ['whoami', 'board_items', 'log', 'decisions_list', 'reviews_list', 'proposals_list', 'messages_unread', 'get_business_metrics', 'get_context']) seen.push((await call(quill, name)).content[0].text)
    const all = seen.join('\n')
    for (const bad of ['sha256', ...Object.values(TOKENS), QUILL_TOKEN]) assert.ok(!all.includes(bad), `quill saw ${bad.slice(0, 12)}`)
    const tools = (await quill.listTools()).tools.map((t) => t.name)
    for (const t of ['get_context', 'get_business_metrics', 'review_submit', 'proposal_submit', 'reviews_list', 'proposals_list']) assert.ok(tools.includes(t), t)
  } finally { await s.close() }
})

test('quill over the JSON API (as through its socket proxy): reads, writes its own records, nothing else', async () => {
  const s = await start()
  try {
    assert.equal((await s.api('GET', '/api/items', QUILL_TOKEN)).status, 200)
    assert.equal((await s.api('PUT', '/api/items/x', QUILL_TOKEN, { state: 'spec_ready' })).status, 403)
    assert.equal((await s.api('POST', '/api/decisions', QUILL_TOKEN, { item: 'x', question: 'q' })).status, 403)
    assert.equal((await s.api('POST', '/api/messages', QUILL_TOKEN, { to: 'muse', text: 'hi' })).status, 403)
    const m1 = await s.api('POST', '/api/messages', QUILL_TOKEN, { to: 'bolin', text: 'hi', request_id: 'q-1' })
    const m2 = await s.api('POST', '/api/messages', QUILL_TOKEN, { to: 'bolin', text: 'hi', request_id: 'q-1' })
    assert.equal(m1.json.message.id, m2.json.message.id)
    const p = await s.api('POST', '/api/proposals', QUILL_TOKEN, { title: 'P', body: 'b' })
    assert.equal(p.json.proposal.status, 'pending')
    assert.equal((await s.api('POST', `/api/proposals/${p.json.proposal.id}/settle`, QUILL_TOKEN, { approve: true })).status, 403)
    assert.equal((await s.api('POST', `/api/proposals/${p.json.proposal.id}/settle`, TOKENS.bolin, { approve: true })).status, 403)
    assert.equal((await s.api('POST', `/api/proposals/${p.json.proposal.id}/settle`, TOKENS.owner, { approve: true })).json.proposal.status, 'approved')
    assert.equal((await s.api('POST', '/api/reviews', QUILL_TOKEN, { title: 'T', findings: ['a', 'b'] })).json.review.by, 'quill')
    const me = await s.api('GET', '/api/me', QUILL_TOKEN)
    assert.deepEqual(me.json.states, []); assert.ok(!JSON.stringify(me.json).includes('sha256'))
  } finally { await s.close() }
})

test('reports over the JSON API, read back by get_business_metrics', async () => {
  const s = await start()
  try {
    const metrics = { listings: { value: 3, mark: 'observed' }, revenue_usd: { value: null, mark: 'missing' } }
    let r = await s.api('POST', '/api/reports', TOKENS.bolin, { period: '2026-12-15..2026-12-21', metrics, notes: 'first', request_id: 'wk-51' })
    assert.equal(r.status, 200)
    assert.equal((await s.api('POST', '/api/reports', TOKENS.muse, { period: 'w', metrics: {} })).status, 403)
    r = await s.api('GET', '/api/reports', TOKENS.muse)
    assert.deepEqual(r.json.reports[0].metrics, metrics)
    const quill = await s.mcp(QUILL_TOKEN)
    assert.deepEqual(data(await call(quill, 'get_business_metrics')).reports[0].metrics, metrics)
  } finally { await s.close() }
})

test('get_context: open PRs, the last 10 decisions, open questions and READY from GitHub, cached; open items and pending proposals', async () => {
  const s = await start()
  try {
    await s.api('PUT', '/api/items/pack-1', TOKENS.bolin, { state: 'spec_ready', fields: { title: 'Tiles' } })
    await s.api('POST', '/api/proposals', TOKENS.bolin, { title: 'P', body: 'b' })
    const c = (await s.api('GET', '/api/context', TOKENS.muse)).json
    const gw = c.goblinworks
    assert.equal(gw.repo, 'CritterCodes/goblinworks')
    assert.deepEqual(gw.pulls.value, [{ number: 40, title: 'Quill joins', url: 'https://github.com/CritterCodes/goblinworks/pull/40', updated: '2026-12-14T10:00:00Z' }])
    assert.equal(gw.decisions.value.length, 10)
    assert.equal(gw.decisions.value[0].number, 14); assert.equal(gw.decisions.value[9].number, 5)
    assert.match(gw.decisions.value[0].heading, /Decision 14/)
    assert.match(gw.decisions.value[0].text, /second line 14/)
    assert.match(gw.openQuestions.value, /Q2/); assert.match(gw.ready.value, /next job/)
    assert.deepEqual(c.board.openItems.map((i) => i.id), ['pack-1'])
    assert.equal(c.board.pendingProposals.length, 1)
    const n = s.github.calls.length
    await s.api('GET', '/api/context', TOKENS.muse)
    assert.equal(s.github.calls.length, n, 'a second call within 10 minutes is served from the cache')
  } finally { await s.close() }
})

test('get_context when GitHub cannot be reached: marked missing, no failure', async () => {
  const s = await start({ github: fakeGitHub({ down: true }) })
  try {
    const r = await s.api('GET', '/api/context', TOKENS.bolin)
    assert.equal(r.status, 200)
    for (const k of ['pulls', 'decisions', 'openQuestions', 'ready']) assert.ok(r.json.goblinworks[k].missing, k)
    assert.ok(Array.isArray(r.json.board.openItems))
  } finally { await s.close() }
})

test('review of #37: callers at once share one fetch; a board file with an odd request entry still loads', async () => {
  const gh = fakeGitHub()
  const { contextReader } = await import('../src/context.mjs')
  const read = contextReader({ context: { repo: 'CritterCodes/goblinworks', branch: 'main' }, fetch: gh.f })
  await Promise.all([read(), read(), read()])
  assert.equal(gh.calls.length, 4)
  const { dir, cfg, board, quill } = setup()
  board.send(quill, 'bolin', 'hi', undefined, 'q-1')
  const f = join(dir, 'board.json')
  const raw = JSON.parse(readFileSync(f, 'utf8')); raw.requests['quill:q-2'] = null
  const { writeFileSync } = await import('node:fs'); writeFileSync(f, JSON.stringify(raw))
  const again = openBoard({ file: f, workflow: cfg.workflow, parties: () => [...cfg.parties.keys()] })
  assert.equal(again.send(quill, 'bolin', 'x', undefined, 'q-2').text, 'x')
})
