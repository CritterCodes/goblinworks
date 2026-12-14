// The chat history in the storage layer (DECISIONS 56, 2026-12-11): one list per session keyed by stable ids, followed
// from the transcript, with the hub's own writes merged by id; one folded tool line per turn; pages and search.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, appendFileSync, readFileSync, readdirSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { chatItemsFrom, toolSummary, ChatLog } from '../src/chat.mjs'
import { filesAdapter, memoryAdapter } from '../src/chat-files.mjs'
import { mongoAdapter, chatAdapterFromEnv, mergeFiles } from '../src/chat-mongo.mjs'

const T = n => `2026-12-11T10:${String(n).padStart(2, '0')}:00.000Z`
const user = (uuid, text, n) => ({ type: 'user', uuid, timestamp: T(n), message: { content: text } })
const voice = (id, text, n, uuid = `row-${id}`) => user(uuid, `<channel source="goblin-voice" message_id="${id}">${text}</channel>`, n)
const said = (uuid, text, n) => ({ type: 'assistant', uuid, timestamp: T(n), message: { content: [{ type: 'text', text }] } })
const tool = (uuid, id, name, input, n) => ({ type: 'assistant', uuid, timestamp: T(n), message: { content: [{ type: 'tool_use', id, name, input }] } })
const result = (uuid, n) => ({ type: 'user', uuid, timestamp: T(n), message: { content: [{ type: 'tool_result', tool_use_id: 'x', content: 'ok' }] } })
const reply = (uuid, id, text, n) => tool(uuid, id, 'mcp__goblin-voice__reply', { speak: text, text }, n)
const jsonl = rows => rows.map(r => JSON.stringify(r) + '\n').join('')
const shown = items => items.map(i => [i.role, i.text])

test('a turn: his words, each text block, the reply, and one folded tool line that grows', () => {
  const turn = { tools: null }
  const items = chatItemsFrom([
    voice('p-1', 'fix the build', 0),
    said('a1', 'Looking.', 1),
    tool('a2', 'tu-1', 'Bash', { command: 'npm test', description: 'Run the tests' }, 2), result('r1', 2),
    tool('a3', 'tu-2', 'Edit', { file_path: '/x/src/a.mjs' }, 3), result('r2', 3),
    tool('a4', 'tu-3', 'Bash', { command: 'npm test' }, 4), result('r3', 4),
    { type: 'assistant', uuid: 's1', isSidechain: true, timestamp: T(4), message: { content: [{ type: 'text', text: 'an agent' }] } },
    reply('a5', 'tu-4', 'Fixed; all pass.', 5),
    said('a6', 'Done.', 6),
  ], turn)
  const last = new Map(items.map(i => [i.id, i]))
  assert.deepEqual([...last.values()].map(i => [i.id, i.role]),
    [['p-1', 'you'], ['a1', 'claude'], ['tools-tu-1', 'tools'], ['tu-4', 'claude'], ['a6', 'claude']])
  assert.equal(last.get('a6').hidden, true)   // the words after the reply restate it (2026-12-12)
  assert.equal(last.get('a1').hidden, undefined)
  const line = last.get('tools-tu-1')
  assert.equal(line.text, 'ran 2 commands, edited 1 file')
  assert.deepEqual(line.tools.map(t => t.detail), ['Run the tests', 'x/src/a.mjs', 'npm test'])
  assert.equal(line.ts, T(2))
  assert.equal(last.get('p-1').via, 'voice')
  // A new turn starts a new line.
  const next = chatItemsFrom([user('u2', 'and lint', 7), tool('a7', 'tu-9', 'Read', { file_path: '/x/b' }, 8)], turn)
  assert.equal(next.at(-1).id, 'tools-tu-9')
})

test('the summary counts by kind, files once each', () => {
  assert.equal(toolSummary([{ name: 'Read', detail: 'a' }, { name: 'Read', detail: 'a' }, { name: 'Grep' }, { name: 'mcp__x__y' }, { name: 'TodoWrite' }]),
    'read 1 file, searched 1 time, used 2 other tools')
})

function setup({ adapter = memoryAdapter(), rows = [], backfillBytes } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'chat-'))
  const file = join(dir, 'demo.jsonl')
  writeFileSync(file, jsonl(rows))
  const changes = []
  const files = { demo: file }
  const chat = new ChatLog({ adapter, transcriptOf: s => files[s] ?? null, sessions: () => Object.keys(files), onChange: (s, items) => changes.push([s, items.map(i => i.id)]),
    ...(backfillBytes ? { backfillBytes } : {}) })
  return { chat, file, dir, changes, files }
}

