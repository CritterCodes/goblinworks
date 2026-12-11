// The conversation as the phone sees it: every message numbered, the last few hundred kept on disk,
// so a phone that was away can ask for what it missed ("since seq N").
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomUUID } from 'node:crypto'

export class MessageStore {
  constructor({ file = null, keep = 500 } = {}) {
    this.file = file
    this.keep = keep
    this.messages = []
    this.lastSeq = 0
    // The log's own id, made with the file: when the file is lost or broken the numbers start again at 1, and a
    // phone that sees a new id knows its "last seen" number belongs to the old log.
    this.logId = null
    if (file) {
      try {
        const saved = JSON.parse(readFileSync(file, 'utf8'))
        this.messages = Array.isArray(saved.messages) ? saved.messages : []
        this.lastSeq = Number(saved.lastSeq) || 0
        this.logId = typeof saved.logId === 'string' ? saved.logId : null
      } catch {}
    }
    if (!this.logId) { this.logId = `log-${randomUUID()}`; this.save() }
  }

  append(msg) {
    const m = { ...msg, seq: ++this.lastSeq, ts: msg.ts || new Date().toISOString() }
    this.messages.push(m)
    if (this.messages.length > this.keep) this.messages.splice(0, this.messages.length - this.keep)
    this.save()
    return m
  }

  since(seq) {
    const n = Number(seq) || 0
    return this.messages.filter(m => m.seq > n)
  }

  save() {
    if (!this.file) return
    mkdirSync(dirname(this.file), { recursive: true })
    const tmp = `${this.file}.tmp`
    writeFileSync(tmp, JSON.stringify({ logId: this.logId, lastSeq: this.lastSeq, messages: this.messages }), { mode: 0o600 })
    renameSync(tmp, this.file)
  }
}
