// Reading a Claude Code transcript (JSONL rows) to find what to speak when a turn ends.
// A turn starts at a real user message: typed (in the terminal or the Claude app) or a goblin-voice channel message.
// If Claude already answered with the goblin-voice `reply` tool in that turn, it was spoken: say nothing more.

const blocks = row => {
  const c = row?.message?.content
  return typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []
}

export function startsTurn(row) {
  if (queuedVoice(row) || queuedTyped(row)) return true   // a message that came while Claude worked: answered from here on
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
  let start = -1
  for (let i = rows.length - 1; i >= 0; i--) if (startsTurn(rows[i])) { start = i; break }
  if (start < 0) return null
  const turn = rows.slice(start + 1)
  if (repliedLast(turn)) return null
  if (lastText && lastText.trim()) return { text: lastText.trim() }
  for (let i = turn.length - 1; i >= 0; i--) {
    if (turn[i].type !== 'assistant') continue
    const text = blocks(turn[i]).filter(b => b.type === 'text').map(b => b.text.trim()).filter(Boolean).join('\n\n')
    if (text) return { text }
    if (blocks(turn[i]).some(b => b.type === 'tool_use')) return null
  }
  return null
}

const isReply = b => b.type === 'tool_use' && /goblin-voice__reply$/.test(b.name || '')
/** The words of a voice message queued while Claude was working (an attachment row, not a user row), or null. */
export function queuedVoice(row) {
  const a = row?.type === 'attachment' ? row.attachment : null
  return a?.type === 'queued_command' && typeof a.prompt === 'string' && a.prompt.startsWith('<channel ') ? a.prompt : null
}

/** A message typed while Claude was working (a queued command from a person): its blocks, or null. */
export function queuedTyped(row) {
  const a = row?.type === 'attachment' ? row.attachment : null
  if (a?.type !== 'queued_command' || queuedVoice(row)) return null
  const kind = typeof a.origin === 'object' ? a.origin?.kind : null
  if (kind && kind !== 'human') return null
  return typeof a.prompt === 'string' ? [{ type: 'text', text: a.prompt }] : Array.isArray(a.prompt) ? a.prompt : null
}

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
