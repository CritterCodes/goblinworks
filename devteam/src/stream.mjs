// A4: a build session's output, streamed. Sessions run `claude -p … --output-format stream-json --verbose`: one JSON event
// per line, written as it happens, so the log shows live progress (and its time says the session is alive), and its
// events say which model ran and how many tokens it used. Pure: the runner reads the log and hands the text here.
//
// The events read (Claude Code 2.1, checked on a real session 2026-12-12 — test/fixtures/stream-json-session.jsonl):
// - {type: system, subtype: init, model, permissionMode}: the start, with the model asked for;
// - {type: assistant, message: {id, model, content, usage}}: each message; one streamed in parts repeats its id and usage;
//   Claude Code's own error messages (usage out, a model not there) carry the model "<synthetic>";
// - {type: user, message: {content: [tool_result…]}}: a tool's answer;
// - {type: result, subtype, is_error, result, num_turns, usage, total_cost_usd}: the end, with the whole session's tokens.
// Anything else (hooks, rate-limit events) is passed over; a line that is not JSON (stderr shares the log) is kept as words.

/** What `claude -p` is given for a streamed log (stream-json needs --verbose with -p). */
export const STREAM_ARGS = Object.freeze(['--output-format', 'stream-json', '--verbose'])

const SYNTHETIC = '<synthetic>'
const num = (v) => (Number.isSafeInteger(v) && v >= 0 ? v : 0)
const tokensOf = (u) => ({ input: num(u?.input_tokens), output: num(u?.output_tokens), cacheRead: num(u?.cache_read_input_tokens), cacheWrite: num(u?.cache_creation_input_tokens) })

/**
 * The log's lines, each an event (an object) or words (a string). A tail read from the middle of a file starts inside a
 * line: a first line that does not parse but looks like the inside of JSON (`":`) is dropped, never taken for words.
 */
