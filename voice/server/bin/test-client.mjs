#!/usr/bin/env node
// The test client: send one message to the live session the way the phone does, wait for the reply.
//   node bin/test-client.mjs "what time is it"     [--url ws://127.0.0.1:8790/ws] [--timeout 180]
import WebSocket from 'ws'
import { loadEnvFile } from './env.mjs'

loadEnvFile()
const args = process.argv.slice(2)
const opt = (name, dflt) => { const i = args.indexOf(name); return i >= 0 ? args.splice(i, 2)[1] : dflt }
const url = opt('--url', `ws://127.0.0.1:${process.env.GOBLIN_VOICE_PORT || 8790}/ws`)
const timeout = Number(opt('--timeout', 180)) * 1000
const text = args.join(' ').trim() || 'This is the Goblinworks voice test client. Please reply with a short hello.'
const token = process.env.GOBLIN_VOICE_TOKEN
if (!token) { console.error('GOBLIN_VOICE_TOKEN is not set (.env)'); process.exit(2) }

const id = `test-${Date.now()}`
const ws = new WebSocket(url, { headers: { authorization: `Bearer ${token}` } })
const timer = setTimeout(() => { console.error(`no reply within ${timeout / 1000}s`); process.exit(1) }, timeout)
let ready = false
ws.on('open', () => ws.send(JSON.stringify({ type: 'hello', since: Number.MAX_SAFE_INTEGER })))
ws.on('message', raw => {
  const f = JSON.parse(raw)
  if (f.type === 'ready' && !ready) {
    ready = true
    console.log(`connected (state: ${f.state}); sending: ${text}`)
    ws.send(JSON.stringify({ type: 'say', id, text }))
  } else if (f.type === 'status') {
    console.log(`… ${f.state}`)
  } else if (f.type === 'message' && f.from === 'claude' && f.replyTo === id) {
    console.log(`\nSPOKEN: ${f.speak}\n\nSCREEN:\n${f.text}`)
    clearTimeout(timer)
    ws.close()
    process.exit(0)
  } else if (f.type === 'error') {
    console.error(`server error: ${f.error}`)
  }
})
ws.on('unexpected-response', (_, res) => { console.error(`refused: HTTP ${res.statusCode}`); process.exit(1) })
ws.on('error', e => { console.error(`cannot connect to ${url}: ${e.message}`); process.exit(1) })
