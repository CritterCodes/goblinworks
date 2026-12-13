// A9 re-review: the process groups a runner starts of its own (setups, git fetches) recorded in its state folder, so a
// watchdog kill of a hung runner, or a fresh runner after a dead one, stops them too.
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawn } from 'node:child_process'
import { existsSync, mkdtempSync, readdirSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { setGroupsDir, recordGroup, killRecordedGroups, groupsDirOf } from '../src/groups.mjs'
import { runSetup } from '../src/launch.mjs'

const TOP = mkdtempSync(join(tmpdir(), 'gw-groups-'))
const started = []
after(() => { for (const p of started) { try { process.kill(-p, 'SIGKILL') } catch { /* gone */ } } setGroupsDir(null); rmSync(TOP, { recursive: true, force: true }) })
const alive = (pid) => { try { process.kill(pid, 0); return true } catch { return false } }
const until = async (f, ms = 10_000) => { const end = Date.now() + ms; while (!f()) { if (Date.now() > end) throw new Error('timed out'); await new Promise((r) => setTimeout(r, 25)) } }
let k = 0
const group = () => { const c = spawn('sh', ['-c', 'sleep 300 & sleep 300'], { detached: true, stdio: 'ignore' }); started.push(c.pid); return c }

test('the groups folder is in the runner\'s state folder', () => {
  assert.equal(groupsDirOf('/s'), join('/s', 'groups'))
})

test('a recorded group is killed whole, its record removed; done() removes a record; none recorded with no folder set', async () => {
  const dir = join(TOP, `g${k++}`)
  setGroupsDir(dir)
  const a = group(), b = group()
  await until(() => alive(a.pid) && alive(b.pid))
  const doneA = recordGroup(a.pid, 'setup')
  const doneB = recordGroup(b.pid, 'fetch')
  assert.equal(readdirSync(dir).length, 2)
  doneB()
  assert.equal(readdirSync(dir).length, 1)
  assert.equal(killRecordedGroups(dir), 1)
  await until(() => !alive(a.pid))
  assert.ok(alive(b.pid)) // its record was removed: not touched
  assert.equal(readdirSync(dir).length, 0)
  doneA() // already gone: nothing
  setGroupsDir(null)
  assert.doesNotThrow(() => recordGroup(b.pid, 'fetch')())
  process.kill(-b.pid, 'SIGKILL')
})

test('a record whose pid is now another process (its start differs) is not killed, only removed', async () => {
  const dir = join(TOP, `g${k++}`)
  setGroupsDir(dir)
  const c = group()
  await until(() => alive(c.pid))
  recordGroup(c.pid, 'setup')
  const f = join(dir, readdirSync(dir)[0])
  writeFileSync(f, JSON.stringify({ kind: 'setup', start: '1' }))
  assert.equal(killRecordedGroups(dir), 0)
  assert.ok(alive(c.pid))
  assert.ok(!existsSync(f))
  setGroupsDir(null)
})

test('a group whose leader is gone but whose members live on is still killed', async () => {
  const dir = join(TOP, `g${k++}`)
  setGroupsDir(dir)
  const c = spawn('sh', ['-c', 'sleep 300 & echo $!'], { detached: true, stdio: ['ignore', 'pipe', 'ignore'] })
  started.push(c.pid)
  recordGroup(c.pid, 'setup')
  let out = ''; c.stdout.on('data', (b) => { out += b })
  await new Promise((r) => c.on('exit', r))
  await until(() => /\d+/.test(out))
  const member = Number(out.trim())
  assert.ok(alive(member)); assert.ok(!alive(c.pid))
  assert.equal(killRecordedGroups(dir), 1)
  await until(() => !alive(member))
  setGroupsDir(null)
})

test('a setup records its group while it runs, and removes the record when it ends', async () => {
  const dir = join(TOP, `g${k++}`), cwd = join(TOP, `w${k++}`)
  setGroupsDir(dir)
  const { mkdirSync } = await import('node:fs'); mkdirSync(cwd, { recursive: true })
  const p = runSetup({ cwd, command: 'sleep 1', minutes: 1, env: { PATH: process.env.PATH }, log: join(cwd, 'setup.log') })
  await until(() => existsSync(dir) && readdirSync(dir).length === 1)
  const r = await p
  assert.equal(r.ok, true)
  assert.equal(readdirSync(dir).length, 0)
  setGroupsDir(null)
})
