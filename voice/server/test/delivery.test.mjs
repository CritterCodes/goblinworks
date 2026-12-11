import { test } from 'node:test'
import assert from 'node:assert/strict'
import { typedLine, tmuxDelivery } from '../src/delivery.mjs'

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
