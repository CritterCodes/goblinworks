import { test } from 'node:test'
import assert from 'node:assert/strict'
import { typedLine, tmuxDelivery, channelDelivery } from '../src/delivery.mjs'

test('typedLine is one line with the message id, control characters gone', () => {
  assert.equal(typedLine({ id: 'm-1', text: 'run the\ntests\u001b[2J  now' }), '[goblin-voice message_id=m-1] run the tests [2J now')
})

test('tmux delivery types the line literally, then presses Enter, one message at a time', async () => {
  const calls = []
  const deliver = tmuxDelivery({ target: 'gv', enterDelayMs: 1, exec: async (bin, args) => { calls.push(args.join(' ')) } })
  await Promise.all([deliver({ id: 'a', text: 'one' }), deliver({ id: 'b', text: 'two' })])
  assert.deepEqual(calls, [
    'send-keys -t =gv: -l -- [goblin-voice message_id=a] one', 'send-keys -t =gv: Enter',
    'send-keys -t =gv: -l -- [goblin-voice message_id=b] two', 'send-keys -t =gv: Enter',
  ])
})

test('a tmux failure is logged, not thrown, and the next message still goes', async () => {
  const logs = []
  let n = 0
  const deliver = tmuxDelivery({ target: 'gv', enterDelayMs: 1, log: m => logs.push(m), exec: async () => { if (n++ === 0) throw new Error('no session') } })
  await deliver({ id: 'a', text: 'x' })
  await deliver({ id: 'b', text: 'y' })
  assert.equal(logs.length, 1)
  assert.equal(n, 3)
})

// Item 2 (2026-12-11): the bridge confirms a message to the hub only once it went in, so each way says whether it did.
test('each way of delivering says whether the message went in', async () => {
  const typed = tmuxDelivery({ target: 'gv', enterDelayMs: 1, exec: async () => {} })
  assert.equal(await typed({ id: 'a', text: 'x' }), true)
  const broken = tmuxDelivery({ target: 'gv', enterDelayMs: 1, exec: async () => { throw new Error('no session') } })
  assert.equal(await broken({ id: 'b', text: 'y' }), false)
  const sent = channelDelivery({ mcp: { notification: async () => {} } })
  assert.equal(await sent({ id: 'c', text: 'z' }), true)
  const dropped = channelDelivery({ mcp: { notification: async () => { throw new Error('not connected') } } })
  assert.equal(await dropped({ id: 'd', text: 'w' }), false)
})

// A call (2026-12-11): the session is told, so it answers like a phone call and speaks before long work.
test('in a call the message says so: call="1" on the channel, call=1 on a typed line', async () => {
  assert.equal(typedLine({ id: 'm-1', text: 'hi', call: true }), '[goblin-voice message_id=m-1 call=1] hi')
  let sent
  const ch = channelDelivery({ mcp: { notification: async n => { sent = n } } })
  await ch({ id: 'c', text: 'z', call: true })
  assert.equal(sent.params.meta.call, '1')
  await ch({ id: 'd', text: 'w' })
  assert.equal(sent.params.meta.call, undefined)
})

// Review of the chief hub (2026-12-12): a line from another session (tell_bolin) is not the owner speaking.
test('a tell is marked as from a session, not the phone: on the channel and on a typed line', async () => {
  let sent
  const ch = channelDelivery({ mcp: { notification: async n => { sent = n } } })
  await ch({ id: 't-1', text: '[from demo] paused the runner', kind: 'tell', from: 'demo' })
  assert.equal(sent.params.meta.source, 'session')
  assert.equal(sent.params.meta.kind, 'tell')
  assert.equal(sent.params.meta.from, 'demo')
  await ch({ id: 'p-1', text: 'hi' })
  assert.equal(sent.params.meta.source, 'phone')
  assert.equal(sent.params.meta.kind, undefined)
  assert.equal(typedLine({ id: 't-1', text: '[from demo] x', kind: 'tell', from: 'demo' }), '[goblin-voice message_id=t-1 kind=tell from=demo] [from demo] x')
})


test('the chief\'s question (ask) is marked like a tell: source session, kind ask, from him', async () => {
  let sent
  const ch = channelDelivery({ mcp: { notification: async n => { sent = n } } })
  await ch({ id: 'k-1', text: '[Bolin asks] status?', kind: 'ask', from: 'bolin' })
  assert.deepEqual([sent.params.meta.source, sent.params.meta.kind, sent.params.meta.from], ['session', 'ask', 'bolin'])
  assert.equal(typedLine({ id: 'k-1', text: '[Bolin asks] status?', kind: 'ask', from: 'bolin' }), '[goblin-voice message_id=k-1 kind=ask from=bolin] [Bolin asks] status?')
})
