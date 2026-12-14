// The board: items moving through a workflow's states, messages with unread flags per party, a decisions list and a
// run log of every change. Kept in one JSON file, written whole (a temporary file, fsync, rename), private (0600).
// Every string is cleaned of control and bidi characters; nothing here is ever HTML.
import { closeSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, writeSync, chmodSync, rmSync } from 'node:fs'
import { dirname } from 'node:path'

export const BLOCKED = 'blocked'

/** The itch.io asset-pack line (the first use): Bolin specs and uploads, Muse creates, verifies and publishes. */
export const ITCH_WORKFLOW = Object.freeze({
  states: ['spec_ready', 'project_created', 'zip_uploaded', 'verified', 'published', BLOCKED],
  start: ['spec_ready'],
  next: { spec_ready: ['project_created'], project_created: ['zip_uploaded'], zip_uploaded: ['verified'], verified: ['published'] },
})

export const LIMITS = Object.freeze({
  maxItems: 500, maxMessages: 5000, maxLog: 5000, maxDecisions: 1000, maxHistory: 50,
  string: 4000, note: 2000, text: 4000, question: 2000, answer: 2000,
  putFields: 8 * 1024, stateFields: 16 * 1024, itemFields: 32 * 1024, depth: 4, keys: 100, list: 500,
})

export class BoardError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

const ID = /^[a-z0-9][a-z0-9._-]{0,63}$/
const KEY = /^[A-Za-z0-9_.-]{1,64}$/
const BAD_KEYS = new Set(['__proto__', 'constructor', 'prototype'])
// C0 controls but tab and newline, DEL and C1, the bidi marks, embeddings, overrides and isolates, zero-width marks, BOM
const BAD = /[\u0000-\u0008\u000B-\u001F\u007F-\u009F؜​-‏‪-‮⁠-⁩﻿]/g

/** A string with control and bidi characters taken out (tab and newline kept), in NFC. */
export const clean = (s) => String(s).normalize('NFC').replace(BAD, '')

function text(v, what, max, { required = true } = {}) {
  if (v === undefined || v === null) { if (required) throw new BoardError(400, `${what}: required`); return undefined }
  if (typeof v !== 'string') throw new BoardError(400, `${what}: a string`)
  const s = clean(v).trim()
  if (required && !s) throw new BoardError(400, `${what}: empty`)
  if (s.length > max) throw new BoardError(413, `${what}: at most ${max} characters`)
  return s || undefined
}

function cleanValue(v, depth, L) {
  if (v === null || typeof v === 'boolean') return v
  if (typeof v === 'number') { if (!Number.isFinite(v)) throw new BoardError(400, 'fields: numbers must be finite'); return v }
  if (typeof v === 'string') { const s = clean(v); if (s.length > L.string) throw new BoardError(413, `fields: a string is over ${L.string} characters`); return s }
  if (depth >= L.depth) throw new BoardError(400, `fields: nested too deep (at most ${L.depth} levels)`)
  if (Array.isArray(v)) {
    if (v.length > L.list) throw new BoardError(413, `fields: a list over ${L.list} entries`)
    return v.map((x) => cleanValue(x, depth + 1, L))
  }
  if (typeof v === 'object') return cleanObject(v, depth + 1, L)
  throw new BoardError(400, 'fields: JSON values only')
}

function cleanObject(o, depth, L) {
  const keys = Object.keys(o)
  if (keys.length > L.keys) throw new BoardError(413, `fields: over ${L.keys} keys in one object`)
  const out = {}
  for (const k of keys) {
    const ck = clean(k)
    if (BAD_KEYS.has(ck) || !KEY.test(ck)) throw new BoardError(400, `fields: the key "${ck.slice(0, 64)}" is not allowed (A-Z, a-z, 0-9, _ . -; up to 64)`)
    out[ck] = cleanValue(o[k], depth, L)
  }
  return out
}

