import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, basename } from 'node:path'
import { saveFiles, safeName, withAttachments, splitAttachments, isPicture } from '../src/uploads.mjs'

test('files (2026-12-14): saved owner-only under a safe name, with their bytes', () => {
  const root = mkdtempSync(join(tmpdir(), 'up-'))
  const [p] = saveFiles(root, 'goblinworks', [{ name: 'plan notes.md', data: Buffer.from('# hi').toString('base64') }])
  assert.match(basename(p), /^\d+-f0-plan_notes\.md$/)
  assert.equal(readFileSync(p, 'utf8'), '# hi')
  assert.equal(statSync(p).mode & 0o777, 0o600)
})

test('files: names cannot climb out or hide; too many or too big refused', () => {
  assert.equal(safeName('../../etc/passwd'), 'passwd')
  assert.equal(safeName('.bashrc'), 'bashrc')
  assert.equal(safeName(''), 'file')
  const root = mkdtempSync(join(tmpdir(), 'up-'))
  assert.throws(() => saveFiles(root, 'goblinworks', Array(7).fill({ name: 'a', data: '' })), /at most 6/)
  assert.throws(() => saveFiles(root, 'goblinworks', [{ name: 'a' }]), /without its contents/)
  assert.throws(() => saveFiles(root, '../x', [{ name: 'a', data: '' }]), /bad session/)
})

test('the attachment line says Files when any is not a picture, and splits back either way', () => {
  assert.equal(isPicture('/u/s/1-0.jpg'), true); assert.equal(isPicture('/u/s/1-f0-a.md'), false)
  const both = withAttachments('look', ['/u/s/1-0.jpg', '/u/s/1-f0-a.md'])
  assert.match(both, /\[Files attached — open them with the Read tool: \/u\/s\/1-0\.jpg, \/u\/s\/1-f0-a\.md\]$/)
  assert.deepEqual(splitAttachments(both), { text: 'look', images: ['/u/s/1-0.jpg', '/u/s/1-f0-a.md'] })
  assert.match(withAttachments('', ['/u/s/1-0.png']), /^\[Images attached/)
})

test('review of #34: an extension like toString or __proto__ is a file, never a picture', () => {
  assert.equal(isPicture('/u/s/1-f0-a.toString'), false)
  assert.equal(isPicture('/u/s/1-f0-b.__proto__'), false)
  assert.equal(isPicture('/u/s/1-f0-c.constructor'), false)
  assert.match(withAttachments('', ['/u/s/1-f0-a.toString']), /^\[Files attached/)
})
