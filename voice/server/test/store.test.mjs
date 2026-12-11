import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { MessageStore } from '../src/store.mjs'

test('numbers messages, returns what came after a seq, survives a restart', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'gv-')), 'm.json')
  const s = new MessageStore({ file, keep: 3 })
  for (const t of ['a', 'b', 'c', 'd']) s.append({ from: 'you', text: t })
  assert.equal(s.lastSeq, 4)
  assert.deepEqual(s.since(2).map(m => m.text), ['c', 'd'])
  assert.deepEqual(s.since(0).map(m => m.text), ['b', 'c', 'd'], 'keeps only the last 3')
  const again = new MessageStore({ file, keep: 3 })
  assert.equal(again.lastSeq, 4)
  assert.equal(again.append({ from: 'you', text: 'e' }).seq, 5)
})
