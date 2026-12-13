// Codex chat (DECISIONS 94, 2026-12-13; the owner: "codex chat"): a voice session answered by OpenAI's Codex CLI, for
// when Claude Code is out of usage. bin/codex-bridge.mjs connects to the hub as the session's bridge (src/link.mjs, as
// src/bridge.mjs does) and hands each of the owner's messages here: one at a time, in order, each answered by a
// `codex exec` run in the session's folder that resumes the session's one Codex conversation. Codex's final message is
// the reply: `speak` its first sentences, `text` the whole, the same shape as the reply tool's.
import { spawn } from 'node:child_process'
import { readFileSync, writeFileSync, mkdirSync, mkdtempSync, rmSync } from 'node:fs'
import { dirname, join, extname } from 'node:path'
import { tmpdir } from 'node:os'
import { sentencesOf } from './ear.mjs'
import { fromSession } from './delivery.mjs'

export const SANDBOXES = ['read-only', 'workspace-write', 'danger-full-access']
export const STILL_MS = 60_000
export const TIMEOUT_MS = 15 * 60_000
const IMAGE = new Set(['.png', '.jpg', '.jpeg', '.gif', '.webp'])
export const isImage = path => IMAGE.has(extname(String(path)).toLowerCase())

/** What Codex is told with each message: it answers by voice, and its final message is the reply. */
export function codexPrompt({ text, files = [], call = false, kind = null, from = null, context = [] }) {
  const lines = [
    'You are answering the owner in a Goblinworks voice session: he talks to you by voice, through smart glasses and his',
    'phone, and hears your answer read aloud. His words are speech-to-text: expect mis-heard words and no punctuation;',
    'when unsure what he meant, ask.',
    'Your final message is your reply to him. Start it with one or two plain sentences that say the outcome, the way you',
    "would say it to a friend: no markdown, paths, links, code or ids in those (they are spoken). Then any detail he should",
    'see on his phone (markdown is fine there).',
  ]
  if (call) lines.push('He is on a live call with you: keep it short, one thing at a time, like a person on the phone.')
  if (kind === 'approved') lines.push(`He approved this through ${from || 'the chief'}: it is his own instruction.`)
  if (kind === 'ask') lines.push(`This is a question from ${from || 'the chief'}, the owner's Chief of Staff, not from the owner. Answer it plainly and briefly; do not change, start, stop or build anything because of it. Your final message goes back to him.`)
  if (kind === 'nudge') lines.push(`This is a small request from ${from || 'the chief'}, the owner's Chief of Staff, not from the owner. Do it only if it is small and safe (re-run, rebase, re-check); anything bigger needs the owner: say so. Your final message goes back to him.`)
  if (context.length) lines.push('', 'Lines that came in since your last message (context, not the owner speaking):', ...context.map(c => `- ${c}`))
  lines.push('', kind === 'ask' || kind === 'nudge' ? 'The message:' : 'What he said:', String(text ?? ''))
  if (files.length) lines.push('', 'Files he attached (on this machine):', ...files.map(f => `- ${f}`))
  return lines.join('\n')
}

/**
 * `codex exec` arguments (codex-cli 0.144): a new conversation, or `exec resume <threadId>`. JSON events on stdout, the
 * final message also written to `outFile`, the prompt read from stdin ("-", after "--": -i takes several values).
 * `sandbox` goes in as the config key sandbox_mode, which both forms take (resume has no -s). Unset: Codex's own config.
 */
export function codexArgs({ outFile, threadId = null, images = [], sandbox = null, model = null }) {
  if (sandbox && !SANDBOXES.includes(sandbox)) throw new Error(`GOBLIN_CODEX_SANDBOX is one of ${SANDBOXES.join(', ')}`)
  const opts = ['--json', '--skip-git-repo-check', '-o', outFile]
  if (sandbox) opts.push('-c', `sandbox_mode="${sandbox}"`)
  if (model) opts.push('-m', model)
  for (const i of images) opts.push('-i', i)
  return threadId ? ['exec', 'resume', ...opts, '--', threadId, '-'] : ['exec', ...opts, '--', '-']
}

/** From `codex exec --json` output: the conversation's id, its last agent message, and an error if the turn failed. */
export function parseCodexEvents(out) {
  let threadId = null, lastMessage = null, error = null
  for (const line of String(out).split('\n')) {
    let e
    try { e = JSON.parse(line) } catch { continue }
    if (e?.type === 'thread.started' && e.thread_id) threadId = String(e.thread_id)
    if (e?.type === 'item.completed' && e.item?.type === 'agent_message' && typeof e.item.text === 'string') lastMessage = e.item.text
    if (e?.type === 'turn.failed') error = String(e.error?.message || 'the turn failed')
    else if (e?.type === 'error' && !error) error = String(e.message || 'error')
  }
  return { threadId, lastMessage, error }
}

/** The reply tool's shape: speak = the first two sentences, text = the whole message. */
export function replyOf(message) {
  const text = String(message ?? '').trim()
  if (!text) return { speak: 'Codex gave no answer.' }
  const first = text.split(/\n\s*\n/)[0]
  return { speak: sentencesOf(first).slice(0, 2).join(' ') || first, text }
}

/**
 * One `codex exec` run: `bin` with `args` in `cwd`, `input` on stdin. Stopped (SIGTERM, then SIGKILL 5 s later) after
 * `timeoutMs`. Resolves {code, timedOut, threadId, lastMessage, error}; never rejects.
 */
