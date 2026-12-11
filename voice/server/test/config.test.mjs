import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseEnv, resolveHosts, loadConfig } from '../src/config.mjs'

const TOKEN = '0123456789abcdef0123456789abcdef'
const fakeTailscale = () => '100.64.0.1'

test('parseEnv reads KEY=VALUE, drops quotes and comments', () => {
  assert.deepEqual(parseEnv('# c\nA=1\nB = "two"\n  C=\'3\'\nnot a line\n'), { A: '1', B: 'two', C: '3' })
})

test('"tailscale" resolves to the machine\'s Tailscale address', () => {
  assert.deepEqual(resolveHosts('127.0.0.1,tailscale', fakeTailscale), ['127.0.0.1', '100.64.0.1'])
})

test('never listens on every interface', () => {
  for (const bad of ['0.0.0.0', '::', '127.0.0.1,0.0.0.0', '127.0.0.1,']) {
    assert.throws(() => resolveHosts(bad, fakeTailscale), /refusing/)
  }
  assert.throws(() => resolveHosts('tailscale', () => ''), /Tailscale/)
})

test('loadConfig refuses to start without a good token', () => {
  assert.throws(() => loadConfig({}, fakeTailscale), /GOBLIN_VOICE_TOKEN/)
  assert.throws(() => loadConfig({ GOBLIN_VOICE_TOKEN: 'changeme-changeme-changeme-changeme' }, fakeTailscale), /example/)
  const c = loadConfig({ GOBLIN_VOICE_TOKEN: TOKEN, GOBLIN_VOICE_PORT: '9000', GOBLIN_VOICE_STATE_DIR: '/tmp/x' }, fakeTailscale)
  assert.equal(c.port, 9000)
  assert.deepEqual(c.hosts, ['127.0.0.1', '100.64.0.1'])
})
