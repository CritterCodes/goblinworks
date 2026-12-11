// Speaking as Claude writes, in a call (2026-12-11): the owner said a call *"feels like … if I were to tap and send a
// message and then wait for you to respond"*. While a call is on, the hub follows the session's transcript and each
// new text block Claude writes is spoken as it lands (Claude Code writes a block to the transcript when it completes),
// instead of everything at the end of the turn. Tool calls are not spoken. What was spoken is remembered, by its row
// id and its words, so the Stop hook and a later `reply` never say it again.
import { existsSync, statSync, openSync, readSync, closeSync } from 'node:fs'

/** Words only, for matching: lower case, no punctuation, single spaces. */
export const norm = t => String(t ?? '').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, ' ').trim()

/** Shorter than this, a text counts as spoken only when it equals a spoken block ("Done." is not inside "I'm done …"). */
const SHORT = 24

/** What was spoken in one followed turn of a session: row ids (and reply ids), and the words. */
export class SpokenBlocks {
  constructor() { this.ids = new Set(); this.texts = []; this.ahead = [] }

  add({ id = null, text = '' } = {}) {
    if (id) this.ids.add(id)
    const n = norm(text)
    if (n) this.texts.push(n)
  }

  /**
   * Words said another way (the Stop hook, a `reply`) before the row that holds them lands: that one row is not spoken
   * again. `texts`: the words in their forms (speak, text); one row matching any of them uses the entry up.
   */
  addSaid(...texts) {
    const ns = [...new Set(texts.map(norm).filter(Boolean))]
    if (!ns.length) return
    this.texts.push(...ns)
    this.ahead.push(ns)
  }

  /**
   * Whether a transcript row is already spoken: decided by its row id, never by words alone — the same short words in
   * two rows of one turn ("Done." … "Done.") are both said (test drive, 2026-12-11) — except words said ahead of it.
   */
  rowSpoken({ id = null, text = '' } = {}) {
    if (id && this.ids.has(id)) return true
    const n = norm(text)
    if (!n) return false
    const i = this.ahead.findIndex(ns => ns.includes(n))
    if (i >= 0) { this.ahead.splice(i, 1); return true }
    // a long row inside words said ahead: one block of a final message the Stop hook said whole (kept for the others)
    return n.length >= SHORT && this.ahead.some(ns => ns.some(x => ` ${x} `.includes(` ${n} `)))
  }

  /**
   * Already spoken: the same row id, or the same words. A longer text is spoken when it is part of what was said
   * (the Stop hook's final message, two blocks joined); a short one only when it is a whole spoken block.
   */
  has({ id = null, text = '' } = {}) {
    if (id && this.ids.has(id)) return true
    const n = norm(text)
    if (!n) return false
    if (this.texts.includes(n)) return true
    if (n.length < SHORT) return false
    const all = ` ${this.texts.join(' ')} `
    return all.includes(` ${n} `)
  }
}

const contentOf = row => {
  const c = row?.message?.content
  return typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []
}

/** The text blocks in transcript rows, as {id: the row's uuid, text}: Claude's words, never tool calls or side chains. */
export function textBlocks(rows) {
  const out = []
  for (const r of rows) {
    if (r?.type !== 'assistant' || r.isSidechain) continue
    const t = contentOf(r).filter(b => b.type === 'text').map(b => String(b.text ?? '').trim()).filter(Boolean).join('\n\n')
    if (t) out.push({ id: r.uuid ?? null, text: t })
  }
  return out
}

/**
 * The end of a transcript, read as it grows: each read returns the whole rows added since the last (a half-written
 * line waits for the rest). Starts at the file's end (what was there before is not new); a file not there yet is read
 * from its start once it appears. Cheap: a stat, and only the new bytes.
 */
export class TranscriptTail {
  constructor(file) {
    this.file = file
    this.offset = existsSync(file) ? statSync(file).size : 0
    this.rest = Buffer.alloc(0)
  }

  read(maxBytes = 4 * 1024 * 1024) {
    if (!this.file || !existsSync(this.file)) return []
    const size = statSync(this.file).size
    if (size < this.offset) { this.offset = size; this.rest = Buffer.alloc(0) }   // replaced or cut: start again from here
    if (size === this.offset) return []
    const len = Math.min(size - this.offset, maxBytes)
    const b = Buffer.alloc(len)
    const fd = openSync(this.file, 'r')
    try { readSync(fd, b, 0, len, this.offset) } finally { closeSync(fd) }
    this.offset += len
    // Bytes, not text, until a line ends: a half-written line may stop inside a character.
    const all = this.rest.length ? Buffer.concat([this.rest, b]) : b
    const end = all.lastIndexOf(0x0a)
    this.rest = all.subarray(end + 1)                                  // not ended yet
    if (end < 0) return []
    const lines = all.subarray(0, end).toString('utf8').split('\n')
    const rows = []
    for (const l of lines) if (l.startsWith('{')) try { rows.push(JSON.parse(l)) } catch {}
    return rows
  }
}
