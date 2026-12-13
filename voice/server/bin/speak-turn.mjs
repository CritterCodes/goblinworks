#!/usr/bin/env node
// Claude Code Stop hook for the voice session: when a turn ends, speak its answer in the glasses
// (the first sentences, the full text on the phone) unless Claude already spoke it with `reply`.
// This is how a message typed in the Claude app (Remote Control) gets read aloud. Never fails the turn.
import { readFileSync, appendFileSync, mkdirSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { loadEnvFile, hubPost, hookTarget } from './env.mjs'
import { turnFromFile } from '../src/history.mjs'
import { normalizeReply } from '../src/protocol.mjs'

// One line per turn, so a silent skip can be explained: ~/.local/state/goblinworks-voice/speak-turn.log
const note = msg => {
  try {
    const dir = process.env.GOBLIN_VOICE_STATE_DIR || join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'goblinworks-voice')
    mkdirSync(dir, { recursive: true })
    appendFileSync(join(dir, 'speak-turn.log'), `${new Date().toISOString()} ${msg}\n`)
  } catch {}
}

const post = (path, body) => hubPost(path, body, 3000)
const session = process.env.GOBLIN_VOICE_SESSION_NAME || null

try {
  loadEnvFile()
  // The chief's machine (GOBLIN_VOICE_HUB_URL, DECISIONS 74): his turn's end is reported, never spoken. He speaks with
  // reply when the owner needs to hear something; a turn spent on an alert he chose to keep quiet stays quiet.
  // Tried three times (a missed one would leave him "thinking" until the hub's quiet limit; review, 2026-12-13).
  if (hookTarget()?.remote) {
    let last = 'not sent'
    for (let i = 0; i < 3; i++) {
      if (i) await new Promise(r => setTimeout(r, 1000 * i))
      try {
        const res = await post('/state', { session, state: 'idle' })
        last = String(res.status)
        if (res.ok) break
      } catch (e) { last = e.message }
    }
    note(`remote hub: turn ended (${last}), nothing spoken`)
    process.exit(0)
  }
  // GOBLIN_VOICE_HUB_URL set but refused (no GOBLIN_CHIEF_TOKEN): nothing is posted anywhere (hubPost logs why)
  if (String(process.env.GOBLIN_VOICE_HUB_URL ?? '').trim()) { await post('/state', { session, state: 'idle' }).catch(() => {}); process.exit(0) }
  const input = JSON.parse(readFileSync(0, 'utf8') || '{}')
  if (!input.transcript_path) { note('skip: no transcript_path'); process.exit(0) }
  // Only the end of the transcript (a long session's file is 100 MB or more), back as far as the turn's start.
  const turn = turnFromFile(input.transcript_path, input.last_assistant_message)
  if (!turn) { await post('/state', { session, state: 'idle' }).catch(() => {}); note(`skip: nothing to speak (last_assistant_message ${input.last_assistant_message ? 'present' : 'absent'})`); process.exit(0) }
  const { speak, text } = normalizeReply({ text: turn.text })
  const res = await post('/notify', { speak, text, from: 'claude', session, ...(turn.id ? { src: turn.id } : {}) })
  note(`spoke (${res.status}): ${speak.slice(0, 60)}`)
} catch (e) {
  note(`error: ${e.message}`)
  process.stderr.write(`goblin-voice speak-turn: ${e.message}\n`)
}
process.exit(0)
