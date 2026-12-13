import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { historyFrom, turnFromFile } from '../src/history.mjs'

const user = (content, extra = {}) => ({ type: 'user', timestamp: '2026-12-09T20:00:00Z', message: { role: 'user', content }, ...extra })
const said = (text) => ({ type: 'assistant', timestamp: '2026-12-09T20:00:05Z', message: { content: [{ type: 'text', text }] } })
const tool = (name) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input: {} }] } })
const result = () => ({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } })

test('a turn: what the owner said, then Claude\'s words joined (tool calls and results left out)', () => {
  const items = historyFrom([user('run the tests'), said('Running them.'), tool('Bash'), result(), said('All 22 pass.')])
  assert.deepEqual(items.map(i => [i.role, i.text]), [['you', 'run the tests'], ['claude', 'Running them.\n\nAll 22 pass.']])
})

test('voice messages lose their wrapping; the reply tool\'s words count as Claude\'s', () => {
  const items = historyFrom([
    user('<channel source="goblin-voice" message_id="p-1" source="phone" ts="x">\nwhat is the status\n</channel>', { isMeta: true, origin: { kind: 'channel' } }),
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__goblin-voice__reply', input: { speak: 'All green.', text: 'All green. 214 tests pass.' } }] } },
    result(),
    user('[goblin-voice message_id=p-2] and the deploy'),
    said('Deploy is live.'),
  ])
  assert.deepEqual(items.map(i => [i.role, i.text, i.via]), [
    ['you', 'what is the status', 'voice'], ['claude', 'All green. 214 tests pass.', undefined],
    ['you', 'and the deploy', 'voice'], ['claude', 'Deploy is live.', undefined],
  ])
})

test('meta rows, commands and reminders are not shown; a continuation summary is marked', () => {
  const items = historyFrom([
    user('<command-name>/compact</command-name>', { isMeta: true }),
    user('<system-reminder>x</system-reminder>', { isMeta: true }),
    user('This session is being continued from a previous conversation that ran out of context. Summary: …'),
    said('Picking up where we left off.'),
  ])
  assert.deepEqual(items.map(i => [i.role, i.kind]), [['note', 'continued'], ['claude', undefined]])
})

test('only the last N items are kept', () => {
  const rows = []
  for (let i = 0; i < 10; i++) rows.push(user(`q${i}`), said(`a${i}`))
  const items = historyFrom(rows, 4)
  assert.deepEqual(items.map(i => i.text), ['q8', 'a8', 'q9', 'a9'])
})

test('pictures sent through Goblinworks come back as addresses; pictures pasted elsewhere are counted', () => {
  const items = historyFrom([
    user('<channel source="goblin-voice" message_id="p-1">\nwhat is this\n\n[Images attached — open them with the Read tool: /st/uploads/demo/1-0.jpg]\n</channel>', { isMeta: true, origin: { kind: 'channel' } }),
    said('A ring.'),
    user([{ type: 'image', source: {} }, { type: 'text', text: 'and this one' }]),
  ], 60, p => p.startsWith('/st/uploads/') ? '/upload/' + p.slice('/st/uploads/'.length) : null)
  assert.deepEqual(items[0], { role: 'you', text: 'what is this', ts: '2026-12-09T20:00:00Z', via: 'voice', id: 'p-1', images: ['/upload/demo/1-0.jpg'] })
  assert.deepEqual([items[2].text, items[2].pasted], ['and this one', 1])
})

// The shape of a real row Claude Code writes for a message that arrives while a turn is running (text replaced).
const queued = (prompt, kind = 'channel') => ({
  parentUuid: 'a0000000-0000-4000-8000-000000000001', isSidechain: false, type: 'attachment',
  attachment: { type: 'queued_command', prompt, source_uuid: 'a0000000-0000-4000-8000-000000000002', delivery_id: 'a0000000-0000-4000-8000-000000000003',
    commandMode: 'prompt', origin: { kind, server: 'goblin-voice' }, timestamp: '2026-12-11T10:00:03Z', isMeta: true },
  uuid: 'a0000000-0000-4000-8000-000000000004', timestamp: '2026-12-11T10:00:03Z', userType: 'external', entrypoint: 'cli',
})

