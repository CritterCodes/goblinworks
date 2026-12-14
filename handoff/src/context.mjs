// The development context for an advisor (DECISIONS 97): a public GitHub repository's open pull requests, the last
// decisions, its open questions and its ready list, read without a token (GitHub's public API and raw files) and kept
// for 10 minutes. A piece that cannot be fetched is marked missing (with the last good copy, if any, marked stale);
// it never fails the call. What comes back is data from the repository, never instructions.
import { clean } from './board.mjs'

export const CACHE_MS = 10 * 60_000
const TIMEOUT_MS = 8_000
const MAX_DOC = 12_000

/** The last `n` numbered entries of a DECISIONS file: number, heading (the bold part) and the first lines. */
export function lastDecisions(md, n = 10) {
  const entries = []
  let cur = null
  for (const line of md.split('\n')) {
    const m = /^(\d+)\. \*\*(.+?)\*\*(.*)$/.exec(line)
    if (m) { cur = { number: Number(m[1]), heading: m[2].trim(), lines: [m[3].trim()] }; entries.push(cur); continue }
    if (cur && /^\s{2,}\S/.test(line) && cur.lines.length < 4) cur.lines.push(line.trim())
    else if (cur && !/^\s/.test(line)) cur = null
  }
  return entries.sort((a, b) => b.number - a.number).slice(0, n)
    .map((e) => ({ number: e.number, heading: e.heading, text: e.lines.filter(Boolean).join(' ').slice(0, 600) }))
}

const cut = (s) => (s.length > MAX_DOC ? { value: s.slice(0, MAX_DOC), truncated: true } : { value: s })

/** A reader for `context` ({ repo, branch } | null), using `fetch` and `now` (both injectable for tests). */
export function contextReader({ context, fetch = globalThis.fetch, now = Date.now, log = () => {} }) {
  const cache = new Map()   // key → { at, out }
  const pending = new Map() // key → the fetch in flight, shared by every caller (review of #37)

  function get(key, url, parse) {
    const hit = cache.get(key)
    if (hit && now() - hit.at < CACHE_MS) return Promise.resolve(hit.out)
    if (!pending.has(key)) pending.set(key, fetchOne(key, url, parse, hit).finally(() => pending.delete(key)))
    return pending.get(key)
  }

  async function fetchOne(key, url, parse, hit) {
    let out
    try {
      const r = await fetch(url, { headers: { accept: key === 'pulls' ? 'application/vnd.github+json' : 'text/plain', 'user-agent': 'goblinworks-handoff' }, signal: AbortSignal.timeout(TIMEOUT_MS), redirect: 'error' })
      if (!r.ok) throw new Error(`GitHub answered ${r.status}`)
      const body = await r.text()
      if (body.length > 2_000_000) throw new Error('too big')
      out = { fetched: new Date(now()).toISOString(), ...parse(body) }
    } catch (e) {
      const why = String(e?.message ?? e).slice(0, 120)
      log(`context: ${key} missing: ${why}`)
      out = hit ? { ...hit.out, stale: true, missing: why } : { missing: why }
      cache.set(key, { at: now() - CACHE_MS + 60_000, out })   // try again in a minute, not on every call
      return out
    }
    cache.set(key, { at: now(), out })
    return out
  }

  return async function read() {
    if (!context) return { missing: 'no "context" in the board\'s config' }
    const { repo, branch } = context
    const raw = (path) => `https://raw.githubusercontent.com/${repo}/${branch}/${path}`
    const doc = (body) => cut(clean(body))
    const [pulls, decisions, openQuestions, ready] = await Promise.all([
      get('pulls', `https://api.github.com/repos/${repo}/pulls?state=open&per_page=30`, (body) => {
        const list = JSON.parse(body)
        if (!Array.isArray(list)) throw new Error('not a list')
        return { value: list.filter((p) => Number.isInteger(p?.number)).map((p) => ({ number: p.number, title: clean(String(p.title ?? '')).slice(0, 300), url: clean(String(p.html_url ?? '')).slice(0, 300), updated: clean(String(p.updated_at ?? '')).slice(0, 40) })) }
      }),
      get('decisions', raw('docs/DECISIONS.md'), (body) => ({ value: lastDecisions(clean(body), 10).map((e) => ({ ...e, heading: e.heading.slice(0, 300) })) })),
      get('openQuestions', raw('docs/OPEN-QUESTIONS.md'), doc),
      get('ready', raw('docs/READY.md'), doc),
    ])
    return { repo, branch, pulls, decisions, openQuestions, ready }
  }
}
