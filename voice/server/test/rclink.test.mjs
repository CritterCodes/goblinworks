// The hub notices a dropped Remote Control link and reconnects it (incident 2026-12-10).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, appendFileSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { linkState, liveSession, planReconnect, accountIsHome, promptReady, LinkWatch, MAX_TRIES, linkChecker } from '../src/rclink.mjs'

const down = ts => ({ type: 'system', subtype: 'informational', timestamp: ts, content: 'Remote Control disconnected — signed-in claude.ai account or organization changed on this machine — run /remote-control …' })
const up = ts => ({ type: 'system', subtype: 'bridge_status', timestamp: ts, content: '/remote-control is active · Continue here …' })
const T = s => `2026-12-10T${s}Z`

test('linkState: down after a disconnect, up again after /remote-control is active', () => {
  assert.deepEqual(linkState([]), { state: 'unknown' })
  assert.deepEqual(linkState([up(T('09:00:00'))]), { state: 'up' })
  assert.deepEqual(linkState([up(T('09:00:00')), down(T('09:52:00'))]), { state: 'down', since: Date.parse(T('09:52:00')) })
  assert.deepEqual(linkState([down(T('09:52:00')), up(T('10:03:00'))]), { state: 'up' })
  // other informational lines are not a disconnect
  assert.deepEqual(linkState([{ type: 'system', subtype: 'informational', timestamp: T('09:00:00'), content: 'Compacted while idle' }]), { state: 'unknown' })
})

