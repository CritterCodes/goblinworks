// The project watcher (src/watch.mjs, DECISIONS 62): rules over files and commands, alerts through the hub's notices.
// A fake clock and fake files: nothing here reads the machine or waits on real time.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { closeAfter } from './support.mjs'
import { Watcher, parseConfig, readCheck, holds, watchConfigPath, startWatch } from '../src/watch.mjs'

const MIN = 60_000

/** Fake files and commands: `files` maps a path to { text, mtime }; `run` answers a command. */
function fakeIo({ files = {}, run = async () => ({ code: 0, stdout: '' }), meminfo = '' } = {}) {
  return {
    files,
    async readText(p) { if (!(p in files)) throw Object.assign(new Error(`no ${p}`), { code: 'ENOENT' }); return files[p].text },
    async tail(p, lines) { const t = await this.readText(p); return t.split('\n').filter(Boolean).slice(-lines) },
    async mtime(p) { if (!(p in files)) throw Object.assign(new Error(`no ${p}`), { code: 'ENOENT' }); return files[p].mtime },
    async list(dir) { return Object.keys(files).filter(p => p.startsWith(dir + '/')).map(p => p.slice(dir.length + 1)).filter(n => !n.includes('/')) },
    run,
    async meminfo() { return meminfo },
  }
}

function setup(config, io, { start = Date.parse('2026-12-11T12:00:00Z') } = {}) {
  const dir = mkdtempSync(join(tmpdir(), 'gv-watch-'))
  const configFile = join(dir, 'watch.json')
  writeFileSync(configFile, typeof config === 'string' ? config : JSON.stringify(config))
  const clock = { t: start }
  const sent = [], logs = []
  const w = new Watcher({ configFile, stateFile: join(dir, 'watch-state.json'), notify: n => sent.push(n), log: m => logs.push(m), now: () => clock.t, io })
  return { w, clock, sent, logs, dir, configFile }
}

const flagRule = (extra = {}) => ({
  id: 'flag', title: 'The flag is up', every: 60,
  check: { kind: 'file-match', path: '/p/flag.json', json: 'up' }, fire: { equals: true },
  message: 'The flag says {value}.', ...extra,
})

test('fires once, then stays quiet while it keeps firing', async () => {
  const io = fakeIo({ files: { '/p/flag.json': { text: '{"up":true}', mtime: 0 } } })
  const { w, clock, sent } = setup({ rules: [flagRule()] }, io)
  await w.tick()
  assert.equal(sent.length, 1)
  assert.equal(sent[0].speak, 'The flag is up')
  assert.equal(sent[0].text, 'The flag says true.')
  assert.ok(!sent[0].silent)
  for (let i = 0; i < 10; i++) { clock.t += MIN; await w.tick() }
  assert.equal(sent.length, 1, 'no second alert while it keeps firing')
  assert.equal(w.status().rules[0].state, 'firing')
})

test('a rule is checked only every `every` seconds', async () => {
  let runs = 0
  const io = fakeIo({ run: async () => { runs++; return { code: 0, stdout: 'fine' } } })
  const { w, clock } = setup({ rules: [{ id: 'c', title: 'C', every: 300, check: { kind: 'command', cmd: ['/bin/true'] } }] }, io)
  await w.tick(); clock.t += MIN; await w.tick(); clock.t += 4 * MIN; await w.tick()
  assert.equal(runs, 2)
})

test('reminds after remindAfter while still firing (default 2 h)', async () => {
  const io = fakeIo({ files: { '/p/flag.json': { text: '{"up":true}', mtime: 0 } } })
  const { w, clock, sent } = setup({ rules: [flagRule()] }, io)
  await w.tick()
  clock.t += 119 * MIN; await w.tick()
  assert.equal(sent.length, 1)
  clock.t += 2 * MIN; await w.tick()
  assert.equal(sent.length, 2)
  assert.match(sent[1].text, /^Still /)
  clock.t += 30 * MIN; await w.tick()
  assert.equal(sent.length, 2)
  const r = setup({ rules: [flagRule({ remindAfter: 600 })] }, io)
  await r.w.tick(); r.clock.t += 11 * MIN; await r.w.tick()
  assert.equal(r.sent.length, 2)
})

