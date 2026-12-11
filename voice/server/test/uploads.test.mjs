import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, readFileSync, statSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { saveImages, withAttachments, splitAttachments, MAX_IMAGES } from '../src/uploads.mjs'

const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex').toString('base64')

test('images are saved in the session\'s own folder, owner-only, and their paths returned', () => {
  const dir = mkdtempSync(join(tmpdir(), 'up-'))
  const paths = saveImages(dir, 'demo', [{ mime: 'image/png', data: png }, { mime: 'image/jpeg', data: png }])
  assert.equal(paths.length, 2)
  assert.ok(paths[0].startsWith(join(dir, 'demo') + '/') && paths[0].endsWith('.png'))
  assert.ok(paths[1].endsWith('.jpg'))
  assert.equal(readFileSync(paths[0]).toString('hex').slice(0, 16), '89504e470d0a1a0a')
  assert.equal(statSync(paths[0]).mode & 0o777, 0o600)
})

test('anything that is not a picture, too many, or too big is refused', () => {
  const dir = mkdtempSync(join(tmpdir(), 'up-'))
  assert.throws(() => saveImages(dir, 'demo', [{ mime: 'text/html', data: png }]), /picture/)
  assert.throws(() => saveImages(dir, 'demo', Array(MAX_IMAGES + 1).fill({ mime: 'image/png', data: png })), /at most/)
  assert.throws(() => saveImages(dir, '../etc', [{ mime: 'image/png', data: png }]), /session/)
  assert.throws(() => saveImages(dir, 'demo', [{ mime: 'image/png', data: 'A'.repeat(15 * 1024 * 1024) }]), /too big/)
})

test('the words Claude gets name the files, and the line can be taken back off', () => {
  const t = withAttachments('what is wrong here', ['/s/up/demo/1-0.jpg', '/s/up/demo/1-1.jpg'])
  assert.match(t, /^what is wrong here\n\n\[Images attached — open them with the Read tool: \/s\/up\/demo\/1-0.jpg, \/s\/up\/demo\/1-1.jpg\]$/)
  assert.deepEqual(splitAttachments(t), { text: 'what is wrong here', images: ['/s/up/demo/1-0.jpg', '/s/up/demo/1-1.jpg'] })
  assert.deepEqual(splitAttachments('no pictures'), { text: 'no pictures', images: [] })
  assert.equal(withAttachments('hi', []), 'hi')
  assert.match(withAttachments('', ['/a.jpg']), /^\[Images attached/)
})
