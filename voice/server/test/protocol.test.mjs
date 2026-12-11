import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseClientFrame, firstSentences, normalizeReply, MAX_TEXT, MAX_SPEAK } from '../src/protocol.mjs'

test('hello and say frames parse', () => {
  assert.deepEqual(parseClientFrame('{"type":"hello","since":4}'), { type: 'hello', since: 4, log: null })
  assert.equal(parseClientFrame('{"type":"hello","since":4,"log":"log-ab12"}').log, 'log-ab12')
  assert.deepEqual(parseClientFrame('{"type":"hello"}'), { type: 'hello', since: 0, log: null })
  assert.deepEqual(parseClientFrame('{"type":"say","id":"a-1","text":"  hi  "}'), { type: 'say', id: 'a-1', text: 'hi' })
})

test('bad frames are errors, never thrown', () => {
  for (const raw of ['nope', 'null', '[]', '{"type":"x"}', '{"type":"say","text":"  "}', '{"type":"hello","since":-1}',
    '{"type":"hello","since":"abc"}', JSON.stringify({ type: 'say', text: 'x'.repeat(MAX_TEXT + 1) })]) {
    assert.ok(parseClientFrame(raw).error, raw.slice(0, 40))
  }
})

test('a strange id is dropped, the text kept', () => {
  assert.equal(parseClientFrame('{"type":"say","id":"<script>","text":"hi"}').id, null)
})

test('firstSentences keeps two sentences, strips markdown and code', () => {
  assert.equal(firstSentences('**Done.** Tests pass. Then more detail here.'), 'Done. Tests pass.')
  assert.equal(firstSentences('```js\nx()\n```\nIt works'), 'It works')
  assert.ok(firstSentences('word '.repeat(300)).length <= MAX_SPEAK)
})

test('a reply without speak gets one from its text; in_reply_to decides unprompted', () => {
  const r = normalizeReply({ text: 'The build is green. 42 tests ran. Details follow.', in_reply_to: 'm-1' })
  // one short sentence left over is just said (src/ear.mjs)
  assert.deepEqual(r, { from: 'claude', text: 'The build is green. 42 tests ran. Details follow.', speak: 'The build is green. 42 tests ran. Details follow.', replyTo: 'm-1', unprompted: false })
  const long = normalizeReply({ text: 'The build is green. 42 tests ran. Then a long story about how it went, step by step. And more.' })
  assert.equal(long.speak, 'The build is green. 42 tests ran. The rest is on your phone.')
  // a speak is shaped for the ear, never cut to two sentences; code alone still says something
  assert.equal(normalizeReply({ speak: 'Pushed. See https://github.com/x/y. Done. Bye.' }).speak, 'Pushed. See GitHub. Done. Bye.')
  assert.equal(normalizeReply({ text: '```\nx()\n```' }).speak, 'The code is on your phone.')
  assert.ok(normalizeReply({ speak: 'word '.repeat(300) }).speak.length <= MAX_SPEAK)
  const first = normalizeReply({ speak: 'The deploy is live.' })
  assert.equal(first.unprompted, true)
  assert.equal(first.text, 'The deploy is live.')
  assert.throws(() => normalizeReply({}), /needs/)
})

test('newProject and importRepo frames', async () => {
  const { parseClientFrame } = await import('../src/protocol.mjs')
  assert.deepEqual(parseClientFrame('{"type":"newProject","name":" gizmo "}'), { type: 'newProject', name: 'gizmo', github: true })
  assert.deepEqual(parseClientFrame('{"type":"newProject","name":"g","github":false}'), { type: 'newProject', name: 'g', github: false })
  assert.ok(parseClientFrame('{"type":"newProject"}').error)
  assert.deepEqual(parseClientFrame('{"type":"importRepo","url":"a/b"}'), { type: 'importRepo', url: 'a/b' })
  assert.ok(parseClientFrame('{"type":"importRepo","url":""}').error)
})

test('project frame', async () => {
  const { parseClientFrame } = await import('../src/protocol.mjs')
  assert.deepEqual(parseClientFrame('{"type":"project","dir":"/a"}'), { type: 'project', dir: '/a' })
  assert.ok(parseClientFrame('{"type":"project"}').error)
})

test('say can be marked typed; interrupt and history pages parse', () => {
  assert.deepEqual(parseClientFrame('{"type":"say","id":"a","text":"back","typed":true}'), { type: 'say', id: 'a', text: 'back', typed: true })
  assert.deepEqual(parseClientFrame('{"type":"interrupt","session":"demo"}'), { type: 'interrupt', session: 'demo' })
  assert.deepEqual(parseClientFrame('{"type":"interrupt"}'), { type: 'interrupt', session: null })
  assert.deepEqual(parseClientFrame('{"type":"history","session":"demo"}'), { type: 'history', session: 'demo' })
  assert.deepEqual(parseClientFrame('{"type":"history","session":"demo","before":"2026-12-11T10:00:00Z","limit":30}'),
    { type: 'history', session: 'demo', before: '2026-12-11T10:00:00Z', limit: 30 })
  assert.equal(parseClientFrame('{"type":"history","session":"demo","limit":5000}').limit, 200)
  assert.equal(parseClientFrame('{"type":"history","session":"demo","before":7}').before, undefined)
})

test('barge parses: on by default, on:false when it was nothing', () => {
  assert.deepEqual(parseClientFrame('{"type":"barge","session":"demo"}'), { type: 'barge', session: 'demo', on: true })
  assert.deepEqual(parseClientFrame('{"type":"barge","on":false}'), { type: 'barge', session: null, on: false })
})
