import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activityOf, clearsActivity, shouldPost, forgetPosted, REPOST_MS, ACTIVITIES } from '../src/activity.mjs'
import { mkdtempSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

const tool = (tool_name, tool_input = {}) => activityOf({ hook_event_name: 'PreToolUse', tool_name, tool_input })

test('tools become what Bolin is doing (docs/BOLIN.md)', () => {
  assert.equal(tool('Edit'), 'coding')
  assert.equal(tool('Write'), 'coding')
  assert.equal(tool('MultiEdit'), 'coding')
  assert.equal(tool('NotebookEdit'), 'coding')
  assert.equal(tool('Read'), 'reading')
  assert.equal(tool('Grep'), 'searching')
  assert.equal(tool('Glob'), 'searching')
  assert.equal(tool('WebSearch'), 'searching')
  assert.equal(tool('WebFetch'), 'reading')
  assert.equal(tool('Task'), 'agent_spawn')
  assert.equal(tool('Agent'), 'agent_spawn')
  assert.equal(tool('mcp__goblin-voice__reply'), null)          // answering him is not work to show
  assert.equal(tool('SomethingNew'), 'working')
})

test('shell commands: commits, merges, tests, else the terminal', () => {
  assert.equal(tool('Bash', { command: 'git add -A && git commit -m x' }), 'git_commit')
  assert.equal(tool('Bash', { command: 'gh pr merge 12 --squash' }), 'git_merge')
  assert.equal(tool('Bash', { command: 'git merge --ff-only main' }), 'git_merge')
  assert.equal(tool('Bash', { command: 'npm test 2>&1 | tail' }), 'testing')
  assert.equal(tool('Bash', { command: 'node --test test/x.test.mjs' }), 'testing')
  assert.equal(tool('Bash', { command: './gradlew :app:testDebugUnitTest' }), 'testing')
  assert.equal(tool('Bash', { command: 'pnpm vitest run' }), 'testing')
  assert.equal(tool('Bash', { command: 'pytest -q' }), 'testing')
  assert.equal(tool('Bash', { command: 'ls -la' }), 'terminal')
  assert.equal(tool('Bash', {}), 'terminal')
})

test('notifications: he needs you', () => {
  assert.equal(activityOf({ hook_event_name: 'Notification', message: 'Claude needs your permission to use Bash' }), 'needs_approval')
  assert.equal(activityOf({ hook_event_name: 'Notification', notification_type: 'permission_prompt', message: 'x' }), 'needs_approval')
  assert.equal(activityOf({ hook_event_name: 'Notification', message: 'Claude is waiting for your input' }), 'needs_input')
  assert.equal(activityOf({ hook_event_name: 'Notification', notification_type: 'idle_prompt', message: '' }), 'needs_input')
})

// Item 9 (2026-12-11): a compaction looked like a lost turn.
test('compacting: shown while it runs, cleared when it is done', () => {
  assert.equal(activityOf({ hook_event_name: 'PreCompact', trigger: 'auto' }), 'compacting')
  assert.ok(ACTIVITIES.includes('compacting'))
  assert.equal(activityOf({ hook_event_name: 'PostCompact' }), null)
  assert.equal(clearsActivity({ hook_event_name: 'PostCompact' }), true)
  assert.equal(clearsActivity({ hook_event_name: 'PreToolUse', tool_name: 'Read' }), false)
})

// Item 8 (2026-12-11): each tool call waited on a post to the hub. Now the hook runs in the background, and posts
// only when what the session does changes (again after a while, in case the hub forgot it at a turn's end).
test('the activity hook posts only on a change, or when the last post is old', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'act-')), 'last-activity')
  assert.equal(shouldPost(file, 'reading', 1000), true)
  assert.equal(shouldPost(file, 'reading', 2000), false)
  assert.equal(shouldPost(file, 'coding', 3000), true)
  assert.equal(shouldPost(file, 'coding', 3000 + REPOST_MS + 1), true)
  assert.equal(shouldPost(join(file, 'no', 'such'), 'coding', 1), true)      // no record: post
  // review (2026-12-11): the hub clears the activity at a turn's end, so the hook forgets its last post then
  forgetPosted(file)
  assert.equal(shouldPost(file, 'coding', 3000 + REPOST_MS + 2), true)
  forgetPosted(join(file, 'no', 'such'))                                     // nothing to forget: fine
})

// Permission prompts (DECISIONS 56, 2026-12-11): Claude Code's PermissionRequest hook fires as the dialog opens, with
// the tool and its input; Claude's questions (AskUserQuestion) come through it too.
test('a permission request: needs your OK; a question: needs your input', () => {
  assert.equal(activityOf({ hook_event_name: 'PermissionRequest', tool_name: 'Bash', tool_input: { command: 'ls' } }), 'needs_approval')
  assert.equal(activityOf({ hook_event_name: 'PermissionRequest', tool_name: 'AskUserQuestion', tool_input: { questions: [] } }), 'needs_input')
  assert.equal(activityOf({ hook_event_name: 'PermissionRequest' }), 'needs_approval')
})

test('anything else: nothing', () => {
  assert.equal(activityOf({}), null)
  assert.equal(activityOf(null), null)
  assert.equal(activityOf({ hook_event_name: 'Stop' }), null)
})

// Bug, 2026-12-14: a post stamped on a clock 6 hours fast must not stop the same activity being posted again for hours.
test('the clock jumps back after a post: the same activity is posted again', () => {
  const file = join(mkdtempSync(join(tmpdir(), 'gv-activity-clock-')), 'last')
  const fast = 6 * 3600_000 + 1000
  assert.equal(shouldPost(file, 'reading', fast), true)
  assert.equal(shouldPost(file, 'reading', fast - 6 * 3600_000), true)
})

test('since(): a stamp in the future, or none, counts as long ago', async () => {
  const { since } = await import('../src/clock.mjs')
  assert.equal(since(5000, 2000), 3000)
  assert.equal(since(2000, 5000), Infinity)
  assert.equal(since(2000, -Infinity), Infinity)
  assert.equal(since(2000, NaN), Infinity)
})
