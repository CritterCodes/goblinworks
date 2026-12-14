import { test } from 'node:test'
import assert from 'node:assert/strict'
import { EventEmitter } from 'node:events'
import { writeFileSync } from 'node:fs'
import { promptFor, replyFrom, threadOf, runCodex, FIRST } from '../src/codex-turn.mjs'

test('the prompt: first turn carries the instructions; a session line is not the owner; files and call said', () => {
  const p = promptFor({ id: 'm1', text: 'hi', files: ['/a.jpg'], call: true }, { first: true })
  assert.ok(p.startsWith(FIRST)); assert.match(p, /from the owner, id m1\]\nhi/); assert.match(p, /\/a\.jpg/); assert.match(p, /live call/)
  const q = promptFor({ id: 'm2', text: 'x', kind: 'tell', from: 'dev' })
  assert.ok(!q.includes(FIRST)); assert.match(q, /session "dev" \(tell\), not the owner/)
})

test('the reply: first paragraph spoken (markdown stripped), the rest shown', () => {
  assert.deepEqual(replyFrom('Done, it **works**.\n\n- detail\n- more', 'm1'), { speak: 'Done, it works.', text: '- detail\n- more', in_reply_to: 'm1' })
  assert.deepEqual(replyFrom('Just this.', 'm2'), { speak: 'Just this.', in_reply_to: 'm2' })
  assert.equal(replyFrom('  ', 'm3').speak, 'Codex finished without an answer.')
})

test('the thread id is read from codex --json output', () => {
  assert.equal(threadOf('noise\n{"type":"thread.started","thread_id":"0199a-abc-123"}\n{"type":"turn.completed"}'), '0199a-abc-123')
  assert.equal(threadOf('{"type":"x"}'), null)
})

test('runCodex: resumes the thread, passes args, reads the final message, keeps the thread', async () => {
  let seen
  const spawnFn = (bin, argv) => {
    seen = argv
    const c = new EventEmitter(); c.stdout = new EventEmitter(); c.kill = () => {}
    setImmediate(() => {
      writeFileSync(argv[argv.indexOf('-o') + 1], 'All done.')
      c.stdout.emit('data', '{"type":"thread.started","thread_id":"t-12345678"}\n'); c.emit('close', 0)
    })
    return c
  }
  const r = await runCodex({ prompt: 'p', thread: 't-12345678', cwd: '/', args: ['-c', 'x=1'], spawnFn })
  assert.deepEqual(seen.slice(5), ['resume', '-c', 'x=1', 't-12345678', 'p'])
  assert.deepEqual(seen.slice(0, 2), ['exec', '--json'])
  assert.deepEqual(r, { final: 'All done.', thread: 't-12345678', code: 0 })
  const fresh = await runCodex({ prompt: 'p', cwd: '/', spawnFn })
  assert.equal(fresh.thread, 't-12345678'); assert.ok(!seen.includes('resume'))
})
