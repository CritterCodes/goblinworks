// Codex chat (DECISIONS 94, 2026-12-13): a voice session answered by OpenAI's Codex CLI when Claude Code is out of
// usage. The pieces (src/codex.mjs): the prompt wrapper, the `codex exec` arguments (a new conversation, then resuming
// it), reading its JSON events, the reply's shape, one message at a time with "still working" and a time limit; and the
// handover (src/engine.mjs): a flag file picks the engine, and only that engine's bridge stays connected.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync, readFileSync, chmodSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { WebSocketServer } from 'ws'
import { codexPrompt, codexArgs, parseCodexEvents, replyOf, runCodex, codexAnswerer, threadStore } from '../src/codex.mjs'
import { ENGINES, engineFile, readEngine, writeEngine, engineGate } from '../src/engine.mjs'
import { hubLink, REPLACED } from '../src/link.mjs'
import { Backoff } from '../src/backoff.mjs'
import { pause, until, closeAfter } from './support.mjs'

const tmp = () => mkdtempSync(join(tmpdir(), 'gv-codex-'))

test('the prompt tells Codex it answers by voice, and carries his words and the attached files', () => {
  const p = codexPrompt({ id: 'm1', text: 'what broke in the build', files: ['/up/a.png', '/up/notes.txt'] })
  assert.match(p, /by voice/i)
  assert.match(p, /one or two (short )?plain sentences/i)
  assert.match(p, /final message is (the|your) reply/i)
  assert.match(p, /what broke in the build/)
  assert.match(p, /\/up\/a\.png/)
  assert.match(p, /\/up\/notes\.txt/)
  assert.match(codexPrompt({ id: 'm2', text: 'hi', call: true }), /call/i)
})

test('codex exec: a new conversation first, then that one resumed; pictures attached; the prompt from stdin', () => {
  const a = codexArgs({ outFile: '/t/last.txt', images: ['/up/a.png'] })
  assert.deepEqual(a.slice(0, 1), ['exec'])
  assert.ok(a.includes('--json') && a.includes('--skip-git-repo-check'))
  assert.equal(a[a.indexOf('-o') + 1], '/t/last.txt')
  assert.equal(a[a.indexOf('-i') + 1], '/up/a.png')
  assert.deepEqual(a.slice(-2), ['--', '-'])          // options end before the prompt: -i takes several values
  assert.ok(!a.includes('resume'))

  const r = codexArgs({ outFile: '/t/last.txt', threadId: 'abc-123' })
  assert.deepEqual(r.slice(0, 2), ['exec', 'resume'])
  assert.deepEqual(r.slice(-3), ['--', 'abc-123', '-'])
  assert.ok(!r.includes('-i'))

  const s = codexArgs({ outFile: '/t/o', sandbox: 'workspace-write', model: 'gpt-x' })
  assert.equal(s[s.indexOf('-c') + 1], 'sandbox_mode="workspace-write"')   // resume takes no -s: the config key works for both
  assert.equal(s[s.indexOf('-m') + 1], 'gpt-x')
  assert.throws(() => codexArgs({ outFile: '/t/o', sandbox: 'everything' }), /SANDBOX/)
})

test('its JSON events: the conversation id, the last message, an error', () => {
  const ok = [
    { type: 'thread.started', thread_id: 't-1' }, { type: 'turn.started' },
    { type: 'item.completed', item: { id: 'i1', type: 'reasoning', text: 'thinking' } },
    { type: 'item.completed', item: { id: 'i2', type: 'agent_message', text: 'First.' } },
    { type: 'item.completed', item: { id: 'i3', type: 'agent_message', text: 'Done. The build is green.' } },
    { type: 'turn.completed' },
  ].map(e => JSON.stringify(e)).join('\n') + '\nnot json\n'
  assert.deepEqual(parseCodexEvents(ok), { threadId: 't-1', lastMessage: 'Done. The build is green.', error: null })
  const bad = '{"type":"thread.started","thread_id":"t-2"}\n{"type":"turn.failed","error":{"message":"signed out"}}\n'
  assert.deepEqual(parseCodexEvents(bad), { threadId: 't-2', lastMessage: null, error: 'signed out' })
})

test("the reply's shape: speak is its first sentences, text the whole", () => {
  const r = replyOf('Fixed the test. It was a timeout. Details: the hub waited 5 s and the runner 3 s.')
  assert.equal(r.speak, 'Fixed the test. It was a timeout.')
  assert.equal(r.text, 'Fixed the test. It was a timeout. Details: the hub waited 5 s and the runner 3 s.')
  assert.equal(replyOf('  ').speak, 'Codex gave no answer.')
})

