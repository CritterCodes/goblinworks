#!/usr/bin/env node
// Codex chat (DECISIONS 94, 2026-12-13): answer a voice session with OpenAI's Codex CLI instead of Claude Code, for when
// Claude is out of usage. Connects to the hub as the session's bridge, exactly as the channel server does (src/bridge.mjs:
// the same .env, token and hub address, the chief's own sign-in on his machine), and answers each of the owner's messages
// with `codex exec` in the session's folder (src/codex.mjs). It answers only while the session's engine is codex
// (src/engine.mjs): `--engine codex` hands the session over, `--engine claude` hands it back.
//
//   codex-bridge --session <name> [--cwd <dir>]        run the bridge (keep it running: tmux, a systemd unit)
//   codex-bridge --session <name> --engine codex       Codex answers <name> from now on; claude: Claude Code again
import { randomUUID } from 'node:crypto'
import { join } from 'node:path'
import { loadEnvFile, bridgeSettings } from '../src/config.mjs'
import { Registry, sessionStateDir, workdirOf, validName } from '../src/sessions.mjs'
import { hubLink } from '../src/link.mjs'
import { Backoff } from '../src/backoff.mjs'
import { fetchAttachments } from '../src/chief-uploads.mjs'
import { codexAnswerer, codexRunner, threadStore, TIMEOUT_MS, STILL_MS } from '../src/codex.mjs'
import { ENGINES, engineFile, readEngine, writeEngine, engineGate, stateDirOf } from '../src/engine.mjs'
import { hubPost } from './env.mjs'

const USAGE = 'usage: codex-bridge --session <name> [--cwd <dir>]\n       codex-bridge --session <name> --engine claude|codex'

function parse(argv) {
  const o = {}
  for (let i = 0; i < argv.length; i++) {
    const a = argv[i]
    if (a === '-h' || a === '--help') o.help = true
    else if (['--session', '--cwd', '--engine'].includes(a) && argv[i + 1] !== undefined) o[a.slice(2)] = argv[++i]
    else throw new Error(`unknown argument ${a}\n${USAGE}`)
  }
  return o
}

let opts
try { opts = parse(process.argv.slice(2)) } catch (e) { console.error(e.message); process.exit(2) }
if (opts.help) { console.log(USAGE); process.exit(0) }
if (!validName(opts.session)) { console.error(`--session names a voice session (1–24 lowercase letters, digits or dashes)\n${USAGE}`); process.exit(2) }

loadEnvFile()
const name = opts.session
const stateDir = stateDirOf()
const flag = engineFile(stateDir, name)

if (opts.engine) {
  if (!ENGINES.includes(opts.engine)) { console.error(`--engine is ${ENGINES.join(' or ')}`); process.exit(2) }
  writeEngine(flag, opts.engine)
  console.log(`${name}: ${opts.engine} answers now (${flag})`)
  process.exit(0)
}

const settings = bridgeSettings({ ...process.env, GOBLIN_VOICE_SESSION_NAME: name })
const log = msg => process.stderr.write(`${new Date().toISOString()} [codex-bridge ${name}] ${msg}\n`)
const known = new Registry(join(stateDir, 'sessions.json')).get(name)
const cwd = opts.cwd || (known ? workdirOf(known) : process.cwd())
const timeoutMs = Number(process.env.GOBLIN_CODEX_TIMEOUT_MIN || 0) * 60_000 || TIMEOUT_MS

const answerer = codexAnswerer({
  run: codexRunner({ bin: process.env.GOBLIN_CODEX_BIN || 'codex', cwd, sandbox: process.env.GOBLIN_CODEX_SANDBOX || null, model: process.env.GOBLIN_CODEX_MODEL || null }),
  // one id per answer, as the reply tool's: the link sends it again under the same id if the hub was away
  reply: async args => { const r = await link.reply(args, `codex-${randomUUID()}`); if (r.error) log(`reply: ${r.error}`) },
  tell: async text => { const r = await link.tell(text); if (r.error) log(`tell: ${r.error}`) },
  threads: threadStore(join(sessionStateDir(stateDir, name), 'codex-thread')),
  log, timeoutMs, stillMs: STILL_MS,
  // the session's state on the phone, as Claude Code's hooks post it: thinking while Codex works, idle after
  onBusy: busy => hubPost('/state', { session: name, state: busy ? 'thinking' : 'idle' }).catch(e => log(`state: ${e.message}`)),
})

// On another machine than the hub (the chief's): pictures are fetched here first, as src/bridge.mjs does
const deliver = settings.uploadsDir
  ? async msg => answerer.deliver(await fetchAttachments(msg, { base: settings.httpBase, token: settings.token, session: name, dir: settings.uploadsDir, log }))
  : msg => answerer.deliver(msg)

const link = hubLink({
  url: settings.url,
  headers: { authorization: `Bearer ${settings.token}`, 'x-goblin-session': name },
  deliver, log, backoff: new Backoff(settings.backoff), idleMs: settings.idleMs,
})

const gate = engineGate({ want: 'codex', read: () => readEngine(flag), link, log, intervalMs: Number(process.env.GOBLIN_ENGINE_POLL_MS) || 2000 })
log(`ready in ${cwd}; the engine flag (${flag}) says ${readEngine(flag)}`)

const quit = () => { gate.stop(); link.stop(); process.exit(0) }
process.on('SIGTERM', quit)
process.on('SIGINT', quit)
setInterval(() => {}, 1 << 30)   // stay up; the gate's timer does not hold the process