test('first sight reads the end of the transcript in; then only what was added, a half-written line waiting', async () => {
  const { chat, file } = setup({ rows: [voice('p-1', 'hi', 0), said('a1', 'Hello.', 1)] })
  assert.deepEqual(shown((await chat.page('demo')).items), [['you', 'hi'], ['claude', 'Hello.']])
  appendFileSync(file, jsonl([voice('p-2', 'status', 2)]) + '{"type":"assistant","uuid":"a2"')
  await chat.follow('demo')
  assert.deepEqual(shown((await chat.page('demo')).items).at(-1), ['you', 'status'])
  appendFileSync(file, ',"timestamp":"' + T(3) + '","message":{"content":[{"type":"text","text":"All green."}]}}\n')
  await chat.follow('demo')
  assert.deepEqual(shown((await chat.page('demo')).items), [['you', 'hi'], ['claude', 'Hello.'], ['you', 'status'], ['claude', 'All green.']])
})

test('the backfill reads only the tail; its first, cut line is dropped', async () => {
  const rows = Array.from({ length: 50 }, (_, i) => said(`a${i}`, `answer number ${i}`, i))
  const { chat } = setup({ rows, backfillBytes: 1500 })
  const items = (await chat.page('demo', { limit: 500 })).items
  assert.ok(items.length > 3 && items.length < 50)
  assert.equal(items.at(-1).text, 'answer number 49')
  assert.ok(items.every(i => i.text.startsWith('answer number')))
})

test('his words through the hub show at once, and the transcript\'s copy lands on the same item', async () => {
  const { chat, file, changes } = setup()
  await chat.add('demo', { id: 'p-9', role: 'you', text: 'deploy it', via: 'voice', ts: T(0) })
  assert.deepEqual(changes.at(-1), ['demo', ['p-9']])
  appendFileSync(file, jsonl([voice('p-9', 'deploy it', 0), said('a1', 'Deploying.', 1)]))
  await chat.follow('demo')
  const items = (await chat.page('demo')).items
  assert.deepEqual(shown(items), [['you', 'deploy it'], ['claude', 'Deploying.']])
  assert.equal(items[0].key, 'p-9'); assert.equal(items[0].id, 'p-9')
  assert.equal(items[1].key, 'a1'); assert.deepEqual(items[1].ids, ['a1'])
})

test('a reply is one item: the hub\'s copy by its tool-use id, the transcript\'s by the same id', async () => {
  const { chat, file } = setup({ rows: [voice('p-1', 'go', 0)] })
  await chat.add('demo', { id: 'tu-7', role: 'claude', text: 'On it.', ts: T(1) })
  appendFileSync(file, jsonl([reply('a1', 'tu-7', 'On it.', 1)]))
  await chat.follow('demo')
  assert.deepEqual(shown((await chat.page('demo')).items), [['you', 'go'], ['claude', 'On it.']])
})

test('a hub copy under an id the transcript never uses is matched by its words (the bridge made the id)', async () => {
  const { chat, file } = setup({ rows: [voice('p-1', 'go', 0)] })
  await chat.add('demo', { id: 'bridge-1', role: 'claude', text: 'The build is green and all tests pass.', ts: T(1) })
  appendFileSync(file, jsonl([reply('a1', 'tu-1', 'The build is green and all tests pass.', 1)]))
  await chat.follow('demo')
  const items = (await chat.page('demo')).items
  assert.equal(items.length, 2)
  assert.deepEqual(items[1].ids, ['bridge-1', 'tu-1'])
})

test('the Stop hook naming an earlier row: the final words still show once, under their own row', async () => {
  const { chat, file } = setup({ rows: [voice('p-1', 'go', 0)] })
  // The hook ran before the final row was written: it names the earlier row a1, with the final words.
  await chat.add('demo', { id: 'a1', role: 'claude', text: 'All done, pushed.', ts: T(2) })
  appendFileSync(file, jsonl([said('a1', 'Working on it.', 1), said('a2', 'All done, pushed.', 2)]))
  await chat.follow('demo')
  assert.deepEqual(shown((await chat.page('demo')).items), [['you', 'go'], ['claude', 'Working on it.'], ['claude', 'All done, pushed.']])
  // And once the transcript has it, a late hub copy changes nothing.
  await chat.add('demo', { id: 'a2', role: 'claude', text: 'All done, pushed.' })
  await chat.add('demo', { id: 'n-5', role: 'claude', text: 'All done, pushed.' })
  assert.equal((await chat.page('demo')).items.length, 3)
})

