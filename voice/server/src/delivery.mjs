// How the owner's words reach the live Claude Code session. Two ways:
//  - "channel": an MCP channel notification (Claude Code's research-preview channels). Cleanest, but on a
//    claude.ai Team/Enterprise plan an admin must set channelsEnabled: true in managed settings first.
//  - "tmux": typed into the session's tmux pane, one line, then Enter. Works everywhere; the session sees it
//    as typed input (if a turn is running, Claude Code queues it). Don't type in the session at the same time.
import { execFile } from 'node:child_process'

export const DELIVERY_MODES = ['tmux', 'channel']

/**
 * Lines from a session, not the owner: 'tell' (a session to the chief, tell_bolin), 'ask' (the chief's question to a
 * session, ask_session; 2026-12-12), 'nudge' (the chief's small request, nudge_session) and 'outcome' (the hub telling
 * the chief what the owner did with his proposal). Marked so wherever they arrive, never spoken to the owner as an answer.
 */
export const SESSION_KINDS = ['tell', 'ask', 'nudge', 'outcome']
export const fromSession = kind => SESSION_KINDS.includes(kind)
/**
 * 'approved' (DECISIONS 66): the owner tapped Approve on the chief's proposal. His own word, marked so the session knows
 * it came through the chief (source "phone", kind "approved", from the chief): spoken and handled as his turn.
 */
export const MARKED_KINDS = [...SESSION_KINDS, 'approved']
export const marked = kind => MARKED_KINDS.includes(kind)

/**
 * One safe line for typing into the session. A session's line (tell, ask, nudge, outcome) says so (kind=<kind>
 * from=<session>): it is not the owner speaking (review of the chief hub, 2026-12-12); so does an approved proposal
 * (kind=approved from=<chief>), which is.
 */
export function typedLine({ id, text, call = false, kind = null, from = null }) {
  const clean = String(text).replace(/[\u0000-\u001f\u007f]+/g, ' ').replace(/\s+/g, ' ').trim()
  const mark = marked(kind) ? ` kind=${kind} from=${String(from).replace(/[^a-z0-9-]/g, '')}` : ''
  return `[goblin-voice message_id=${id}${call ? ' call=1' : ''}${mark}] ${clean}`
}

const run = (bin, args) => new Promise((resolve, reject) =>
  execFile(bin, args, { timeout: 5000 }, (err, _out, stderr) => err ? reject(new Error(stderr || err.message)) : resolve()))

export function tmuxDelivery({ tmuxBin = 'tmux', target, exec = run, enterDelayMs = 400, log = () => {} }) {
  if (!target) throw new Error('tmux delivery needs the tmux session name')
  // Exactly this session: tmux falls back to a prefix match (gv-goblinworks would find gv-goblinworks-2).
  const pane = target.startsWith('=') ? target : `=${target}:`
  let chain = Promise.resolve()
  return msg => {
    // One at a time, so two quick messages never interleave.
    chain = chain.then(async () => {
      await exec(tmuxBin, ['send-keys', '-t', pane, '-l', '--', typedLine(msg)])
      await new Promise(r => setTimeout(r, enterDelayMs))
      await exec(tmuxBin, ['send-keys', '-t', pane, 'Enter'])
      return true
    }).catch(e => { log(`could not type into tmux session ${target}: ${e.message}`); return false })
    return chain   // whether it went in: the bridge confirms it to the hub only then
  }
}

export function channelDelivery({ mcp, log = () => {} }) {
  // call="1": the owner is in a call (conversation mode); the session's instructions say how to talk then.
  // A session's line (tell, ask, nudge, outcome): source 'session', its kind, from its name, never 'phone': not the owner
  // (2026-12-12). An approved proposal: source 'phone' (the owner's word), kind 'approved', from the chief.
  return ({ id, text, files, call, kind, from }) => mcp.notification({
    method: 'notifications/claude/channel',
    params: { content: text, meta: { message_id: id, ts: new Date().toISOString(),
      ...(fromSession(kind) ? { source: 'session', kind, from: String(from ?? '') }
        : kind === 'approved' ? { source: 'phone', kind, from: String(from ?? '') } : { source: 'phone' }),
      ...(files?.length ? { file_path: files[0] } : {}), ...(call ? { call: '1' } : {}) } },
  }).then(() => true, e => { log(`could not deliver to the session: ${e.message}`); return false })
}
