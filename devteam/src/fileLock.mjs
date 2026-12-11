// A lock file for a store with one writer (the hub): held for as long as the store is open, so a second process on the
// same file fails at the start instead of losing the first one's writes. Shared by the request store and the answer store.
//
// The lock is made whole before it appears (written to a file of our own, then linked: never seen empty). A dead
// holder's lock is taken over by one process only: it claims a numbered marker named for that lock file's inode (a
// link: one wins each number; a marker whose maker died is never removed, the next number is claimed instead), checks
// again that the lock is still that file and its holder still gone, and renames its own file over it in one step — the
// lock is never missing. Only then, when no one can pass that check any more, the winner clears that inode's markers.
//
// Limits: the holder is checked by pid only — a pid the system gave to another process keeps an old lock until it is
// removed by hand (the error says which file).
import { closeSync, linkSync, openSync, readdirSync, readFileSync, renameSync, rmSync, statSync, writeSync } from 'node:fs'
import { dirname } from 'node:path'
import { randomBytes } from 'node:crypto'

const locked = (message) => { throw Object.assign(new Error(message), { code: 'locked' }) }

export function lockHolder(lock) {
  try { return Number.parseInt(readFileSync(lock, 'utf8'), 10) || null } catch { return null }
}
const pause = (ms) => Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms)
function alive(pid) {
  try { process.kill(pid, 0); return true } catch (e) { return e.code === 'EPERM' }
}

/** Takes `lock` for `path` (the file it guards) in this process, or throws (code 'locked') saying who holds it. */
export function takeLock(lock, path) {
  const self = { lock, path, locked: false }
  const mine = `${self.lock}.${process.pid}.${randomBytes(4).toString('hex')}`
  const fd = openSync(mine, 'wx', 0o600)
  try { writeSync(fd, String(process.pid)) } finally { closeSync(fd) }
  try {
    for (let i = 0; i < 200; i++) {
      try { linkSync(mine, self.lock); self.locked = true; return } catch (e) { if (e.code !== 'EEXIST') throw e }
      let ino
      try { ino = statSync(self.lock).ino } catch (e) { if (e.code === 'ENOENT') continue; throw e }
      const pid = lockHolder(self.lock)
      if (pid === process.pid) locked(`${self.path} is already open in this process.`)
      if (pid && alive(pid)) locked(`Another process (pid ${pid}) has ${self.path} open; one hub per project. If it is not a hub, remove ${self.lock}.`)
      const prefix = `${self.lock}.takeover.${ino}.`
      let marker = null
      for (let k = 0; k < 64 && !marker; k++) {
        try { linkSync(mine, `${prefix}${k}`); marker = `${prefix}${k}` } catch (e) {
          if (e.code !== 'EEXIST') throw e
          const taker = lockHolder(`${prefix}${k}`)
          if (taker && alive(taker)) break // a live process is taking it over: wait, then look again
        }
      }
      if (!marker) { pause(20); continue }
      let still = false
      try { still = statSync(self.lock).ino === ino } catch { /* gone: link again */ }
      const now = lockHolder(self.lock)
      if (still && !(now && alive(now))) {
        renameSync(mine, self.lock)
        self.locked = true
        const dir = dirname(self.lock)
        for (const f of readdirSync(dir)) if (`${dir}/${f}`.startsWith(prefix)) rmSync(`${dir}/${f}`, { force: true })
        return
      }
      rmSync(marker, { force: true }) // ours, by its number: the lock moved on meanwhile
    }
    locked(`Could not take ${self.lock}.`)
  } finally { rmSync(mine, { force: true }) }
}

/** Lets go of `lock` if this process holds it. */
export function releaseLock(lock) {
  if (lockHolder(lock) === process.pid) rmSync(lock, { force: true })
}
