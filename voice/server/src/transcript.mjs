// Reading a Claude Code transcript (JSONL rows) to find what to speak when a turn ends.
// A turn starts at a real user message: typed (in the terminal or the Claude app) or a goblin-voice channel message.
// If Claude already answered with the goblin-voice `reply` tool in that turn, it was spoken: say nothing more.

const blocks = row => {
  const c = row?.message?.content
  return typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []
}

export function startsTurn(row) {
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
/**
 * Whether a turn's answer was the voice reply: a reply was sent and no other tool ran after the last one. Text after
 * it is the same answer written for the terminal. Work after the last reply (an "on it" first, the result later) means
 * the final text is the answer, and it is spoken and shown.
 */
export function repliedLast(turn) {
  let replied = false
  for (const r of turn) {
    if (r.type !== 'assistant') continue
    for (const b of blocks(r)) { if (isReply(b)) replied = true; else if (b.type === 'tool_use' && replied) replied = false }
  }
  return replied
}

export function parseJsonl(text) {
  const rows = []
  for (const line of text.split('\n')) { if (line.trim()) try { rows.push(JSON.parse(line)) } catch {} }
  return rows
}
