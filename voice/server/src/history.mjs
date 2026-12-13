// A session's real conversation for the phone's Chat, from Claude Code's own record of it (the transcript): what the
// owner said (typed anywhere, or by voice) and what Claude answered, without tool calls, results or reminders.
import { statSync, openSync, readSync, closeSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { PROJECTS_DIR } from './projects.mjs'
import { splitAttachments } from './uploads.mjs'
import { queuedPrompt, startsTurn, turnToSpeak, sessionLineOf, decidesTurn } from './transcript.mjs'

const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join('\n\n') : ''

/**
 * The owner's OK on the chief's proposal (DECISIONS 66): his own word, shown as his message with "via Bolin" (`via:
 * 'bolin'`), the "[The owner approved, via Bolin]" mark left off.
 */
const approved = (body, id) => ({ text: String(body).trim().replace(/^\[The owner approved, via [^\]]*\]\s*/, ''), via: 'bolin', ...(id ? { id } : {}) })

export function ownerText(r) {
  const queued = queuedPrompt(r)
  if (r.type !== 'user' && queued == null) return null
  const c = queued ?? r.message?.content
  if (Array.isArray(c) && c.every(b => b.type === 'tool_result')) return null
  // Pictures pasted in the Claude app or the terminal are image blocks: counted, not shown.
  const pasted = Array.isArray(c) ? c.filter(b => b.type === 'image').length : 0
  let t = textOf(c).trim()
  if (!t && !pasted) return null
  // a session's line (the chief's question, a tell; 2026-12-12): `line`, shown as a note, never as his words
  const line = sessionLineOf(t)
  const channel = t.match(/^<channel ([^>]*)>\s*([\s\S]*?)\s*<\/channel>$/)
  if (channel) {
    const id = channel[1].match(/\bmessage_id="([^"]*)"/)?.[1]
    if (/\bkind="approved"/.test(channel[1])) return approved(channel[2], id)
    return { ...splitAttachments(channel[2].trim()), via: 'voice', ...(id ? { id } : {}), ...(line ? { line } : {}) }
  }
  if (r.isMeta || t.startsWith('<')) return null
  const typed = t.match(/^\[goblin-voice message_id=([^\]\s]*)(?: call=1)?(?: kind=(\w+) from=[a-z0-9-]*)?\]\s*([\s\S]*)$/)
  if (typed && typed[2] === 'approved') return approved(typed[3], typed[1])
  if (typed) return { ...splitAttachments(typed[3].trim()), via: 'voice', id: typed[1], ...(line ? { line } : {}) }
  if (pasted) return { text: t, images: [], pasted }
  if (t.startsWith('This session is being continued from a previous conversation')) return { note: 'continued' }
  return { text: t }
}

/**
 * Items, oldest first: {role: 'you' | 'claude' | 'note', text, ts, via?, kind?, images?, pasted?, id?, ids?}; the last
 * `limit` only. `id`: the message id of what the owner sent through Goblinworks; `ids`: the transcript rows (uuids)
 * and reply calls (tool-use ids) a Claude item was made from. The phone matches the hub's own copies by these.
 * `imageUrl` turns a saved picture's path into the address the phone fetches it from (null: not shown).
 */
