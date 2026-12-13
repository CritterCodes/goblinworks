// Shared by the hub's network tests (2026-12-11): wait for a condition instead of a fixed sleep (a loaded machine made
// pause(20) too short), and close every server a test started even when an assertion throws (else the file hung).
import { afterEach } from 'node:test'

export const pause = ms => new Promise(r => setTimeout(r, ms))

/** Resolves with the first truthy value of `pred()` (polled); fails after `ms` with `what` in the message. */
export async function until(pred, what = 'a condition', ms = 5000) {
  const end = Date.now() + ms
  for (;;) {
    const v = await pred()
    if (v) return v
    if (Date.now() > end) throw new Error(`timed out waiting for ${what}`)
    await pause(5)
  }
}

/**
 * Every frame a phone sent before this has been handled by the hub (its frames are handled in order): a `usage?`
 * round trip, which changes nothing. Waits on the phone's `frames` list.
 */
export async function sync(p) {
  const n = p.frames.length
  p.send(JSON.stringify({ type: 'usage?' }))
  await until(() => p.frames.slice(n).some(f => f.type === 'usage'), 'the hub to catch up')
}

const open = new Set()
/** Closed after the test, whatever happened in it (closing twice is harmless). */
export function closeAfter(srv) { open.add(srv); return srv }
afterEach(async () => {
  for (const s of [...open]) { open.delete(s); try { await s.close() } catch {} }
})
