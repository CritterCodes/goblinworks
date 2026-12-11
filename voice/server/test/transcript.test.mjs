import { test } from 'node:test'
import assert from 'node:assert/strict'
import { turnToSpeak } from '../src/transcript.mjs'

const typed = text => ({ type: 'user', message: { role: 'user', content: text } })
const channel = text => ({ type: 'user', isMeta: true, origin: { kind: 'channel', server: 'goblin-voice' }, message: { role: 'user', content: `<channel source="goblin-voice">${text}</channel>` } })
const meta = text => ({ type: 'user', isMeta: true, message: { role: 'user', content: text } })
const said = text => ({ type: 'assistant', message: { content: [{ type: 'text', text }] } })
const tool = name => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input: {} }] } })
const result = () => ({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } })
const sys = () => ({ type: 'system', subtype: 'turn_duration' })

test('a turn typed in the app is spoken: its final text', () => {
  const rows = [typed('old'), said('old answer'), typed('run the tests'), said('Running them.'), tool('Bash'), result(), said('All 22 pass. Nothing else changed.'), sys()]
  assert.deepEqual(turnToSpeak(rows), { text: 'All 22 pass. Nothing else changed.' })
})

test('a glasses turn already answered with reply is not spoken twice', () => {
  const rows = [channel('hi'), tool('mcp__goblin-voice__reply'), result(), said('I replied.'), sys()]
  assert.equal(turnToSpeak(rows), null)
})

test('a typed turn where Claude chose to call reply is not spoken twice either', () => {
  assert.equal(turnToSpeak([typed('tell me on the glasses'), tool('mcp__goblin-voice__reply'), result(), said('Done.')]), null)
})

test('meta rows (reminders, command output) do not start a turn', () => {
  const rows = [typed('what changed'), said('Two files.'), meta('<system-reminder>x</system-reminder>')]
  assert.deepEqual(turnToSpeak(rows), { text: 'Two files.' })
})

test('several text blocks in the last message are joined; no text means nothing to say', () => {
  const rows = [typed('q'), { type: 'assistant', message: { content: [{ type: 'text', text: 'One.' }, { type: 'text', text: 'Two.' }] } }]
  assert.deepEqual(turnToSpeak(rows), { text: 'One.\n\nTwo.' })
  assert.equal(turnToSpeak([typed('q'), tool('Bash'), result()]), null)
  assert.equal(turnToSpeak([]), null)
})

test('the hook can run before the final message reaches the file: last_assistant_message is used', () => {
  assert.deepEqual(turnToSpeak([typed('q')], 'The answer.'), { text: 'The answer.' })
  assert.equal(turnToSpeak([channel('q'), tool('mcp__goblin-voice__reply'), result()], 'I replied.'), null)
})

test('any reply in a turn is its answer: the final text is not spoken again, even after more tools (ScheduleWakeup, a commit)', () => {
  const ch = { type: 'user', isMeta: true, origin: { kind: 'channel' }, message: { content: '<channel source="goblin-voice">go</channel>' } }
  const rep = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__goblin-voice__reply', input: { speak: 'On it.' } }] } }
  const res = { type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } }
  const bash = { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'Bash', input: {} }] } }
  const done = { type: 'assistant', message: { content: [{ type: 'text', text: 'Done: all pass.' }] } }
  assert.equal(turnToSpeak([ch, rep, res, bash, res, done], 'Done: all pass.'), null)
  assert.deepEqual(turnToSpeak([ch, bash, res, done], 'Done: all pass.'), { text: 'Done: all pass.' })
  assert.equal(turnToSpeak([ch, bash, res, rep, res, done], 'Done: all pass.'), null)
})
