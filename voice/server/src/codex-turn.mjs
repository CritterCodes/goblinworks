// One owner message answered by OpenAI's Codex CLI (DECISIONS 94): the prompt it gets, how its final message becomes a
// reply (speak + text), and the `codex exec` call that keeps one Codex conversation per voice session.
import { spawn } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

/** Default flags: no approval prompts (nobody is there to answer), writes inside the working directory. */
export const DEFAULT_ARGS = ['-c', 'approval_policy="never"', '-c', 'sandbox_mode="workspace-write"']

export const FIRST = `You are answering a Goblinworks voice session for its owner, who talks to you through smart glasses and his
phone. His words are speech-to-text: expect mis-heard words; when unsure what he meant, ask. Do the work he asks in this
directory (read its AGENTS.md or CLAUDE.md first: they are your instructions). Your FINAL message is your reply to him:
- its first paragraph is spoken in his ears: one or two short plain sentences, the outcome first, no markdown, paths,
  links, ids or code;
- after a blank line, anything else is shown on his phone (markdown is fine). Leave it out if the first paragraph says it all.`

/** The prompt for one message (msg: the hub's {id, text, files, call, kind, from}). */
export function promptFor(msg, { first = false } = {}) {
  const who = msg.kind && msg.kind !== 'approved' ? `a line from the session "${msg.from ?? ''}" (${msg.kind}), not the owner`
    : 'the owner'
  const files = msg.files?.length ? `\nAttached files (open them): ${msg.files.join(', ')}` : ''
  const call = msg.call ? '\nHe is on a live call: keep it short, like talking on the phone.' : ''
  return `${first ? FIRST + '\n\n' : ''}[Voice message from ${who}, id ${msg.id}]\n${String(msg.text ?? '')}${files}${call}`
}

const CUT = 4000
/** Codex's final message → the reply tool's arguments. */
export function replyFrom(final, inReplyTo) {
  const all = String(final ?? '').trim()
  if (!all) return { speak: 'Codex finished without an answer.', in_reply_to: inReplyTo }
  const [head, ...rest] = all.split(/\n\s*\n/)
  const speak = head.replace(/[`*_#>]/g, '').replace(/\s+/g, ' ').trim().slice(0, 400)
  const text = rest.join('\n\n').trim()
  return { speak, ...(text ? { text: text.slice(0, CUT * 5) } : {}), in_reply_to: inReplyTo }
}

/** The Codex conversation's id, from `codex exec --json` output (a thread.started event). */
export function threadOf(jsonLines) {
  for (const line of String(jsonLines).split('\n')) {
    try {
      const e = JSON.parse(line)
      const id = e.thread_id ?? e.session_id ?? e.msg?.session_id
      if (typeof id === 'string' && /^[\w-]{8,}$/.test(id)) return id
    } catch {}
  }
  return null
}

/**
 * Run one turn: `codex exec --json --skip-git-repo-check -o <file> [resume] <args…> [<thread>] <prompt>` in cwd. Resolves
 * {final, thread, code}. args: -c overrides (resume refuses --full-auto and the like, codex-cli 0.177). timeoutMs: killed after.
 */
export function runCodex({ prompt, thread = null, cwd, args = [], bin = 'codex', timeoutMs = 15 * 60_000, spawnFn = spawn }) {
  const dir = mkdtempSync(join(tmpdir(), 'codex-turn-'))
  const out = join(dir, 'last.txt')
  const argv = ['exec', '--json', '--skip-git-repo-check', '-o', out, ...(thread ? ['resume', ...args, thread] : args), prompt]
  return new Promise(resolve => {
    let stdout = ''
    const child = spawnFn(bin, argv, { cwd, stdio: ['ignore', 'pipe', 'ignore'] })
    const timer = setTimeout(() => child.kill('SIGTERM'), timeoutMs)
    child.stdout?.on('data', d => { if (stdout.length < 2_000_000) stdout += d })
    const done = code => {
      clearTimeout(timer)
      let final = ''
      try { final = readFileSync(out, 'utf8') } catch {}
      rmSync(dir, { recursive: true, force: true })
      resolve({ final, thread: thread ?? threadOf(stdout), code })
    }
    child.on('error', () => done(-1))
    child.on('close', done)
  })
}
