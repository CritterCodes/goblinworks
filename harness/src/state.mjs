// State files written whole or not at all. Why: a state file written in place and killed mid-write was left as
// broken JSON, read back as empty, and the work it remembered was done again. So: write a temp file beside it, sync
// it, rename it over (atomic on one disk); a file that cannot be read is said to be broken, never read as empty.
// Limits: a temp file left by a kill between write and rename stays (named <file>.<pid>.<random>.tmp; safe to delete).
import { closeSync, fchmodSync, fsyncSync, mkdirSync, openSync, readFileSync, renameSync, rmSync, statSync, writeFileSync } from 'node:fs'
import { dirname } from 'node:path'

/** Writes value as JSON to a temp file beside `file`, then renames it over: a reader sees the old whole or the new.
 *  An existing file keeps its permissions. */
export function writeState(file, value, indent) {
  const text = JSON.stringify(value, null, indent)                     // throws before anything is written
  if (text === undefined) throw new TypeError('writeState: value has no JSON form')
  mkdirSync(dirname(file), { recursive: true })
  let mode = 0o644
  try { mode = statSync(file).mode & 0o777 } catch { /* a new file */ }
  const tmp = `${file}.${process.pid}.${Math.random().toString(36).slice(2)}.tmp`
  try {
    const fd = openSync(tmp, 'w', mode)
    try { fchmodSync(fd, mode); writeFileSync(fd, text); fsyncSync(fd) } finally { closeSync(fd) }   // exact mode, whatever the umask
    renameSync(tmp, file)
    try { const d = openSync(dirname(file), 'r'); try { fsyncSync(d) } finally { closeSync(d) } } catch { /* not every system syncs a folder */ }
  } catch (e) { rmSync(tmp, { force: true }); throw e }
}

/** { state: 'ok', value } | { state: 'missing' } | { state: 'broken', why }: a broken file is said, never read as empty. */
export function readState(file) {
  let text
  try { text = readFileSync(file, 'utf8') } catch (e) {
    if (e.code === 'ENOENT') return { state: 'missing' }
    return { state: 'broken', why: `${file} cannot be read: ${e.message}` }
  }
  try { return { state: 'ok', value: JSON.parse(text) } } catch (e) {
    return { state: 'broken', why: `${file} is not whole JSON (${e.message}); look at it, then fix or remove it` }
  }
}