test('clears with a text-only "resolved" notice, and fires again after', async () => {
  const io = fakeIo({ files: { '/p/flag.json': { text: '{"up":true}', mtime: 0 } } })
  const { w, clock, sent } = setup({ rules: [flagRule()] }, io)
  await w.tick()
  io.files['/p/flag.json'].text = '{"up":false}'
  clock.t += MIN; await w.tick()
  assert.equal(sent.length, 2)
  assert.equal(sent[1].silent, true, 'resolved is never spoken')
  assert.match(sent[1].text, /^Resolved: The flag is up/)
  assert.equal(w.status().rules[0].state, 'ok')
  io.files['/p/flag.json'].text = '{"up":true}'
  clock.t += MIN; await w.tick()
  assert.equal(sent.length, 3)
  assert.ok(!sent[2].silent)
})

test('a firing rule held over a restart is not alerted again (state on disk)', async () => {
  const io = fakeIo({ files: { '/p/flag.json': { text: '{"up":true}', mtime: 0 } } })
  const a = setup({ rules: [flagRule()] }, io)
  await a.w.tick()
  assert.equal(a.sent.length, 1)
  const state = JSON.parse(readFileSync(join(a.dir, 'watch-state.json'), 'utf8'))
  assert.equal(state.rules.flag.state, 'firing')
  const sent = []
  const b = new Watcher({ configFile: a.configFile, stateFile: join(a.dir, 'watch-state.json'), notify: n => sent.push(n), now: () => a.clock.t + MIN, io })
  await b.tick()
  assert.equal(sent.length, 0)
})

test('quiet: alerts go as stored notices (the phone holds them in quiet mode), resolved ones marked not to speak', async () => {
  // The hub's quiet mode lives on the phone (DECISIONS 56): a stored notice is held there and never spoken while quiet.
  // So the watcher must use exactly the /notify path, never an announce, and mark a "resolved" one silent.
  const { createHub } = await import('../src/hub.mjs')
  const { MessageStore } = await import('../src/store.mjs')
  const dir = mkdtempSync(join(tmpdir(), 'gv-watch-hub-'))
  const store = new MessageStore({ file: join(dir, 'messages.json') })
  const hub = createHub({ store, registry: { sessions: [], names: [], active: null, get: () => null } })
  const io = fakeIo({ files: { '/p/flag.json': { text: '{"up":true}', mtime: 0 } } })
  const { w, clock } = setup({ rules: [flagRule()] }, io)
  w.notify = n => hub.notice(n)
  await w.tick()
  io.files['/p/flag.json'].text = '{"up":false}'
  clock.t += MIN; await w.tick()
  const [alert, resolved] = store.since(0)
  assert.equal(alert.from, 'notice'); assert.match(alert.speak, /^The flag is up/); assert.ok(!alert.said)
  assert.equal(resolved.from, 'notice'); assert.equal(resolved.said, true)
})

test('fire.for: must stay bad that long before it fires', async () => {
  const io = fakeIo({ files: { '/p/flag.json': { text: '{"up":true}', mtime: 0 } } })
  const { w, clock, sent } = setup({ rules: [flagRule({ fire: { equals: true, for: 900 } })] }, io)
  await w.tick(); clock.t += 10 * MIN; await w.tick()
  assert.equal(sent.length, 0)
  assert.equal(w.status().rules[0].state, 'pending')
  io.files['/p/flag.json'].text = '{"up":false}'; clock.t += MIN; await w.tick()
  io.files['/p/flag.json'].text = '{"up":true}'; clock.t += MIN; await w.tick()
  clock.t += 10 * MIN; await w.tick()
  assert.equal(sent.length, 0, 'the clock restarted when it went good')
  clock.t += 6 * MIN; await w.tick()
  assert.equal(sent.length, 1)
})

