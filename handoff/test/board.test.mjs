// The board itself: states and transitions, each party's state rights, blocked and back, messages and unread flags,
// decisions, the run log, limits and cleaning, and the file it keeps.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync, statSync, writeFileSync, chmodSync } from 'node:fs'
import { join } from 'node:path'
import { openBoard, BoardError, clean, ITCH_WORKFLOW } from '../src/board.mjs'
import { loadConfig } from '../src/auth.mjs'
import { tmp, writeConfig } from './helpers.mjs'

function setup(limits) {
  const dir = tmp()
  const cfg = loadConfig(writeConfig(dir))
  const board = openBoard({ file: join(dir, 'data', 'board.json'), workflow: cfg.workflow, parties: () => [...cfg.parties.keys()], limits })
  const p = (n) => cfg.parties.get(n)
  return { dir, board, bolin: p('bolin'), muse: p('muse'), owner: p('owner') }
}
const refused = (fn, status, re) => assert.throws(fn, (e) => e instanceof BoardError && e.status === status && (!re || re.test(e.message)))

test('the itch line, end to end, each party moving only its own states', () => {
  const { board, bolin, muse } = setup()
  board.put(bolin, 'pack-1', 'spec_ready', { title: 'Goblin tiles', price: 3 }, 'spec in')
  board.put(muse, 'pack-1', 'project_created', { url: 'https://example.itch.io/goblin-tiles' })
  board.put(bolin, 'pack-1', 'zip_uploaded', { build: 'b1' })
  board.put(muse, 'pack-1', 'verified', {})
  const it = board.put(muse, 'pack-1', 'published', { url: 'https://example.itch.io/goblin-tiles' }, 'live')
  assert.equal(it.state, 'published')
  assert.equal(it.fields.spec_ready.title, 'Goblin tiles')
  assert.equal(it.fields.zip_uploaded.build, 'b1')
  assert.deepEqual(it.history.map((h) => h.to), ['spec_ready', 'project_created', 'zip_uploaded', 'verified', 'published'])
  assert.deepEqual(board.items().map((i) => [i.id, i.state, i.title]), [['pack-1', 'published', 'Goblin tiles']])
  assert.deepEqual(board.items('verified'), [])
})

test('a party may not move to a state that is not its own', () => {
  const { board, bolin, muse } = setup()
  refused(() => board.put(muse, 'p', 'spec_ready', {}), 403, /muse may not/)
  board.put(bolin, 'p', 'spec_ready', {})
  refused(() => board.put(bolin, 'p', 'project_created', {}), 403)
  board.put(muse, 'p', 'project_created', {})
  refused(() => board.put(muse, 'p', 'zip_uploaded', {}), 403)
})

test('transitions must follow the workflow; new items start at the start', () => {
  const { board, bolin, muse } = setup()
  refused(() => board.put(bolin, 'p', 'zip_uploaded', {}), 409, /start/)
  board.put(bolin, 'p', 'spec_ready', {})
  refused(() => board.put(muse, 'p', 'verified', {}), 409, /spec_ready → verified/)
  refused(() => board.put(muse, 'p', 'nonsense', {}), 400)
})

test('the same state updates fields (merged; null removes one), by a party that may set it (review of #36)', () => {
  const { board, bolin } = setup()
  board.put(bolin, 'p', 'spec_ready', { title: 'A', price: 2 })
  const it = board.put(bolin, 'p', 'spec_ready', { price: null, tags: ['x'] }, 'tags added')
  assert.deepEqual(it.fields.spec_ready, { title: 'A', tags: ['x'] })
  assert.equal(it.history.at(-1).note, 'tags added')
})

test('any state can go to blocked, and blocked returns only to the state before', () => {
  const { board, bolin, muse } = setup()
  board.put(bolin, 'p', 'spec_ready', {})
  board.put(muse, 'p', 'project_created', {})
  let it = board.put(muse, 'p', 'blocked', { reason: 'itch is down' })
  assert.equal(it.state, 'blocked'); assert.equal(it.blockedFrom, 'project_created')
  refused(() => board.put(bolin, 'p', 'zip_uploaded', {}), 409, /back to project_created/)
  it = board.put(bolin, 'p', 'project_created', {}, 'itch back')   // anyone who may block may unblock
  assert.equal(it.state, 'project_created'); assert.equal(it.blockedFrom, undefined)
})