/** A fake `codex`: writes JSON events and the -o file from what the test says (FAKE_CODEX_*), records its arguments. */
function fakeCodex(dir) {
  const bin = join(dir, 'codex')
  writeFileSync(bin, `#!/usr/bin/env node
const fs = require('node:fs')
const args = process.argv.slice(2)
let input = ''
process.stdin.on('data', d => { input += d })
process.stdin.on('end', () => {
  fs.appendFileSync(process.env.FAKE_CODEX_LOG, JSON.stringify({ args, cwd: process.cwd(), input }) + '\\n')
  const wait = Number(process.env.FAKE_CODEX_MS || 0)
  setTimeout(() => {
    const resumed = args[1] === 'resume'
    const id = resumed ? args[args.length - 2] : 'thread-new'
    console.log(JSON.stringify({ type: 'thread.started', thread_id: id }))
    const answer = 'Answer to: ' + input.trim().split('\\n').at(-1)
    fs.writeFileSync(args[args.indexOf('-o') + 1], answer)
    console.log(JSON.stringify({ type: 'item.completed', item: { type: 'agent_message', text: answer } }))
  }, wait)
})
`)
  chmodSync(bin, 0o755)
  return bin
}

test('runCodex runs the binary in the folder, prompt on stdin, and reads its answer', async () => {
  const dir = tmp(), bin = fakeCodex(dir), logFile = join(dir, 'log')
  const r = await runCodex({ bin, args: codexArgs({ outFile: join(dir, 'o.txt') }), cwd: dir, input: 'MSG hello', timeoutMs: 5000,
    env: { ...process.env, FAKE_CODEX_LOG: logFile } })
  assert.equal(r.code, 0)
  assert.equal(r.threadId, 'thread-new')
  assert.equal(r.lastMessage, 'Answer to: MSG hello')
  const ran = JSON.parse(readFileSync(logFile, 'utf8'))
  assert.equal(ran.cwd, dir)
  assert.equal(ran.input, 'MSG hello')
})

test('runCodex stops a run past its time limit', async () => {
  const dir = tmp(), bin = fakeCodex(dir)
  const r = await runCodex({ bin, args: codexArgs({ outFile: join(dir, 'o.txt') }), cwd: dir, input: 'x', timeoutMs: 100,
    env: { ...process.env, FAKE_CODEX_LOG: join(dir, 'log'), FAKE_CODEX_MS: '3000' } })
  assert.equal(r.timedOut, true)
})

test('one message at a time, in order; the conversation is resumed; each answer replies to its message', async () => {
  const runs = [], replies = []
  let release
  const gate = new Promise(r => { release = r })
  const threads = threadStore(join(tmp(), 'codex-thread'))
  const a = codexAnswerer({
    threads, stillMs: 10_000, timeoutMs: 10_000,
    run: async ({ threadId, prompt }) => { runs.push({ threadId, prompt }); if (runs.length === 1) await gate; return { code: 0, threadId: threadId || 't-9', lastMessage: `ok ${runs.length}. More. And more.` } },
    reply: async args => { replies.push(args) },
  })
  assert.equal(await a.deliver({ id: 'm1', text: 'one' }), true)    // taken at once: the hub's receipt
  assert.equal(await a.deliver({ id: 'm2', text: 'two' }), true)
  await pause(30)
  assert.equal(runs.length, 1)                                        // the second waits for the first
  release()
  await until(() => replies.length === 2, 'two replies')
  assert.equal(runs[0].threadId, null)
  assert.equal(runs[1].threadId, 't-9')                               // the same Codex conversation
  assert.equal(threads.get(), 't-9')
  assert.match(runs[0].prompt, /one/); assert.match(runs[1].prompt, /two/)
  assert.deepEqual(replies.map(r => [r.in_reply_to, r.speak, r.text]), [['m1', 'ok 1. More.', 'ok 1. More. And more.'], ['m2', 'ok 2. More.', 'ok 2. More. And more.']])
  await a.idle()
})

test('a long run says "still working" once after a while; a run past the limit is said so', async () => {
  const replies = []
  const a = codexAnswerer({
    threads: threadStore(join(tmp(), 't')), stillMs: 40, timeoutMs: 1000,
    run: async () => { await pause(120); return { code: null, timedOut: true } },
    reply: async args => { replies.push(args) },
  })
  await a.deliver({ id: 'm1', text: 'big job' })
  await until(() => replies.length === 2, 'still working and the time-out')
  assert.match(replies[0].speak, /still working/i)
  assert.equal(replies[0].in_reply_to, undefined)                     // not the answer
  assert.equal(replies[1].in_reply_to, 'm1')
  assert.match(replies[1].speak, /too long|stopped/i)
})

