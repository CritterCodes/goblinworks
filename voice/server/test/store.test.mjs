import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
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
  s.flush()
  const again = new MessageStore({ file, keep: 3 })
  assert.equal(again.lastSeq, 4)
  assert.equal(again.append({ from: 'you', text: 'e' }).seq, 5)
})

test('the message log has an id, made with the file and kept across restarts; a broken file starts a new log', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'gv-')), 'm.json')
  const s = new MessageStore({ file })
  assert.match(s.logId, /^[\w-]{8,}$/)
  s.append({ from: 'you', text: 'a' })
  s.flush()
  assert.equal(new MessageStore({ file }).logId, s.logId)
  writeFileSync(file, 'not json')
  const fresh = new MessageStore({ file })
  assert.notEqual(fresh.logId, s.logId)
  assert.equal(fresh.lastSeq, 0)
})
