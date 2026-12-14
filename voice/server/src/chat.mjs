// The chat history, kept by the hub (DECISIONS 56, 2026-12-11: "Chat history in the storage layer … one list keyed by
// stable ids, full scroll-back, search later … Tool activity shows as one folded line per turn").
//
// One list per session, each item under a stable id: the owner's message id (or the transcript row's uuid for words
// typed elsewhere), the transcript row's uuid for each text block Claude writes, the `reply` call's tool-use id, and
// one folded tool line per turn ("ran 6 commands, edited 2 files"). The hub follows each session's transcript from
// where it last read (a stat and the new bytes), and writes what it says itself (his words, a `reply`, the Stop hook's
// answer, a notice) at once; the transcript's copy of the same thing lands on the same item, by id. The first time a
// session is seen, the end of its transcript is read in (a one-time backfill). Kept by an adapter: files by default
// (chat-files.mjs), MongoDB when GOBLIN_MONGO_URI is set (chat-mongo.mjs). The phone gets the list as it is.
import { existsSync, statSync } from 'node:fs'
import { open } from 'node:fs/promises'
import { ownerText } from './history.mjs'
import { startsTurn } from './transcript.mjs'
import { norm } from './follow.mjs'

/**
 * How much of a transcript the first sight of a session reads (from its end): all of it, so the list scrolls back to
 * the conversation's start (the old transcript paging stopped at 16 MB). Read 8 MB at a time, the hub free between.
 */
export const BACKFILL_BYTES = Infinity
/** How much one look at a growing transcript reads at most (the rest waits for the next look). */
const READ_BYTES = 8 * 1024 * 1024
const MAX_TOOLS = 200
/** A hub copy not yet seen in the transcript is matched by its words among this many latest items. */
const RECENT = 30
const SHORT = 24
/** A session's list not used for this long leaves memory (round 3, 2026-12-11); its transcript growing brings it back. */
export const IDLE_MS = 10 * 60_000

const contentOf = row => {
  const c = row?.message?.content
  return typeof c === 'string' ? [{ type: 'text', text: c }] : Array.isArray(c) ? c : []
}
const isReply = b => b?.type === 'tool_use' && /goblin-voice__(reply|brief)$/.test(b.name || '')
const cut = (s, n = 120) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t }
const shortPath = p => String(p ?? '').split('/').filter(Boolean).slice(-3).join('/')

