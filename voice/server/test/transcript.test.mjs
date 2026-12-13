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

// The shape of a real queued-message row (text replaced): a message that arrived while a turn was running.
const queued = prompt => ({ parentUuid: 'p', isSidechain: false, type: 'attachment',
  attachment: { type: 'queued_command', prompt, commandMode: 'prompt', origin: { kind: 'channel', server: 'goblin-voice' }, isMeta: true },
  uuid: 'q', timestamp: '2026-12-11T10:00:00Z' })

test('a message queued mid-turn starts a new turn: its plain answer is spoken even after an earlier reply', () => {
  const rows = [channel('hi'), tool('mcp__goblin-voice__reply'), result(), queued('<channel source="goblin-voice" message_id="p-2">and this</channel>'), said('This too.')]
  assert.deepEqual(turnToSpeak(rows), { text: 'This too.' })
})

test('the spoken answer carries the id of the turn\'s last Claude row, for the phone to match', () => {
  const rows = [typed('go'), { ...said('Done.'), uuid: 'u-9' }]
  assert.deepEqual(turnToSpeak(rows, 'Done.'), { text: 'Done.', id: 'u-9' })
})

// ask_session (2026-12-12): a turn started by another session's line (the chief's question, a tell) is not the owner's:
// nothing of it is read in his glasses; the Stop hook only ends it.
test('a turn started by a session\'s line (channel or typed) is never spoken to the owner', () => {
  const ask = { type: 'user', isMeta: true, origin: { kind: 'channel', server: 'goblin-voice' }, message: { role: 'user', content: '<channel source="goblin-voice" message_id="k-1" kind="ask" from="bolin">[Bolin asks] why are the builders off?</channel>' } }
  assert.equal(turnToSpeak([ask, tool('mcp__goblin-voice__tell_bolin'), result(), said('Told him: engine work.')]), null)
  assert.equal(turnToSpeak([typed('[goblin-voice message_id=k-2 kind=ask from=bolin] [Bolin asks] status?'), said('Told him.')]), null)
  // the owner's own words still are
  assert.deepEqual(turnToSpeak([typed('[goblin-voice message_id=p-1] status?'), said('All green.')]), { text: 'All green.' })
})

// review, 2026-12-12: an ask arriving while the owner's turn runs (a queued_command row) does not take his answer away.
test('owner message, then the chief\'s question mid-turn: the final text is still spoken; an ask alone is not', () => {
  const queuedAsk = { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', origin: { kind: 'channel' },
    prompt: '<channel source="goblin-voice" message_id="k-1" kind="ask" from="bolin">[Bolin asks] status?</channel>' } }
  const ask = { type: 'user', isMeta: true, origin: { kind: 'channel', server: 'goblin-voice' }, message: { role: 'user', content: '<channel source="goblin-voice" message_id="k-2" kind="ask" from="bolin">[Bolin asks] status?</channel>' } }
  assert.deepEqual(turnToSpeak([channel('check the build'), said('Looking.'), queuedAsk, tool('Bash'), result(), said('The build passes.')]), { text: 'The build passes.' })
  // his turn ended (answered), then the ask came on its own: not spoken, and his old answer not again
  assert.equal(turnToSpeak([channel('check the build'), said('The build passes.'), sys(), ask, said('Told Bolin.')]), null)
  assert.equal(turnToSpeak([ask, said('Told Bolin.')]), null)
  // a typed ask queued mid-turn, the same
  const queuedTyped = { type: 'attachment', attachment: { type: 'queued_command', commandMode: 'prompt', origin: { kind: 'human' }, prompt: '[goblin-voice message_id=k-3 kind=ask from=bolin] [Bolin asks] status?' } }
  assert.deepEqual(turnToSpeak([typed('run the tests'), queuedTyped, said('All pass.')]), { text: 'All pass.' })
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
