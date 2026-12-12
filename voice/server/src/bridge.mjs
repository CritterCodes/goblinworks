#!/usr/bin/env node
// A session's bridge: Claude Code starts this as an MCP server (stdio) inside one voice session. It connects to the
// hub on this machine (ws://127.0.0.1:<port>/bridge, the token, its session name) and passes words both ways:
// the owner's words in (as a channel message, or typed into the session's tmux pane), Claude's `reply` out.
// stdout belongs to MCP: log to stderr only.
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { loadEnvFile } from './config.mjs'
import { validateToken } from './auth.mjs'
import { tmuxDelivery, channelDelivery, DELIVERY_MODES } from './delivery.mjs'
import { hubLink } from './link.mjs'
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
what he meant, ask. Answer them with the \`reply\` tool (your transcript text is not spoken for these turns, except in a call: below):
- speak: what he hears in his ears, often while walking. The outcome first, then at most one more sentence: 1-2
  short sentences, about 30 words, said the way you'd say it to a friend. Plain words; no markdown, lists, code,
  file paths, URLs, commit hashes, ids or long numbers (say "the hub file", "the pull request", "on GitHub").
  Good: "Fixed. The mic no longer opens after a tap; the new app is on your phone." Bad: "Updated
  voice/android/.../TurnMachine.kt (a1b2c3d): see PR #12."
- text: the full answer, shown on his phone: the details, paths, links, code, lists (markdown is fine). Leave it out
  if speak says it all.
- in_reply_to: the message_id you are answering.
After \`reply\`, end the turn: don't restate the answer in your transcript text (it shows twice on his phone).

Typed messages: answer normally, without \`reply\`. When the turn ends, the first one or two sentences of your final
message are read aloud in his glasses (code, paths and links left out; "the rest is on your phone" if there is
more), so start that final message with one or two plain sentences that say the outcome.

You may also speak first, without in_reply_to: when long work he asked about finishes or fails, or when you need
his decision mid-task, call reply so he hears it. Do not chatter: speak first only for things he would want to hear now.

In a call: a message with call="1" (call=1 on a typed line) means he is on a live call with you, talking, glasses on.
Talk like a person on the phone: short turns, one thing at a time, no lists or markdown, and end with a question
only when you need his answer. Each text block you write is spoken to him as soon as it is complete, so:
- Before long work (anything beyond a quick look), first write one short sentence saying what you are about to do
  ("Let me run the tests."), then do the work. Don't go quiet for minutes.
- Keep text between tool calls to a spoken sentence or two; say what you found as you find it, if he'd want it now.
- End with \`reply\` as usual, but don't repeat in its speak what you already said; put details for the screen in
  its text. He may talk over you to interrupt: take his new message as the next thing to deal with.`.trim()

const mcp = new Server(
  { name: 'goblin-voice', version: '0.2.0' },
  { capabilities: { tools: {}, experimental: { 'claude/channel': {} } }, instructions: INSTRUCTIONS },
)

const mode = process.env.GOBLIN_VOICE_DELIVERY || 'channel'
if (!DELIVERY_MODES.includes(mode)) throw new Error(`GOBLIN_VOICE_DELIVERY must be one of ${DELIVERY_MODES.join(', ')}`)
const deliver = mode === 'channel'
  ? channelDelivery({ mcp, log })
  : tmuxDelivery({ tmuxBin: process.env.GOBLIN_VOICE_TMUX || 'tmux', target: process.env.GOBLIN_VOICE_TMUX_SESSION || `gv-${name}`, log })

// ---- the link to the hub (src/link.mjs): receipts for the owner's words, replies kept while the hub is away ----
const link = hubLink({
  url: `ws://127.0.0.1:${port}/bridge`,
  headers: { authorization: `Bearer ${token}`, 'x-goblin-session': name },
  deliver, log,
})

mcp.setRequestHandler(ListToolsRequestSchema, async () => ({
  tools: [{
    name: 'reply',
    description: 'Speak to the owner through his glasses and show the full answer on his phone. ' +
      'Use it to answer a goblin-voice message (with in_reply_to) or to tell him something first (without).',
    inputSchema: {
      type: 'object',
      properties: {
        speak: { type: 'string', description: 'What he hears: the outcome first, one or two short spoken sentences. Plain words; no markdown, paths, links or ids.' },
        text: { type: 'string', description: 'The full answer for the phone screen (optional).' },
        in_reply_to: { type: 'string', description: 'The message_id being answered; leave out to speak first.' },
      },
      required: ['speak'],
    },
  }],
}))

mcp.setRequestHandler(CallToolRequestSchema, async req => {
  if (req.params.name !== 'reply') return { content: [{ type: 'text', text: `unknown tool ${req.params.name}` }], isError: true }
  // Claude Code gives each tool call its tool-use id; the history finds the same id in the transcript. One id per call,
  // kept when the link sends it again, so the hub stores it once.
  const replyId = String(req.params._meta?.['claudecode/toolUseId'] || '') || `r-${randomUUID()}`
  const r = await link.reply(req.params.arguments ?? {}, replyId)
  // Kept, never lost (item 4): said so, and that sending it again would double it.
  if (r.queued === 'down') return { content: [{ type: 'text', text: 'kept: the voice hub is restarting or not running; this reply is sent when it is back, and the owner hears it then. Do not send it again.' }] }
  if (r.queued === 'slow') return { content: [{ type: 'text', text: 'kept: the voice hub was slow to answer; this reply is sent again if it did not arrive. Do not send it again.' }] }
  if (r.error) return { content: [{ type: 'text', text: `reply: ${r.error}` }], isError: true }
  const heard = r.phones > 0 ? `delivered to ${r.phones} phone(s)` : 'no phone connected now; it waits and the phone picks it up when it reconnects'
  return { content: [{ type: 'text', text: `sent (#${r.seq}), ${heard}` }] }
})

// Connect to the hub only once Claude Code has finished setting this server up (and a moment more for the channel
// to be registered): a message delivered before that is dropped. Until then the hub holds the owner's words.
mcp.oninitialized = () => setTimeout(() => link.connect(), 3000)
await mcp.connect(new StdioServerTransport())
log(`ready (delivery: ${mode})`)
