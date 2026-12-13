// For the ear (2026-12-11): what the glasses say, shaped from what Claude wrote. Everything spoken from the hub passes
// through here — a `reply`'s speak, the Stop hook's final message, a block spoken as Claude wrote it in a call — so the
// rules live in one place, change with a hub restart (no app update), and serve an older app too. The phone shows the
// text as written; only `speak` is shaped.
//
// Code and tables are not read (the phone has them); file paths are said as the file and where it is; a URL is its
// site; ids and hashes are left out; versions and abbreviations are said in words; lists read as a sentence or one
// item at a time; semicolons are pauses. `cap`: only the first sentences, then "The rest is on your phone."

export const REST_ON_PHONE = 'The rest is on your phone.'
const CODE_SAID = 'The code is on your phone.'
const TABLE_SAID = 'The table is on your phone.'
const ORDINALS = ['First', 'Second', 'Third', 'Fourth', 'Fifth', 'Sixth', 'Seventh', 'Eighth', 'Ninth', 'Tenth']
/** A list whose items are all this short (words) is said as one sentence: "a, b, and c". */
const SHORT_ITEM = 6
/** A short list longer than this is said as its first five "and N more". */
const LIST_MAX = 6
/** Left over after the cap, one sentence this short is just said. */
const TAIL = 60

const SITES = [
  [/(^|\.)github(usercontent)?\.com$|(^|\.)github\.io$/, 'GitHub'], [/(^|\.)anthropic\.com$/, 'Anthropic'],
  [/(^|\.)claude\.ai$/, 'Claude'], [/(^|\.)stackoverflow\.com$/, 'Stack Overflow'], [/(^|\.)google\.com$/, 'Google'],
  [/(^|\.)youtube\.com$|^youtu\.be$/, 'YouTube'], [/(^|\.)npmjs\.(com|org)$/, 'npm'], [/(^|\.)wikipedia\.org$/, 'Wikipedia'],
  [/(^|\.)android\.com$/, 'Android'], [/(^|\.)mozilla\.org$/, 'Mozilla'],
]

/** A URL's site, said: "GitHub", "Anthropic docs", "example.org", or "a local address". */
export function siteName(url) {
  let host = ''
  try { host = new URL(url).hostname.toLowerCase() } catch { return 'a link' }
  if (host === 'localhost' || /^[\d.]+$/.test(host) || host.startsWith('[') || host.endsWith('.local') || host.endsWith('.ts.net')) return 'a local address'
  host = host.replace(/^www\./, '')
  for (const [re, name] of SITES) if (re.test(host)) return /^docs\./.test(host) ? `${name} docs` : name
  return host
}

// Words before an id that name it: the id is dropped ("commit a001850 fixes" → "commit fixes").
const ID_NOUNS = new Set(['commit', 'commits', 'session', 'id', 'sha', 'hash', 'message', 'run', 'build', 'item', 'row',
  'uuid', 'branch', 'tag', 'job', 'request', 'issue', 'conversation'])
