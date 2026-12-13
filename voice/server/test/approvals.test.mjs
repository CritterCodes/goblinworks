// Permission prompts and Claude's questions (DECISIONS 56): what they say, and whether the pane still shows them.
// The panes are Claude Code 2.1.337's own dialogs, captured 2026-12-11 (paths changed to /home/user/demo).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { promptOf, sanitizePrompt, paneShows, parsePane, keysFor, wirePrompt, samePrompt, spokenPrompt, dialogText } from '../src/approvals.mjs'

const pane = n => readFileSync(new URL(`./fixtures/pane-${n}.txt`, import.meta.url), 'utf8')
const permission = (tool_name, tool_input) => promptOf({ hook_event_name: 'PermissionRequest', tool_name, tool_input })

test('a permission request says the tool and what it will do', () => {
  assert.deepEqual(permission('Bash', { command: 'ls -la /home/user/demo | head -3', description: 'List' }),
    { kind: 'approval', tool: 'Bash', detail: 'ls -la /home/user/demo | head -3', match: 'ls -la /home/user/demo | head -3' })
  assert.deepEqual(permission('Write', { file_path: '/home/user/demo/notes.txt', content: 'hello' }),
    { kind: 'approval', tool: 'Write', detail: '/home/user/demo/notes.txt', match: 'notes.txt' })
  assert.equal(permission('WebFetch', { url: 'https://example.com/x', prompt: 'p' }).detail, 'https://example.com/x')
  assert.equal(permission('mcp__x__y', { a: 1 }).detail, '{"a":1}')
  assert.equal(permission('Bash', { command: 'x'.repeat(2000) }).detail.length, 600)
  assert.equal(promptOf({ hook_event_name: 'PreToolUse', tool_name: 'Bash', tool_input: {} }), null)
  assert.equal(promptOf(null), null)
})

test('a question with one choice to make: its options; more than that: none (the phone opens the chat)', () => {
  const one = { questions: [{ question: 'Which colour do you like?', header: 'Colour', multiSelect: false,
    options: [{ label: 'Red', description: 'r' }, { label: 'Green' }, { label: 'Blue' }] }] }
  assert.deepEqual(permission('AskUserQuestion', one),
    { kind: 'question', tool: 'AskUserQuestion', question: 'Which colour do you like?', options: ['Red', 'Green', 'Blue'] })
  const two = { questions: [one.questions[0], { question: 'Fruits?', multiSelect: true, options: [{ label: 'Apple' }] }] }
  assert.deepEqual(permission('AskUserQuestion', two).options, [])
  const many = { questions: [{ ...one.questions[0], multiSelect: true }] }
  assert.deepEqual(permission('AskUserQuestion', many).options, [])
})

test('a prompt posted to the hub keeps only what it knows', () => {
  assert.equal(sanitizePrompt({ kind: 'other' }), null)
  assert.equal(sanitizePrompt('x'), null)
  assert.deepEqual(sanitizePrompt({ kind: 'question', question: 'Q?', options: ['a', '', 3, 'b'], extra: 1 }),
    { kind: 'question', tool: null, question: 'Q?', options: ['a', '3', 'b'] })
  const w = wirePrompt({ id: 'a-1', kind: 'approval', tool: 'Bash', detail: 'ls', match: 'ls' })
  assert.deepEqual(w, { id: 'a-1', kind: 'approval', tool: 'Bash', detail: 'ls' })
  assert.ok(samePrompt({ kind: 'approval', tool: 'Bash', detail: 'ls' }, { kind: 'approval', tool: 'Bash', detail: 'ls', match: 'ls' }))
  assert.ok(!samePrompt({ kind: 'approval', tool: 'Bash', detail: 'ls' }, { kind: 'approval', tool: 'Bash', detail: 'pwd' }))
  assert.equal(spokenPrompt('demo', { kind: 'approval' }), 'demo needs your OK.')
  assert.equal(spokenPrompt('demo', { kind: 'question' }), 'demo is asking you something.')
})