test('pages: the latest, before an item, from a search hit on; and an old app\'s page before a time', async () => {
  const rows = Array.from({ length: 10 }, (_, i) => said(`a${i}`, `answer ${i}`, i))
  const { chat } = setup({ rows })
  const latest = await chat.page('demo', { limit: 4 })
  assert.deepEqual(latest.items.map(i => i.text), ['answer 6', 'answer 7', 'answer 8', 'answer 9'])
  assert.equal(latest.more, true); assert.equal(latest.store, true)
  const older = await chat.page('demo', { beforeSeq: latest.items[0].seq, limit: 4 })
  assert.deepEqual(older.items.map(i => i.text), ['answer 2', 'answer 3', 'answer 4', 'answer 5'])
  const from = await chat.page('demo', { beforeSeq: latest.items[0].seq, fromSeq: 2 })
  assert.deepEqual(from.items.map(i => i.text), ['answer 1', 'answer 2', 'answer 3', 'answer 4', 'answer 5'])
  const all = await chat.page('demo', { beforeSeq: 3, limit: 10 })
  assert.equal(all.more, false)
  assert.deepEqual((await chat.page('demo', { before: T(2), limit: 10 })).items.map(i => i.text), ['answer 0', 'answer 1'])
})

test('paging by item number: items sharing a time, or with none, are never lost at a page edge; no 16 MB cap', async () => {
  const rows = []
  for (let i = 0; i < 30; i++) rows.push({ type: 'assistant', uuid: `a${i}`, ...(i % 7 === 3 ? {} : { timestamp: T(i < 10 ? 5 : i) }),
    message: { content: [{ type: 'text', text: `answer ${i}` }] } })
  const { chat } = setup({ rows })
  const got = []
  let page = await chat.page('demo', { limit: 4 })
  got.unshift(...page.items)
  while (page.more) { page = await chat.page('demo', { beforeSeq: page.items[0].seq, limit: 4 }); got.unshift(...page.items) }
  assert.deepEqual(got.map(i => i.text), rows.map(r => r.message.content[0].text))
  assert.equal(new ChatLog({ adapter: memoryAdapter() }).backfillBytes, Infinity)
})

test('search finds every word, in any session, newest first; tool lines by their tools', async () => {
  const { chat, files, dir } = setup({ rows: [voice('p-1', 'Deploy the API', 0), said('a1', 'The API deploy failed.', 1),
    tool('a2', 'tu-1', 'Bash', { command: 'npm run deploy' }, 2)] })
  files.other = join(dir, 'other.jsonl')
  writeFileSync(files.other, jsonl([said('b1', 'Nothing about that here; the api is fine.', 5)]))
  await chat.follow('other')
  const hits = await chat.search('api DEPLOY')
  assert.deepEqual(hits.map(h => [h.session, h.key]), [['demo', 'a1'], ['demo', 'p-1']])
  assert.deepEqual((await chat.search('npm deploy')).map(h => h.key), ['tools-tu-1'])
  assert.deepEqual((await chat.search('api', { session: 'other' })).map(h => h.key), ['b1'])
  assert.deepEqual(await chat.search('  '), [])
})

