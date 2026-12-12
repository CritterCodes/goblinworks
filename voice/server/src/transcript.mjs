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
 * A session's line, not the owner's (2026-12-12): the chief's question (ask_session) or a session's line to the chief
 * (tell_bolin), as the channel tag (kind="ask" from="bolin") or the typed line (kind=ask from=bolin) marks it.
 * {kind, from} or null.
 */
export function sessionLineOf(text) {
  const t = String(text ?? '').trim()
  const m = t.match(/^<channel ([^>]*)>/)?.[1]
  if (m) { const kind = m.match(/\bkind="(tell|ask)"/)?.[1]; return kind ? { kind, from: m.match(/\bfrom="([a-z0-9-]*)"/)?.[1] ?? null } : null }
  const typed = t.match(/^\[goblin-voice message_id=[^\]\s]*(?: call=1)? kind=(tell|ask) from=([a-z0-9-]*)\]/)
  return typed ? { kind: typed[1], from: typed[2] } : null
}

const rowText = r => {
  const c = queuedPrompt(r) ?? r?.message?.content
  return typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join('\n\n') : ''
}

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
  let start = -1
  for (let i = rows.length - 1; i >= 0; i--) if (startsTurn(rows[i])) { start = i; break }
  if (start < 0) return null
  // A turn for a session's line (the chief asked it something) is not the owner's: nothing is read in his glasses.
  if (sessionLineOf(rowText(rows[start]))) return null
  const turn = rows.slice(start + 1)
  const replied = turn.some(r => r.type === 'assistant' && blocks(r).some(b => b.type === 'tool_use' && /goblin-voice__reply$/.test(b.name || '')))
  if (replied) return null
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

export function parseJsonl(text) {
  const rows = []
  for (const line of text.split('\n')) { if (line.trim()) try { rows.push(JSON.parse(line)) } catch {} }
  return rows
}
