import { test } from 'node:test'
import assert from 'node:assert/strict'
import { planStart, planRestore } from '../src/home-account.mjs'

const list = (active) => ({ activeAccountNumber: active, accounts: [
  { number: 1, email: 'main@example.org' }, { number: 2, email: 'backup@example.org' } ] })

test('no home account set, or no Claude Swap: nothing to do (one account is fine)', () => {
  assert.deepEqual(planStart(null, ''), { action: 'none', reason: 'no home account set' })
  assert.deepEqual(planStart(null, '1'), { action: 'none', reason: 'Claude Swap not found' })
})

test('home already signed in: start as is', () => {
  assert.deepEqual(planStart(list(1), '1'), { action: 'none', reason: 'home account is active' })
  assert.deepEqual(planStart(list(1), 'main@example.org'), { action: 'none', reason: 'home account is active' })
})

test('another account signed in: switch to home for the start, remember where to go back', () => {
  assert.deepEqual(planStart(list(2), 'main@example.org'), { action: 'switch', to: 1, previous: 2 })
})

test('an unknown home account is refused, not guessed', () => {
  assert.equal(planStart(list(2), 'nobody@example.org').action, 'error')
})

test('restore goes back only if nothing else moved meanwhile', () => {
  assert.deepEqual(planRestore(list(1), 1, 2), { action: 'switch', to: 2 })
  assert.deepEqual(planRestore(list(2), 1, 2), { action: 'none', reason: 'already back on 2' })
  assert.equal(planRestore(list(3), 1, 2).action, 'none')
})
