#!/usr/bin/env node
// Claude Code PreToolUse, PermissionRequest, Notification, PreCompact, PostCompact and Stop hook for a voice session:
// tell the hub what the session is doing, so Bolin shows it (docs/BOLIN.md), and what a permission dialog or one of
// Claude's questions is about, so the phone can show it with its buttons (src/approvals.mjs, DECISIONS 56). Reads the
// hook's JSON on stdin; never blocks or fails the tool call: the launcher runs it as an async hook (in the background),
// and it posts only when the activity changed (item 8, 2026-12-11) — a dialog opening always.
import { join } from 'node:path'
import { tmpdir } from 'node:os'
import { loadEnvFile } from './env.mjs'
import { activityOf, clearsActivity, shouldPost, forgetPosted } from '../src/activity.mjs'
import { promptOf } from '../src/approvals.mjs'

// When this hook ran: a post from an earlier hook that lands after a dialog's cannot clear it (both run in the background).
const at = Date.now()
try {
  let raw = ''
  for await (const chunk of process.stdin) raw += chunk
  const h = JSON.parse(raw)
  const activity = clearsActivity(h) ? null : activityOf(h)
  const prompt = promptOf(h)
  const session = process.env.GOBLIN_VOICE_SESSION_NAME
  const last = join(process.env.GOBLIN_VOICE_SESSION_STATE || tmpdir(), process.env.GOBLIN_VOICE_SESSION_STATE ? 'last-activity' : `goblin-voice-${session}-activity`)
  // A turn's end: the hub cleared the activity, so the next one is posted whatever it is (review 1, 2026-12-11).
  if (h.hook_event_name === 'Stop') forgetPosted(last)
  else if ((activity || clearsActivity(h)) && (shouldPost(last, activity, at) || prompt)) {
    loadEnvFile()
    await fetch(`http://127.0.0.1:${process.env.GOBLIN_VOICE_PORT || 8790}/state`, {
      method: 'POST',
      headers: { authorization: `Bearer ${process.env.GOBLIN_VOICE_TOKEN}`, 'content-type': 'application/json' },
      body: JSON.stringify({ session, activity, at, ...(prompt ? { prompt } : {}) }),
      signal: AbortSignal.timeout(1500),
    })
  }
} catch {}
process.exit(0)
