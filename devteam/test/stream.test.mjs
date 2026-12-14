// A4: a session's streamed output (`claude -p --output-format stream-json --verbose`): its model, its token counts, how
// it ended, and its last words, read from its log. The fixture is a real session's stream (Claude Code 2.1.337,
// 2026-12-12: one tool call, then "done"), with its ids, paths and account details taken out.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { readStream, plainLines, progressLine, STREAM_ARGS } from '../src/stream.mjs'
import { usageLimitLine } from '../src/runnerRules.mjs'

const REAL = readFileSync(new URL('./fixtures/stream-json-session.jsonl', import.meta.url), 'utf8')
const line = (v) => JSON.stringify(v)

test('the stream is asked for as Claude Code takes it: stream-json needs --verbose with -p', () => {
  assert.deepEqual(STREAM_ARGS, ['--output-format', 'stream-json', '--verbose'])
})

test('a real session\'s stream: the model that ran, the tokens it used (the result\'s own count), how it ended', () => {
  const s = readStream(REAL)
  assert.equal(s.model, 'claude-haiku-5-5')
  assert.deepEqual(s.models, ['claude-haiku-5-5'])
  assert.equal(s.output, true)
  assert.deepEqual(s.tokens, { input: 4, output: 80, cacheRead: 40084, cacheWrite: 15536 })
  assert.equal(s.result.ok, true); assert.equal(s.result.text, 'done'); assert.equal(s.result.turns, 2)
  assert.ok(s.result.costUsd > 0 && s.result.costUsd < 1)
  assert.equal(s.words, 'done')
})

test('a stream cut off before its result: the tokens are the messages\' own, each message counted once', () => {
  const cut = REAL.split('\n').filter((l) => l && !l.startsWith('{"type":"result"')).join('\n')
  const s = readStream(cut)
  assert.equal(s.result, null)
  // two messages: 2+2 in, 16+3 out, cache 12328+27756 read, 15428+108 written
  assert.deepEqual(s.tokens, { input: 4, output: 19, cacheRead: 40084, cacheWrite: 15536 })
  // a message streamed in parts repeats its id and usage: counted once
  const msg = cut.split('\n').find((l) => l.startsWith('{"type":"assistant"'))
  assert.deepEqual(readStream(`${msg}\n${msg}\n`).tokens, { input: 2, output: 16, cacheRead: 12328, cacheWrite: 15428 })
})

test('a tail read from the middle: its first, broken line is skipped; lines that are not JSON (stderr) are kept as words', () => {
  const tail = REAL.slice(REAL.indexOf('"usage"') - 5) + 'Error: something went wrong\n'
  const s = readStream(tail)
  assert.equal(s.words, 'Error: something went wrong')
  assert.deepEqual(plainLines(tail).slice(-2), ['done', 'Error: something went wrong'])
})

test('nothing but the start: no output yet — the model named by the start, no tokens', () => {
  const init = REAL.split('\n').find((l) => l.includes('"subtype":"init"'))
  const s = readStream(`${init}\n`)
  assert.equal(s.model, 'claude-haiku-5-5'); assert.equal(s.output, false); assert.equal(s.tokens, null); assert.equal(s.result, null)
  assert.equal(readStream('').output, false); assert.equal(readStream('').model, null)
})

test('only Claude Code\'s own error message (a model not there, usage out) is not output: no real model answered', () => {
  // constructed in the shape a failed start takes (a "<synthetic>" message, then an error result)
  const failed = [
    line({ type: 'system', subtype: 'init', model: 'claude-opus-9', session_id: 'x' }),
    line({ type: 'assistant', message: { id: 'm1', model: '<synthetic>', content: [{ type: 'text', text: "You've hit your 5-hour limit · resets 3pm (America/Chicago)" }], usage: { input_tokens: 0, output_tokens: 0 } } }),
    line({ type: 'result', subtype: 'success', is_error: true, num_turns: 1, result: "You've hit your 5-hour limit · resets 3pm (America/Chicago)", usage: { input_tokens: 0, output_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0 }, total_cost_usd: 0 }),
  ].join('\n')
  const s = readStream(failed)
  assert.equal(s.output, false); assert.equal(s.model, 'claude-opus-9'); assert.equal(s.result.ok, false)
  // the usage rule reads the words, not the JSON
  assert.equal(usageLimitLine(plainLines(failed).join('\n')), "You've hit your 5-hour limit · resets 3pm (America/Chicago)")
  assert.equal(usageLimitLine(REAL), null)
})

test('the model that answered wins over the one the start named (a fallback inside Claude Code)', () => {
  const s = readStream([
    line({ type: 'system', subtype: 'init', model: 'opus' }),
    line({ type: 'assistant', message: { id: 'a', model: 'claude-sonnet-5', content: [{ type: 'text', text: 'hi' }], usage: { input_tokens: 1, output_tokens: 1 } } }),
  ].join('\n'))
  assert.equal(s.model, 'claude-sonnet-5'); assert.deepEqual(s.models, ['claude-sonnet-5']); assert.equal(s.output, true)
})

test('live progress: each line of the stream said in a few words, for a person reading the log', () => {
  const said = REAL.split('\n').filter(Boolean).map((l) => progressLine(l)).filter(Boolean)
  assert.deepEqual(said, [
    'started: claude-haiku-5-5, bypassPermissions',
    'Bash: echo hi',
    'tool result: hi',
    'says: done',
    'ended: success after 2 turns, 4 in / 80 out tokens (40084 cached), API-equivalent $0.0035',
  ])
  assert.equal(progressLine('plain words from stderr'), 'plain words from stderr')
  assert.equal(progressLine('{"type":"rate_limit_event"}'), null)
})
