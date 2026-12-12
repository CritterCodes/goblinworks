import { test } from 'node:test'
import assert from 'node:assert/strict'
import { parseCommand, matchSession } from '../src/commands.mjs'

const names = ['demo', 'goblinworks', 'dev-tools']

test('switching by name, as speech-to-text writes it', () => {
  assert.deepEqual(parseCommand('Switch to Demo', names), { cmd: 'switch', session: 'demo' })
  assert.deepEqual(parseCommand('switch to dimo.', names), { cmd: 'switch', session: 'demo' })
  assert.deepEqual(parseCommand('go to goblin works', names), { cmd: 'switch', session: 'goblinworks' })
  assert.deepEqual(parseCommand('switch over to the dev tools session', names), { cmd: 'switch', session: 'dev-tools' })
})

test('jump, back and list', () => {
  assert.deepEqual(parseCommand('Go there', names), { cmd: 'jump' })
  assert.deepEqual(parseCommand('go back', names), { cmd: 'back' })
  assert.deepEqual(parseCommand('Which sessions are there?', names), { cmd: 'list' })
  assert.deepEqual(parseCommand('list sessions', names), { cmd: 'list' })
})

test('ordinary requests go to Claude', () => {
  assert.equal(parseCommand('switch to the dev branch', names), null)
  assert.equal(parseCommand('go to the settings file and fix the typo on line twelve', names), null)
  assert.equal(parseCommand('run the tests', names), null)
  assert.equal(parseCommand('switch to', names), null)
})

test('matchSession does not guess between two close names', () => {
  assert.equal(matchSession('demo', ['demo', 'dema']), 'demo')
  assert.equal(matchSession('demu', ['demi', 'dema']), null)
  assert.equal(matchSession('', names), null)
})

test('conversation mode on and off by voice', () => {
  assert.deepEqual(parseCommand("Let's talk", names), { cmd: 'conversation', on: true })
  assert.deepEqual(parseCommand('start a conversation', names), { cmd: 'conversation', on: true })
  assert.deepEqual(parseCommand('End the conversation.', names), { cmd: 'conversation', on: false })
  assert.deepEqual(parseCommand("that's all", names), { cmd: 'conversation', on: false })
  assert.equal(parseCommand("let's talk about the signup form", names), null)
})

// ---- "Bolin, …" by voice (DECISIONS 66): words for the chief, from any session ----

const chief = { chief: 'bolin' }
const toChief = text => ({ cmd: 'chief', text })

test('"Bolin, …", "tell / hey / ask Bolin …" and "Bolin can you / could you / please …" at the start go to the chief, as said', () => {
  for (const t of ['Bolin, how are the builders doing?', 'Tell Bolin the migration is done and the builders can go back on now please',
    'hey Bolin what failed overnight', 'Hey, Bolin. Anything new?', 'tell bolin: pause the night shift', 'Bolin.',
    'ask Bolin why the runner stopped', 'Bolin can you check the runner', 'bolin could you look at the alerts', 'Bolin please pause the night shift'])
    assert.deepEqual(parseCommand(t, names, chief), toChief(t), t)
  // speech-to-text's near misses, after "hey" or "tell"
  assert.deepEqual(parseCommand('hey Bolan what broke', names, chief), toChief('hey Bolan what broke'))
  assert.deepEqual(parseCommand('tell Bolen the runner is back', names, chief), toChief('tell Bolen the runner is back'))
})

test('sentences that only mention Bolin are not captured', () => {
  for (const t of ['can you tell Bolin the build is fixed', 'the build is fixed, tell Bolin', "Bolin's machine is offline again",
    'Bolin is wrong about the runner', 'ask the session what Bolin said', 'hey can you look at what Bolin flagged',
    'Bolin said the runner was down', 'go back', 'tell Colin about it', 'bowling tonight?',
    // the review's ordinary talk (2026-12-12): his bare name, no comma, no direct address
    'Bolin should restart the runner', 'Bolin will handle the alerts', 'Bolin gets too many alerts',
    'Bolin the heartbeat is broken', 'bolin check the runner'])
    assert.notEqual(parseCommand(t, names, chief)?.cmd, 'chief', t)
  // and with no chief on the hub, nothing is
  assert.equal(parseCommand('Bolin, how are the builders?', names), null)
  assert.equal(parseCommand('Bolin, how are the builders?', names, { chief: null }), null)
  // the other commands still work beside it
  assert.deepEqual(parseCommand('go back', names, chief), { cmd: 'back' })
})
