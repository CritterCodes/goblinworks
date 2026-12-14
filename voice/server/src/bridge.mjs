#!/usr/bin/env node
// A session's bridge: Claude Code starts this as an MCP server (stdio) inside one voice session. It connects to the
// hub on this machine (ws://127.0.0.1:<port>/bridge, the token, its session name) and passes words both ways:
// the owner's words in (as a channel message, or typed into the session's tmux pane), Claude's `reply` out.
// The chief's bridge (Bolin, DECISIONS 64) runs on his own machine: GOBLIN_VOICE_HUB_URL names the hub, and it signs in
// with GOBLIN_CHIEF_TOKEN (src/config.mjs bridgeSettings). Every other session gets `tell_bolin` when a chief is set;
// he gets `ask_session` (src/bridge-tools.mjs).
// stdout belongs to MCP: log to stderr only.
import { Server } from '@modelcontextprotocol/sdk/server/index.js'
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js'
import { ListToolsRequestSchema, CallToolRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { loadEnvFile, bridgeSettings } from './config.mjs'
import { Backoff } from './backoff.mjs'
import { tmuxDelivery, channelDelivery, DELIVERY_MODES } from './delivery.mjs'
import { hubLink } from './link.mjs'
import { toolsFor, extraInstructions } from './bridge-tools.mjs'
import { fetchAttachments } from './chief-uploads.mjs'
import { randomUUID } from 'node:crypto'
import { readReplyFiles } from './reply-files.mjs'

loadEnvFile()
const settings = bridgeSettings()
const { name, token } = settings
const log = msg => process.stderr.write(`[goblin-voice ${name}] ${msg}\n`)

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
- files: absolute paths of files to send him with it (an md, a pdf, a picture; at most 6, 10 MB each): he sees them
  with the answer on his phone and opens them there. Send a file when he asks for one or would rather read it whole.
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
  its text. He may talk over you to interrupt: take his new message as the next thing to deal with.${extraInstructions(settings)}`.trim()

const mcp = new Server(
  { name: 'goblin-voice', version: '0.2.0' },
  { capabilities: { tools: {}, experimental: { 'claude/channel': {} } }, instructions: INSTRUCTIONS },
)

const mode = process.env.GOBLIN_VOICE_DELIVERY || 'channel'
if (!DELIVERY_MODES.includes(mode)) throw new Error(`GOBLIN_VOICE_DELIVERY must be one of ${DELIVERY_MODES.join(', ')}`)
const handOver = mode === 'channel'
  ? channelDelivery({ mcp, log })
  : tmuxDelivery({ tmuxBin: process.env.GOBLIN_VOICE_TMUX || 'tmux', target: process.env.GOBLIN_VOICE_TMUX_SESSION || `gv-${name}`, log })
// On another machine than the hub (the chief's): pictures are fetched here first, and Claude gets the local copies'
// paths (src/chief-uploads.mjs); one that failed is said in the words.
// One after another (review 1): a later message never overtakes one whose pictures are still being fetched.
let inOrder = Promise.resolve()
const deliver = settings.uploadsDir
  ? msg => (inOrder = inOrder.catch(() => {}).then(async () =>
      handOver(await fetchAttachments(msg, { base: settings.httpBase, token, session: name, dir: settings.uploadsDir, log }))))
  : handOver

// ---- the link to the hub (src/link.mjs): receipts for the owner's words, replies kept while the hub is away ----
const link = hubLink({
  url: settings.url,
  headers: { authorization: `Bearer ${token}`, 'x-goblin-session': name },
  deliver, log, backoff: new Backoff(settings.backoff), idleMs: settings.idleMs,
})

mcp.setRequestHandler(ListToolsRequestSchema, async () => ({ tools: toolsFor(settings) }))

mcp.setRequestHandler(CallToolRequestSchema, async req => {
  if (req.params.name === 'tell_bolin' && settings.tell) {
    const r = await link.tell(String(req.params.arguments?.text ?? ''))
    if (r.error) return { content: [{ type: 'text', text: `tell_bolin: ${r.error}` }], isError: true }
    return { content: [{ type: 'text', text: r.queued ? `kept: ${settings.tell} is not connected now; he gets it when he is back (within the hour). Do not send it again.` : `${settings.tell} has it.` }] }
  }
  if (req.params.name === 'ask_session' && settings.isChief) {
    const { session = '', question = '' } = req.params.arguments ?? {}
    const r = await link.ask(String(session), String(question))
    if (r.error) return { content: [{ type: 'text', text: `ask_session: ${r.error}` }], isError: true }
    return { content: [{ type: 'text', text: r.queued ? `kept: ${session} is not connected now; it gets the question when it is back (within the hour), and answers with a tell line. Do not ask again.` : `asked; ${session} answers with a tell line.` }] }
  }
  if (req.params.name === 'propose_to_session' && settings.isChief) {
    const { session = '', message = '', why = '' } = req.params.arguments ?? {}
    const r = await link.propose(String(session), String(message), String(why))
    if (r.error) return { content: [{ type: 'text', text: `propose_to_session: ${r.error}` }], isError: true }
    return { content: [{ type: 'text', text: `waiting for the owner's OK on his phone (${r.id}); ${session} gets it only if he approves. You hear back with an [approved], [declined] or [expired] line. Do not propose it again.` }] }
  }
  if (req.params.name === 'nudge_session' && settings.isChief) {
    const { session = '', request = '' } = req.params.arguments ?? {}
    const r = await link.nudge(String(session), String(request))
    if (r.error) return { content: [{ type: 'text', text: `nudge_session: ${r.error}` }], isError: true }
    return { content: [{ type: 'text', text: r.queued ? `kept: ${session} is not connected now; it gets the request when it is back (within the hour), and answers with a tell line. Do not send it again.` : `sent; ${session} answers with a tell line (what it did, or that it needs the owner).` }] }
  }
  if (req.params.name === 'note_day' && settings.isChief) {
    const { text = '', kind = 'other' } = req.params.arguments ?? {}
    const r = await link.note(String(text), String(kind))
    if (r.error) return { content: [{ type: 'text', text: `note_day: ${r.error}` }], isError: true }
    return { content: [{ type: 'text', text: 'noted in your day; the owner sees it on your tab.' }] }
  }
  if (req.params.name === 'brief' && settings.isChief) {
    const { kind = '', spoken = '', text = '' } = req.params.arguments ?? {}
    // one id per call, as reply's: a call sent again is kept once
    const replyId = String(req.params._meta?.['claudecode/toolUseId'] || '') || `b-${randomUUID()}`
    const r = await link.brief(String(kind), String(spoken), String(text), replyId)
    if (r.error) return { content: [{ type: 'text', text: `brief: ${r.error}` }], isError: true }
    const heard = r.phones > 0 ? `delivered to ${r.phones} phone(s)` : 'no phone connected now; the phone picks it up when it reconnects'
    return { content: [{ type: 'text', text: `sent and kept (${r.id}), ${heard}; it is on his Briefs and pinned on Today until he opens it. Do not reply it as well.` }] }
  }
  if (req.params.name === 'sessions_now' && settings.isChief) {
    const r = await link.sessionsNow()
    if (r.error) return { content: [{ type: 'text', text: `sessions_now: ${r.error}` }], isError: true }
    return { content: [{ type: 'text', text: JSON.stringify(r.sessions ?? [], null, 1) }] }
  }
  if (req.params.name === 'usage' && settings.isChief) {
    const r = await link.usage()
    if (r.error) return { content: [{ type: 'text', text: `usage: ${r.error}` }], isError: true }
    return { content: [{ type: 'text', text: JSON.stringify(r.usage ?? { type: 'usage', available: false }, null, 1) }] }
  }
  if (req.params.name !== 'reply') return { content: [{ type: 'text', text: `unknown tool ${req.params.name}` }], isError: true }
  // Claude Code gives each tool call its tool-use id; the history finds the same id in the transcript. One id per call,
  // kept when the link sends it again, so the hub stores it once.
  const replyId = String(req.params._meta?.['claudecode/toolUseId'] || '') || `r-${randomUUID()}`
  // files (2026-12-14): read here, on the session's machine, and sent as attachments; a bad one fails the reply
  let args
  try { args = readReplyFiles(req.params.arguments ?? {}) }
  catch (e) { return { content: [{ type: 'text', text: `reply: not sent: ${e.message}` }], isError: true } }
  const r = await link.reply(args, replyId)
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
