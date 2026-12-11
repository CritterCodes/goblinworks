// A session's real conversation for the phone's Chat, from Claude Code's own record of it (the transcript): what the
// owner said (typed anywhere, or by voice) and what Claude answered, without tool calls, results or reminders.
import { statSync, openSync, readSync, closeSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { PROJECTS_DIR } from './projects.mjs'
import { splitAttachments } from './uploads.mjs'

const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join('\n\n') : ''

function ownerText(r) {
  if (r.type !== 'user') return null
  const c = r.message?.content
  if (Array.isArray(c) && c.every(b => b.type === 'tool_result')) return null
  // Pictures pasted in the Claude app or the terminal are image blocks: counted, not shown.
  const pasted = Array.isArray(c) ? c.filter(b => b.type === 'image').length : 0
  let t = textOf(c).trim()
  if (!t && !pasted) return null
  const channel = t.match(/^<channel [^>]*>\s*([\s\S]*?)\s*<\/channel>$/)
  if (channel) return { ...splitAttachments(channel[1].trim()), via: 'voice' }
  if (r.isMeta || t.startsWith('<')) return null
  const typed = t.match(/^\[goblin-voice message_id=[^\]]*\]\s*([\s\S]*)$/)
  if (typed) return { ...splitAttachments(typed[1].trim()), via: 'voice' }
  if (pasted) return { text: t, images: [], pasted }
  if (t.startsWith('This session is being continued from a previous conversation')) return { note: 'continued' }
  return { text: t }
}

/**
 * Items, oldest first: {role: 'you' | 'claude' | 'note', text, ts, via?, kind?, images?, pasted?}; the last `limit` only.
 * `imageUrl` turns a saved picture's path into the address the phone fetches it from (null: not shown).
 */
export function historyFrom(rows, limit = 60, imageUrl = () => null) {
  const items = []
  let claude = null
  const flush = () => { if (claude && claude.text.trim()) items.push(claude); claude = null }
  for (const r of rows) {
    const owner = ownerText(r)
    if (owner) {
      flush()
      if (owner.note) items.push({ role: 'note', kind: owner.note, text: 'Continued from an earlier conversation', ts: r.timestamp })
      else {
        const images = (owner.images || []).map(imageUrl).filter(Boolean)
        items.push({ role: 'you', text: owner.text, ts: r.timestamp, ...(owner.via ? { via: owner.via } : {}),
          ...(images.length ? { images } : {}), ...(owner.pasted ? { pasted: owner.pasted } : {}) })
      }
      continue
    }
    if (r.type !== 'assistant') continue
    for (const b of r.message?.content || []) {
      let t = ''
      if (b.type === 'text') t = b.text
      else if (b.type === 'tool_use' && /goblin-voice__reply$/.test(b.name || '')) t = b.input?.text || b.input?.speak || ''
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