test('the pane shows the permission dialog it is about, and only that one', () => {
  const bash = permission('Bash', { command: 'ls -la /home/user/demo | head -3' })
  assert.equal(paneShows(pane('bash'), bash), true)
  assert.equal(paneShows(pane('bash'), permission('Bash', { command: 'rm -rf /home/user/demo' })), false)
  assert.equal(paneShows(pane('bash'), permission('Write', { file_path: '/x/notes.txt' })), false)
  const write = permission('Write', { file_path: '/home/user/demo/notes.txt', content: 'hello' })
  assert.equal(paneShows(pane('write'), write), true)
  assert.equal(paneShows(pane('write'), bash), false)
  // the dialog gone (the prompt answered in the terminal, or the turn moved on): no
  assert.equal(paneShows(readFileSync(new URL('./fixtures/idle-prompt.txt', import.meta.url), 'utf8'), bash), false)
  assert.equal(paneShows('', bash), false)
  // a question's dialog is not a permission
  assert.equal(paneShows(pane('ask'), { kind: 'approval', tool: 'Bash', match: null }), false)
})

test('the pane shows the question, with its options numbered as the phone has them', () => {
  const q = { kind: 'question', question: 'Which colour do you like?', options: ['Red', 'Green', 'Blue'] }
  assert.equal(paneShows(pane('ask'), q), true)
  assert.equal(paneShows(pane('ask'), { ...q, options: ['Green', 'Red', 'Blue'] }), false)
  assert.equal(paneShows(pane('ask'), { ...q, question: 'Which fruit?' }), false)
  assert.equal(paneShows(pane('bash'), q), false)
  // two questions: shown (it is there), with no options to pick from the phone
  assert.equal(paneShows(pane('ask2'), { kind: 'question', question: 'Which colour do you like?', options: [] }), true)
})

// Review 1 (2026-12-11): a command that only starts the same, or a tool with nothing to match, passed the check.
test('the whole first line of a command must be on screen; without strict, the dialog alone', () => {
  const other = permission('Bash', { command: 'ls -la /home/user/demo | head -3 && rm -rf /home/user/demo' })
  assert.equal(paneShows(pane('bash'), other), false)
  assert.equal(paneShows(pane('bash'), other, { strict: false }), true)
  assert.equal(permission('Bash', { command: 'x'.repeat(500) }).match.length, 200)
  assert.ok(!permission('Bash', { command: 'x'.repeat(500) }).match.endsWith('…'))
})

test('the dialog as text: the same while it is up, different for another', () => {
  assert.equal(dialogText(pane('bash')), dialogText(pane('bash')))
  assert.notEqual(dialogText(pane('bash')), dialogText(pane('write')))
  assert.equal(dialogText(readFileSync(new URL('./fixtures/idle-prompt.txt', import.meta.url), 'utf8')), null)
  assert.equal(dialogText(null), null)
})

test('a long option label (clipped by the hub, or wrapped on screen) still matches', () => {
  const long = 'Green, the colour of the goblin and of most of the leaves in the garden in summer, and more'
  const screen = pane('ask').replace('2. Green', `2. ${long.slice(0, 60)}`)
  const q = sanitizePrompt({ kind: 'question', question: 'Which colour do you like?', options: ['Red', long, 'Blue'] })
  assert.ok(q.options[1].endsWith('…'))
  assert.equal(paneShows(screen, q), true)
  assert.equal(paneShows(pane('ask'), q), false)
})

test('a dialog read from the pane alone (no hook said what it is)', () => {
  assert.deepEqual(parsePane(pane('bash')), { kind: 'approval', tool: 'Bash command', detail: 'ls -la /home/user/demo | head -3', match: 'ls -la /home/user/demo | head -3' })
  assert.deepEqual(parsePane(pane('write')), { kind: 'approval', tool: 'Create file', detail: '1 hello', match: '1 hello' })
  assert.equal(parsePane(pane('ask')), null)
  assert.equal(parsePane(readFileSync(new URL('./fixtures/idle-prompt.txt', import.meta.url), 'utf8')), null)
})

test('the keys: 1 approves once, Escape denies, a digit picks an option', () => {
  const a = { kind: 'approval' }
  assert.deepEqual(keysFor(a, 'approve'), ['1'])
  assert.deepEqual(keysFor(a, 'deny'), ['Escape'])
  assert.equal(keysFor(a, 2), null)
  const q = { kind: 'question', options: ['Red', 'Green'] }
  assert.deepEqual(keysFor(q, 2), ['2'])
  assert.deepEqual(keysFor(q, 'deny'), ['Escape'])
  assert.equal(keysFor(q, 3), null)
  assert.equal(keysFor(q, 'approve'), null)
  assert.equal(keysFor(null, 'approve'), null)
})