test('a bad config never throws: bad JSON, bad rules, a missing file, a failing check', async () => {
  const io = fakeIo({ run: async () => { throw Object.assign(new Error('spawn /nope ENOENT'), { code: 'ENOENT' }) } })
  for (const text of ['{nope', '"text"', '{"rules": 3}', 'null', '']) {
    const { w, sent } = setup(text, io)
    await w.tick()
    assert.equal(sent.length, 0)
    assert.ok(w.status().errors.length >= 1, `an error is shown for ${JSON.stringify(text)}`)
  }
  const { w, sent, logs } = setup({ rules: [
    { id: 'a', title: 'no check' },
    { id: 'b', title: 'bad kind', check: { kind: 'telnet' } },
    { id: 'c', title: 'bad regex', check: { kind: 'repeat', path: '/x', regex: '([' } },
    { id: 'd', title: 'command gone', check: { kind: 'command', cmd: ['/nope'] } },
    { id: 'e', title: 'file gone', check: { kind: 'file-age', path: '/gone/*.log' }, fire: { minutes: 5 } },
    { id: 'd', title: 'a second d' },
    { title: 'no id' },
  ] }, io)
  await w.tick(); await w.tick()
  const st = w.status()
  assert.deepEqual(st.rules.map(r => r.id), ['d', 'e'])
  assert.equal(st.rules[0].state, 'error'); assert.equal(st.rules[1].state, 'error')
  assert.equal(st.errors.length, 5)
  assert.equal(sent.length, 0, 'an error is not an alert')
  // a missing config: no watcher at all, one line said
  const lines = []
  assert.equal(startWatch({ env: { GOBLIN_WATCH_CONFIG: '/nowhere/watch.json' }, stateDir: '/tmp', notify: () => {}, log: m => lines.push(m) }), null)
  assert.equal(lines.length, 1)
  void logs
})

test('a notify that throws does not stop the watcher', async () => {
  const io = fakeIo({ files: { '/p/flag.json': { text: '{"up":true}', mtime: 0 } } })
  const { w } = setup({ rules: [flagRule()] }, io)
  w.notify = () => { throw new Error('hub down') }
  await w.tick()
  assert.equal(w.status().rules[0].state, 'firing')
})

test('command: a non-zero exit or stdout matching fires; the output goes in the message, cut short', async () => {
  const io = fakeIo({ run: async (cmd) => cmd[1] === 'bad' ? { code: 3, stdout: 'x'.repeat(2000) } : { code: 0, stdout: 'ERROR: disk' } })
  const bad = await readCheck({ kind: 'command', cmd: ['/t', 'bad'] }, io, 0)
  assert.equal(bad.exit, 3)
  assert.ok(holds({ exit: 'nonzero' }, bad))
  const ok = await readCheck({ kind: 'command', cmd: ['/t', 'ok'] }, io, 0)
  assert.ok(!holds({ exit: 'nonzero' }, ok))
  assert.ok(holds({ match: '^ERROR' }, ok))
  const { w, sent } = setup({ rules: [{ id: 'c', title: 'C', check: { kind: 'command', cmd: ['/t', 'bad'] }, message: 'out: {output}' }] }, io)
  await w.tick()
  assert.ok(sent[0].text.length < 400)
})

test('a real command: its exit; too much output is an error, not a failing exit (review)', async () => {
  const { realIo } = await import('../src/watch.mjs')
  assert.equal((await realIo.run(['/bin/sh', '-c', 'echo hi; exit 4'], { timeoutMs: 5000 })).code, 4)
  await assert.rejects(realIo.run(['/bin/sh', '-c', 'head -c 300000 /dev/zero | tr "\\0" a; exit 0'], { timeoutMs: 5000 }), /256 KB/)
})

test('file-age: the newest file of a glob, in minutes', async () => {
  const now = 100 * MIN
  const io = fakeIo({ files: { '/l/a.log': { text: '', mtime: 10 * MIN }, '/l/b.log': { text: '', mtime: 80 * MIN }, '/l/c.txt': { text: '', mtime: 99 * MIN } } })
  const r = await readCheck({ kind: 'file-age', path: '/l/*.log' }, io, now)
  assert.equal(Math.round(r.minutes), 20)
  assert.ok(holds({ minutes: 15 }, r)); assert.ok(!holds({ minutes: 30 }, r))
})

