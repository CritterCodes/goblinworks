import { test } from 'node:test'
import assert from 'node:assert/strict'
import { historyFrom } from '../src/history.mjs'

const user = (content, extra = {}) => ({ type: 'user', timestamp: '2026-12-09T20:00:00Z', message: { role: 'user', content }, ...extra })
const said = (text) => ({ type: 'assistant', timestamp: '2026-12-09T20:00:05Z', message: { content: [{ type: 'text', text }] } })
const tool = (name) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name, input: {} }] } })
const result = () => ({ type: 'user', message: { content: [{ type: 'tool_result', content: 'ok' }] } })

test('a turn: what the owner said, then Claude\'s words — the last its own item, as the Stop hook sends it (tool calls and results left out)', () => {
  const items = historyFrom([user('run the tests'), said('Running them.'), tool('Bash'), result(), said('All 22 pass.')])
  assert.deepEqual(items.map(i => [i.role, i.text]), [['you', 'run the tests'], ['claude', 'Running them.'], ['claude', 'All 22 pass.']])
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
  assert.deepEqual(items[0], { role: 'you', text: 'what is this', ts: '2026-12-09T20:00:00Z', via: 'voice', images: ['/upload/demo/1-0.jpg'] })
  assert.deepEqual([items[2].text, items[2].pasted], ['and this one', 1])
})

test('a turn answered with the voice reply shows that reply only, not the final message written for the terminal too', () => {
  const rows = [
    { type: 'user', isMeta: true, message: { content: '<channel source="goblin-voice" message_id="p-1">does the lab have machines</channel>' }, timestamp: '2026-12-11T02:59:44Z' },
    { type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__goblin-voice__reply', input: { speak: 'Maybe.', text: '**Maybe, but not tonight.**' } }] }, timestamp: '2026-12-11T02:59:53Z' },
    { type: 'user', message: { content: [{ type: 'tool_result', content: 'sent' }] }, timestamp: '2026-12-11T02:59:53Z' },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Maybe, but it will not help much tonight.' }] }, timestamp: '2026-12-11T02:59:56Z' },
    { type: 'user', message: { content: 'typed: and now?' }, timestamp: '2026-12-11T03:00:00Z' },
    { type: 'assistant', message: { content: [{ type: 'text', text: 'Now this.' }] }, timestamp: '2026-12-11T03:00:05Z' },
  ]
  const claude = historyFrom(rows).filter(i => i.role === 'claude').map(i => i.text)
  assert.deepEqual(claude, ['**Maybe, but not tonight.**', 'Now this.'])
})

test('a wake-up starts a new turn (a result after a task notification is shown); any reply in a turn is its answer, each reply its own item; a voice message queued mid-turn is shown', () => {
  const reply = (t) => ({ type: 'assistant', message: { content: [{ type: 'tool_use', name: 'mcp__goblin-voice__reply', input: { speak: t } }] } })
  const rows = [
    user('<channel source="goblin-voice" message_id="p-2">run the review and tell me</channel>', { isMeta: true, origin: { kind: 'channel' } }),
    reply('On it.'), result(), said('Started the reviewer in the background.'),
    user('<task-notification>done</task-notification>', { origin: { kind: 'task-notification' } }),
    said('The review found one must-fix.'),
    user('try again'), reply('Will do.'), result(), tool('ScheduleWakeup'), result(), said('Will do, for the terminal.'),
    { type: 'attachment', attachment: { type: 'queued_command', prompt: '<channel source="goblin-voice" message_id="p-3">and the app?</channel>' } },
    reply('The app too.'), result(), said('The app too, for the terminal.'),
    user('two answers'), reply('First.'), result(), reply('Second.'), result(), said('First. Second, for the terminal.'),
  ]
  assert.ok(historyFrom(rows).some(i => i.role === 'you' && i.text === 'and the app?' && i.via === 'voice'))
  const claude = historyFrom(rows).filter(i => i.role === 'claude').map(i => i.text)
  assert.deepEqual(claude, ['On it.', 'The review found one must-fix.', 'Will do.', 'The app too.', 'First.', 'Second.'])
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
