#!/usr/bin/env node
// Claude Code UserPromptSubmit hook for a voice session: tell the hub this session is working (for the app's list).
// Never blocks or fails the prompt.
import { loadEnvFile } from './env.mjs'

try {
  loadEnvFile()
  await fetch(`http://127.0.0.1:${process.env.GOBLIN_VOICE_PORT || 8790}/state`, {
    method: 'POST',
    headers: { authorization: `Bearer ${process.env.GOBLIN_VOICE_TOKEN}`, 'content-type': 'application/json' },
    body: JSON.stringify({ session: process.env.GOBLIN_VOICE_SESSION_NAME, state: 'thinking' }),
    signal: AbortSignal.timeout(2000),
  })
} catch {}
process.exit(0)