const size = (v) => Buffer.byteLength(JSON.stringify(v))
const checkId = (id, what = 'id') => {
  if (typeof id !== 'string' || !ID.test(id)) throw new BoardError(400, `${what}: 1 to 64 of a-z, 0-9, . _ - (starting with a letter or digit)`)
  return id
}

const empty = () => ({ version: 1, seq: 0, nextMessage: 1, nextDecision: 1, items: {}, messages: [], decisions: [], log: [] })

function load(file) {
  let raw
  try { raw = readFileSync(file, 'utf8') } catch (e) { if (e.code === 'ENOENT') return empty(); throw new Error(`The board ${file} could not be read: ${e.code}`) }
  let d
  try { d = JSON.parse(raw) } catch { throw new Error(`The board ${file} could not be read: it is not JSON. Fix it or move it away; it is never overwritten.`) }
  if (!d || d.version !== 1 || typeof d.items !== 'object' || !Array.isArray(d.messages) || !Array.isArray(d.decisions) || !Array.isArray(d.log)) {
    throw new Error(`The board ${file} could not be read: not a board this version knows.`)
  }
  const items = {}
  for (const [id, it] of Object.entries(d.items)) if (ID.test(id)) items[id] = it
  return { ...empty(), ...d, items }
}

/** Writes `data` to `file` whole: a private temporary file beside it, synced, then renamed over it. */
function save(file, data) {
  const tmp = `${file}.${process.pid}.tmp`
  const fd = openSync(tmp, 'w', 0o600)
  try {
    try { writeSync(fd, JSON.stringify(data)); fsyncSync(fd) } finally { closeSync(fd) }
    chmodSync(tmp, 0o600)   // before the rename, so nothing after it can fail and leave the board ahead of the file
    renameSync(tmp, file)
  } catch (e) { rmSync(tmp, { force: true }); throw e }
  try { const d = openSync(dirname(file), 'r'); try { fsyncSync(d) } finally { closeSync(d) } } catch { /* some filesystems cannot */ }
}

/**
 * The board in `file` (made, 0700 folder and 0600 file, if missing). `workflow`: { states, start, next } (blocked is
 * always allowed from any state and returns to the state before). `parties()`: the party names, for messages.
 * Each call that changes something is written to the file before it returns.
 */