function linesOf(text) {
  const out = []
  const lines = String(text ?? '').split('\n')
  lines.forEach((raw, i) => {
    const l = raw.trim()
    if (!l) return
    if (l.startsWith('{')) { try { const v = JSON.parse(l); if (v && typeof v === 'object' && !Array.isArray(v)) { out.push(v); return } } catch { /* words, or a cut line */ } }
    if (i === 0 && /":/.test(l)) return
    out.push(l)
  })
  return out
}

const textOf = (content) => (Array.isArray(content) ? content : []).filter((b) => b?.type === 'text' && typeof b.text === 'string').map((b) => b.text.trim()).filter(Boolean).join('\n')

/**
 * What the streamed log says: { model, models, output, tokens, result, words }.
 * - model: the model that answered (the last real one), else the one the start named; null when neither is there yet;
 * - models: every real model that answered, in order (more than one: Claude Code fell back within the session);
 * - output: whether any real model answered or any tool ran (A5: a fallback is tried only before any output);
 * - tokens: { input, output, cacheRead, cacheWrite } — the result's own count when the session ended, else the messages'
 *   (each counted once), null when there were none;
 * - result: { ok, text, turns, costUsd, ms } from the end, null when the log has none (still running, or killed);
 * - words: the last words a person would read — the result's, a message's, or a line that is not JSON.
 */
export function readStream(text) {
  let started = null, result = null, output = false, words = ''
  const models = [], seen = new Map()
  for (const e of linesOf(text)) {
    if (typeof e === 'string') { words = e; continue }
    if (e.type === 'system' && e.subtype === 'init') { if (typeof e.model === 'string' && e.model) started = e.model; continue }
    if (e.type === 'assistant' && e.message) {
      const m = e.message
      const real = typeof m.model === 'string' && m.model && m.model !== SYNTHETIC
      if (real) { output = true; if (models.at(-1) !== m.model) models.push(m.model) }
      if (m.usage && typeof m.id === 'string') seen.set(m.id, tokensOf(m.usage))
      const t = textOf(m.content); if (t) words = t.split('\n').at(-1)
      continue
    }
    if (e.type === 'user' && Array.isArray(e.message?.content) && e.message.content.some((b) => b?.type === 'tool_result')) { output = true; continue }
    if (e.type === 'result') {
      result = { ok: e.is_error !== true && e.subtype === 'success', text: typeof e.result === 'string' ? e.result : '', turns: num(e.num_turns), costUsd: Number.isFinite(e.total_cost_usd) && e.total_cost_usd >= 0 ? e.total_cost_usd : null, ms: num(e.duration_ms), usage: e.usage ? tokensOf(e.usage) : null }
      if (result.text.trim()) words = result.text.trim().split('\n').at(-1)
    }
  }
  let tokens = result?.usage ?? null
  if (!tokens && seen.size) tokens = [...seen.values()].reduce((a, b) => ({ input: a.input + b.input, output: a.output + b.output, cacheRead: a.cacheRead + b.cacheRead, cacheWrite: a.cacheWrite + b.cacheWrite }))
  if (result) delete result.usage
  const uniq = models.filter((m, i) => models.indexOf(m) === i)
  return { model: uniq.length ? models.at(-1) : started, models: uniq, output, tokens, result, words }
}

/** The log as words a person (or the usage rule) reads: messages' text, the result's, and lines that are not JSON. */
export function plainLines(text) {
  const out = []
  for (const e of linesOf(text)) {
    if (typeof e === 'string') out.push(e)
    else if (e.type === 'assistant') out.push(...textOf(e.message?.content).split('\n').filter(Boolean))
    else if (e.type === 'result' && typeof e.result === 'string' && e.result.trim()) out.push(...e.result.trim().split('\n'))
  }
  return out
}

const short = (s, max = 160) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > max ? `${t.slice(0, max - 1)}…` : t }
const toolWords = (b) => {
  const i = b.input ?? {}
  const what = i.command ?? i.file_path ?? i.path ?? i.pattern ?? i.url ?? i.description ?? i.prompt ?? ''
  return `${b.name}${what ? `: ${short(what, 120)}` : ''}`
}

/** One line of the log, said in a few words for a person following it (bin/session-log.mjs); null for lines not worth saying. */
export function progressLine(raw) {
  const [e] = linesOf(raw)
  if (e === undefined) return null
  if (typeof e === 'string') return short(e, 400)
  if (e.type === 'system' && e.subtype === 'init') return `started: ${e.model ?? 'model not said'}${e.permissionMode ? `, ${e.permissionMode}` : ''}`
  if (e.type === 'assistant') {
    const parts = (Array.isArray(e.message?.content) ? e.message.content : []).map((b) => (b?.type === 'tool_use' ? toolWords(b) : b?.type === 'text' && b.text?.trim() ? `says: ${short(b.text)}` : null)).filter(Boolean)
    return parts.length ? parts.join(' · ') : null
  }
  if (e.type === 'user') {
    const r = (Array.isArray(e.message?.content) ? e.message.content : []).find((b) => b?.type === 'tool_result')
    if (!r) return null
    const c = typeof r.content === 'string' ? r.content : textOf(r.content)
    return `tool ${r.is_error ? 'error' : 'result'}: ${short(c, 120) || '(nothing)'}`
  }
  if (e.type === 'result') {
    const t = tokensOf(e.usage)
    const how = e.is_error ? `error${e.result ? ` (${short(e.result, 120)})` : ''}` : e.subtype ?? 'ended'
    // DECISIONS 88: Claude Code's price is what the API would charge, not what the subscription paid
    const cost = Number.isFinite(e.total_cost_usd) ? `, API-equivalent $${e.total_cost_usd.toFixed(4)}` : ''
    return `ended: ${how} after ${num(e.num_turns)} turns, ${t.input} in / ${t.output} out tokens (${t.cacheRead} cached)${cost}`
  }
  return null
}
