import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readdirSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Outbox } from '../src/outbox.mjs'

test('the outbox keeps words per session until confirmed, on disk (item 10)', () => {
  const dir = mkdtempSync(join(tmpdir(), 'ob-')), file = join(dir, 'outbox.json')
  const a = new Outbox({ file })
  a.add('demo', { id: 'm1', text: 'one' }); a.add('demo', { id: 'm2', text: 'two' }); a.add('gob', { id: 'm3', text: 'three' })
  a.add('demo', { id: 'm1', text: 'one' })                     // the same id twice is kept once
  const b = new Outbox({ file })                                // a restarted hub
  assert.deepEqual(b.of('demo').map(d => d.id), ['m1', 'm2'])
  assert.equal(b.has('gob'), true)
  b.done('demo', 'm1'); b.clear('gob')
  assert.deepEqual(new Outbox({ file }).of('demo').map(d => d.id), ['m2'])
  assert.equal(new Outbox({ file }).has('gob'), false)
  assert.deepEqual(readdirSync(dir), ['outbox.json'])           // written atomically: no temp file left
})

test('a damaged outbox file starts empty instead of stopping the hub', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'ob-')), 'outbox.json')
  writeFileSync(file, '{not json')
  assert.deepEqual(new Outbox({ file }).of('demo'), [])
})