test('liveSession: the running Claude Code process for a conversation, only when its pid is alive', () => {
  const d = mkdtempSync(join(tmpdir(), 'rc-'))
  writeFileSync(join(d, `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'abc', status: 'idle', startedAt: 5 }))
  writeFileSync(join(d, '999999999.json'), JSON.stringify({ pid: 999999999, sessionId: 'dead', status: 'idle', startedAt: 5 }))
  writeFileSync(join(d, 'junk.json'), '{')
  assert.equal(liveSession('abc', d).status, 'idle')
  assert.equal(liveSession('dead', d), null)
  assert.equal(liveSession('nope', join(d, 'missing')), null)
})

test('accountIsHome: by number or email; no home set means one account (always home)', () => {
  const list = { activeAccountNumber: 2, accounts: [{ number: 1, email: 'a@x' }, { number: 2, email: 'b@x' }] }
  assert.equal(accountIsHome(list, '1'), false)
  assert.equal(accountIsHome(list, 'b@x'), true)
  assert.equal(accountIsHome(null, ''), true)
  assert.equal(accountIsHome(null, '1'), null)            // Claude Swap not answering: unknown
})

test('only a drop caused by an account change is "down"; ended from the app or signed out is left alone', () => {
  const ended = ts => ({ type: 'system', subtype: 'informational', timestamp: ts, content: 'Remote Control disconnected — this session was ended from another device' })
  const auth = ts => ({ type: 'system', subtype: 'informational', timestamp: ts, content: 'Remote Control disconnected — your sign-in expired; run /login' })
  assert.deepEqual(linkState([up(T('09:00:00')), ended(T('09:10:00'))]), { state: 'ended' })
  assert.deepEqual(linkState([up(T('09:00:00')), auth(T('09:10:00'))]), { state: 'ended' })
})

test('LinkWatch reads only what was added, so a drop never scrolls out of reach', () => {
  const d = mkdtempSync(join(tmpdir(), 'rc-')), f = join(d, 't.jsonl'), w = new LinkWatch()
  const line = r => JSON.stringify(r) + '\n'
  writeFileSync(f, line(up(T('09:00:00'))) + line(down(T('09:52:00'))))
  assert.equal(w.state(f).state, 'down')
  appendFileSync(f, line({ type: 'assistant', message: { content: 'x'.repeat(3_000_000) } }))      // a long busy turn
  assert.equal(w.state(f).state, 'down')
  appendFileSync(f, JSON.stringify(up(T('10:03:00'))).slice(0, 30))                                // half-written line
  assert.equal(w.state(f).state, 'down')
  appendFileSync(f, JSON.stringify(up(T('10:03:00'))).slice(30) + '\n')
  assert.equal(w.state(f).state, 'up')
  writeFileSync(f, line(down(T('11:00:00'))))                                                      // rewritten, shorter
  assert.equal(w.state(f).state, 'down')
  assert.equal(w.state(join(d, 'missing')).state, 'unknown')
})

test('liveSession: a record whose pid now belongs to another process is not live', () => {
  const d = mkdtempSync(join(tmpdir(), 'rc-'))
  const stat = readFileSync(`/proc/${process.pid}/stat`, 'utf8'); const start = stat.slice(stat.lastIndexOf(')') + 2).split(' ')[19]
  writeFileSync(join(d, 'a.json'), JSON.stringify({ pid: process.pid, sessionId: 'same', procStart: start }))
  writeFileSync(join(d, 'b.json'), JSON.stringify({ pid: process.pid, sessionId: 'reused', procStart: '1' }))
  assert.ok(liveSession('same', d)); assert.equal(liveSession('reused', d), null)
})

test('promptReady: only an empty, idle prompt on screen', () => {
  const R = '─'.repeat(40)
  const idle = `  /remote-control is active\n\n${R}\n❯ \n${R}\n  ⏵⏵ bypass permissions on (shift+tab to cycle)`
  assert.equal(promptReady(idle), true)
  assert.equal(promptReady(idle.replace('❯ ', '❯\u00a0')), true)
  assert.equal(promptReady(idle.replace('❯ ', '❯ half a sentence')), false)                      // something typed
    assert.equal(promptReady('Remote Control\n❯ 1. Disconnect this session\n  2. Show QR code\n  3. Continue'), false)   // a menu
  assert.equal(promptReady(''), false)
})

test('promptReady on a real idle screen (the input box carries the session name)', () => {
  const real = readFileSync(new URL('./fixtures/idle-prompt.txt', import.meta.url), 'utf8')
  assert.equal(promptReady(real), true)
  assert.equal(promptReady(real + '\n\n'), true)
  const R = '─'.repeat(40)
  assert.equal(promptReady(`${R}\n❯ \n${R}\nRemote Control\n❯ 1. Disconnect this session\n  2. Show QR code`), false)   // a menu under an old box
  assert.equal(promptReady(`${R}\n❯ \n${R}\n  ⏵⏵ bypass permissions on · 2 shells · ↓ to manage`), true)
  assert.equal(promptReady(`${R}\n❯ \n${R}\n  ⏵⏵ bypass permissions on · 1.5k tokens`), true)
  assert.equal(promptReady(`${R}\n❯ \n${R}\n  ⏵⏵ bypass permissions on\n  ● main\n  ◯ agent A\n  ◯ agent B\n  ◯ agent C`), true)   // background agents listed
  assert.equal(promptReady(`Remote Control\nThis session is available in the Claude mobile app\n${R}\n❯ \n${R}`), false)   // the menu above a box
  assert.equal(promptReady(`${R}\n❯ Try "fix lint errors"\n${R}`), false)
})

test('accountIsHome: email in any case', () => {
  assert.equal(accountIsHome({ activeAccountNumber: 1, accounts: [{ number: 1, email: 'Main@X.org' }] }, 'main@x.org'), true)
})

test('planReconnect: when to type /remote-control, when to tell the owner, when to wait', () => {
  const now = Date.parse(T('10:00:00')), since = Date.parse(T('09:52:00'))
  const ep = { since, tries: 0, lastTry: 0, gaveUp: false }
  const base = { link: { state: 'down', since }, live: { status: 'idle', startedAt: since - 1000 }, home: true, ep, warned: false, switching: false, now }
  assert.equal(planReconnect(base).action, 'reconnect')
  assert.equal(planReconnect({ ...base, link: { state: 'up' } }).action, 'none')
  assert.equal(planReconnect({ ...base, link: { state: 'ended' } }).action, 'none')
  assert.equal(planReconnect({ ...base, live: null }).action, 'none')                                // not running: keepRunning starts it
  assert.equal(planReconnect({ ...base, live: { status: 'idle', startedAt: since + 1000 } }).action, 'none')   // started after: it connected at start
  assert.equal(planReconnect({ ...base, live: { status: 'busy', startedAt: 0 } }).action, 'wait')    // never type into a turn
  assert.equal(planReconnect({ ...base, ep: { ...ep, tries: 1, lastTry: now - 60_000 } }).action, 'wait')   // tried a minute ago
  assert.equal(planReconnect({ ...base, ep: { ...ep, tries: 1, lastTry: now - 6 * 60_000 } }).action, 'reconnect')
  assert.equal(planReconnect({ ...base, ep: { ...ep, tries: MAX_TRIES, lastTry: 0 } }).action, 'giveup')   // tries used up: say so once
  assert.equal(planReconnect({ ...base, ep: { ...ep, tries: MAX_TRIES, gaveUp: true } }).action, 'wait')
  assert.equal(planReconnect({ ...base, home: false }).action, 'warn')                              // backup account: say so once
  assert.equal(planReconnect({ ...base, home: false, warned: true }).action, 'wait')
  assert.equal(planReconnect({ ...base, home: null }).action, 'wait')                               // account unknown
  assert.equal(planReconnect({ ...base, live: { status: 'shell', startedAt: 0 } }).action, 'reconnect')   // shells in the background
  assert.equal(planReconnect({ ...base, live: { status: 'busy', startedAt: 0 }, ep: { ...ep, homeSince: now - 16 * 60_000 } }).action, 'giveup')   // 15 min home, never got to try
  assert.equal(planReconnect({ ...base, now: since + 40 * 60_000, ep: { ...ep, homeSince: since + 40 * 60_000 } }).action, 'reconnect')   // home again after 40 min away
})

test('linkChecker: reconnects at an empty prompt in its own pane, gives up after the tries, warns once on the backup account', async () => {
  const d = mkdtempSync(join(tmpdir(), 'rc-')), f = join(d, 't.jsonl')
  writeFileSync(f, JSON.stringify(down(T('09:52:00'))) + '\n')
  const R = '─'.repeat(40), idle = `${R}\n❯ \n${R}\n  ⏵⏵ bypass permissions on`
  let clock = Date.parse(T('10:00:00')), screen = idle, active = 1, record = { status: 'idle', startedAt: 0, tmux: 'gv-a:@1.%7' }
  const typed = [], notices = []
  const check = linkChecker({
    sessions: () => [{ name: 'a', id: 'id-a', transcript: f }], live: () => record,
    accounts: async () => ({ activeAccountNumber: active, accounts: [{ number: 1 }, { number: 2 }] }), home: '1',
    pane: async t => (t === '%7' ? screen : ''), type: async (t, x) => { typed.push([t, x]); return true }, notice: n => notices.push(n.speak), now: () => clock,
  })
  screen = 'Remote Control\n❯ 1. Disconnect this session'; await check(); assert.equal(typed.length, 0)          // a menu: never typed into
  screen = idle; await check(); assert.deepEqual(typed, [['%7', '/remote-control']])
  await check(); assert.equal(typed.length, 1)                                                                  // waits 5 minutes
  clock += 6 * 60_000; await check(); assert.equal(typed.length, 2)
  clock += 6 * 60_000; await check(); await check(); assert.equal(typed.length, 2)                              // cap
  assert.equal(notices.filter(n => /could not reconnect/.test(n)).length, 1)                                   // said once
  appendFileSync(f, JSON.stringify(up(T('10:30:00'))) + '\n'); await check()
  appendFileSync(f, JSON.stringify(down(T('11:00:00'))) + '\n'); active = 2
  await check(); await check(); assert.equal(notices.filter(n => /backup account/.test(n)).length, 1)           // warned once
  assert.equal(typed.length, 2)
  record = { ...record, tmux: 'gv-other:@1.%9' }; active = 1; await check(); assert.equal(typed.length, 2)     // not its own pane
  record = { ...record, tmux: 'gv-a:@1.%7' }; await check(); assert.equal(typed.length, 3)                     // back home: new drop, new tries
})

test('linkChecker: a session start borrowing the home account does not re-warn the owner', async () => {
  const d = mkdtempSync(join(tmpdir(), 'rc-')), f = join(d, 't.jsonl')
  let clock = Date.parse(T('10:00:00')), active = 2, sw = false
  writeFileSync(f, JSON.stringify(down(T('09:59:00'))) + '\n')
  const notices = []
  const check = linkChecker({
    sessions: () => [{ name: 'a', id: 'x', transcript: f }], live: () => ({ status: 'idle', startedAt: 0, tmux: 'gv-a:@1.%7' }),
    accounts: async () => ({ activeAccountNumber: active, accounts: [{ number: 1 }, { number: 2 }] }), home: '1', switching: () => sw,
    pane: async () => '', type: async () => true, notice: n => notices.push(n.speak), now: () => clock,
  })
  await check(); assert.equal(notices.length, 1)
  sw = true; active = 1; await check()                    // the start borrows the home account
  sw = false; active = 2; await check()                   // and gives it back
  assert.equal(notices.length, 1)
})

test('linkChecker: home again after 40 minutes on the backup account still reconnects', async () => {
  const d = mkdtempSync(join(tmpdir(), 'rc-')), f = join(d, 't.jsonl')
  const R = '─'.repeat(40)
  let clock = Date.parse(T('10:00:00')), active = 2
  const record = { status: 'idle', startedAt: 0, tmux: 'gv-a:@1.%7' }
  writeFileSync(f, JSON.stringify(down(T('09:59:00'))) + '\n')
  const typed = [], notices = []
  const check = linkChecker({
    sessions: () => [{ name: 'a', id: 'x', transcript: f }], live: () => record,
    accounts: async () => ({ activeAccountNumber: active, accounts: [{ number: 1 }, { number: 2 }] }), home: '1',
    pane: async () => `${R}\n❯ \n${R}`, type: async (t, x) => { typed.push(x); return true }, notice: n => notices.push(n.speak), now: () => clock,
  })
  active = 1; record.status = 'busy'; await check(); clock += 5 * 60_000; active = 2; await check()   // home a while, busy; away again
  record.status = 'idle'; clock += 40 * 60_000; active = 1; await check()
  assert.deepEqual(typed, ['/remote-control']); assert.equal(notices.filter(n => /could not reconnect/.test(n)).length, 0)
})

// Item 4 (2026-12-11): the first look at a transcript read the whole file, on the hub's event loop; a long session's
// transcript is tens of megabytes. It is read from its end now, back only as far as the last link event.
test('LinkWatch reads a transcript from its end the first time, only back to the last link event', () => {
  const d = mkdtempSync(join(tmpdir(), 'rc-')), f = join(d, 't.jsonl'), w = new LinkWatch()
  const line = r => JSON.stringify(r) + '\n'
  const filler = line({ type: 'assistant', message: { content: 'y'.repeat(1_000_000) } })
  writeFileSync(f, line(up(T('09:00:00'))) + filler.repeat(10) + line(down(T('09:52:00'))) + filler + JSON.stringify(up(T('10:00:00'))).slice(0, 20))
  assert.equal(w.state(f).state, 'down')
  assert.ok(w.bytesRead < 3_000_000, `read ${w.bytesRead} bytes`)
  appendFileSync(f, JSON.stringify(up(T('10:00:00'))).slice(20) + '\n')                            // the unfinished line completes
  assert.equal(w.state(f).state, 'up')
  const g = join(d, 'u.jsonl')
  writeFileSync(g, line(up(T('09:00:00'))) + filler.repeat(3) + line(down(T('09:52:00'))))
  assert.equal(w.state(g).state, 'down')
  assert.equal(new LinkWatch().state(join(d, 'missing')).state, 'unknown')
})
