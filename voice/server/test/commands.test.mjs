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
