// Reading a Claude Code transcript (JSONL rows) to find what to speak when a turn ends.
// A turn starts at a real user message: typed (in the terminal or the Claude app) or a goblin-voice channel message.
// If Claude already answered with the goblin-voice `reply` tool in that turn, it was spoken: say nothing more.

const blocks = row => {
  const c = row?.message?.content
  return typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []
}

/** A message the owner sent while a turn was running: Claude Code writes it as a queued_command attachment. */
export function queuedPrompt(r) {
  const a = r?.type === 'attachment' ? r.attachment : null
  if (a?.type !== 'queued_command' || (a.commandMode ?? 'prompt') !== 'prompt') return null
  if (!['channel', 'human', undefined].includes(a.origin?.kind)) return null
  return a.prompt ?? null
}

/**
 * A session's line, not the owner's (2026-12-12): the chief's question (ask_session) or request (nudge_session), a
 * session's line to the chief (tell_bolin), or the hub's word to him on a proposal (outcome); not an approved proposal,
 * which is the owner's (DECISIONS 66), as the channel tag (kind="ask" from="bolin") or the typed line (kind=ask from=bolin) marks it.
 * {kind, from} or null.
 */
export function sessionLineOf(text) {
  const t = String(text ?? '').trim()
  const m = t.match(/^<channel ([^>]*)>/)?.[1]
  if (m) { const kind = m.match(/\bkind="(tell|ask|nudge|outcome)"/)?.[1]; return kind ? { kind, from: m.match(/\bfrom="([a-z0-9-]*)"/)?.[1] ?? null } : null }
  const typed = t.match(/^\[goblin-voice message_id=[^\]\s]*(?: call=1)? kind=(tell|ask|nudge|outcome) from=([a-z0-9-]*)\]/)
  return typed ? { kind: typed[1], from: typed[2] } : null
}

const rowText = r => {
  const c = queuedPrompt(r) ?? r?.message?.content
  return typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join('\n\n') : ''
}

/**
 * Where the turn that just ended began (-1: none, or not the owner's). A session's line (the chief's question, a tell)
 * that came while a turn ran (a queued row) joins that turn, so the row before it decides (review, 2026-12-12: an ask
 * mid-way through his turn took his answer away); one that started a turn of its own makes it not the owner's: nothing
 * is read in his glasses.
 */
export function turnStart(rows) {
  for (let i = rows.length - 1; i >= 0; i--) {
    if (!decidesTurn(rows[i])) continue
    return sessionLineOf(rowText(rows[i])) ? -1 : i
  }
  return -1
}

/** A row that says whose the turn is: one that starts a turn, unless it is a session's line queued mid-turn. */
export const decidesTurn = r => startsTurn(r) && !(sessionLineOf(rowText(r)) && queuedPrompt(r) != null)

export function startsTurn(row) {
  // A message he sent while the turn was running (queued) starts the next turn, as the transcript shows it.
  if (queuedPrompt(row) != null) return true
  if (row?.type !== 'user') return false
  if (row.isMeta && row.origin?.kind !== 'channel') return false
  const b = blocks(row)
  return b.length > 0 && !b.every(x => x.type === 'tool_result')
}

/**
 * What to speak for the turn that just ended, or null. `lastText` is the Stop hook's last_assistant_message: the
 * hook can run before the transcript file shows the final message, so prefer it for the text.
 */
export function turnToSpeak(rows, lastText = '') {
  const start = turnStart(rows)
  if (start < 0) return null
  const turn = rows.slice(start + 1)
  if (repliedLast(turn)) return null
  // The id of the turn's last Claude row: the phone finds the same id in the history item this answer is part of.
  const id = turn.findLast(r => r.type === 'assistant' && r.uuid)?.uuid
  const withId = text => ({ text, ...(id ? { id } : {}) })
  if (lastText && lastText.trim()) return withId(lastText.trim())
  for (let i = turn.length - 1; i >= 0; i--) {
    if (turn[i].type !== 'assistant') continue
    const text = blocks(turn[i]).filter(b => b.type === 'text').map(b => b.text.trim()).filter(Boolean).join('\n\n')
    if (text) return withId(text)
    if (blocks(turn[i]).some(b => b.type === 'tool_use')) return null
  }
  return null
}

const isReply = b => b.type === 'tool_use' && /goblin-voice__(reply|brief)$/.test(b.name || '')

/**
 * Whether a turn was answered with the voice reply. Then the final text is the same answer written for the terminal:
 * neither spoken again nor shown twice. Long work that finishes later is told with a reply of its own (the server's
 * instructions say so), and a wake-up (a task notification) starts a new turn.
 */
export function repliedLast(turn) {
  return turn.some(r => r.type === 'assistant' && blocks(r).some(isReply))
}

export function parseJsonl(text) {
  const rows = []
  for (const line of text.split('\n')) { if (line.trim()) try { rows.push(JSON.parse(line)) } catch {} }
  return rows
}