test('the owner may set any state from any state, and settle decisions', () => {
  const { board, bolin, owner } = setup()
  board.put(owner, 'p', 'verified', {})
  board.put(owner, 'p', 'spec_ready', {}, 'back to the start')
  const d = board.addDecision(bolin, 'p', 'Price at $3 or $5?')
  refused(() => board.settle(bolin, d.id, '$5'), 403)
  const s = board.settle(owner, d.id, '$5')
  assert.equal(s.status, 'settled'); assert.equal(s.answer, '$5'); assert.equal(s.settledBy, 'owner')
  refused(() => board.settle(owner, d.id, 'again'), 409)
  // the asker hears the answer
  assert.match(board.unread(bolin)[0].text, /\$5/)
})

test('messages: to a party or all, unread per party, marked read', () => {
  const { board, bolin, muse, owner } = setup()
  const m1 = board.send(bolin, 'muse', 'spec for pack-1 is up', 'pack-1')
  const m2 = board.send(muse, 'all', 'itch is slow today')
  assert.deepEqual(board.unread(muse).map((m) => m.id), [m1.id])
  assert.deepEqual(board.unread(bolin).map((m) => m.id), [m2.id])
  assert.deepEqual(board.unread(owner).map((m) => m.id), [m2.id])
  assert.equal(board.unread(muse)[0].item, 'pack-1')
  assert.deepEqual(board.markRead(muse, [m1.id, m2.id, 'm-nope']), { marked: 1 })
  assert.deepEqual(board.unread(muse), [])
  assert.equal(board.unread(owner).length, 1)
  refused(() => board.send(bolin, 'stranger', 'hi'), 400, /no party/)
  refused(() => board.send(bolin, 'muse', '   '), 400)
})

test('the run log has every change, in order, and reads from a point', () => {
  const { board, bolin, muse } = setup()
  board.put(bolin, 'p', 'spec_ready', {}, 'go')
  board.send(bolin, 'muse', 'hi')
  board.addDecision(muse, 'p', 'ok?')
  const all = board.log()
  assert.deepEqual(all.map((e) => e.what), ['put', 'message', 'decision'])
  assert.equal(all[0].by, 'bolin'); assert.equal(all[0].to, 'spec_ready'); assert.equal(all[0].note, 'go')
  assert.deepEqual(board.log(all[0].seq).map((e) => e.what), ['message', 'decision'])
})

test('cleaning: control and bidi characters go, newlines and tabs stay', () => {
  assert.equal(clean('a\u0000b\u0007c‮d⁦e​f﻿\r\ng\th'), 'abcdef\ng\th')
  const { board, bolin, muse } = setup()
  const it = board.put(bolin, 'p', 'spec_ready', { 'ti‮tle': 'Evil‮gnp.exe', list: ['a\u0001'] }, 'n\u0000ote')
  assert.deepEqual(it.fields.spec_ready, { title: 'Evilgnp.exe', list: ['a'] })
  assert.equal(it.history[0].note, 'note')
  assert.equal(board.send(bolin, 'muse', '<b>hi</b>⁧').text, '<b>hi</b>')   // kept as text, never HTML
  assert.ok(muse)
})

test('limits: ids, field and text sizes, depth, odd keys', () => {
  const { board, bolin } = setup()
  refused(() => board.put(bolin, 'Bad Id!', 'spec_ready', {}), 400, /id/)
  refused(() => board.put(bolin, 'p', 'spec_ready', { s: 'x'.repeat(4001) }), 413)
  refused(() => board.put(bolin, 'p', 'spec_ready', { a: { b: { c: { d: { e: 1 } } } } }), 400, /deep/)
  refused(() => board.put(bolin, 'p', 'spec_ready', JSON.parse('{"__proto__": {"x": 1}}')), 400, /key/)
  refused(() => board.put(bolin, 'p', 'spec_ready', [1, 2]), 400, /object/)
  refused(() => board.put(bolin, 'p', 'spec_ready', {}, 'n'.repeat(2001)), 413)
  refused(() => board.send(bolin, 'muse', 'x'.repeat(4001)), 413)
  refused(() => board.addDecision(bolin, 'p', 'q'.repeat(2001)), 413)
  const many = Object.fromEntries(Array.from({ length: 10 }, (_, i) => [`k${i}`, 'y'.repeat(1000)]))
  refused(() => board.put(bolin, 'p', 'spec_ready', many), 413, /fields/)
})