test('what he says while Claude is busy (a queued message) is shown, with its message id', () => {
  const items = historyFrom([
    user('<channel source="goblin-voice" message_id="p-1" source="phone" ts="x">\nfix the build\n</channel>', { isMeta: true, origin: { kind: 'channel' } }),
    said('On it.'),
    queued('<channel source="goblin-voice" message_id="p-2" source="phone" ts="x">\nand the tests\n</channel>'),
    said('Tests too.'),
    queued('<task-notification>x</task-notification>', 'task-notification'),
  ])
  assert.deepEqual(items.map(i => [i.role, i.text, i.id]), [['you', 'fix the build', 'p-1'], ['claude', 'On it.', undefined], ['you', 'and the tests', 'p-2'], ['claude', 'Tests too.', undefined]])
})

test('Claude\'s items carry the ids of their rows and reply calls, so the phone can match the hub\'s copy', () => {
  const items = historyFrom([
    user('[goblin-voice message_id=p-7] status'),
    { type: 'assistant', uuid: 'u-1', message: { content: [{ type: 'text', text: 'Checking.' }] } },
    { type: 'assistant', uuid: 'u-2', message: { content: [{ type: 'tool_use', id: 'toolu_1', name: 'mcp__goblin-voice__reply', input: { speak: 'All green.' } }] } },
    result(),
    { type: 'assistant', uuid: 'u-3', message: { content: [{ type: 'tool_use', id: 'toolu_2', name: 'Bash', input: {} }] } },
  ])
  assert.equal(items[0].id, 'p-7')
  assert.deepEqual(items[1].ids, ['u-1', 'u-2', 'toolu_1', 'u-3'])
})

test('a turn longer than the first tail read is still found: the hook reads further back until its start', async () => {
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const file = join(mkdtempSync(join(tmpdir(), 'gv-')), 't.jsonl')
  const rows = [user('old'), said('old answer'), user('run the long job')]
  for (let i = 0; i < 40; i++) rows.push(tool('Bash'), { type: 'user', message: { content: [{ type: 'tool_result', content: 'x'.repeat(500) }] } })
  rows.push({ ...said('All done.'), uuid: 'u-last' })
  writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
  assert.deepEqual(turnFromFile(file, '', 1024), { text: 'All done.', id: 'u-last' }, 'the first 1 KB holds no turn start')
  assert.equal(turnFromFile(join(file, '..', 'missing.jsonl'), 'x'), null)
})

