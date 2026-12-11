import { test } from 'node:test'
import assert from 'node:assert/strict'
import { checkBearer, validateToken, newToken } from '../src/auth.mjs'

const TOKEN = 'a'.repeat(64)

test('accepts the right token in a Bearer header', () => {
  assert.equal(checkBearer(`Bearer ${TOKEN}`, TOKEN), true)
})

test('rejects a missing, empty, wrong or wrongly shaped header', () => {
  assert.equal(checkBearer(undefined, TOKEN), false)
  assert.equal(checkBearer('', TOKEN), false)
  assert.equal(checkBearer(`Bearer ${'b'.repeat(64)}`, TOKEN), false)
  assert.equal(checkBearer(`Bearer ${TOKEN}x`, TOKEN), false)
  assert.equal(checkBearer(`Bearer ${TOKEN.slice(1)}`, TOKEN), false)
  assert.equal(checkBearer(TOKEN, TOKEN), false)
  assert.equal(checkBearer(`Basic ${TOKEN}`, TOKEN), false)
})

test('never accepts anything when the server has no token', () => {
  assert.equal(checkBearer('Bearer ', ''), false)
  assert.equal(checkBearer('Bearer undefined', undefined), false)
})

test('a server token must be long and random-looking', () => {
  assert.throws(() => validateToken(''), /GOBLIN_VOICE_TOKEN/)
  assert.throws(() => validateToken('short'), /at least 32/)
  assert.throws(() => validateToken('changeme'.repeat(5)), /example/)
  assert.equal(validateToken(TOKEN.replace(/a/g, 'f').slice(0, 31) + '0123456789abcdef'), true)
})

test('newToken makes a 64-hex-character token that passes validation', () => {
  const t = newToken()
  assert.match(t, /^[0-9a-f]{64}$/)
  assert.notEqual(t, newToken())
  assert.equal(validateToken(t), true)
})
