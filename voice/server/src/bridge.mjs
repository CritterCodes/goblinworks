#!/usr/bin/env node
// A session's bridge: Claude Code starts this as an MCP server (stdio) inside one voice session. It connects to the
// hub on this machine (ws://127.0.0.1:<port>/bridge, the token, its session name) and passes words both ways:
// the owner's words in (as a channel message, or typed into the session's tmux pane), Claude's `reply` out.
// stdout belongs to MCP: log to stderr only.
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import WebSocket from 'ws'
import { loadEnvFile } from './config.mjs'
import { validateToken } from './auth.mjs'
import { tmuxDelivery, channelDelivery, DELIVERY_MODES } from './delivery.mjs'
import { Backoff } from './backoff.mjs'
import { randomUUID } from 'node:crypto'

loadEnvFile()
const name = process.env.GOBLIN_VOICE_SESSION_NAME || 'default'
const log = msg => process.stderr.write(`[goblin-voice ${name}] ${msg}\n`)
const token = process.env.GOBLIN_VOICE_TOKEN
validateToken(token)
const port = Number(process.env.GOBLIN_VOICE_PORT || 8790)

export const INSTRUCTIONS = `
This is the voice session "${name}". The owner reaches it two ways: by voice, through smart glasses and his phone
(Goblinworks voice), and by typing, in the terminal or the Claude app (Remote Control). Either way he may be wearing
the glasses. He may have several voice sessions and switch between them.

Voice messages arrive as <channel source="goblin-voice" message_id="..."> messages, or as a typed line that starts
with [goblin-voice message_id=...]. They are speech-to-text: expect mis-heard words and no punctuation; when unsure
what he meant, ask. Answer them with the \`reply\` tool (your transcript text is not spoken for these turns):
- speak: what he hears in his ears. One or two short spoken sentences, plain words, no markdown, no code,
  no paths or ids read out. Say the outcome first.
- text: the full answer, shown on his phone (markdown is fine). Leave it out if speak says it all.
- in_reply_to: the message_id you are answering.

Typed messages: answer normally, without \`reply\`. When the turn ends, the first sentences of your final message
are read aloud in his glasses, so start that final message with one or two plain sentences that say the outcome.

You may also speak first, without in_reply_to: when long work he asked about finishes or fails, or when you need
his decision mid-task, call reply so he hears it. Do not chatter: speak first only for things he would want to hear now.`.trim()

const mcp = new Server(
  { name: 'goblin-voice', version: '0.2.0' },
  { capabilities: { tools: {}, experimental: { 'claude/channel': {} } }, instructions: INSTRUCTIONS },
)

const mode = process.env.GOBLIN_VOICE_DELIVERY || 'channel'
if (!DELIVERY_MODES.includes(mode)) throw new Error(`GOBLIN_VOICE_DELIVERY must be one of ${DELIVERY_MODES.join(', ')}`)
const deliver = mode === 'channel'
  ? channelDelivery({ mcp, log })
  : tmuxDelivery({ tmuxBin: process.env.GOBLIN_VOICE_TMUX || 'tmux', target: process.env.GOBLIN_VOICE_TMUX_SESSION || `gv-${name}`, log })

// ---- the link to the hub ----
let ws = null
let calls = 0
const waiting = new Map()
const backoff = new Backoff({ initialMs: 1000, maxMs: 30000 })

function connect() {
  ws = new WebSocket(`ws://127.0.0.1:${port}/bridge`, { headers: { authorization: `Bearer ${token}`, 'x-goblin-session': name } })
  ws.on('open', () => { backoff.reset(); log('connected to the hub') })
  ws.on('message', raw => {
    let j
    try { j = JSON.parse(String(raw)) } catch { return }
    if (j.type === 'deliver' && j.text) deliver({ id: j.id, text: j.text, files: j.files })
    if (j.type === 'replied') { waiting.get(j.call)?.(j); waiting.delete(j.call) }
  })
  ws.on('close', () => { ws = null; setTimeout(connect, backoff.next()) })
  ws.on('error', () => {})
}

/** `replyId` names this one call of the tool, so the hub stores it once however often it is sent. */
function toHub(args, replyId) {
  return new Promise(resolve => {
    if (ws?.readyState !== 1) return resolve({ error: 'the voice hub is not running; the owner will not hear this' })
    const call = ++calls
    waiting.set(call, resolve)
    ws.send(JSON.stringify({ type: 'reply', call, replyId, args }))
    setTimeout(() => { if (waiting.delete(call)) resolve({ error: 'the voice hub did not answer' }) }, 5000)
  })
}

mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{
    name: 'reply',
    description: 'Speak to the owner through his glasses and show the full answer on his phone. ' +
      'Use it to answer a goblin-voice message (with in_reply_to) or to tell him something first (without).',
    inputSchema: {
      type: 'object',
      properties: {
        speak: { type: 'string', description: 'One or two short spoken sentences. Plain words, no markdown.' },
        text: { type: 'string', description: 'The full answer for the phone screen (optional).' },
        in_reply_to: { type: 'string', description: 'The message_id being answered; leave out to speak first.' },
      },
      required: ['speak'],
    },
  }],
}))

mcp.setRequestHandler(CallToolRequestSchema, async req => {
  if (req.params.name !== 'reply') return { content: [{ type: 'text', text: `unknown tool ${req.params.name}` }], isError: true }
  // Claude Code gives each tool call its tool-use id; the history finds the same id in the transcript.
  const replyId = String(req.params._meta?.['claudecode/toolUseId'] || '') || `r-${randomUUID()}`
  const r = await toHub(req.params.arguments ?? {}, replyId)
  if (r.error) return { content: [{ type: 'text', text: `reply: ${r.error}` }], isError: true }
  const heard = r.phones > 0 ? `delivered to ${r.phones} phone(s)` : 'no phone connected now; it waits and the phone picks it up when it reconnects'
  return { content: [{ type: 'text', text: `sent (#${r.seq}), ${heard}` }] }
})

// Connect to the hub only once Claude Code has finished setting this server up (and a moment more for the channel
// to be registered): a message delivered before that is dropped. Until then the hub holds the owner's words.
mcp.oninitialized = () => setTimeout(connect, 3000)
await mcp.connect(new StdioServerTransport())
log(`ready (delivery: ${mode})`)