// "im still getting double messages from you" (the owner, 2026-12-12): a voice turn answered with `reply` and then
// restated in the transcript's final text showed twice. That text is kept (searchable) but left out of the list.
const msg = (uuid, mid, block, n) => ({ type: 'assistant', uuid, timestamp: T(n), message: { id: mid, content: [block] } })
const doubled = [
  voice('p-1', 'can it build itself', 0),
  said('a1', 'Looking.', 1),
  tool('a2', 'tu-1', 'Bash', { command: 'ls' }, 2), result('r1', 2),
  reply('a3', 'tu-2', 'Partly, and safely. Yes.', 3),
  said('a4', 'Partly, yes, as long as the changes are reviewed.', 4),
  // the restating words written before the reply, in the same message
  voice('p-2', 'and autonomy', 5),
  msg('b1', 'm-9', { type: 'text', text: 'In code, autonomy is mostly a loop.' }, 6),
  msg('b2', 'm-9', { type: 'tool_use', id: 'tu-3', name: 'mcp__goblin-voice__reply', input: { speak: 'How you give an AI autonomy.' } }, 6),
  // typed, with a speak-first reply: shown as today
  user('u3', 'run the tests', 7),
  reply('c1', 'tu-4', 'Tests started.', 8),
  said('c2', 'All 40 pass.', 9),
]
const undoubled = [['you', 'can it build itself'], ['claude', 'Looking.'], ['tools', 'ran 1 command'],
  ['claude', 'Partly, and safely. Yes.'], ['you', 'and autonomy'], ['claude', 'How you give an AI autonomy.'],
  ['you', 'run the tests'], ['claude', 'Tests started.'], ['claude', 'All 40 pass.']]

test('a voice turn answered with reply: its restating text is left out of the list, still searchable; typed turns as before (2026-12-12)', async () => {
  const { chat, file, changes } = setup({ rows: doubled.slice(0, 4) })
  assert.deepEqual(shown((await chat.page('demo')).items), undoubled.slice(0, 3))
  // the rest comes one row per read (the reply and its restating words in different reads)
  for (const r of doubled.slice(4)) { appendFileSync(file, jsonl([r])); await chat.follow('demo') }
  assert.deepEqual(shown((await chat.page('demo')).items), undoubled)
  assert.ok(!changes.flatMap(c => c[1]).includes('a4'), 'a hidden item is not sent to the phones')
  assert.deepEqual((await chat.search('reviewed')).map(h => h.key), ['a4'])
  assert.deepEqual((await chat.search('mostly a loop')).map(h => h.key), ['b1'])
  // the hub's copy of the reply first (its own id), then the transcript's: one item, the restating words left out
  const hub = setup({ rows: [voice('p-1', 'go', 0)] })
  await hub.chat.add('demo', { id: 'r-1', role: 'claude', text: 'Done, all green.' })
  appendFileSync(hub.file, jsonl([reply('a1', 'tu-1', 'Done, all green.', 1), said('a2', 'Everything passed and it is pushed.', 2)]))
  assert.deepEqual(shown((await hub.chat.page('demo')).items), [['you', 'go'], ['claude', 'Done, all green.']])
  // review, 2026-12-12: "On it." first, then work, then the answer in text: the answer shows (the Stop hook says nothing)
  const { chat: c2 } = setup({ rows: [voice('p-1', 'fix the build', 0), reply('a1', 'tu-1', 'On it.', 1),
    tool('a2', 'tu-2', 'Bash', { command: 'npm test' }, 2), result('r2', 2), said('a3', 'Fixed: the import path was wrong.', 3)] })
  assert.deepEqual(shown((await c2.page('demo')).items).at(-1), ['claude', 'Fixed: the import path was wrong.'])
})

test('the turn is remembered across a restart: on files and in the database (2026-12-12)', async () => {
  const store = mkdtempSync(join(tmpdir(), 'chatfiles-'))
  const db = fakeDb()
  for (const adapterOf of [() => filesAdapter(store), () => mongoAdapter(db)]) {
    const { chat, file, files } = setup({ adapter: adapterOf(), rows: doubled.slice(0, 5) })
    await chat.follow('demo')
    const again = new ChatLog({ adapter: adapterOf(), transcriptOf: s => files[s] })
    appendFileSync(file, jsonl(doubled.slice(5)))
    assert.deepEqual(shown((await again.page('demo')).items), undoubled)
  }
})

test('on files: kept across a restart, the transcript not read in twice, old versions written away', async () => {
  const store = mkdtempSync(join(tmpdir(), 'chatfiles-'))
  const rows = [voice('p-1', 'go', 0), ...Array.from({ length: 150 }, (_, i) => tool(`t${i}`, `tu-${i}`, 'Bash', { command: `step ${i}` }, 1))]
  const { chat, file, files } = setup({ adapter: filesAdapter(store), rows })
  await chat.follow('demo')
  for (let i = 0; i < 3; i++) await chat.add('demo', { id: `m-${i}`, role: 'claude', text: `note ${i}`, ts: T(2) })
  const again = new ChatLog({ adapter: filesAdapter(store), transcriptOf: s => files[s] })
  appendFileSync(file, jsonl([said('a9', 'Finished.', 3)]))
  const items = (await again.page('demo', { limit: 100 })).items
  assert.deepEqual(items.map(i => i.role), ['you', 'tools', 'claude', 'claude', 'claude', 'claude'])
  assert.equal(items[1].tools.length, 150)
  assert.equal(items.at(-1).text, 'Finished.')
  // The tool line was written 150 times; opened again, the file holds each item once.
  const third = new ChatLog({ adapter: filesAdapter(store), transcriptOf: s => files[s] })
  await third.page('demo')
  assert.equal(readFileSync(join(store, 'demo.jsonl'), 'utf8').trim().split('\n').length, 6)
})

