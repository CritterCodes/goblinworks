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
