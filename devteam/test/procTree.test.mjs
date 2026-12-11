// S1e review 1: a stopped session takes its tool processes with it — each in its own process group too — and nothing
// is signalled that is no longer the process it was (a pid given to another).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { treeOf, stopTree, snapshot, startOf } from '../src/procTree.mjs'

const wait = (ms) => new Promise((r) => setTimeout(r, ms))

test('the tree under a process: its descendants by parent id, only while the root is still the process recorded', () => {
  const procs = [
    { pid: 10, ppid: 1, pgrp: 10, start: 's10' }, { pid: 11, ppid: 10, pgrp: 10, start: 's11' },
    { pid: 12, ppid: 11, pgrp: 12, start: 's12' }, { pid: 13, ppid: 12, pgrp: 12, start: 's13' },
    { pid: 20, ppid: 1, pgrp: 20, start: 's20' }, { pid: 21, ppid: 20, pgrp: 10, start: 's21' },
  ]
  assert.deepEqual(treeOf(10, 's10', procs).map((p) => p.pid).sort(), [10, 11, 12, 13])
  assert.deepEqual(treeOf(10, 'other', procs), []) // the pid is another process's now
  assert.deepEqual(treeOf(99, 's99', procs), [])
})

test('stopping a session stops its tool processes, those in their own process group too', async () => {
  // a session (its own group), a tool in that group, and a tool that made a group of its own (setsid)
  const root = spawn('sh', ['-c', 'setsid sleep 300 & sleep 300 & wait'], { detached: true, stdio: 'ignore' })
  await wait(300)
  const start = startOf(root.pid)
  const tree = treeOf(root.pid, start, snapshot())
  assert.ok(tree.length >= 3, `found ${tree.length}`)
  assert.ok(new Set(tree.map((p) => p.pgrp)).size >= 2)
  const done = await stopTree(root.pid, start, { graceMs: 300 })
  assert.ok(done.stopped >= 3)
  await wait(200)
  for (const p of tree) assert.notEqual(startOf(p.pid), p.start, `pid ${p.pid} still runs`)
})

test('a stale record signals nothing', async () => {
  const other = spawn('sleep', ['30'], { detached: true, stdio: 'ignore' })
  await wait(100)
  const done = await stopTree(other.pid, 'not-its-start', { graceMs: 50 })
  assert.equal(done.stopped, 0)
  assert.ok(startOf(other.pid)) // untouched
  process.kill(-other.pid, 'SIGKILL')
})
