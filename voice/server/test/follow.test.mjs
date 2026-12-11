// Speaking as Claude writes, in a call (2026-12-11): the transcript's new text blocks, and never the same words twice.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, appendFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { SpokenBlocks, textBlocks, TranscriptTail } from '../src/follow.mjs'

const said = (uuid, ...content) => ({ type: 'assistant', uuid, message: { content } })
const text = t => ({ type: 'text', text: t })
const tool = (name, input = {}) => ({ type: 'tool_use', id: `t-${name}`, name, input })

test('text blocks are spoken; tool calls, the reply call, results and side chains are not', () => {
  const rows = [
    { type: 'user', uuid: 'u1', message: { content: '<channel source="goblin-voice" message_id="p-1" call="1">check the build</channel>' } },
    said('a1', text('Let me check the build.')),
    said('a2', tool('Bash', { command: 'npm test' })),
    { type: 'user', uuid: 'u2', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
    said('a3', tool('mcp__goblin-voice__reply', { speak: 'All green.' })),
    { ...said('a4', text('a subagent thinking aloud')), isSidechain: true },
    said('a5', text('  ')),
    said('a6', text('All 40 tests pass.')),
  ]
  assert.deepEqual(textBlocks(rows), [{ id: 'a1', text: 'Let me check the build.' }, { id: 'a6', text: 'All 40 tests pass.' }])
})

test('a block already spoken is matched by its row id, or by the same words', () => {
  const s = new SpokenBlocks()
  s.add({ id: 'a1', text: 'Let me check the build.' })
  assert.equal(s.has({ id: 'a1', text: 'something else' }), true)
  assert.equal(s.has({ id: 'zz', text: 'let me check the build' }), true)   // the same words, other punctuation
  assert.equal(s.has({ id: 'zz', text: 'The build is broken.' }), false)
  assert.equal(s.has({ text: '' }), false)
})

test('a row is spoken by its id; words said ahead (hook, reply) silence one row, or the long rows they were made of', () => {
  const s = new SpokenBlocks()
  s.add({ id: 'c3', text: 'Done.' })
  assert.equal(s.rowSpoken({ id: 'c3', text: 'Done.' }), true)
  assert.equal(s.rowSpoken({ id: 'c6', text: 'Done.' }), false)             // the same short words, a new row
  s.addSaid('On it.')
  assert.equal(s.rowSpoken({ id: 'a1', text: 'On it.' }), true)
  assert.equal(s.rowSpoken({ id: 'a3', text: 'On it.' }), false)            // used up
  const a = 'I moved the parser into its own file.', b = 'The tests pass and the build is green.'
  s.addSaid(`${a}\n\n${b}`)                                                 // the Stop hook's whole final message
  assert.equal(s.rowSpoken({ id: 'f1', text: a }), true)
  assert.equal(s.rowSpoken({ id: 'f2', text: b }), true)
  s.addSaid('Yes, done and pushed.')
  assert.equal(s.rowSpoken({ id: 'g1', text: 'Done.' }), false)             // a short row inside it is not
})

test('a final answer made of blocks already spoken is covered; a short word inside a longer block is not', () => {
  const s = new SpokenBlocks()
  s.add({ id: 'a1', text: 'I fixed the failing test in the parser.' })
  s.add({ id: 'a2', text: 'Done.' })
  // the Stop hook's text: the last block again, or two blocks joined
  assert.equal(s.has({ id: 'x', text: 'Done.' }), true)
  assert.equal(s.has({ id: 'x', text: 'I fixed the failing test in the parser.\n\nDone.' }), true)
  // "done" alone appears inside nothing else: a different short answer is new
  assert.equal(s.has({ id: 'x', text: 'Fixed.' }), false)
  const t = new SpokenBlocks()
  t.add({ id: 'b1', text: 'I am done with the build and the tests pass.' })
  assert.equal(t.has({ id: 'x', text: 'Done.' }), false)
})

test('the tail reads only what was added, whole lines only, from where it started', () => {
  const dir = mkdtempSync(join(tmpdir(), 'follow-'))
  const file = join(dir, 't.jsonl')
  writeFileSync(file, JSON.stringify(said('old', text('before the call'))) + '\n')
  const tail = new TranscriptTail(file)
  assert.deepEqual(tail.read(), [])
  const line = JSON.stringify(said('a1', text('Let me look.')))
  appendFileSync(file, line.slice(0, 20))
  assert.deepEqual(tail.read(), [])                       // half a line: wait for the rest
  appendFileSync(file, line.slice(20) + '\n' + JSON.stringify(said('a2', text('Found it.'))) + '\n')
  assert.deepEqual(tail.read().map(r => r.uuid), ['a1', 'a2'])
  assert.deepEqual(tail.read(), [])
})

test('a transcript that does not exist yet is read from its start once it appears', () => {
  const dir = mkdtempSync(join(tmpdir(), 'follow-'))
  const file = join(dir, 'new.jsonl')
  const tail = new TranscriptTail(file)
  assert.deepEqual(tail.read(), [])
  writeFileSync(file, JSON.stringify(said('a1', text('Hello.'))) + '\n')
  assert.deepEqual(tail.read().map(r => r.uuid), ['a1'])
})
