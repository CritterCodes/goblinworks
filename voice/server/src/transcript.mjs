// Reading a Claude Code transcript (JSONL rows) to find what to speak when a turn ends.
// A turn starts at a real user message: typed (in the terminal or the Claude app) or a goblin-voice channel message.
// If Claude already answered with the goblin-voice `reply` tool in that turn, it was spoken: say nothing more.

const blocks = row => {
  const c = row?.message?.content
  return typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []
}

function startsTurn(row) {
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
  const replied = turn.some(r => r.type === 'assistant' && blocks(r).some(b => b.type === 'tool_use' && /goblin-voice__reply$/.test(b.name || '')))
  if (replied) return null
  if (lastText && lastText.trim()) return { text: lastText.trim() }
  for (let i = turn.length - 1; i >= 0; i--) {
    if (turn[i].type !== 'assistant') continue
    const text = blocks(turn[i]).filter(b => b.type === 'text').map(b => b.text.trim()).filter(Boolean).join('\n\n')
    if (text) return { text }
    if (blocks(turn[i]).some(b => b.type === 'tool_use')) return null
  }
  return null
}

export function parseJsonl(text) {
  const rows = []
  for (const line of text.split('\n')) { if (line.trim()) try { rows.push(JSON.parse(line)) } catch {} }
  return rows
}
