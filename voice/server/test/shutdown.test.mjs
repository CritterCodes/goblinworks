// The hub stopping (SIGTERM from systemd, Ctrl-C): what was said just before is written first, not lost (2026-12-11:
// an e2e run lost a script's note posted right before a restart; its chat-list write was still on its way).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, readFileSync, chmodSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { pause } from './support.mjs'

const HUBD = join(dirname(fileURLToPath(import.meta.url)), '..', 'src', 'hubd.mjs')
const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef' // made up, as in the other tests
const ID = '33333333-3333-4333-8333-333333333333'

test('SIGTERM: a note posted just before is in the chat list and the message log', async () => {
  const run = mkdtempSync(join(tmpdir(), 'gv-stop-'))
  const state = join(run, 'state'), home = join(run, 'home'), claude = join(home, '.claude'), proj = join(run, 'proj', 'demo')
  mkdirSync(join(state, 'sessions', 'demo'), { recursive: true })
  mkdirSync(proj, { recursive: true })
  writeFileSync(join(state, 'sessions', 'demo', 'session-id'), ID + '\n')
  writeFileSync(join(state, 'sessions.json'), JSON.stringify({ sessions: [{ name: 'demo', dir: proj, from: null, created: new Date().toISOString() }], active: 'demo', previous: null }))
  // A long transcript: the hub's first read of it is still going when the note comes, so the note's write waits behind it.
  const tdir = join(claude, 'projects', proj.replace(/[/.]/g, '-'))
  mkdirSync(tdir, { recursive: true })
  const row = i => JSON.stringify({ type: 'assistant', uuid: `a-${i}`, timestamp: new Date(Date.UTC(2026, 11, 11, 9, 0, 0, i)).toISOString(), message: { content: [{ type: 'text', text: `line ${i} `.repeat(40) }] } })
  writeFileSync(join(tdir, `${ID}.jsonl`), Array.from({ length: 3000 }, (_, i) => row(i)).join('\n') + '\n')
  const launcher = join(run, 'launcher.sh')
  writeFileSync(launcher, '#!/bin/sh\necho "already running"\n'); chmodSync(launcher, 0o755)
  const port = 18700 + Math.floor(Math.random() * 80)
  const hub = spawn(process.execPath, [HUBD], { stdio: ['ignore', 'ignore', 'pipe'], env: {
    PATH: process.env.PATH, HOME: home, GOBLIN_VOICE_ENV: join(run, 'no.env'), GOBLIN_VOICE_TOKEN: TOKEN, GOBLIN_VOICE_PORT: String(port),
    GOBLIN_VOICE_HOSTS: '127.0.0.1', GOBLIN_VOICE_STATE_DIR: state, GOBLIN_VOICE_APP_DIR: join(run, 'out'), GOBLIN_VOICE_CLAUDE_HOME: claude,
    GOBLIN_VOICE_PROJECTS_ROOT: join(run, 'proj'), GOBLIN_VOICE_LAUNCHER: launcher, GOBLIN_VOICE_TMUX: '/bin/true',
    GOBLIN_STORE: 'files', GOBLIN_CSWAP: '/bin/false', GOBLIN_USAGE_CMD: 'off', GOBLIN_VOICE_WORKTREES: 'false',
  } })
  let err = ''
  hub.stderr.on('data', d => { err += d })
  const exited = new Promise(r => hub.once('exit', code => r(code)))
  try {
    let up = false
    for (let i = 0; i < 100 && !up; i++) { try { up = (await fetch(`http://127.0.0.1:${port}/health`)).ok } catch { await pause(100) } }
    assert.ok(up, `the hub did not start:\n${err}`)
    const r = await fetch(`http://127.0.0.1:${port}/notify`, { method: 'POST', headers: { authorization: `Bearer ${TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ speak: 'Note before the stop.', session: 'demo' }) })
    assert.equal(r.status, 200)
    hub.kill('SIGTERM')
    const code = await Promise.race([exited, pause(8000).then(() => 'timeout')])
    assert.equal(code, 0, err)
    const listFile = join(state, 'chat', 'demo.jsonl')
    const list = existsSync(listFile) ? readFileSync(listFile, 'utf8') : ''
    assert.ok(list.includes('Note before the stop.'), 'the note is in the chat list\n' + err)
    assert.ok(readFileSync(join(state, 'messages.json'), 'utf8').includes('Note before the stop.'), 'and in the message log')
  } finally { try { hub.kill('SIGKILL') } catch {} }
})
