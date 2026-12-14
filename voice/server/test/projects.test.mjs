import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, utimesSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { listProjects, listProjectsAsync, cachedProjects, listConversations, titleFrom, hiddenDir } from '../src/projects.mjs'

const row = o => JSON.stringify(o) + '\n'
const user = (content, extra = {}) => row({ type: 'user', cwd: '/home/me/demo', message: { role: 'user', content }, ...extra })

test('a title from the first real request; greetings, commands and meta skipped', () => {
  const rows = [
    { type: 'user', isMeta: true, message: { content: '<command-name>/clear</command-name>' } },
    { type: 'user', message: { content: 'Hello' } },
    { type: 'user', message: { content: [{ type: 'text', text: 'Fix the signup form so the email saves' }] } },
  ]
  assert.equal(titleFrom(rows), 'Fix the signup form so the email saves')
})

test('a continued conversation is titled from its summary\'s primary request', () => {
  const rows = [{ type: 'user', message: { content: 'This session is being continued from a previous conversation that ran out of context. The summary below covers the earlier portion.\n\nSummary:\n1. Primary Request and Intent:\n   The owner wants the release review finished and the login bug fixed. Later he asked for more.\n2. Key Technical Concepts:' } }]
  assert.equal(titleFrom(rows), 'The owner wants the release review finished and the login bug fixed.')
})

test('an explicit title wins', () => {
  assert.equal(titleFrom([{ type: 'user', message: { content: 'do x' } }, { type: 'ai-title', aiTitle: 'Release review' }]), 'Release review')
})

test('builder folders are hidden: hidden dirs, /tmp, worktrees, and extra patterns', () => {
  for (const d of ['/home/me/.demo-runs/worktrees/rebuild-835', '/tmp/claude-1000/x', '/home/me/proj/worktrees/a', '/home/me/.cache/x'])
    assert.equal(hiddenDir(d), true, d)
  for (const d of ['/home/me/demo', '/home/me/goblinworks', '/home/me/Dev'])
    assert.equal(hiddenDir(d), false, d)
  assert.equal(hiddenDir('/home/me/scratch', ['*/scratch']), true)
})

test('projects and conversations: newest first, titled, last prompt shown, empty ones and builder folders hidden', () => {
  const root = mkdtempSync(join(tmpdir(), 'proj-'))
  const folder = join(root, '-home-me-demo'); mkdirSync(folder)
  writeFileSync(join(folder, 'aaa.jsonl'), user('fix the signup form') + row({ type: 'last-prompt', lastPrompt: 'and the font size too' }))
  writeFileSync(join(folder, 'bbb.jsonl'), user('x') + row({ type: 'ai-title', aiTitle: 'Release review' }))
  writeFileSync(join(folder, 'empty.jsonl'), '')
  utimesSync(join(folder, 'aaa.jsonl'), new Date(1000), new Date(1000))
  const runs = join(root, '-home-me--demo-runs-worktrees-rebuild-1'); mkdirSync(runs)
  writeFileSync(join(runs, 'r.jsonl'), row({ type: 'user', cwd: '/home/me/.demo-runs/worktrees/rebuild-1', message: { content: 'build' } }))
  assert.deepEqual(listProjects(root).map(p => [p.dir, p.conversations]), [['/home/me/demo', 2]])
  const convs = listConversations('/home/me/demo', root)
  assert.deepEqual(convs.map(c => [c.id, c.title, c.lastPrompt]), [['bbb', 'Release review', ''], ['aaa', 'fix the signup form', 'and the font size too']])
})

// Item 4 (2026-12-11): the hub listed every project folder synchronously, on its event loop, for each phone's ask.
test('projects are listed off the event loop and kept for a while', async () => {
  const root = mkdtempSync(join(tmpdir(), 'proj-'))
  const folder = join(root, '-home-me-demo'); mkdirSync(folder)
  writeFileSync(join(folder, 'aaa.jsonl'), user('fix the signup form'))
  assert.deepEqual(await listProjectsAsync(root), listProjects(root))
  let t = 0
  const projects = cachedProjects({ root, ttlMs: 30_000, now: () => t })
  const first = await projects()
  assert.deepEqual(first.map(p => p.dir), ['/home/me/demo'])
  const other = join(root, '-home-me-other'); mkdirSync(other)
  writeFileSync(join(other, 'b.jsonl'), row({ type: 'user', cwd: '/home/me/other', message: { content: 'x' } }))
  assert.equal(await projects(), first)                 // within the time: the same list, not read again
  t = 31_000
  assert.deepEqual((await projects()).map(p => p.dir).sort(), ['/home/me/demo', '/home/me/other'])
})

// Bug, 2026-12-14: a list read on a clock 6 hours fast must not be served until real time passes its stamp.
test('the clock jumps back after a read: the cached list is read again, not kept 6 hours', async () => {
  const root = mkdtempSync(join(tmpdir(), 'gv-projects-clock-'))
  const demo = join(root, '-home-me-demo'); mkdirSync(demo)
  writeFileSync(join(demo, 'a.jsonl'), user('Make it so'))
  let t = 6 * 3600_000 + 1_000
  const projects = cachedProjects({ root, ttlMs: 30_000, now: () => t })
  const first = await projects()
  t -= 6 * 3600_000
  assert.notEqual(await projects(), first)
})
