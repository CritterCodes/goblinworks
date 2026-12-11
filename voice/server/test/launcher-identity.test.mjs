// 2026-12-10: a voice session ran the launcher for a test session ("wttest"). The launcher took the calling session's
// own state folder and project folder from the environment it inherited, so it started a second Claude on the
// calling session's conversation, renamed "Voice · wttest": two sessions tangled into one. A session's identity
// comes from its own name, never from another session's environment, and one conversation never runs twice.
// Real tmux on a private socket and a stand-in for claude: never touches the live sessions.
import { test, before, after } from 'node:test'
import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { mkdtempSync, mkdirSync, writeFileSync, chmodSync, rmSync, readFileSync, existsSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, resolve, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'

const LAUNCHER = resolve(dirname(fileURLToPath(import.meta.url)), '../bin/voice-session.sh')
const realTmux = spawnSync('bash', ['-c', 'command -v tmux || ls "$HOME/.local/bin/tmux"'], { encoding: 'utf8' }).stdout.trim()
const skip = !realTmux && 'tmux not installed'
const wait = async (f, ms = 8000) => { const t = Date.now(); while (Date.now() - t < ms) { if (f()) return true; await new Promise(r => setTimeout(r, 100)) } return false }

let dir, tmux, env, home
before(() => {
  if (skip) return
  dir = mkdtempSync(join(tmpdir(), 'gv-ident-'))
  home = join(dir, 'home'); mkdirSync(join(home, '.claude', 'sessions'), { recursive: true })
  tmux = join(dir, 'tmux'); writeFileSync(tmux, `#!/bin/sh\nHOME="${process.env.HOME}" exec "${realTmux}" -L gv-ident-${process.pid} "$@"\n`); chmodSync(tmux, 0o755)
  const claude = join(dir, 'claude')
  writeFileSync(claude, `#!/bin/bash\n{ echo "pwd=$PWD"; printf 'arg=%s\\n' "$@"; } > "${dir}/out-$GOBLIN_VOICE_SESSION_NAME"; sleep 300\n`); chmodSync(claude, 0o755)
  for (const n of ['mine', 'other']) { mkdirSync(join(dir, 'proj-' + n)); mkdirSync(join(dir, 'state', 'sessions', n), { recursive: true }) }
  writeFileSync(join(dir, 'state', 'sessions.json'), JSON.stringify({ sessions: [{ name: 'mine', dir: join(dir, 'proj-mine') }, { name: 'other', dir: join(dir, 'proj-other') }] }))
  writeFileSync(join(dir, 'state', 'sessions', 'mine', 'session-id'), 'aaaaaaaa-0000-4000-8000-000000000001\n')
  writeFileSync(join(dir, 'state', 'sessions', 'other', 'session-id'), 'bbbbbbbb-0000-4000-8000-000000000002\n')
  // only the basics from this process: a test run from inside a voice session must not hand it that session's settings
  const base = Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GOBLIN_') && !k.startsWith('CLAUDE')))
  env = { ...base, HOME: home, GOBLIN_VOICE_TMUX: tmux, GOBLIN_VOICE_CLAUDE: claude, GOBLIN_VOICE_STATE_DIR: join(dir, 'state'), GOBLIN_VOICE_ENV: join(dir, 'none'),
    GOBLIN_VOICE_DELIVERY: 'tmux', GOBLIN_VOICE_HOME_ACCOUNT: '', GOBLIN_VOICE_CLAUDE_HOME: join(home, '.claude') }
})
after(() => { if (skip) return; spawnSync(tmux, ['kill-server']); rmSync(dir, { recursive: true, force: true }) })

test('started from inside another voice session, a session keeps its own folder and conversation', { skip }, async () => {
  // what the environment of a running voice session "mine" looks like
  const inherited = { ...env, GOBLIN_VOICE_SESSION_NAME: 'mine', GOBLIN_VOICE_TMUX_SESSION: 'gv-mine',
    GOBLIN_VOICE_SESSION_STATE: join(dir, 'state', 'sessions', 'mine'), GOBLIN_VOICE_PROJECT_DIR: join(dir, 'proj-mine'), GOBLIN_VOICE_ORIGIN_DIR: join(dir, 'proj-mine') }
  const r = spawnSync(LAUNCHER, ['start', 'other'], { env: inherited, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr); assert.match(r.stdout, /proj-other/)
  const out = join(dir, 'out-other')
  assert.ok(await wait(() => existsSync(out) && readFileSync(out, 'utf8').includes('arg=')), 'claude did not start')
  const o = readFileSync(out, 'utf8')
  assert.match(o, new RegExp(`pwd=${join(dir, 'proj-other')}\\n`))
  assert.match(o, /bbbbbbbb-0000-4000-8000-000000000002/); assert.doesNotMatch(o, /aaaaaaaa/)
  assert.match(o, /arg=Voice · other/)
  spawnSync(LAUNCHER, ['stop', 'other'], { env, encoding: 'utf8' })
})

test('a conversation already running in Claude Code is not started a second time', { skip }, async () => {
  // "mine"'s conversation is live in some Claude Code process (this test's own pid stands in for it)
  writeFileSync(join(home, '.claude', 'sessions', `${process.pid}.json`), JSON.stringify({ pid: process.pid, sessionId: 'aaaaaaaa-0000-4000-8000-000000000001' }))
  const r = spawnSync(LAUNCHER, ['start', 'mine'], { env, encoding: 'utf8' })
  assert.equal(r.status, 0, r.stderr)
  await new Promise(res => setTimeout(res, 2500))
  assert.ok(!existsSync(join(dir, 'out-mine')), 'a second Claude was started on a running conversation')
  const pane = execFileSync(tmux, ['capture-pane', '-p', '-t', '=gv-mine:'], { encoding: 'utf8' })
  assert.match(pane, /already running/)
  spawnSync(LAUNCHER, ['stop', 'mine'], { env, encoding: 'utf8' })
  rmSync(join(home, '.claude', 'sessions', `${process.pid}.json`))
})

test('the tmux server keeps no session\'s identity in its environment', { skip }, () => {
  const inherited = { ...env, GOBLIN_VOICE_SESSION_NAME: 'mine', GOBLIN_VOICE_SESSION_STATE: join(dir, 'state', 'sessions', 'mine'), CLAUDE_CODE_SOMETHING: 'x' }
  spawnSync(tmux, ['kill-server'])
  spawnSync(LAUNCHER, ['start', 'other'], { env: inherited, encoding: 'utf8' })
  const g = execFileSync(tmux, ['show-environment', '-g'], { encoding: 'utf8' })
  assert.doesNotMatch(g, /^GOBLIN_VOICE_(SESSION_NAME|SESSION_STATE|PROJECT_DIR|ORIGIN_DIR|TMUX_SESSION)=/m)
  assert.doesNotMatch(g, /^CLAUDE_CODE_SOMETHING=/m)
  spawnSync(LAUNCHER, ['stop', 'other'], { env, encoding: 'utf8' })
})