export function openBoard({ file, workflow = ITCH_WORKFLOW, parties = () => [], limits = {}, now = () => new Date().toISOString() }) {
  const L = { ...LIMITS, ...limits }
  mkdirSync(dirname(file), { recursive: true, mode: 0o700 })
  const d = load(file)
  const states = new Set(workflow.states)

  // request 30: the board in memory changes only once the file has it. Every change goes through change(): it keeps a
  // shallow copy of the board (counters, the item map and the lists), makes the change and saves; if the save throws
  // (disk full), the copy is put back, so the failed change is neither served nor written by the next save. Changes
  // therefore replace an item, message or decision, never edit one in place.
  function change(fn) {
    const before = { ...d, items: { ...d.items }, messages: [...d.messages], decisions: [...d.decisions], log: [...d.log] }
    try {
      const out = fn()
      save(file, d)
      return out
    } catch (e) {
      for (const k of Object.keys(d)) if (!Object.hasOwn(before, k)) delete d[k]
      Object.assign(d, before)
      throw e
    }
  }

  function logEntry(entry) {
    d.seq += 1
    d.log.push({ seq: d.seq, at: now(), ...entry })
    if (d.log.length > L.maxLog) d.log.splice(0, d.log.length - L.maxLog)
  }

  const summary = (it) => ({
    id: it.id, state: it.state, ...(it.blockedFrom ? { blockedFrom: it.blockedFrom } : {}),
    title: Object.values(it.fields).map((f) => f?.title).find((t) => typeof t === 'string') ?? null,
    updated: it.updated, by: it.by,
  })
  const copy = (v) => structuredClone(v)

  function items(state) {
    if (state !== undefined && state !== null && state !== '' && !states.has(state)) throw new BoardError(400, `state: one of ${[...states].join(', ')}`)
    return Object.values(d.items).filter((it) => !state || it.state === state).sort((a, b) => (a.updated < b.updated ? 1 : -1)).map(summary)
  }

  function get(id) {
    checkId(id)
    const it = Object.hasOwn(d.items, id) ? d.items[id] : undefined
    if (!it) throw new BoardError(404, `No item ${id}.`)
    return copy(it)
  }

  function put(party, id, state, fields = {}, note) {
    checkId(id)
    if (typeof state !== 'string' || !states.has(state)) throw new BoardError(400, `state: one of ${[...states].join(', ')}`)
    if (fields === null || fields === undefined) fields = {}
    if (typeof fields !== 'object' || Array.isArray(fields)) throw new BoardError(400, 'fields: a JSON object')
    const f = cleanObject(fields, 1, L)
    if (size(f) > L.putFields) throw new BoardError(413, `fields: at most ${L.putFields} bytes in one put`)
    const n = text(note, 'note', L.note, { required: false })
    const it = Object.hasOwn(d.items, id) ? d.items[id] : undefined   // review of #36: an id like constructor is an item id, not a property
    const from = it?.state ?? null
    // review of #36: only a party that may set this state changes its fields (the publisher's verified url is the publisher's)
    if (state === from && !party.may(state)) throw new BoardError(403, `${party.name} may not change the fields of a ${state} item.`)

    if (state !== from) {
      // unblocking (back to the state before) is a blocked move: whoever may block may unblock
      const unblock = from === BLOCKED && state === it.blockedFrom && party.may(BLOCKED)
      if (!unblock && !party.may(state)) throw new BoardError(403, `${party.name} may not move an item to ${state} (may: ${party.states === '*' ? 'any' : party.states.join(', ')}).`)
      if (!party.anyTransition) {
        if (from === null) { if (!workflow.start.includes(state)) throw new BoardError(409, `A new item must start at ${workflow.start.join(' or ')}.`) }
        else if (from === BLOCKED) { if (state !== it.blockedFrom) throw new BoardError(409, `${id} is blocked: it goes back to ${it.blockedFrom} (or stays blocked).`) }
        else if (state !== BLOCKED && !(workflow.next[from] ?? []).includes(state)) throw new BoardError(409, `${from} → ${state} is not allowed (from ${from}: ${[...(workflow.next[from] ?? []), BLOCKED].join(', ')}).`)
      }
    }
    if (!it && Object.keys(d.items).length >= L.maxItems) throw new BoardError(507, `The board is full (${L.maxItems} items).`)

    const next = it ? copy(it) : { id, state, fields: {}, created: now(), createdBy: party.name, history: [] }
    const merged = { ...(next.fields[state] ?? {}) }
    for (const [k, v] of Object.entries(f)) { if (v === null) delete merged[k]; else merged[k] = v }
    if (size(merged) > L.stateFields) throw new BoardError(413, `fields: at most ${L.stateFields} bytes for one state`)
    next.fields[state] = merged
    if (size(next.fields) > L.itemFields) throw new BoardError(413, `fields: at most ${L.itemFields} bytes for one item`)
    if (state === BLOCKED && from !== BLOCKED && from !== null) next.blockedFrom = from
    else if (state !== BLOCKED) delete next.blockedFrom
    next.state = state; next.updated = now(); next.by = party.name
    next.history.push({ at: next.updated, by: party.name, from, to: state, ...(n ? { note: n } : {}) })
    if (next.history.length > L.maxHistory) next.history.splice(0, next.history.length - L.maxHistory)
    return change(() => {
      d.items[id] = next
      logEntry({ what: 'put', by: party.name, item: id, from, to: state, ...(Object.keys(f).length ? { fields: Object.keys(f) } : {}), ...(n ? { note: n } : {}) })
      return copy(next)
    })
  }

  const msgOut = (m, me) => ({ id: m.id, at: m.at, from: m.from, to: m.to, text: m.text, ...(m.item ? { item: m.item } : {}), ...(me ? {} : { unreadBy: Object.keys(m.unread) }) })

  function addMessage(fromName, to, body, item) {
    const names = parties()
    const unread = {}
    for (const n of names) if ((to === 'all' || n === to) && n !== fromName) unread[n] = true
    const m = { id: `m${d.nextMessage++}`, at: now(), from: fromName, to, text: body, ...(item ? { item } : {}), unread }
    d.messages.push(m)
    if (d.messages.length > L.maxMessages) d.messages.splice(0, d.messages.length - L.maxMessages)
    return m
  }

  function send(party, to, body, item) {
    if (typeof to !== 'string' || (to !== 'all' && !parties().includes(to))) throw new BoardError(400, `to: no party "${String(to).slice(0, 40)}" (parties: ${[...parties(), 'all'].join(', ')})`)
    const t = text(body, 'text', L.text)
    if (item !== undefined && item !== null && item !== '') checkId(item, 'item')
    return change(() => {
      const m = addMessage(party.name, to, t, item || undefined)
      logEntry({ what: 'message', by: party.name, to, id: m.id, ...(m.item ? { item: m.item } : {}) })
      return msgOut(m, false)
    })
  }

  const unread = (party) => d.messages.filter((m) => m.unread[party.name]).map((m) => msgOut(m, true))

  function markRead(party, ids) {
    if (!Array.isArray(ids) || ids.length > 1000 || ids.some((i) => typeof i !== 'string')) throw new BoardError(400, 'ids: a list of message ids')
    const want = new Set(ids)
    const hit = d.messages.flatMap((m, i) => (want.has(m.id) && m.unread[party.name] ? [i] : []))
    if (!hit.length) return { marked: 0 }
    return change(() => {
      for (const i of hit) {
        const { [party.name]: _, ...rest } = d.messages[i].unread
        d.messages[i] = { ...d.messages[i], unread: rest }
      }
      return { marked: hit.length }
    })
  }

  const decisions = () => d.decisions.map(copy)

  function addDecision(party, item, question) {
    checkId(item, 'item')
    const q = text(question, 'question', L.question)
    const full = d.decisions.length >= L.maxDecisions
    const drop = full ? d.decisions.findIndex((x) => x.status === 'settled') : -1
    if (full && drop < 0) throw new BoardError(507, `The decisions list is full (${L.maxDecisions} open).`)
    return change(() => {
      if (full) d.decisions.splice(drop, 1)
      const x = { id: `d${d.nextDecision++}`, at: now(), by: party.name, item, question: q, status: 'open' }
      d.decisions.push(x)
      logEntry({ what: 'decision', by: party.name, item, id: x.id })
      return copy(x)
    })
  }

  function settle(party, id, answer) {
    if (!party.settle) throw new BoardError(403, `${party.name} may not settle decisions.`)
    const i = d.decisions.findIndex((y) => y.id === id)
    if (i < 0) throw new BoardError(404, `No decision ${String(id).slice(0, 20)}.`)
    if (d.decisions[i].status !== 'open') throw new BoardError(409, `${d.decisions[i].id} is already settled.`)
    const a = text(answer, 'answer', L.answer)
    return change(() => {
      const x = { ...d.decisions[i], status: 'settled', answer: a, settledBy: party.name, settledAt: now() }
      d.decisions[i] = x
      logEntry({ what: 'settle', by: party.name, item: x.item, id: x.id })
      if (x.by !== party.name && parties().includes(x.by)) {
        const m = addMessage(party.name, x.by, `Decision ${x.id} on ${x.item} — "${x.question.slice(0, 200)}": ${a}`, x.item)
        logEntry({ what: 'message', by: party.name, to: x.by, id: m.id, item: x.item })
      }
      return copy(x)
    })
  }

  function log(since) {
    const s = since === undefined || since === null || since === '' ? 0 : Number(since)
    if (!Number.isInteger(s) || s < 0) throw new BoardError(400, 'since: a log sequence number')
    return d.log.filter((e) => e.seq > s).slice(0, 500).map(copy)
  }

  return { items, get, put, send, unread, markRead, decisions, addDecision, settle, log, snapshot: () => copy(d) }
}