test('a removed session\'s history is put aside: a new one of that name starts clean', async () => {
  const store = mkdtempSync(join(tmpdir(), 'chatfiles-'))
  const { chat, files, dir } = setup({ adapter: filesAdapter(store), rows: [said('a1', 'Old.', 0)] })
  await chat.follow('demo')
  await chat.archive('demo')
  files.demo = join(dir, 'new.jsonl'); writeFileSync(files.demo, jsonl([said('n1', 'New.', 9)]))
  assert.deepEqual(shown((await chat.page('demo')).items), [['claude', 'New.']])
  assert.ok(readdirSync(store).some(f => f.startsWith('demo.removed-')))
  assert.deepEqual(await filesAdapter(store).sessions(), ['demo'])
})

test('another transcript (a fork, a new conversation): only what is newer than the list comes in', async () => {
  const { chat, files, dir } = setup({ rows: [voice('p-1', 'hi', 0), said('a1', 'Hello.', 1)] })
  await chat.follow('demo')
  files.demo = join(dir, 'fork.jsonl')
  // The fork's copy of the old rows, under new uuids, then its own.
  writeFileSync(files.demo, jsonl([user('x0', 'hi', 0), said('x1', 'Hello.', 1), voice('p-2', 'next', 2), said('x3', 'Next.', 3)]))
  assert.deepEqual(shown((await chat.page('demo')).items), [['you', 'hi'], ['claude', 'Hello.'], ['you', 'next'], ['claude', 'Next.']])
})

test('the tool line keeps growing across reads within a turn', async () => {
  const { chat, file, changes } = setup({ rows: [voice('p-1', 'go', 0), tool('a1', 'tu-1', 'Bash', { command: 'ls' }, 1)] })
  await chat.follow('demo')
  appendFileSync(file, jsonl([tool('a2', 'tu-2', 'Write', { file_path: '/a/b.txt' }, 2)]))
  await chat.follow('demo')
  const items = (await chat.page('demo')).items
  assert.deepEqual(shown(items), [['you', 'go'], ['tools', 'ran 1 command, edited 1 file']])
  assert.deepEqual(changes.at(-1), ['demo', ['tools-tu-1']])
})

/** A stand-in for the driver's db: just what the adapter uses. */
function fakeDb() {
  const cols = new Map()
  const col = name => {
    if (!cols.has(name)) cols.set(name, new Map())
    const m = cols.get(name)
    const match = (d, q) => Object.entries(q).every(([k, v]) => d[k] === v)
    return {
      createIndex: async () => 'ok',
      find: q => ({ sort: s => ({ toArray: async () => [...m.values()].filter(d => match(d, q)).sort((a, b) => (a.seq - b.seq) * s.seq).map(d => structuredClone(d)) }) }),
      findOne: async q => structuredClone([...m.values()].find(d => match(d, q)) ?? null),
      replaceOne: async (q, doc, o) => { assert.ok(o.upsert); m.set(q._id, { ...structuredClone(doc), _id: q._id }) },
      distinct: async f => [...new Set([...m.values()].map(d => d[f]))],
      insertMany: async docs => { for (const d of docs) { assert.ok(!m.has(d._id), 'duplicate _id'); m.set(d._id, structuredClone(d)) } },
      deleteMany: async q => { for (const [k, d] of [...m]) if (match(d, q)) m.delete(k) },
      deleteOne: async q => { m.delete(q._id) },
      all: () => [...m.values()],
    }
  }
  return { collection: col }
}