test('file-match: a JSON path compared, or a regex over a log tail (optionally its last selected line)', async () => {
  const io = fakeIo({ files: {
    '/s.json': { text: '{"a":{"b":[{"n":7}]}}', mtime: 0 },
    '/r.log': { text: 'release waits for x\nother\nrelease: released v1\nnoise\n', mtime: 0 },
  } })
  const j = await readCheck({ kind: 'file-match', path: '/s.json', json: 'a.b.0.n' }, io, 0)
  assert.equal(j.value, 7)
  assert.ok(holds({ above: 5 }, j)); assert.ok(!holds({ below: 5 }, j)); assert.ok(holds({ notEquals: 8 }, j))
  const t = await readCheck({ kind: 'file-match', path: '/r.log', lines: 10, select: '^release' }, io, 0)
  assert.equal(t.output, 'release: released v1')
  assert.ok(!holds({ match: 'waits' }, t))
})

test('repeat: the same signature N times in the last lines, or N distinct ones', async () => {
  const log = ['job for v1: started on w-v1-aaaa', 'tick', 'job for v1: started on w-v1-bbbb', 'job for v2: started on w-v2-cccc',
    'waits for walk (1111aaaa)', 'waits for walk (2222bbbb)', 'waits for walk (3333cccc)'].join('\n')
  const io = fakeIo({ files: { '/r.log': { text: log, mtime: 0 } } })
  const r = await readCheck({ kind: 'repeat', path: '/r.log', regex: 'job for (\\S+): started' }, io, 0)
  assert.equal(r.count, 2); assert.equal(r.signature, 'v1')
  assert.ok(holds({ count: 2 }, r))
  const d = await readCheck({ kind: 'repeat', path: '/r.log', regex: 'waits for walk \\((\\w+)\\)', lines: 3 }, io, 0)
  assert.equal(d.distinct, 3); assert.equal(d.count, 1)
  const few = await readCheck({ kind: 'repeat', path: '/r.log', regex: 'job for (\\S+): started', lines: 4 }, io, 0)
  assert.equal(few.count, 1)
})

test('memory: swap and memory in use, from /proc/meminfo', async () => {
  const io = fakeIo({ meminfo: 'MemTotal:  1000 kB\nMemAvailable:  250 kB\nSwapTotal:  2000 kB\nSwapFree:  300 kB\n' })
  const r = await readCheck({ kind: 'memory' }, io, 0)
  assert.equal(r.swapPercent, 85); assert.equal(r.memPercent, 75)
  assert.ok(holds({ swapPercent: 80 }, r))
  assert.ok(holds({ swapPercent: 70 }, r, 'clear') === false)
  const none = await readCheck({ kind: 'memory' }, fakeIo({ meminfo: 'MemTotal: 1 kB\nMemAvailable: 1 kB\nSwapTotal: 0 kB\nSwapFree: 0 kB\n' }), 0)
  assert.equal(none.swapPercent, 0)
})

test('clear: a separate condition (hysteresis): it stays firing until clear holds', async () => {
  const io = fakeIo({ meminfo: 'MemTotal: 1 kB\nMemAvailable: 1 kB\nSwapTotal: 100 kB\nSwapFree: 10 kB\n' })
  const { w, clock, sent } = setup({ rules: [{ id: 's', title: 'Swap high', check: { kind: 'memory' }, fire: { swapPercent: 80 }, clear: { swapPercent: 60 } }] }, io)
  await w.tick(); assert.equal(sent.length, 1)
  io.meminfo = async () => 'MemTotal: 1 kB\nMemAvailable: 1 kB\nSwapTotal: 100 kB\nSwapFree: 30 kB\n'   // 70%: under fire, over clear
  clock.t += MIN; await w.tick(); assert.equal(w.status().rules[0].state, 'firing'); assert.equal(sent.length, 1)
  io.meminfo = async () => 'MemTotal: 1 kB\nMemAvailable: 1 kB\nSwapTotal: 100 kB\nSwapFree: 50 kB\n'   // 50%
  clock.t += MIN; await w.tick(); assert.equal(w.status().rules[0].state, 'ok'); assert.equal(sent.length, 2)
})

