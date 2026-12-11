// A session's real conversation for the phone's Chat, from Claude Code's own record of it (the transcript): what the
// owner said (typed anywhere, or by voice) and what Claude answered, without tool calls, results or reminders.
import { statSync, openSync, readSync, closeSync, existsSync } from 'node:fs'
import { join } from 'node:path'
import { PROJECTS_DIR } from './projects.mjs'
import { splitAttachments } from './uploads.mjs'
import { startsTurn, repliedLast, queuedVoice, queuedTyped } from './transcript.mjs'

const textOf = c => typeof c === 'string' ? c : Array.isArray(c) ? c.filter(b => b.type === 'text').map(b => b.text).join('\n\n') : ''

function ownerText(r) {
  const queued = queuedVoice(r)
  if (queued) { const m = queued.match(/^<channel [^>]*>\s*([\s\S]*?)\s*<\/channel>$/); return m ? { ...splitAttachments(m[1].trim()), via: 'voice' } : null }
  const typedQueued = queuedTyped(r)
  if (typedQueued) r = { type: 'user', message: { content: typedQueued } }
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
  let run = []        // Claude's rows since the turn began (an owner message, or a wake-up: a task notification)
  // A turn answered with the voice reply shows each reply as its own item (each the text the hub sent, so the phone
  // matches them), and not its text, which is the same answer written for the terminal (repliedLast, as the Stop hook).
  // Without a reply: the text, with the last of it its own item, the words the Stop hook sent, so the phone matches it.
  const flush = () => {
    const texts = [], replies = []
    let ts = null, lastText = null
    for (const r of run) for (const b of r.message?.content || []) {
      const reply = b.type === 'tool_use' && /goblin-voice__reply$/.test(b.name || '')
      const t = (b.type === 'text' ? b.text : reply ? b.input?.text?.trim() || b.input?.speak || '' : '')?.trim()
      if (!t) continue
      if (reply) replies.push({ role: 'claude', text: t, ts: r.timestamp })
      else { texts.push(t); lastText = { role: 'claude', text: t, ts: r.timestamp } }
      ts = r.timestamp || ts
    }
    if (repliedLast(run)) items.push(...replies)
    else if (texts.length) {
      if (texts.length > 1) items.push({ role: 'claude', text: texts.slice(0, -1).join('\n\n'), ts: run[0]?.timestamp ?? ts })
      items.push(lastText)
    }
    run = []
  }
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
    if (startsTurn(r)) { flush(); continue }   // a wake-up: a new turn, nobody's words to show
    if (r.type === 'assistant') run.push(r)
  }
  flush()
  return items.slice(-limit)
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