test('in the database: the same list, kept across a restart, and put aside on removal', async () => {
  const db = fakeDb()
  const { chat, files } = setup({ adapter: mongoAdapter(db), rows: [voice('p-1', 'hi', 0), said('a1', 'Hello.', 1)] })
  await chat.add('demo', { id: 'tu-2', role: 'claude', text: 'Spoken.', ts: T(2) })
  const again = new ChatLog({ adapter: mongoAdapter(db), transcriptOf: s => files[s] })
  assert.deepEqual(shown((await again.page('demo')).items), [['you', 'hi'], ['claude', 'Hello.'], ['claude', 'Spoken.']])
  assert.deepEqual(await mongoAdapter(db).sessions(), ['demo'])
  await again.archive('demo')
  assert.deepEqual(await mongoAdapter(db).sessions(), [])
  // A new session of that name writing the same ids leaves the put-aside copies as they were (review, 2026-12-11).
  const fresh = new ChatLog({ adapter: mongoAdapter(db), transcriptOf: s => files[s] })
  await fresh.follow('demo')
  const kept = db.collection('voice_chat').all().filter(d => d.session.startsWith('demo~removed-'))
  assert.equal(kept.length, 3)
})

test('a list that could not be read is never worked on: the next call reads it again (review, 2026-12-11)', async () => {
  const inner = memoryAdapter()
  for (let i = 1; i <= 3; i++) await inner.put('demo', { id: `m${i}`, seq: i, role: 'claude', text: `note ${i}`, ts: T(i) })
  let fail = true
  const adapter = { ...inner, load: async s => { if (fail) { fail = false; throw new Error('database blip') } return inner.load(s) } }
  const chat = new ChatLog({ adapter })
  await assert.rejects(chat.add('demo', { id: 'm4', role: 'claude', text: 'note 4' }))
  await chat.add('demo', { id: 'm5', role: 'claude', text: 'note 5' })
  const items = (await chat.page('demo')).items
  assert.deepEqual(items.map(i => [i.key, i.seq]), [['m1', 1], ['m2', 2], ['m3', 3], ['m5', 4]])
})

test('where the transcript was read to is saved only after its items are written (review, 2026-12-11)', async () => {
  const inner = memoryAdapter()
  let failPuts = 1
  const metas = []
  const adapter = { ...inner, put: async (s, it) => { if (failPuts-- > 0) throw new Error('write failed'); return inner.put(s, it) },
    putMeta: async (s, m) => { metas.push(m.offset); return inner.putMeta(s, m) } }
  const { chat, file } = setup({ adapter, rows: [said('a1', 'One.', 1), said('a2', 'Two.', 2)] })
  await assert.rejects(chat.follow('demo'))
  assert.deepEqual(metas, [])                         // nothing said read while its items weren't kept
  appendFileSync(file, jsonl([said('a3', 'Three.', 3)]))
  await chat.follow('demo')
  const again = new ChatLog({ adapter: inner, transcriptOf: () => file })
  assert.deepEqual((await again.page('demo')).items.map(i => i.text), ['One.', 'Two.', 'Three.'])
})

test('close: a write still on its way is finished before the hub stops; a stuck one gives up at the cap (2026-12-11)', async () => {
  const kept = memoryAdapter()
  let release
  const gate = new Promise(r => { release = r })
  const slow = { ...kept, async put(session, item) { await gate; return kept.put(session, item) } }
  const chat = new ChatLog({ adapter: slow })
  chat.add('demo', { id: 'n-1', role: 'note', text: 'Note 0.' })   // not awaited, as the hub does
  setTimeout(release, 50)
  assert.equal(await chat.close(), true)
  assert.deepEqual((await kept.load('demo')).items.map(i => i.text), ['Note 0.'])

  // an item a failed write left, in a session busy with work that never writes: tried again before the close
  const store = memoryAdapter()
  let failOnce = true
  const flaky = new ChatLog({ adapter: { ...store, async put(s, it) { if (failOnce) { failOnce = false; throw new Error('blip') } return store.put(s, it) } } })
  await flaky.add('demo', { id: 'n-3', role: 'note', text: 'retried' }).catch(() => {})
  flaky.page('demo')                                              // busy, writes nothing
  assert.equal(await flaky.close(), true)
  assert.deepEqual((await store.load('demo')).items.map(i => i.text), ['retried'])

  let closed = false
  const stuck = new ChatLog({ adapter: { ...memoryAdapter(), put: () => new Promise(() => {}), close: async () => { closed = true } } })
  stuck.add('demo', { id: 'n-2', role: 'note', text: 'never written' })
  const t0 = Date.now()
  assert.equal(await stuck.close({ capMs: 100 }), false)
  assert.ok(Date.now() - t0 < 1000)
  assert.equal(closed, true)
})