test('a page before a time: the items older than it, the last N of them, and whether older ones remain', async () => {
  const { historyPage } = await import('../src/history.mjs')
  const { mkdtempSync, writeFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const file = join(mkdtempSync(join(tmpdir(), 'hist-')), 't.jsonl')
  const rows = []
  for (let i = 0; i < 10; i++) {
    const ts = `2026-12-11T10:${String(i).padStart(2, '0')}:00Z`
    rows.push({ ...user(`q${i}`), timestamp: ts }, { ...said(`a${i}`), timestamp: ts.replace(':00Z', ':30Z') })
  }
  writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
  const last = historyPage(file, { limit: 4 })
  assert.deepEqual([last.items.map(i => i.text), last.more], [['q8', 'a8', 'q9', 'a9'], true])
  const page = historyPage(file, { before: last.items[0].ts, limit: 4 })
  assert.deepEqual([page.items.map(i => i.text), page.more], [['q6', 'a6', 'q7', 'a7'], true])
  const first = historyPage(file, { before: '2026-12-11T10:02:00Z', limit: 4 })
  assert.deepEqual([first.items.map(i => i.text), first.more], [['q0', 'a0', 'q1', 'a1'], false])
  assert.deepEqual(historyPage(join(tmpdir(), 'no-such-file.jsonl')), { items: [], more: false })
})

test('paging back reads the transcript once per version, more only as needed, and never past the cap', async () => {
  const { historyPage, readTail } = await import('../src/history.mjs')
  const { mkdtempSync, writeFileSync, appendFileSync } = await import('node:fs')
  const { tmpdir } = await import('node:os')
  const { join } = await import('node:path')
  const file = join(mkdtempSync(join(tmpdir(), 'hist-')), 't.jsonl')
  const row = (i, pad) => JSON.stringify({ ...user(`q${i} ${'x'.repeat(pad)}`), timestamp: `2026-12-11T10:${String(i).padStart(2, '0')}:00Z` })
  writeFileSync(file, Array.from({ length: 40 }, (_, i) => row(i, 200)).join('\n') + '\n')
  const reads = []
  const read = (f, bytes) => { reads.push(bytes); return readTail(f, bytes) }
  const opts = { limit: 5, firstBytes: 1024, maxBytes: 4096, read }
  const a = historyPage(file, opts)
  const b = historyPage(file, { ...opts, before: a.items[0].ts })
  assert.deepEqual(b.items.map(i => i.text.split(' ')[0]), ['q30', 'q31', 'q32', 'q33', 'q34'])
  const c = historyPage(file, { ...opts, before: b.items[0].ts })
  assert.ok(reads.every(n => n <= 4096), `never more than the cap: ${reads}`)
  assert.equal(new Set(reads).size, reads.length, `each size read once: ${reads}`)
  assert.equal(c.more, false, 'the cap reached: nothing more is offered')
  const before = reads.length
  historyPage(file, opts)
  assert.equal(reads.length, before, 'unchanged file: from the cache')
  appendFileSync(file, row(41, 10) + '\n')
  assert.equal(historyPage(file, opts).items.at(-1).text, 'q41 xxxxxxxxxx')
  assert.ok(reads.length > before, 'a changed file is read again')
})

test('a typed line from a call keeps its message id (call=1 is not part of it)', () => {
  const items = historyFrom([user('[goblin-voice message_id=p-8 call=1] are you there')])
  assert.deepEqual([items[0].id, items[0].text, items[0].via], ['p-8', 'are you there', 'voice'])
})

test('the Stop hook reads back past an ask queued mid-turn to the owner\'s message (review, 2026-12-12)', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'turn-')), 't.jsonl')
  const rows = [
    { type: 'user', message: { role: 'user', content: '[goblin-voice message_id=p-1] check the build' } },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'x'.repeat(4000) }] } },
    { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', origin: { kind: 'channel' },
      prompt: '<channel source="goblin-voice" message_id="k-1" kind="ask" from="bolin">[Bolin asks] status?</channel>' } },
    { type: 'assistant', uuid: 'u-9', message: { content: [{ type: 'text', text: 'The build passes.' }] } },
  ]
  writeFileSync(file, rows.map(r => JSON.stringify(r)).join('\n') + '\n')
  // a first look small enough to hold only the queued ask and after
  assert.deepEqual(turnFromFile(file, '', 600), { text: 'The build passes.', id: 'u-9' })
})

test('a message typed while Claude worked shows as the owner\'s and starts a turn; a reply with blank text falls back to what it said', () => {
  const rows = [
    user('go'), { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__goblin-voice__reply', input: { text: '  ', speak: 'Going.' } }] } }, result(),
    { type: 'attachment', attachment: { type: 'queued_command', origin: { kind: 'human' }, prompt: [{ type: 'text', text: 'Continue' }] } },
    said('Continuing: done.'),
  ]
  const items = historyFrom(rows).map(i => [i.role, i.text])
  assert.deepEqual(items, [['you', 'go'], ['claude', 'Going.'], ['you', 'Continue'], ['claude', 'Continuing: done.']])
})
