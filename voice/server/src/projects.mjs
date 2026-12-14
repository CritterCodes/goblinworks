// Finding old conversations to bring back: Claude Code keeps every conversation on this machine in
// ~/.claude/projects/<folder>/<id>.jsonl, whatever account it ran under. Remote Control sessions keep their names
// on claude.ai, not here, so a title is made from the conversation itself.
import { readdirSync, statSync, openSync, readSync, closeSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { since } from './clock.mjs'

export const PROJECTS_DIR = join(homedir(), '.claude', 'projects')

/** Folders that are machinery, not projects: hidden folders (builder runs), /tmp, git worktrees, and extra globs. */
export function hiddenDir(dir, extra = (process.env.GOBLIN_VOICE_HIDE_DIRS || '').split(',').map(s => s.trim()).filter(Boolean)) {
  if (dir.startsWith('/tmp/') || dir === '/tmp') return true
  if (dir.split('/').some(part => part.startsWith('.') && part.length > 1)) return true
  if (dir.split('/').includes('worktrees')) return true
  return extra.some(glob => new RegExp(`^${glob.replace(/[.+^${}()|[\]\\]/g, '\\$&').replace(/\*/g, '.*')}$`).test(dir))
}

function readSlice(file, fromEnd, bytes) {
  const size = statSync(file).size
  const len = Math.min(bytes, size)
  const fd = openSync(file, 'r')
  try { const b = Buffer.alloc(len); readSync(fd, b, 0, len, fromEnd ? size - len : 0); return b.toString('utf8') } finally { closeSync(fd) }
}

function rows(text) {
  const out = []
  for (const line of text.split('\n')) { if (line.startsWith('{')) try { out.push(JSON.parse(line)) } catch {} }
  return out
}

const textOf = r => {
  const c = r?.message?.content
  if (typeof c === 'string') return c
  if (Array.isArray(c)) return c.filter(b => b.type === 'text').map(b => b.text).join(' ')
  return ''
}

const clip = (s, n = 90) => { const t = s.replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1).replace(/\s+\S*$/, '')}…` : t }

/** A title: an explicit one, else the summary's primary request, else the first real request (not a greeting). */
export function titleFrom(rs) {
  const explicit = rs.map(r => r.customTitle || r.aiTitle).filter(s => typeof s === 'string' && s).at(-1)
  if (explicit) return clip(explicit)
  for (const r of rs) {
    if (r.type !== 'user' || r.isMeta) continue
    const t = textOf(r).trim()
    if (!t || t.startsWith('<') || t.startsWith('[goblin-voice')) continue
    const primary = t.match(/Primary Request and Intent:\s*([\s\S]*?)(?:\n\s*\d+\.|$)/)
    if (primary) return clip(primary[1].split(/(?<=[.!?])\s/)[0])
    if (t.startsWith('This session is being continued')) continue
    if (t.length < 15 && /^(hi|hello|hey|yo|ok|okay|test|testing)\b/i.test(t)) continue
    return clip(t)
  }
  return ''
}

/** One conversation's id, folder, title, last prompt, and when it was last active. */
export function describe(file) {
  const id = file.split('/').pop().replace(/\.jsonl$/, '')
  const st = statSync(file)
  const head = rows(readSlice(file, false, 256 * 1024))
  const tail = st.size > 256 * 1024 ? rows(readSlice(file, true, 256 * 1024)) : head
  const cwd = head.find(r => r.cwd)?.cwd || null
  const lastPrompt = tail.filter(r => r.type === 'last-prompt' && r.lastPrompt).at(-1)?.lastPrompt || ''
  const explicit = tail.filter(r => r.customTitle || r.aiTitle)
  return {
    id, cwd,
    title: titleFrom([...head, ...explicit]) || clip(lastPrompt) || '(no title)',
    lastPrompt: clip(lastPrompt, 120),
    lastActive: st.mtime.toISOString(),
    sizeKb: Math.round(st.size / 1024),
  }
}


/** Every project folder with conversations, newest activity first; builder machinery left out. */
export function listProjects(root = PROJECTS_DIR) {
  const out = []
  for (const d of safeDir(root)) {
    const files = jsonl(join(root, d))
    if (!files.length) continue
    const newest = files[0]
    const cwd = rows(readSlice(newest, false, 64 * 1024)).find(r => r.cwd)?.cwd
    if (!cwd || hiddenDir(cwd)) continue
    out.push({ dir: cwd, conversations: files.length, lastActive: statSync(newest).mtime.toISOString() })
  }
  return out.sort((a, b) => b.lastActive.localeCompare(a.lastActive))
}

/** listProjects without blocking the hub's event loop (item 4, 2026-12-11): the same list, read with fs/promises. */
export async function listProjectsAsync(root = PROJECTS_DIR) {
  const fsp = await import('node:fs/promises')
  const names = await fsp.readdir(root).catch(() => [])
  const found = await Promise.all(names.map(async d => {
    const folder = join(root, d)
    const files = (await Promise.all((await fsp.readdir(folder).catch(() => [])).filter(f => f.endsWith('.jsonl'))
      .map(async f => { const st = await fsp.stat(join(folder, f)).catch(() => null); return st && st.size > 0 ? { file: join(folder, f), st } : null })))
      .filter(Boolean).sort((a, b) => b.st.mtimeMs - a.st.mtimeMs)
    if (!files.length) return null
    const newest = files[0]
    let head = ''
    const fh = await fsp.open(newest.file, 'r').catch(() => null)
    if (fh) try { const b = Buffer.alloc(Math.min(64 * 1024, newest.st.size)); await fh.read(b, 0, b.length, 0); head = b.toString('utf8') } finally { await fh.close() }
    const cwd = rows(head).find(r => r.cwd)?.cwd
    if (!cwd || hiddenDir(cwd)) return null
    return { dir: cwd, conversations: files.length, lastActive: newest.st.mtime.toISOString() }
  }))
  return found.filter(Boolean).sort((a, b) => b.lastActive.localeCompare(a.lastActive))
}

/** listProjectsAsync, kept for `ttlMs`: the phone asks often and the folder list changes slowly. One read at a time. */
export function cachedProjects({ root = PROJECTS_DIR, ttlMs = 30_000, now = Date.now } = {}) {
  let at = -Infinity, list = null, reading = null
  return () => {
    if (list && since(now(), at) < ttlMs) return Promise.resolve(list)
    return reading ??= listProjectsAsync(root).then(l => { list = l; at = now(); return l }).finally(() => { reading = null })
  }
}

/** A folder's conversations worth bringing back, newest first. */
export function listConversations(dir, root = PROJECTS_DIR, limit = 40) {
  // A conversation with nothing to title it (an abandoned start) is nothing to bring back.
  return jsonl(join(root, dir.replace(/[/.]/g, '-'))).slice(0, limit).map(describe).filter(c => c.title !== '(no title)')
}

function jsonl(folder) {
  return safeDir(folder).filter(f => f.endsWith('.jsonl')).map(f => join(folder, f))
    .filter(f => statSync(f).size > 0)
    .sort((a, b) => statSync(b).mtimeMs - statSync(a).mtimeMs)
}

function safeDir(d) { try { return readdirSync(d) } catch { return [] } }