test('settings: files unless a database is set; a database that cannot be used falls back to files', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'chatenv-'))
  assert.equal((await chatAdapterFromEnv({}, dir)).kind, 'files')
  assert.equal((await chatAdapterFromEnv({ GOBLIN_STORE: 'files', GOBLIN_MONGO_URI: 'mongodb://x' }, dir)).kind, 'files')
  const logs = []
  const a = await chatAdapterFromEnv({ GOBLIN_MONGO_URI: 'mongodb://user:secret@127.0.0.1:1/x?serverSelectionTimeoutMS=200' }, dir, l => logs.push(l), { waitMs: 0 })
  assert.equal(a.kind, 'files')
  assert.match(logs.join(), /kept on files/)
  assert.doesNotMatch(logs.join(), /secret/)
})


test('a session\'s line (the chief\'s question) shows in the chat as a note, not as the owner\'s words', () => {
  const items = chatItemsFrom([
    user('row-k', '<channel source="goblin-voice" message_id="k-1" kind="ask" from="bolin">[Bolin asks] why are the builders off?</channel>', 0),
    user('row-k2', '[goblin-voice message_id=k-2 kind=ask from=bolin] [Bolin asks] and the runner?', 1),
  ])
  assert.deepEqual(items.map(i => [i.id, i.role, i.text]), [['k-1', 'note', '[Bolin asks] why are the builders off?'], ['k-2', 'note', '[Bolin asks] and the runner?']])
})

test('a reply with blank text shows what it said (main\'s fix, 2026-12-10)', () => {
  const items = chatItemsFrom([voice('p-1', 'go', 0), tool('u-1', 'toolu_1', 'mcp__goblin-voice__reply', { text: '  ', speak: 'Going.' }, 1)])
  assert.deepEqual(shown(items), [['you', 'go'], ['claude', 'Going.']])
})

// Bug, 2026-12-14: BenchGoblin rebooted, the hub started before the network and kept the day's chat on files; a later
// restart went back to the database, which had nothing since. Now: wait for the database at the start, and merge what
// a fallback left on files into it.
test('the start: a database not reachable yet is tried again with backoff before files (bug, 2026-12-14)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'chatwait-'))
  const db = fakeDb()
  let t = 0, tries = 0
  const sleeps = [], logs = []
  const connect = async () => { if (++tries < 3) throw new Error('connect ENETUNREACH 10.0.0.1:27017'); return { db: () => db, close: async () => {} } }
  const a = await chatAdapterFromEnv({ GOBLIN_MONGO_URI: 'mongodb://user:secret@db/x' }, dir, l => logs.push(l),
    { connect, sleep: async ms => { sleeps.push(ms); t += ms }, now: () => t })
  assert.equal(a.kind, 'mongo')
  assert.equal(tries, 3)
  assert.equal(sleeps.length, 2)
  assert.ok(sleeps[1] > sleeps[0])                   // backoff
  assert.match(logs.join('\n'), /not reachable yet.*trying again/)
  assert.match(logs.join('\n'), /in the database/)
  assert.doesNotMatch(logs.join(), /secret/)

  // Never reachable: gives up after the wait (2 minutes by default) and keeps the history on files, saying so.
  t = 0; logs.length = 0
  const never = await chatAdapterFromEnv({ GOBLIN_MONGO_URI: 'mongodb://db/x' }, dir, l => logs.push(l),
    { connect: async () => { throw new Error('connect ENETUNREACH') }, sleep: async ms => { t += ms }, now: () => t })
  assert.equal(never.kind, 'files')
  assert.ok(t >= 60_000 && t <= 120_000, `waited ${t} ms`)
  assert.match(logs.join('\n'), /kept on files/)
})

