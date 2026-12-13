#!/usr/bin/env node
// Claude Code UserPromptSubmit hook for a voice session: tell the hub this session is working (for the app's list).
// Never blocks or fails the prompt.
// The chief's, on his machine, posts to the hub named by GOBLIN_VOICE_HUB_URL (bin/env.mjs hubPost, DECISIONS 74).
import { loadEnvFile, hubPost } from './env.mjs'

try {
  loadEnvFile()
  await hubPost('/state', { session: process.env.GOBLIN_VOICE_SESSION_NAME, state: 'thinking' }, 2000)
} catch {}
process.exit(0)
