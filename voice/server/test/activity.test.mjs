import { test } from 'node:test'
import assert from 'node:assert/strict'
import { activityOf } from '../src/activity.mjs'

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

test('anything else: nothing', () => {
  assert.equal(activityOf({}), null)
  assert.equal(activityOf(null), null)
  assert.equal(activityOf({ hook_event_name: 'Stop' }), null)
})