test('a failed run is said plainly, and the next message still goes', async () => {
  const replies = []
  let n = 0
  const a = codexAnswerer({
    threads: threadStore(join(tmp(), 't')), stillMs: 10_000, timeoutMs: 10_000,
    run: async () => (++n === 1 ? { code: 1, error: 'signed out' } : { code: 0, lastMessage: 'Fine.' }),
    reply: async args => { replies.push(args) },
  })
  await a.deliver({ id: 'm1', text: 'x' }); await a.deliver({ id: 'm2', text: 'y' })
  await until(() => replies.length === 2, 'two replies')
  assert.match(replies[0].speak, /Codex could not answer/)
  assert.match(replies[0].text, /signed out/)
  assert.equal(replies[1].speak, 'Fine.')
})

test("the chief's question goes back to him with tell, never to the owner; a session's line is context only", async () => {
  const replies = [], tells = []
  const a = codexAnswerer({
    threads: threadStore(join(tmp(), 't')), stillMs: 10_000, timeoutMs: 10_000,
    run: async ({ prompt }) => ({ code: 0, lastMessage: `seen: ${prompt.length > 0}` }),
    reply: async args => { replies.push(args) }, tell: async text => { tells.push(text) },
  })
  await a.deliver({ id: 'q1', text: '[Bolin asks] how is the build', kind: 'ask', from: 'bolin' })
  await a.deliver({ id: 't1', text: '[from demo] paused builders', kind: 'tell', from: 'demo' })
  await a.deliver({ id: 'p1', text: 'do the thing', kind: 'approved', from: 'bolin' })
  await until(() => replies.length === 1, 'the approved one answered')
  await a.idle()
  assert.deepEqual(tells, ['seen: true'])
  assert.equal(replies[0].in_reply_to, 'p1')
})

test('the thread id is kept in a file across restarts', () => {
  const f = join(tmp(), 'sessions', 'demo', 'codex-thread')
  assert.equal(threadStore(f).get(), null)
  threadStore(f).set('t-77')
  assert.equal(threadStore(f).get(), 't-77')
})

test('the engine flag: claude unless the file says codex', () => {
  const state = tmp()
  assert.deepEqual(ENGINES, ['claude', 'codex'])
  const f = engineFile(state, 'demo')
  assert.equal(f, join(state, 'sessions', 'demo', 'engine'))
  assert.equal(readEngine(f), 'claude')
  writeEngine(f, 'codex')
  assert.equal(readEngine(f), 'codex')
  writeFileSync(f, 'gpt\n')
  assert.equal(readEngine(f), 'claude')
  assert.throws(() => writeEngine(f, 'gpt'), /claude or codex/)
  assert.ok(existsSync(f))
})

test('the gate connects a bridge only while its engine is chosen', async () => {
  let engine = 'claude'
  const calls = []
  const link = { connect: () => calls.push('connect'), pause: () => calls.push('pause'), resume: () => calls.push('resume') }
  const g = engineGate({ want: 'codex', read: () => engine, link, intervalMs: 10 })
  closeAfter({ close: async () => g.stop() })
  await pause(30)
  assert.deepEqual(calls, [])                         // claude answers: the codex bridge stays off
  engine = 'codex'
  await until(() => calls.length === 1, 'connected')
  assert.deepEqual(calls, ['resume'])
  engine = 'claude'
  await until(() => calls.length === 2, 'paused')
  assert.deepEqual(calls, ['resume', 'pause'])
  g.stop()
})

/** A fake hub that closes a bridge with `code` on demand. */
async function fakeHub() {
  const wss = new WebSocketServer({ port: 0, host: '127.0.0.1' })
  await new Promise(r => wss.on('listening', r))
  const conns = []
  wss.on('connection', ws => conns.push(ws))
  return closeAfter({ conns, port: wss.address().port, close: () => new Promise(r => { for (const c of wss.clients) c.terminate(); wss.close(() => r()) }) })
}