test('the config path: GOBLIN_WATCH_CONFIG, else watch.json in the goblinworks config folder', () => {
  assert.equal(watchConfigPath({ GOBLIN_WATCH_CONFIG: '/a/b.json' }, '/h'), '/a/b.json')
  assert.equal(watchConfigPath({}, '/h'), '/h/.config/goblinworks/watch.json')
  assert.equal(watchConfigPath({ XDG_CONFIG_HOME: '/x' }, '/h'), '/x/goblinworks/watch.json')
})

test('parseConfig keeps good rules and names the bad ones', () => {
  const { rules, errors } = parseConfig(JSON.stringify({ rules: [flagRule(), { id: 'x' }] }))
  assert.equal(rules.length, 1); assert.equal(errors.length, 1); assert.match(errors[0], /x/)
  assert.equal(rules[0].remindAfter, 7200)
})

test('a changed config is read again on the next tick', async () => {
  const io = fakeIo({ files: { '/p/flag.json': { text: '{"up":false}', mtime: 0 } } })
  const s = setup({ rules: [flagRule()] }, io)
  await s.w.tick()
  writeFileSync(s.configFile, JSON.stringify({ rules: [flagRule(), flagRule({ id: 'two' })] }))
  s.w.configMtime = -1      // a fake: the file system's mtime may not move within the same millisecond
  s.clock.t += MIN; await s.w.tick()
  assert.deepEqual(s.w.status().rules.map(r => r.id), ['flag', 'two'])
})

test('GET /watch: the rules\' states with the token only; enabled:false with no watcher', async () => {
  const { MessageStore } = await import('../src/store.mjs')
  const { Registry } = await import('../src/sessions.mjs')
  const { createHub } = await import('../src/hub.mjs')
  const { startHttp } = await import('../src/http.mjs')

  const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
  const root = mkdtempSync(join(tmpdir(), 'gv-watch-http-'))
  const store = new MessageStore()
  const hub = createHub({ store, registry: new Registry(join(root, 's.json')) })
  const io = fakeIo({ files: { '/p/flag.json': { text: '{"up":true}', mtime: 0 } } })
  const { w } = setup({ rules: [flagRule()] }, io)
  await w.tick()
  const auth = { headers: { authorization: `Bearer ${TOKEN}` } }
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0, watch: w }))
  assert.equal((await fetch(`http://127.0.0.1:${srv.port}/watch`)).status, 401)
  const body = await (await fetch(`http://127.0.0.1:${srv.port}/watch`, auth)).json()
  assert.equal(body.enabled, true)
  assert.equal(body.rules[0].state, 'firing'); assert.equal(body.rules[0].lastOutput, 'up = true'); assert.ok(body.rules[0].lastCheck)
  const off = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0 }))
  assert.deepEqual(await (await fetch(`http://127.0.0.1:${off.port}/watch`, auth)).json(), { enabled: false, rules: [] })
})

// Bug, 2026-12-14: a check stamped on a clock 6 hours fast must not stop the rule until real time passes the stamp.
test('the clock jumps back after a check: the rule is due at once, not 6 hours later', async () => {
  const io = fakeIo({ files: { '/p/flag.json': { text: '{"up":false}', mtime: 0 } } })
  const { w, clock } = setup({ rules: [flagRule()] }, io)
  await w.tick()
  const first = w.state.flag.lastCheck
  clock.t -= 6 * 3600_000
  await w.tick()
  assert.equal(w.state.flag.lastCheck, clock.t, `checked again (was ${first})`)
})

test('the clock jumps back: a reminder and a fire.for wait are not held 6 hours by stamps in the future', async () => {
  const SIX_H = 6 * 3600_000
  const io = fakeIo({ files: { '/p/flag.json': { text: '{"up":true}', mtime: 0 } } })
  const r = setup({ rules: [flagRule({ remindAfter: 600 })] }, io)
  await r.w.tick(); assert.equal(r.sent.length, 1)
  r.clock.t -= SIX_H; await r.w.tick()
  assert.equal(r.sent.length, 2, 'reminded')
  const f = setup({ rules: [flagRule({ fire: { equals: true, for: 900 } })] }, io)
  await f.w.tick(); assert.equal(f.w.status().rules[0].state, 'pending')
  f.clock.t -= SIX_H; await f.w.tick()
  assert.equal(f.sent.length, 1, 'fired')
})
