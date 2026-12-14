// Parties and tokens: the config file, finding a party by token (hashes only), the guard (rate limit, lockout).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { execFileSync } from 'node:child_process'
import { loadConfig, findParty, hashToken, Guard, newToken } from '../src/auth.mjs'
import { tmp, writeConfig, configObject, TOKENS } from './helpers.mjs'

test('a token finds its party; anything else finds none', () => {
  const cfg = loadConfig(writeConfig(tmp()))
  assert.equal(findParty(cfg, TOKENS.muse).name, 'muse')
  assert.equal(findParty(cfg, TOKENS.owner).name, 'owner')
  for (const t of ['', 'x', TOKENS.muse + 'x', TOKENS.muse.slice(0, -1), 'y'.repeat(5000), null, undefined]) assert.equal(findParty(cfg, t), null)
})

test('the config keeps hashes only and says each party\'s states', () => {
  const cfg = loadConfig(writeConfig(tmp()))
  const bolin = cfg.parties.get('bolin')
  assert.equal(bolin.may('spec_ready'), true); assert.equal(bolin.may('published'), false)
  assert.equal(cfg.parties.get('owner').may('published'), true)
  assert.equal(cfg.parties.get('owner').settle, true); assert.equal(bolin.settle, false)
  assert.equal(hashToken('abc'), 'ba7816bf8f01cfea414140de5dae2223b00361a396177a9cb410ff61f20015ad')
})

test('a bad config is refused at load', () => {
  const dir = tmp()
  const bad = (mut, re) => { const o = configObject(); mut(o); assert.throws(() => loadConfig(writeConfig(dir, o)), re) }
  bad((o) => { o.parties.bolin.sha256 = 'plaintext-token' }, /sha256/)
  bad((o) => { o.parties.bolin.states = ['flying'] }, /flying/)
  bad((o) => { o.parties.all = o.parties.bolin }, /all/)
  bad((o) => { o.parties.muse.sha256 = o.parties.bolin.sha256 }, /same token/)
  bad((o) => { o.workflow = { states: ['a'], start: ['b'], next: {} } }, /start/)
})

test('a workflow can be set in the config', () => {
  const o = configObject()
  o.workflow = { states: ['todo', 'done'], start: ['todo'], next: { todo: ['done'] } }
  o.parties.bolin.states = ['todo', 'blocked']; o.parties.muse.states = ['done']
  const cfg = loadConfig(writeConfig(tmp(), o))
  assert.deepEqual(cfg.workflow.states, ['todo', 'done', 'blocked'])
})

test('the guard: per address rate limit, and lockout after bad tokens', () => {
  let t = 0
  const g = new Guard({ now: () => t, rate: 1, burst: 3, maxFails: 3, failWindowMs: 60_000, lockMs: 600_000 })
  assert.equal(g.allow('a'), 0); assert.equal(g.allow('a'), 0); assert.equal(g.allow('a'), 0)
  assert.ok(g.allow('a') > 0)
  assert.equal(g.allow('b'), 0)
  t += 2000; assert.equal(g.allow('a'), 0)
  g.fail('c'); g.fail('c'); assert.equal(g.locked('c'), 0)
  g.fail('c'); assert.ok(g.locked('c') > 0)
  assert.equal(g.locked('d'), 0)
  t += 600_001; assert.equal(g.locked('c'), 0)
})

test('the token CLI prints a token once and stores only its hash', () => {
  const dir = tmp()
  const file = join(dir, 'handoff.json')
  const bin = new URL('../bin/handoff-token.mjs', import.meta.url).pathname
  const out = execFileSync(process.execPath, [bin, 'muse', '--config', file, '--states', 'project_created,verified,published,blocked'], { encoding: 'utf8' })
  const token = out.trim()
  assert.match(token, /^hb_[A-Za-z0-9_-]{43}$/)
  const text = readFileSync(file, 'utf8')
  assert.ok(!text.includes(token))
  assert.equal(statSync(file).mode & 0o077, 0)
  const cfg = loadConfig(file)
  assert.equal(findParty(cfg, token).name, 'muse')
  // a second run replaces the token, keeping the states
  const t2 = execFileSync(process.execPath, [bin, 'muse', '--config', file], { encoding: 'utf8' }).trim()
  assert.equal(findParty(loadConfig(file), token), null)
  assert.equal(findParty(loadConfig(file), t2).may('verified'), true)
  assert.match(newToken(), /^hb_/)
})

test('request 30: rotating a token keeps the config file’s owner, group and mode', () => {
  const dir = tmp()
  const file = writeConfig(dir)
  chmodSync(file, 0o640)
  const bin = new URL('../bin/handoff-token.mjs', import.meta.url).pathname
  const was = statSync(file)
  const token = execFileSync(process.execPath, [bin, 'muse', '--config', file], { encoding: 'utf8' }).trim()
  const now = statSync(file)
  assert.notEqual(now.ino, was.ino)   // a new file, renamed over the old one
  assert.equal(now.uid, process.getuid()); assert.equal(now.gid, process.getgid())
  assert.equal(now.uid, was.uid); assert.equal(now.gid, was.gid)
  assert.equal(now.mode & 0o777, 0o640)
  assert.equal(findParty(loadConfig(file), token).name, 'muse')
  assert.equal(findParty(loadConfig(file), TOKENS.muse), null)
})
