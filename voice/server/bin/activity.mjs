#!/usr/bin/env node
// Claude Code PreToolUse and Notification hook for a voice session: tell the hub what the session is doing, so Bolin
// shows it (docs/BOLIN.md). Reads the hook's JSON on stdin; never blocks or fails the tool call.
import { loadEnvFile } from './env.mjs'
import { activityOf } from '../src/activity.mjs'

try {
  let raw = ''
  for await (const chunk of process.stdin) raw += chunk
  const activity = activityOf(JSON.parse(raw))
  if (activity) {
    loadEnvFile()
    await fetch(`http://127.0.0.1:${process.env.GOBLIN_VOICE_PORT || 8790}/state`, {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.GOBLIN_VOICE_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ session: process.env.GOBLIN_VOICE_SESSION_NAME, activity }),
      signal: AbortSignal.timeout(1500),
    })
  }
} catch {}
process.exit(0)
