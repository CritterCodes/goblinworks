#!/usr/bin/env node
// Answer a voice session with OpenAI's Codex CLI instead of Claude Code (DECISIONS 94): for when Claude is out of usage.
//   node bin/codex-bridge.mjs [--session <name>] [--cwd <dir>]
// It connects to the hub as the session's bridge, with the same settings as the Claude bridge (.env: the session name,
// token, hub URL; see .env.example), so it takes the session over: the Claude bridge it replaces stops for good. To hand
// the session back, stop this and start (or restart) the Claude Code session. One message at a time, in order; each
// runs `codex exec` (resuming one Codex conversation for the session) and its final message is the reply.
import { loadEnvFile, bridgeSettings } from '../src/config.mjs'
import { Backoff } from '../src/backoff.mjs'
import { hubLink } from '../src/link.mjs'
import { fetchAttachments } from '../src/chief-uploads.mjs'
import { promptFor, replyFrom, runCodex, DEFAULT_ARGS } from '../src/codex-turn.mjs'
import { randomUUID } from 'node:crypto'
import { readFileSync, writeFileSync, mkdirSync } from 'node:fs'
import { homedir } from 'node:os'
import { join } from 'node:path'

const arg = (flag) => { const i = process.argv.indexOf(flag); return i > 0 ? process.argv[i + 1] : undefined }
if (arg('--session')) process.env.GOBLIN_VOICE_SESSION_NAME = arg('--session')
loadEnvFile()
const settings = bridgeSettings()
const { name, token } = settings
const cwd = arg('--cwd') || process.env.GOBLIN_CODEX_CWD || process.cwd()
// GOBLIN_CODEX_ARGS: -c overrides, space-separated (e.g. -c sandbox_workspace_write.network_access=true)
const extra = process.env.GOBLIN_CODEX_ARGS ? process.env.GOBLIN_CODEX_ARGS.split(/\s+/).filter(Boolean) : DEFAULT_ARGS
const timeoutMs = Number(process.env.GOBLIN_CODEX_TIMEOUT_MIN || 15) * 60_000
const log = msg => process.stderr.write(`[codex-bridge ${name}] ${msg}\n`)

// the Codex conversation for this session, kept over a restart
const stateDir = join(process.env.XDG_STATE_HOME || join(homedir(), '.local/state'), 'goblinworks-voice')
const stateFile = join(stateDir, `codex-${name.replace(/[^\w.-]/g, '_')}.json`)
let thread = null
try { thread = JSON.parse(readFileSync(stateFile, 'utf8')).thread ?? null } catch {}
const keep = () => { try { mkdirSync(stateDir, { recursive: true }); writeFileSync(stateFile, JSON.stringify({ thread })) } catch {} }

let inOrder = Promise.resolve()
const link = hubLink({
  url: settings.url,
  headers: { authorization: `Bearer ${token}`, 'x-goblin-session': name },
  log, backoff: new Backoff(settings.backoff), idleMs: settings.idleMs,
  deliver: msg => { inOrder = inOrder.catch(() => {}).then(() => answer(msg)); return Promise.resolve(true) },
})

async function answer(raw) {
  const msg = settings.uploadsDir
    ? await fetchAttachments(raw, { base: settings.httpBase, token, session: name, dir: settings.uploadsDir, log }) : raw
  const slow = setTimeout(() => link.reply({ speak: 'Still working on it.', in_reply_to: msg.id }, `cx-${randomUUID()}`), 60_000)
  log(`message ${msg.id}: running codex`)
  let r = await runCodex({ prompt: promptFor(msg, { first: !thread }), thread, cwd, args: extra, timeoutMs })
  if (r.code !== 0 && thread && !r.final) {   // a lost conversation: start a new one
    log('resume failed; starting a new Codex conversation')
    r = await runCodex({ prompt: promptFor(msg, { first: true }), cwd, args: extra, timeoutMs })
  }
  clearTimeout(slow)
  if (r.thread && r.thread !== thread) { thread = r.thread; keep() }
  const reply = r.final.trim() ? replyFrom(r.final, msg.id)
    : { speak: `Codex could not answer that (exit ${r.code}).`, in_reply_to: msg.id }
  const sent = await link.reply(reply, `cx-${randomUUID()}`)
  log(`message ${msg.id}: ${sent.error ? `reply failed: ${sent.error}` : 'answered'}`)
}

link.connect()
log(`answering "${name}" with Codex in ${cwd}${thread ? ` (conversation ${thread})` : ''}`)