test('limits: at most so many items; old messages and log entries roll off', () => {
  const { board, bolin } = setup({ maxItems: 3, maxMessages: 5, maxLog: 6 })
  for (const i of [1, 2, 3]) board.put(bolin, `p${i}`, 'spec_ready', {})
  refused(() => board.put(bolin, 'p4', 'spec_ready', {}), 507, /3 items/)
  for (let i = 0; i < 8; i++) board.send(bolin, 'muse', `m${i}`)
  const store = board.snapshot()
  assert.equal(store.messages.length, 5); assert.equal(store.messages[0].text, 'm3')
  assert.equal(store.log.length, 6)
})

test('the file: private, written whole, read back on restart; a broken one stops the start', () => {
  const { dir, board, bolin } = setup()
  board.put(bolin, 'p', 'spec_ready', { title: 'T' })
  board.send(bolin, 'muse', 'hi')
  const file = join(dir, 'data', 'board.json')
  assert.equal(statSync(file).mode & 0o777, 0o600)
  const cfg = loadConfig(join(dir, 'handoff.json'))
  const again = openBoard({ file, workflow: cfg.workflow, parties: () => [...cfg.parties.keys()] })
  assert.equal(again.get('p').fields.spec_ready.title, 'T')
  assert.equal(again.unread(cfg.parties.get('muse')).length, 1)
  writeFileSync(file, '{broken')
  assert.throws(() => openBoard({ file, workflow: cfg.workflow, parties: () => [] }), /could not be read/)
})

test('get of a missing item is a 404', () => {
  const { board } = setup()
  refused(() => board.get('nope'), 404)
})

test('the default workflow is the itch line', () => {
  assert.deepEqual(ITCH_WORKFLOW.start, ['spec_ready'])
  assert.deepEqual(ITCH_WORKFLOW.next.verified, ['published'])
})


test('review of #36: only a party that may set a state rewrites its fields; an id like constructor is just a missing item', () => {
  const { board, bolin, muse } = setup()
  board.put(bolin, 'pack-1', 'spec_ready', { title: 'T' })
  board.put(muse, 'pack-1', 'project_created', { url: 'https://example.itch.io/good' })
  refused(() => board.put(bolin, 'pack-1', 'project_created', { url: 'https://example.itch.io/evil' }), 403, /may not change the fields/)
  assert.equal(board.get('pack-1').fields.project_created.url, 'https://example.itch.io/good')
  board.put(muse, 'pack-1', 'project_created', { note2: 'ok' })   // its own state: still fine
  refused(() => board.get('constructor'), 404)
  assert.equal(board.put(bolin, 'constructor', 'spec_ready', { title: 'C' }).state, 'spec_ready')
})

test('request 30: a write that fails (disk full, say) changes nothing: not served, not saved by the next write', { skip: process.getuid?.() === 0 && 'root ignores folder modes' }, () => {
  const { dir, board, bolin, muse, owner } = setup()
  const data = join(dir, 'data')
  board.put(bolin, 'pack-1', 'spec_ready', { title: 'A' })
  board.addDecision(bolin, 'pack-1', 'Free?')
  board.send(bolin, 'muse', 'hi')
  const before = board.snapshot()
  chmodSync(data, 0o500)   // the temporary file cannot be made: save() throws
  try {
    assert.throws(() => board.put(bolin, 'pack-2', 'spec_ready', { title: 'B' }))
    assert.throws(() => board.put(bolin, 'pack-1', 'spec_ready', { title: 'changed' }))
    assert.throws(() => board.addDecision(bolin, 'pack-1', 'Or $3?'))
    assert.throws(() => board.send(bolin, 'muse', 'hello'))
    assert.throws(() => board.settle(owner, 'd1', 'free'))
    assert.throws(() => board.markRead(muse, ['m1']))
  } finally { chmodSync(data, 0o700) }
  assert.deepEqual(board.snapshot(), before)
  refused(() => board.get('pack-2'), 404)
  assert.equal(board.get('pack-1').fields.spec_ready.title, 'A')
  assert.equal(board.decisions().length, 1); assert.equal(board.decisions()[0].status, 'open')
  board.send(bolin, 'muse', 'after')    // the next good write must not carry the failed ones to disk
  const cfg = loadConfig(writeConfig(dir))
  const again = openBoard({ file: join(data, 'board.json'), workflow: cfg.workflow, parties: () => [...cfg.parties.keys()] })
  refused(() => again.get('pack-2'), 404)
  assert.equal(again.get('pack-1').fields.spec_ready.title, 'A')
  assert.equal(again.decisions().length, 1)
  assert.deepEqual(again.log().map((e) => e.what), ['put', 'decision', 'message', 'message'])
  assert.equal(again.unread(muse).length, 2)
})