test('the start: what a fallback kept on files is merged into the database, in order, once (bug, 2026-12-14)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'chatmerge-'))
  const db = fakeDb()
  const inDb = mongoAdapter(db)
  // The database: the morning, up to seq 3.
  for (let i = 1; i <= 3; i++) await inDb.put('bolin', { id: `m${i}`, seq: i, role: 'claude', text: `morning ${i}`, ts: T(i) })
  await inDb.putMeta('bolin', { file: '/t/a.jsonl', offset: 100, newest: T(3) })
  // The files the fallback wrote: a backfill that repeats the last of the morning (m3, its own seq), then the day.
  const onFiles = filesAdapter(dir)
  await onFiles.put('bolin', { id: 'm2', seq: 1, role: 'claude', text: 'morning 2', ts: T(2) })
  await onFiles.put('bolin', { id: 'm3', seq: 2, role: 'claude', text: 'morning 3', ts: T(3) })
  await onFiles.put('bolin', { id: 'd1', seq: 3, role: 'you', text: 'day 1', ts: T(10) })
  await onFiles.put('bolin', { id: 'd2', seq: 4, role: 'claude', text: 'day 2', ts: T(11) })
  await onFiles.put('bolin', { id: 'd3', seq: 5, role: 'tools', text: 'ran 1 command', ts: null })
  await onFiles.put('bolin', { id: 'd4', seq: 6, role: 'claude', text: 'day 4', ts: T(12) })
  await onFiles.put('fresh', { id: 'f1', seq: 1, role: 'claude', text: 'only on files', ts: T(5) })
  await onFiles.putMeta('bolin', { file: '/t/a.jsonl', offset: 900, newest: T(12) })
  const logs = []
  const start = () => chatAdapterFromEnv({ GOBLIN_MONGO_URI: 'mongodb://db/x' }, dir, l => logs.push(l),
    { connect: async () => ({ db: () => db, close: async () => {} }) })

  const a = await start()
  assert.equal(a.kind, 'mongo')
  const { items, meta } = await a.load('bolin')
  assert.deepEqual(items.map(i => [i.id, i.seq]), [['m1', 1], ['m2', 2], ['m3', 3], ['d1', 4], ['d2', 5], ['d3', 6], ['d4', 7]])
  assert.equal(items[0].text, 'morning 1')
  assert.equal(meta.offset, 900)                                 // where the fallback had read the transcript to
  assert.deepEqual((await a.load('fresh')).items.map(i => [i.id, i.seq]), [['f1', 1]])
  assert.match(logs.join('\n'), /merged 4 items .*bolin/)
  // The merged files are put aside: not merged again, not read as a session.
  assert.deepEqual(await filesAdapter(dir).sessions(), [])
  assert.ok(readdirSync(dir).some(f => f.startsWith('bolin.merged-')))

  await start()
  assert.equal(db.collection('voice_chat').all().filter(d => d.session === 'bolin').length, 7)
  // the ChatLog reads it as one list
  assert.deepEqual((await new ChatLog({ adapter: mongoAdapter(db) }).page('bolin')).items.map(i => i.text).slice(-2), ['ran 1 command', 'day 4'])
})

// Codex on #43 (P1): a merge that failed part way must not lose the rest on the next start. The items it did write
// are in the database, so the cutoff cannot be taken from them: items sharing their time, or with none, would be skipped.
test('the start: a merge that failed part way merges the rest on the next start (review of #43)', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'chatmerge2-'))
  const db = fakeDb()
  const inDb = mongoAdapter(db)
  await inDb.put('bolin', { id: 'm1', seq: 1, role: 'claude', text: 'morning', ts: T(1) })
  const onFiles = filesAdapter(dir)
  await onFiles.put('bolin', { id: 'd1', seq: 1, role: 'you', text: 'day 1', ts: T(10) })
  await onFiles.put('bolin', { id: 'd2', seq: 2, role: 'claude', text: 'day 2', ts: T(10) })   // the same time as d1
  await onFiles.put('bolin', { id: 'd3', seq: 3, role: 'tools', text: 'ran 1 command', ts: null })
  let fail = true
  const flaky = { ...inDb, put: async (s, item) => { if (fail && item.id === 'd2') { fail = false; throw new Error('write failed') } return inDb.put(s, item) } }
  await assert.rejects(mergeFiles(dir, flaky))
  assert.deepEqual(await filesAdapter(dir).sessions(), ['bolin'])     // not put aside: it is tried again
  await mergeFiles(dir, inDb)
  const { items } = await inDb.load('bolin')
  assert.deepEqual(items.map(i => i.id), ['m1', 'd1', 'd2', 'd3'])
  assert.deepEqual(items.map(i => i.seq), [1, 2, 3, 4])
  assert.deepEqual(await filesAdapter(dir).sessions(), [])
})