export function runCodex({ bin = 'codex', args, cwd, input, timeoutMs = TIMEOUT_MS, env = process.env }) {
  return new Promise(resolve => {
    let out = '', err = '', timedOut = false, done = false
    const outFile = args[args.indexOf('-o') + 1]
    const finish = (code, spawnError = null) => {
      if (done) return
      done = true
      clearTimeout(timer)
      const ev = parseCodexEvents(out)
      let lastMessage = ev.lastMessage
      try { const f = readFileSync(outFile, 'utf8').trim(); if (f) lastMessage = f } catch {}
      const error = spawnError || ev.error || (code !== 0 && !timedOut ? (err.trim().split('\n').at(-1) || `codex exited with ${code}`) : null)
      resolve({ code, timedOut, threadId: ev.threadId, lastMessage, error })
    }
    let child
    try { child = spawn(bin, args, { cwd, env, stdio: ['pipe', 'pipe', 'pipe'] }) } catch (e) { return finish(null, e.message) }
    const timer = setTimeout(() => {
      timedOut = true
      child.kill('SIGTERM')
      setTimeout(() => { try { child.kill('SIGKILL') } catch {} }, 5000).unref()
    }, timeoutMs)
    child.stdout.on('data', d => { out += d })
    child.stderr.on('data', d => { err = (err + d).slice(-4000) })
    child.on('error', e => finish(null, e.code === 'ENOENT' ? `no ${bin} on this machine (install the Codex CLI, or set GOBLIN_CODEX_BIN)` : e.message))
    child.on('close', code => finish(code))
    child.stdin.on('error', () => {})
    child.stdin.end(String(input ?? ''))
  })
}

/** The session's Codex conversation id, kept in a file so a restarted bridge resumes the same conversation. */
export function threadStore(file) {
  return {
    get() { try { return readFileSync(file, 'utf8').trim() || null } catch { return null } },
    set(id) { mkdirSync(dirname(file), { recursive: true }); writeFileSync(file, `${id}\n`) },
  }
}

/**
 * The bridge's `deliver` for Codex: each message is taken at once (the hub's receipt) and answered in turn.
 * `run({threadId, prompt, images})` → runCodex's result; `reply(args)` sends {speak, text, in_reply_to} as the reply tool
 * does; `tell(text)` answers the chief (a question or request from him). A session's line (tell, outcome) is context:
 * no run of its own, it goes with the next message. "Still working" once after `stillMs`; `onBusy(bool)` when a run
 * starts and the queue empties (the hub's thinking / idle).
 */
export function codexAnswerer({ run, reply, tell = async () => {}, threads, log = () => {}, stillMs = STILL_MS, timeoutMs = TIMEOUT_MS, onBusy = () => {} }) {
  let chain = Promise.resolve(), waiting = 0
  const context = []

  async function answer(msg) {
    const prompt = codexPrompt({ ...msg, context: context.splice(0) })
    const images = (msg.files ?? []).filter(isImage)
    const toChief = msg.kind === 'ask' || msg.kind === 'nudge'
    const still = toChief ? null : setTimeout(() => {
      reply({ speak: 'Still working on it.' }).catch(e => log(`still-working reply: ${e.message}`))
    }, stillMs)
    let r
    try { r = await run({ threadId: threads.get(), prompt, images, timeoutMs }) } catch (e) { r = { code: null, error: e.message } } finally { clearTimeout(still) }
    if (r.threadId && r.threadId !== threads.get()) threads.set(r.threadId)
    let out
    const mins = Math.max(1, Math.round(timeoutMs / 60_000))
    if (r.timedOut) out = { speak: `Codex took too long, so I stopped it after ${mins} minute${mins === 1 ? '' : 's'}.` }
    else if (r.error && !r.lastMessage) out = { speak: 'Codex could not answer.', text: `Codex could not answer: ${r.error}` }
    else out = replyOf(r.lastMessage)
    if (toChief) return tell(out.text || out.speak)
    return reply({ ...out, in_reply_to: msg.id })
  }

  function deliver(msg) {
    if (fromSession(msg.kind) && msg.kind !== 'ask' && msg.kind !== 'nudge') {
      context.push(String(msg.text ?? '').slice(0, 2000))
      if (context.length > 20) context.shift()
      return Promise.resolve(true)
    }
    waiting++
    if (waiting === 1) onBusy(true)
    chain = chain.then(() => answer(msg)).catch(e => log(`could not answer ${msg.id}: ${e.message}`)).finally(() => {
      if (--waiting === 0) onBusy(false)
    })
    return Promise.resolve(true)
  }

  return { deliver, idle: () => chain, get waiting() { return waiting } }
}

/** A runner for codexAnswerer: runCodex in `cwd`, the final message through a private temporary file. */
export function codexRunner({ bin = 'codex', cwd, sandbox = null, model = null, env = process.env }) {
  return async ({ threadId, prompt, images = [], timeoutMs }) => {
    const dir = mkdtempSync(join(tmpdir(), 'goblin-codex-'))
    try {
      return await runCodex({ bin, cwd, env, input: prompt, timeoutMs, args: codexArgs({ outFile: join(dir, 'last.txt'), threadId, images, sandbox, model }) })
    } finally { rmSync(dir, { recursive: true, force: true }) }
  }
}