/** One tool call, for the folded line's list: its name and a few words of what it did. */
export function toolOf(b) {
  const i = b.input || {}
  const name = String(b.name || 'tool')
  let detail = ''
  if (name === 'Bash') detail = i.description || String(i.command || '').split('\n')[0]
  else if (['Read', 'Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(name)) detail = shortPath(i.file_path || i.notebook_path)
  else if (name === 'Grep' || name === 'Glob') detail = i.pattern
  else if (name === 'WebFetch') detail = i.url
  else if (name === 'WebSearch') detail = i.query
  else if (name === 'Agent' || name === 'Task') detail = i.description
  return { name, ...(detail ? { detail: cut(detail) } : {}) }
}

const KINDS = [
  [n => n === 'Bash' || n === 'BashOutput', 'ran', 'command', 'commands'],
  [n => ['Edit', 'MultiEdit', 'Write', 'NotebookEdit'].includes(n), 'edited', 'file', 'files', true],
  [n => n === 'Read', 'read', 'file', 'files', true],
  [n => n === 'Grep' || n === 'Glob', 'searched', 'time', 'times'],
  [n => n === 'WebFetch' || n === 'WebSearch', 'looked up', 'page', 'pages'],
  [n => n === 'Agent' || n === 'Task', 'started', 'agent', 'agents'],
]

/** "ran 6 commands, edited 2 files": what a turn's tool calls did, counted by kind (files once each). */
export function toolSummary(tools) {
  const parts = []
  const used = new Set()
  for (const [is, verb, one, many, byFile] of KINDS) {
    const these = tools.filter(t => is(t.name))
    these.forEach(t => used.add(t))
    const n = byFile ? new Set(these.map(t => t.detail || t.name)).size : these.length
    if (n) parts.push(`${verb} ${n} ${n === 1 ? one : many}`)
  }
  const other = tools.filter(t => !used.has(t)).length
  if (other) parts.push(`used ${other} other tool${other === 1 ? '' : 's'}`)
  return parts.join(', ')
}

/**
 * Transcript rows → chat items, in order: {id, role: 'you'|'claude'|'tools'|'note', text, ts, …}. `turn` carries the
 * current turn's tool line between reads ({id, ts, tools} or null); a new turn starts a new line. An item can come
 * more than once (the tool line grows); the last one is the whole of it.
 *
 * A voice turn answered with `reply` (2026-12-12, the owner: "im still getting double messages from you"): the text
 * Claude writes right after the reply (no tool call between), or in the reply's own message, restates it and isn't spoken, so it comes out with
 * `hidden: true` (kept and searchable, left out of the list). `turn.voice`, `turn.replied` and `turn.last` (the turn's
 * latest text item) carry this between reads too. Typed turns, and text before the reply, show as before.
 */
export function chatItemsFrom(rows, turn = { tools: null }, imageUrl = () => null) {
  const out = []
  for (const r of rows) {
    if (!r || r.isSidechain) continue
    const owner = ownerText(r)
    if (startsTurn(r)) Object.assign(turn, { tools: null, voice: owner?.via === 'voice' || owner?.via === 'bolin', replied: false, last: null })
    if (owner) {
      const ts = r.timestamp || null
      if (owner.note) { if (r.uuid) out.push({ id: r.uuid, role: 'note', kind: owner.note, text: 'Continued from an earlier conversation', ts }) ; continue }
      const id = owner.id || r.uuid
      if (!id) continue
      // a session's line (the chief's question): a note under the hub's id for it, never his words
      if (owner.line) { out.push({ id, role: 'note', text: owner.text, ts }); continue }
      const images = (owner.images || []).map(imageUrl).filter(Boolean)
      out.push({ id, role: 'you', text: owner.text, ts, ...(owner.via ? { via: owner.via } : {}),
        ...(images.length ? { images } : {}), ...(owner.pasted ? { pasted: owner.pasted } : {}) })
      continue
    }
    if (r.type !== 'assistant') continue
    const ts = r.timestamp || null
    const mid = r.message?.id || null
    const texts = []
    for (const b of contentOf(r)) {
      if (b.type === 'text' && String(b.text ?? '').trim()) texts.push(String(b.text).trim())
      else if (isReply(b)) {
        const t = String(b.input?.text?.trim() || b.input?.speak || '').trim()
        if (t && b.id) out.push({ id: b.id, role: 'claude', text: t, ts })
        if (turn.voice) {
          turn.replied = true
          // words written just before, in the reply's own message (Claude Code writes each block as its own row)
          const l = turn.last
          if (l && mid && l.msg === mid) out.push({ id: l.id, role: 'claude', text: l.text, ts: l.ts, hidden: true })
        }
      } else if (b.type === 'tool_use') {
        // work after the reply ("On it." first, then the job): the words that end it are the answer, shown
        if (turn.replied) turn.replied = false
        if (!turn.tools) turn.tools = { id: `tools-${b.id || r.uuid || ts}`, ts, tools: [] }
        if (turn.tools.tools.length < MAX_TOOLS) turn.tools.tools.push(toolOf(b))
        out.push({ id: turn.tools.id, role: 'tools', text: toolSummary(turn.tools.tools), ts: turn.tools.ts, tools: [...turn.tools.tools] })
      }
    }
    if (texts.length && r.uuid) {
      const text = texts.join('\n\n')
      out.push({ id: r.uuid, role: 'claude', text, ts, ...(turn.voice && turn.replied ? { hidden: true } : {}) })
      turn.last = { id: r.uuid, msg: mid, text, ts }
    }
  }
  return out
}

/** The item as the phone gets it: `key` its id; the old app's fields too (`id` for his words, `ids` for Claude's). */
export function wire(item, session = undefined) {
  const { id, aliases = [], hub, ...rest } = item
  const w = { key: id, ...rest, ...(session !== undefined ? { session } : {}) }
  if (item.role === 'you') w.id = id
  else w.ids = [id, ...aliases]
  return w
}

const sameWords = (a, b) => {
  const x = norm(a), y = norm(b)
  if (!x || !y) return false
  if (x === y) return true
  return x.length >= SHORT && y.length >= SHORT && (` ${x} `.includes(` ${y} `) || ` ${y} `.includes(` ${x} `))
}

/**
 * The chat log: every session's list, in memory once read, written through the adapter. Each session's changes run
 * one after another (a chain), so a hub write and a transcript read never interleave.
 *   adapter.load(session) → {items, meta}; adapter.put(session, item); adapter.putMeta(session, meta);
 *   adapter.sessions() → names; adapter.archive(session)
 * `transcriptOf(session)`: the transcript file to follow (null: none yet). `onChange(session, items)`: what changed.
 */
export class ChatLog {
  constructor({ adapter, transcriptOf = () => null, imageUrl = () => null, onChange = () => {}, log = () => {}, sessions = () => [],
    backfillBytes = BACKFILL_BYTES, now = () => new Date().toISOString(), clock = Date.now, idleMs = IDLE_MS }) {
    Object.assign(this, { adapter, transcriptOf, imageUrl, onChange, log, backfillBytes, now, sessions, clock, idleMs })
    this.open = new Map()   // session → {items, byId, meta, chain, used, busy}
    this.closed = new Map() // session → its meta when its list left memory: where its transcript was read to
  }

  /** Runs `fn(s)` after the session's earlier work; the first run loads it. */
  run(session, fn) {
    let s = this.open.get(session)
    if (!s) {
      this.closed.delete(session)
      s = { items: [], byId: new Map(), meta: {}, chain: null, used: this.clock(), busy: 0 }
      s.chain = this.adapter.load(session).then(({ items = [], meta = {} } = {}) => {
        s.items = [...items].sort((a, b) => a.seq - b.seq)
        for (const it of s.items) { s.byId.set(it.id, it); for (const a of it.aliases || []) s.byId.set(a, it) }
        s.meta = { ...(meta || {}) }
        s.loaded = true
      }).catch(e => this.log(`chat ${session}: reading the list: ${e.message}`))
      this.open.set(session, s)
    }
    // Never work on a list that didn't load (its numbers would start again over the stored ones): forget it, so the
    // next call loads it again, and fail this one.
    s.busy++
    const p = s.chain.then(() => {
      if (!s.loaded) { if (this.open.get(session) === s) this.open.delete(session); throw new Error(`the chat list of ${session} could not be read`) }
      return fn(s)
    }).finally(() => { s.busy-- })
    s.chain = p.catch(e => this.log(`chat ${session}: ${e.message}`))
    return p
  }

  /**
   * Lists nobody has used for `idleMs` (no page, no new words, no search) leave memory, between work only and with
   * nothing left to write; where each transcript was read to is kept, so following it costs a stat until it grows.
   */
  dropIdle() {
    for (const [session, s] of this.open) {
      if (s.busy || !s.loaded || s.dirty?.size || s.meta.saved !== s.meta.offset || this.clock() - s.used < this.idleMs) continue
      this.open.delete(session)
      this.closed.set(session, { ...s.meta })
    }
  }

  /**
   * One item in, merged by id with what is there. `from`: 'hub' (said through the hub: shown at once, the transcript
   * confirms it later) or 'transcript'. Returns whether it changed anything.
   */
  merge(s, item, from) {
    let it = s.byId.get(item.id)
    // (Hidden words restating a reply never take a hub copy's place: the reply's own row does.)
    if (!it && item.role === 'claude' && !item.hidden) {
      // A hub copy whose id the transcript doesn't know (the Stop hook can name an earlier row; a bridge without
      // Claude Code's tool-use id makes its own), or the other way round: the same words, close by.
      const recent = s.items.slice(-RECENT)
      it = recent.findLast(x => x.role === 'claude' && (from === 'transcript' ? x.hub : !x.hub) && sameWords(x.text, item.text)) || null
      // already there from the transcript; a reply's files (2026-12-14) are only in the hub's copy
      if (it && from === 'hub') return item.images?.length && !it.images?.length ? Object.assign(it, { images: item.images }) : false
      if (it) { (it.aliases ||= []).push(item.id); s.byId.set(item.id, it) }
    }
    if (!it) {
      const fresh = { ...item, ts: item.ts || (from === 'hub' ? this.now() : null), seq: (s.items.at(-1)?.seq ?? 0) + 1, ...(from === 'hub' ? { hub: true } : {}) }
      s.items.push(fresh); s.byId.set(fresh.id, fresh)
      return fresh
    }
    const before = JSON.stringify(it)
    if (from === 'transcript') {
      // The record is the truth for the words; the place in the list and the time stay those first seen.
      const { id, ts, seq, ...rest } = item
      if (!it.images?.length || rest.images?.length) Object.assign(it, rest)
      else { const { images, ...noImages } = rest; Object.assign(it, noImages) }
      delete it.hub
      it.ts ||= ts
    } else if (it.hub) {
      // A second hub write of the same thing (a resend): fill in only what is missing.
      for (const [k, v] of Object.entries(item)) if (it[k] == null && v != null) it[k] = v
    } else if (item.images?.length && !it.images?.length) {
      // the hub's copy of a reply after the transcript's: its files are only in the hub's (2026-12-14)
      it.images = item.images
    }
    return JSON.stringify(it) !== before ? it : false
  }

  /** Writes changed items (once each) and tells the phones. */
  async commit(session, s, changed) {
    const items = [...new Set(changed.filter(Boolean))]
    const shown = items.filter(i => !i.hidden)
    if (shown.length) this.onChange(session, shown)
    // Kept until written: one that failed (a database blip) is written with the next change, before any offset moves.
    s.dirty ??= new Set()
    for (const it of items) s.dirty.add(it)
    for (const it of [...s.dirty]) { await this.adapter.put(session, it); s.dirty.delete(it) }
    return items
  }

  /** Something said through the hub (his words, a reply, the Stop hook's answer, a notice): shown at once. */
  add(session, item) {
    if (!session || !item?.id) return Promise.resolve(null)
    return this.run(session, async s => {
      s.used = this.clock()
      await this.readNew(session, s)              // the transcript first: it may hold this already
      const it = this.merge(s, item, 'hub')
      await this.commit(session, s, [it])
      return s.byId.get(item.id) ?? null
    })
  }

  /** Reads what the session's transcript gained (the first time: its end). A list out of memory stays out until it grows. */
  follow(session) {
    const m = this.closed.get(session)
    if (m && !this.open.has(session)) {
      let file = null
      try { file = this.transcriptOf(session) } catch {}
      let size = null
      try { size = file && existsSync(file) ? statSync(file).size : null } catch {}
      if (!file || size == null || (file === m.file && size === m.offset)) return Promise.resolve([])
    }
    return this.run(session, s => this.readNew(session, s))
  }

  async followAll(names) {
    for (const n of names) await this.follow(n).catch(() => {})
    this.dropIdle()
  }

  async readNew(session, s) {
    let file = null
    try { file = this.transcriptOf(session) } catch {}
    if (!file || !existsSync(file)) return []
    const size = statSync(file).size
    const m = s.meta
    if (m.file !== file) {
      // First sight: the end of it. Another file (a fork, a new conversation): all of it, but only rows newer than
      // what the list holds (a fork's copied rows are there already).
      if (!m.file) { m.offset = Math.max(0, size - this.backfillBytes); m.cut = m.offset > 0; m.guard = null }
      else { m.offset = 0; m.cut = false; m.guard = m.newest || null }
      m.file = file; m.turn = null; m.flow = null
    } else if (size < m.offset) { m.offset = 0; m.cut = false; m.guard = m.newest || null; m.turn = null; m.flow = null }   // replaced or cut
    const changed = []
    while (m.offset < size) {
      const start = m.offset, len = Math.min(size - start, READ_BYTES)
      const buf = Buffer.alloc(len)
      const fh = await open(file, 'r')
      try { await fh.read(buf, 0, len, start) } finally { await fh.close() }
      const end = buf.lastIndexOf(0x0a)
      if (end < 0) { if (len === READ_BYTES) { m.offset += len; continue } break }   // a half-written line waits
      m.offset = start + end + 1
      const lines = buf.subarray(0, end).toString('utf8').split('\n')
      if (m.cut) { lines.shift(); m.cut = false }                         // the backfill's first line may be cut
      const rows = []
      for (const l of lines) if (l.startsWith('{')) try { rows.push(JSON.parse(l)) } catch {}
      const fresh = m.guard ? rows.filter(r => !r.timestamp || r.timestamp > m.guard) : rows
      const turn = { ...(m.flow || {}), tools: m.turn || null }
      for (const item of chatItemsFrom(fresh, turn, this.imageUrl)) {
        changed.push(this.merge(s, item, 'transcript'))
        if (item.ts && (!m.newest || item.ts > m.newest)) m.newest = item.ts
      }
      const { tools, ...flow } = turn
      m.turn = tools; m.flow = flow
    }
    if (!changed.some(Boolean) && m.saved === m.offset && !s.dirty?.size) return []
    if (changed.some(Boolean)) s.used = this.clock()
    // The items first, then where the transcript was read to: a stop (or a failed write) in between reads those rows
    // again next time, and they land on the same items by id.
    const items = await this.commit(session, s, changed)
    m.saved = m.offset
    try { await this.adapter.putMeta(session, { ...m }) } catch (e) { m.saved = null; throw e }
    return items
  }

  /**
   * A page of the list: the latest `limit`, or before an item (`beforeSeq`; an old app's `before`, a time), or every
   * item from `fromSeq` on (a search result's place, up to 2000). `more`: older items remain.
   */
  page(session, { before = null, beforeSeq = null, fromSeq = null, limit = 60 } = {}) {
    return this.run(session, async s => {
      s.used = this.clock()
      await this.readNew(session, s)
      let items = s.items.filter(i => !i.hidden)   // words restating a reply (2026-12-12): found by search only
      if (beforeSeq != null) items = items.filter(i => i.seq < beforeSeq)
      else if (before) items = items.filter(i => i.ts && i.ts < before)
      const take = fromSeq != null ? Math.max(items.filter(i => i.seq >= fromSeq).length, 1) : limit
      const page = items.slice(-Math.min(take, 2000))
      return { items: page.map(i => wire(i)), more: page.length < items.length, store: true }
    })
  }

  /**
   * Every item whose words hold all of `q`'s words, newest first: [{session, …item}]. A list in memory is searched
   * there; one that left it (or a session the hub no longer runs) is read one item at a time from the store
   * (`adapter.scan`) and not kept (round 3).
   */
  async search(q, { session = null, limit = 50 } = {}) {
    const words = norm(q).split(' ').filter(Boolean)
    if (!words.length) return []
    const names = session ? [session] : [...new Set([...this.sessions(), ...(await this.adapter.sessions()), ...this.open.keys()])]
    const hits = []
    const matches = it => {
      if (it.role === 'tools' && !it.tools) return false
      const hay = ` ${norm(it.role === 'tools' ? it.tools.map(t => `${t.name} ${t.detail || ''}`).join(' ') : it.text)} `
      return words.every(w => hay.includes(w))
    }
    const live = new Set(this.sessions())
    for (const name of names) {
      // In memory, or a session's first sight (its transcript not read yet): through the list as before.
      if (this.open.has(name) || (live.has(name) && !this.closed.has(name))) {
        await this.run(name, async s => {
          await this.readNew(name, s)
          for (const it of s.items) if (matches(it)) hits.push(wire(it, name))
        }).catch(() => {})
        continue
      }
      // Out of memory: each item's last version decides (an id seen again replaces its earlier hit, or removes it).
      const found = new Map()
      const look = it => { if (it?.id) found.set(it.id, matches(it) ? it : null) }
      try {
        if (this.adapter.scan) await this.adapter.scan(name, look)
        else for (const it of (await this.adapter.load(name)).items || []) look(it)
      } catch (e) { this.log(`chat ${name}: searching: ${e.message}`) }
      for (const it of found.values()) if (it) hits.push(wire(it, name))
    }
    hits.sort((a, b) => String(b.ts).localeCompare(String(a.ts)))
    return hits.slice(0, limit)
  }

  /**
   * The hub stopping (2026-12-11): every session's work still on its way (a note's write, a transcript read) is
   * finished, and items a failed write left are tried once more; then the adapter is closed. At most `capMs`: a
   * database that hangs must not hold the stop. Whether everything was written.
   */
  async close({ capMs = 3000 } = {}) {
    let timer
    const cap = new Promise(r => { timer = setTimeout(() => r(false), capMs) })
    const drain = (async () => {
      // after whatever each session is doing (run keeps the order), even work that never writes (a page, a search)
      for (const [session, s] of this.open) if (s.dirty?.size) this.run(session, x => this.commit(session, x, [])).catch(() => {})
      // work queued while waiting (a follow tick) is waited for too
      for (let i = 0; i < 20; i++) {
        const busy = [...this.open.values()].filter(s => s.busy).map(s => s.chain)
        if (!busy.length) break
        await Promise.allSettled(busy)
      }
      return ![...this.open.values()].some(s => s.busy || s.dirty?.size)
    })()
    const done = await Promise.race([drain, cap])
    clearTimeout(timer)
    try { await Promise.race([this.adapter.close?.(), new Promise(r => setTimeout(r, 500).unref?.())]) } catch {}
    return done
  }

  /** A removed session: its list is put aside (kept, under another name), so a new session of that name starts clean. */
  archive(session) {
    return this.run(session, async s => {
      await this.adapter.archive(session)
      s.items = []; s.byId = new Map(); s.meta = {}
      this.open.delete(session)
    })
  }
}