export function historyFrom(rows, limit = 60, imageUrl = () => null) {
  const items = []
  let claude = null, ids = []
  const flush = () => { if (claude && claude.text.trim()) items.push({ ...claude, ids }); claude = null; ids = [] }
  for (const r of rows) {
    const owner = ownerText(r)
    if (owner) {
      flush()
      if (owner.note) items.push({ role: 'note', kind: owner.note, text: 'Continued from an earlier conversation', ts: r.timestamp })
      else if (owner.line) items.push({ role: 'note', text: owner.text, ts: r.timestamp, ...(owner.id ? { id: owner.id } : {}) })
      else {
        const images = (owner.images || []).map(imageUrl).filter(Boolean)
        items.push({ role: 'you', text: owner.text, ts: r.timestamp, ...(owner.via ? { via: owner.via } : {}), ...(owner.id ? { id: owner.id } : {}),
          ...(images.length ? { images } : {}), ...(owner.pasted ? { pasted: owner.pasted } : {}) })
      }
      continue
    }
    if (r.type !== 'assistant') continue
    if (r.uuid) ids.push(r.uuid)
    for (const b of r.message?.content || []) {
      let t = ''
      if (b.type === 'text') t = b.text
      else if (b.type === 'tool_use' && /goblin-voice__(reply|brief)$/.test(b.name || '')) { t = b.input?.text?.trim() || b.input?.speak || ''; if (b.id) ids.push(b.id) }
      if (!t?.trim()) continue
      claude ??= { role: 'claude', text: '', ts: r.timestamp }
      claude.text += (claude.text ? '\n\n' : '') + t.trim()
      claude.ts = r.timestamp || claude.ts
    }
  }
  flush()
  return items.slice(-limit)
}

/** Transcripts already read, by path: {size, mtimeMs, bytes, all}; a changed file (size or time) is read again. */
const pages = new Map()

/**
 * A page of a transcript's conversation: the last `limit` items, or with `before` (an item's ts) the last `limit` older
 * than it; `more` says whether older ones remain. Reads from the end (`firstBytes`, then 4 times as much), and never more
 * than `maxBytes`, so the hub is never held up for long: what lies before that is not offered.
 */
export function historyPage(file, { before = null, limit = 60, imageUrl = () => null,
  firstBytes = 2 * 1024 * 1024, maxBytes = 16 * 1024 * 1024, read = readTail } = {}) {
  if (!file || !existsSync(file)) return { items: [], more: false }
  const { size, mtimeMs } = statSync(file)
  let c = pages.get(file)
  if (c && (c.size !== size || c.mtimeMs !== mtimeMs)) c = null
  for (let bytes = Math.min(firstBytes, maxBytes); ; bytes = Math.min(bytes * 4, maxBytes)) {
    if (!c || c.bytes < Math.min(bytes, size)) {
      c = { size, mtimeMs, bytes: Math.min(bytes, size), all: historyFrom(read(file, bytes), Infinity, imageUrl) }
      pages.delete(file); pages.set(file, c)
      if (pages.size > 8) pages.delete(pages.keys().next().value)
    }
    const older = before ? c.all.filter(i => i.ts && i.ts < before) : c.all
    // More than a page: the first item (maybe cut by the read) is not in it, so the page is whole.
    if (older.length > limit) return { items: older.slice(-limit), more: true }
    if (c.bytes >= size || c.bytes >= maxBytes) return { items: older, more: false }
  }
}

export function transcriptPath(dir, id) {
  return join(PROJECTS_DIR, dir.replace(/[/.]/g, '-'), `${id}.jsonl`)
}

/**
 * What to speak for the turn that just ended (see turnToSpeak), read from the end of the transcript: `bytes` first,
 * then twice as much each time until the turn's start is in it, up to the whole file (a long turn is many MB).
 */
export function turnFromFile(file, lastText = '', bytes = 2 * 1024 * 1024) {
  if (!existsSync(file)) return null
  const size = statSync(file).size
  for (;;) {
    const rows = readTail(file, bytes)
    // (a session's line queued mid-turn is not where it began: read on to the row before it)
    if (bytes >= size || rows.some(decidesTurn)) return turnToSpeak(rows, lastText)
    bytes *= 2
  }
}

/** The last part of a transcript (big ones are read from the end), as rows. */
export function readTail(file, bytes = 2 * 1024 * 1024) {
  if (!existsSync(file)) return []
  const size = statSync(file).size, len = Math.min(size, bytes)
  const fd = openSync(file, 'r')
  try {
    const b = Buffer.alloc(len); readSync(fd, b, 0, len, size - len)
    const lines = b.toString('utf8').split('\n')
    if (len < size) lines.shift() // a cut first line
    const out = []
    for (const l of lines) if (l.startsWith('{')) try { out.push(JSON.parse(l)) } catch {}
    return out
  } finally { closeSync(fd) }
}