const UUID = /\b[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}\b/gi
const HASH = /(?<!#)\b(?=[0-9a-f]*\d)(?=[0-9a-f]*[a-f])[0-9a-f]{7,40}\b/g

function dropId(said) {
  return (m, ...rest) => {
    const at = rest[rest.length - 2]
    const before = rest[rest.length - 1].slice(0, at)
    const word = before.match(/(\w+)\s*$/)?.[1]?.toLowerCase()
    return word && ID_NOUNS.has(word) ? '' : said
  }
}

/** A file path, said: "hub.mjs in voice server", "env.json", "the goblin folder", "voice server test". */
function sayPath(m) {
  const tail = m.match(/\.+$/)?.[0] ?? ''
  let p = m.slice(0, m.length - tail.length).replace(/:\d+(:\d+)?$/, '')
  if (!/[a-z]/i.test(p)) return m                                     // 12/11/2026, 24/7
  const absolute = /^(~|\/)/.test(p)
  const dir = p.endsWith('/')
  const segs = p.split('/').filter(s => s && s !== '~' && s !== '.' && s !== '..')
  if (!segs.length) return m
  const last = segs[segs.length - 1]
  // a file: an extension, and folders in lower case ("React/Next.js" is two names, not a file)
  const file = !dir && /\.[A-Za-z0-9]{1,6}$/.test(last) && segs.slice(0, -1).every(x => !/^[A-Z]/.test(x))
  let said
  if (file) said = absolute || segs.length < 2 ? last : `${last} in ${segs.slice(0, Math.min(2, segs.length - 1)).join(' ')}`
  else if (absolute) said = `the ${last} folder`
  else said = segs.join(' ')                                           // red/green/blue, voice/server/test: every word
  return said + tail
}

/** One line's words, for the ear. */
function inline(s) {
  let t = String(s)
  t = t.replace(/\\([\\`*_{}[\]()#+.!|>~-])/g, '$1')                          // markdown escapes
  t = t.replace(/<(https?:\/\/[^>\s]+)>/g, '$1')                               // autolinks
  // html tags, known ones only ("x<y and y>z" is not a tag)
  t = t.replace(/<\/?(?:br|p|div|span|details|summary|sub|sup|b|i|u|em|strong|code|pre|kbd|img|a|ul|ol|li|table|tr|td|th|hr|h[1-6]|blockquote)\b[^<>]*>/gi, ' ')
  t = t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '$1')                               // images: their alt text
  t = t.replace(/\[([^\]]+)\]\([^)\s]+(?:\s+"[^"]*")?\)/g, '$1')               // links: their label
  t = t.replace(/`([^`]+)`/g, (m, c) => {
    const code = c.trim()
    return /^[\w .:@+#~/-]+$/.test(code) && code.length <= 40 && code.split(/\s+/).length <= 4 ? code : 'some code'
  })
  t = t.replace(/~~[^~]+~~/g, '')                                               // struck out: not said
  t = t.replace(/\*\*|__/g, '').replace(/(^|[\s(["'])[*_](?=\S)/g, '$1').replace(/(?<=\S)[*_](?=$|[\s).,;:!?'"])/g, '')
  // emoji: gone; one between two sentences ("Done ✅ Version 2 is out") ends the first
  const EMOJI = /[\p{Extended_Pictographic}\u{FE0F}\u{200D}\u{20E3}✓✔✗✘☐☑]+/gu
  t = t.replace(new RegExp(`(?<=[\\p{L}\\p{N}])\\s*${EMOJI.source}\\s+(?=\\p{Lu})`, 'gu'), '. ').replace(EMOJI, '')
  // abbreviations and signs
  t = t.replace(/\be\.g\.(?=[\s,:;)]|$)/gi, 'for example').replace(/\bi\.e\.(?=[\s,:;)]|$)/gi, 'that is')
  t = t.replace(/\betc\.(?=\s*[,;:)])/g, 'and so on').replace(/\betc\b\.?/g, 'and so on.')
  t = t.replace(/\bvs\b\.?(?=\s)/g, 'versus').replace(/\bapprox\b\.?(?=\s)/gi, 'about')
  t = t.replace(/(^|\s)w\/o(?=\s)/g, '$1without').replace(/(^|\s)w\/(?=\s)/g, '$1with')
  t = t.replace(/\bPRs\b/g, 'pull requests').replace(/\bPR\b/g, 'pull request')
  t = t.replace(/\s*(?:<->|↔)\s*/g, ' and ').replace(/\s*(?:→|->|=>|⇒)\s*/g, ' to ').replace(/\s+&\s+/g, ' and ').replace(/~(?=\d)/g, 'about ')
  t = t.replace(/(\d)\s*[–—]\s*(\d)/g, '$1 to $2').replace(/\s*[—–]\s*/g, ', ')
  // links, ids, paths, versions
  t = t.replace(/\bhttps?:\/\/[^\s<>()]*[^\s<>().,;:!?'"]/g, u => siteName(u))
  t = t.replace(/\b[0-9a-f]{7,40}\.{2,3}[0-9a-f]{7,40}\b/g, 'commits')
  t = t.replace(UUID, dropId('an id')).replace(HASH, dropId('a commit')).replace(/\(\s*(?:(?:a commit|an id|commits)\s*,?\s*)+\)/g, '')
  t = t.replace(/(\w\s*)#(\d+)\b/g, '$1$2').replace(/(^|\s)#(\d+)\b/g, '$1number $2')
  t = t.replace(/(?<![\w/:.@-])(?:~|\.{1,2})?\/?(?:[\w@.+-]+\/)+[\w@.+-]*(?::\d+(?::\d+)?)?/g, sayPath)
  // "Version" at a sentence's start, so it still starts one
  const version = (m, at, all) => /^\s*$|[.!?]\s+$/.test(all.slice(0, at)) || /^V/.test(m) ? 'Version ' : 'version '
  // a.b.c is a version when it says so ("v", "version") or looks like one: not a date (12.11.2026) or an address
  t = t.replace(/(version\s+)?\b[vV]?(\d+)\.(\d+)\.(\d+)(?:\.(\d+))?\b/gi, (m, said, a, b, c, d, at, all) => {
    const named = said || /^v/i.test(m)
    if (!named && (d !== undefined || a.length > 2 || b.length > 3 || c.length > 3)) return m
    return (named ? version(m, at, all) : '') + [a, b, c, d].filter(x => x !== undefined).join(' point ')
  })
  t = t.replace(/([Vv]ersion\s+)?\bv(\d+)(?:\.(\d+))?\b(?![A-Za-z])/g, (m, said, a, b, at, all) => `${version(m, at, all)}${a}${b !== undefined ? ` point ${b}` : ''}`)
  // tidy
  t = t.replace(/\(\s*\)/g, '').replace(/[|\\]/g, ' ').replace(/\s+/g, ' ')
  t = t.replace(/\s+([.,;:!?])/g, '$1').replace(/([.,;:!?])(?:[,.])+(?=\s|$)/g, '$1').replace(/,\s*\./g, '.')
  return t.trim()
}

/** Ends as a sentence: a colon at the end becomes a full stop. */
function sentence(s) {
  let t = s.trim().replace(/[,;]$/, '')
  if (!t) return ''
  if (t.endsWith(':')) t = t.slice(0, -1).trimEnd() + '.'
  if (!/[.!?…]["')\]]*$/.test(t)) t += '.'
  return capital(t)
}

const capital = t => t.replace(/^([("']?)([a-z])(?=[a-z\s,'])/, (m, q, c) => q + c.toUpperCase())
const lower = t => t.replace(/^([A-Z])(?=[a-z\s])/, c => c.toLowerCase())
const words = t => t.split(/\s+/).filter(Boolean).length

/** Markdown → units: paragraphs, lists, headings, code, tables. */
function units(text) {
  const lines = String(text ?? '').replace(/\r\n?/g, '\n').split('\n')
  const out = []
  let para = null
  let list = null
  const push = u => { para = null; list = null; out.push(u) }
  for (let i = 0; i < lines.length; i++) {
    const line = lines[i].trim()
    const fence = line.match(/^(```|~~~)/)
    if (fence) {
      while (++i < lines.length && !lines[i].trim().startsWith(fence[1]));
      if (out.at(-1)?.kind !== 'code' || para || list) push({ kind: 'code' })
      para = null; list = null
      continue
    }
    if (!line) { para = null; continue }
    const rule = l => /^\|?\s*:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?$/.test(l ?? '')
    if (line.startsWith('|') || (line.includes('|') && rule(lines[i + 1]?.trim()))) {
      while (i + 1 < lines.length && lines[i + 1].trim().includes('|')) i++
      push({ kind: 'table' })
      continue
    }
    if (/^([-*_]\s*){3,}$/.test(line)) { para = null; continue }   // a rule
    const h = line.match(/^#{1,6}\s+(.*)$/)
    if (h) { push({ kind: 'heading', text: h[1].replace(/#+$/, '') }); continue }
    const item = line.match(/^([-*+•]|\d{1,3}[.)])\s+(.*)$/)
    if (item) {
      if (!list) { list = { kind: 'list', ordered: /\d/.test(item[1]), items: [] }; para = null; out.push(list) }
      list.items.push(item[2])
      continue
    }
    const text = line.replace(/^>+\s?/, '')
    // a line under a list item (indented, no blank line between) belongs to it
    if (list && /^\s/.test(lines[i]) && lines[i - 1]?.trim()) { list.items[list.items.length - 1] += ` ${text}`; continue }
    if (!para) { para = { kind: 'para', text }; list = null; out.push(para) } else para.text += ` ${text}`
  }
  return out
}

function sayList(items, ordered, intro) {
  const said = items.map(x => inline(x)).filter(Boolean)
  if (!said.length) return intro ? [sentence(intro)] : []
  const short = said.every(x => words(x) <= SHORT_ITEM && !/[.!?;:]./.test(x))
  if (short) {
    const bare = said.map(x => x.replace(/[.!?;:,]+$/, ''))
    const shown = bare.length > LIST_MAX ? [...bare.slice(0, 5), `${bare.length - 5} more`] : bare
    const joined = shown.length === 1 ? shown[0] : shown.length === 2 ? `${shown[0]} and ${shown[1]}`
      : `${shown.slice(0, -1).join(', ')}, and ${shown[shown.length - 1]}`
    return [intro ? sentence(`${intro.replace(/:$/, '')}: ${lower(joined)}`) : sentence(joined)]
  }
  const out = intro ? [sentence(intro)] : []
  said.forEach((x, i) => out.push(sentence(ordered ? `${ORDINALS[i] ?? 'Then'}, ${lower(x)}` : x)))
  return out
}

/** Sentences, split where a sentence ends: never inside 1.5 or 0.19.2, nor before a lower-case word. */
export function sentencesOf(text) {
  return String(text ?? '').trim().split(/(?<=[.!?…]["')\]]*)\s+(?=[^a-z\s])/).map(s => s.trim()).filter(Boolean)
}

/**
 * Text for the ear. `cap`: at most `sentences` sentences and about `max` characters, then "The rest is on your phone."
 * (one short sentence left over is just said).
 */
export function forEar(text, { cap = false, sentences = 2, max = 300 } = {}) {
  const parts = []
  const headings = []
  const us = units(text)
  for (let i = 0; i < us.length; i++) {
    const u = us[i]
    if (u.kind === 'code') { if (parts.at(-1) !== CODE_SAID) parts.push(CODE_SAID); continue }
    if (u.kind === 'table') { parts.push(TABLE_SAID); continue }
    if (u.kind === 'heading') { const h = inline(u.text); if (h) headings.push(sentence(h)); continue }
    if (u.kind === 'list') { parts.push(...sayList(u.items, u.ordered, null)); continue }
    const t = inline(u.text)
    if (!t) continue
    // "Three things changed:" with a list next: one sentence when the list is short
    if (t.endsWith(':') && us[i + 1]?.kind === 'list') { parts.push(...sayList(us[i + 1].items, us[i + 1].ordered, t)); i++; continue }
    parts.push(sentence(t))
  }
  if (!parts.length) parts.push(...headings)
  // semicolons are pauses: their own sentences
  const all = sentencesOf(parts.join(' ').replace(/;\s+([a-z])/g, (m, c) => `. ${c.toUpperCase()}`).replace(/;\s+/g, '. ')).map(capital)
  if (!cap) return all.join(' ')
  const kept = []
  let len = 0
  for (const s of all) {
    if (kept.length >= sentences) break
    if (kept.length && len + 1 + s.length > max) break
    if (!kept.length && s.length > max) { kept.push(s.slice(0, max).replace(/\s+\S*$/, '').replace(/[,;:]$/, '') + '…'); len = max; break }
    kept.push(s); len += (kept.length > 1 ? 1 : 0) + s.length
  }
  const rest = all.slice(kept.length)
  const cut = kept.length === 1 && kept[0].endsWith('…') && all[0] !== kept[0]
  if (!rest.length && !cut) return kept.join(' ')
  if (!cut && rest.length === 1 && rest[0].length <= TAIL && len + 1 + rest[0].length <= max + TAIL) return [...kept, rest[0]].join(' ')
  return [...kept, REST_ON_PHONE].join(' ')
}