test('a paused link leaves the hub and comes back on resume, even after the other engine replaced it', async () => {
  const hub = await fakeHub()
  const l = hubLink({ url: `ws://127.0.0.1:${hub.port}/bridge`, deliver: async () => true, backoff: new Backoff({ initialMs: 10, maxMs: 20 }) })
  closeAfter({ close: async () => l.stop() })
  l.resume(); await until(() => l.connected, 'connected')
  l.pause(); await until(() => !l.connected, 'left')
  await pause(60)
  assert.equal(hub.conns.length, 1)                   // paused: no reconnect
  l.resume(); await until(() => hub.conns.length === 2 && l.connected, 'back')
  hub.conns[1].close(REPLACED, 'replaced')            // the other engine's bridge took the session
  await until(() => !l.connected, 'replaced')
  await pause(60)
  assert.equal(hub.conns.length, 2)                   // replaced: stays off
  l.resume(); await until(() => hub.conns.length === 3 && l.connected, 'chosen again')
  l.stop()
})

// ---- end to end: the real hub, a phone, bin/codex-bridge.mjs with a fake codex ----
import { spawn } from 'node:child_process'
import WebSocket from 'ws'
import { fileURLToPath } from 'node:url'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'
const BIN = fileURLToPath(new URL('../bin/codex-bridge.mjs', import.meta.url))

function phoneOn(base) {
  const ws = new WebSocket(`ws://${base}/ws`, { headers: { authorization: `Bearer ${TOKEN}` } })
  ws.frames = []
  ws.on('message', d => ws.frames.push(JSON.parse(d)))
  return new Promise((res, rej) => { ws.on('open', () => { ws.send(JSON.stringify({ type: 'hello', since: 0 })); res(ws) }); ws.on('error', rej) })
}

test('codex-bridge: the hub hands it the owner\'s words, Codex answers in the session\'s folder, the phone hears it; --engine hands it back', async () => {
  const dir = tmp(), state = join(dir, 'state'), project = join(dir, 'project')
  ;(await import('node:fs')).mkdirSync(project, { recursive: true })
  const registry = new Registry(join(state, 'sessions.json'))
  registry.add({ name: 'demo', dir: project })
  const store = new MessageStore()
  const hub = createHub({ store, registry, control: {} })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0, uploadsDir: join(dir, 'uploads') }))
  const env = { ...process.env, GOBLIN_VOICE_ENV: join(dir, 'no.env'), GOBLIN_VOICE_TOKEN: TOKEN, GOBLIN_VOICE_PORT: String(srv.port),
    GOBLIN_VOICE_STATE_DIR: state, GOBLIN_CODEX_BIN: fakeCodex(dir), FAKE_CODEX_LOG: join(dir, 'codex.log'), GOBLIN_ENGINE_POLL_MS: '50',
    GOBLIN_VOICE_HUB_URL: '', GOBLIN_CHIEF_SESSION: '', GOBLIN_CHIEF_TOKEN: '' }
  const cli = args => new Promise(r => { const c = spawn(process.execPath, [BIN, ...args], { env }); let o = ''; c.stdout.on('data', d => { o += d }); c.on('close', code => r({ code, o })) })

  assert.equal((await cli(['--session', 'Bad Name'])).code, 2)
  const set = await cli(['--session', 'demo', '--engine', 'codex'])
  assert.equal(set.code, 0)
  assert.equal(readEngine(engineFile(state, 'demo')), 'codex')

  const bridge = spawn(process.execPath, [BIN, '--session', 'demo'], { env, stdio: ['ignore', 'ignore', 'pipe'] })
  let err = ''; bridge.stderr.on('data', d => { err += d })
  closeAfter({ close: async () => bridge.kill() })
  const p = await phoneOn(`127.0.0.1:${srv.port}`)
  closeAfter({ close: async () => p.terminate() })
  await until(() => /connected to the hub/.test(err), 'the bridge up', 8000)
  p.send(JSON.stringify({ type: 'say', id: 'p-1', text: 'is the build green', session: 'demo' }))
  const r = await until(() => p.frames.find(f => f.type === 'message' && f.session === 'demo' && /Answer to/.test(f.text || '')), 'the answer', 8000)
  assert.match(r.text, /is the build green/)
  const ran = JSON.parse(readFileSync(join(dir, 'codex.log'), 'utf8').trim().split('\n')[0])
  assert.equal(ran.cwd, project)                                     // the session's folder, from the hub's list
  assert.match(ran.input, /by voice/)

  // handed back to claude: the codex bridge leaves the hub
  assert.equal((await cli(['--session', 'demo', '--engine', 'claude'])).code, 0)
  await until(() => /leaving the hub/.test(err), 'the bridge to leave', 5000)
  bridge.kill()
})
