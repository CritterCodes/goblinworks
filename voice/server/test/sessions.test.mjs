import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { Registry } from '../src/sessions.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'reg-'))

test('add, switch, back, remove — and it survives a restart', () => {
  const dir = tmp(); const file = join(dir, 'sessions.json')
  const r = new Registry(file)
  r.add({ name: 'demo', dir }); r.add({ name: 'goblinworks', dir })
  assert.equal(r.active, 'demo')
  assert.equal(r.switchTo('goblinworks'), true)
  assert.equal(r.previous, 'demo')
  const again = new Registry(file)
  assert.equal(again.active, 'goblinworks'); assert.deepEqual(again.names, ['demo', 'goblinworks'])
  again.remove('goblinworks')
  assert.equal(again.active, 'demo')
  assert.equal(again.switchTo('nope'), false)
})

test('bad names, duplicates and missing folders are refused', () => {
  const dir = tmp(); const r = new Registry(join(dir, 's.json'))
  for (const name of ['', 'Demo', 'has space', 'x'.repeat(25), '../etc']) assert.throws(() => r.add({ name, dir }), /name/)
  r.add({ name: 'a', dir })
  assert.throws(() => r.add({ name: 'a', dir }), /already/)
  assert.throws(() => r.add({ name: 'b', dir: '/no/such/folder' }), /No such folder/)
})
