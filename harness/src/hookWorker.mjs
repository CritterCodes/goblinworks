// Runs the guard's decision off the main thread, so bin/guard.mjs can stop it when it takes too long.
import { parentPort, workerData } from 'node:worker_threads'
import { decide } from './hook.mjs'

/**
 * A program run by the main thread in a process group of its own, waited for here (R7 review 3): the main thread kills
 * the whole group at `ms`, and when the hook exits. { status: exit code | 'ENOENT' | 'TIMEOUT' | 'FAILED', out }.
 */
function runDetached(file, args, { cwd, env }, ms) {
  const sab = new SharedArrayBuffer(12 + 65536), head = new Int32Array(sab, 0, 3)
  parentPort.postMessage({ type: 'run', file, args, cwd, env, ms, sab })
  Atomics.wait(head, 0, 0, ms + 2000)                                  // the main thread answers by ms; a margin past it
  if (Atomics.load(head, 0) === 0) return { status: 'TIMEOUT', out: '' }
  const code = Atomics.load(head, 1)
  const out = Buffer.from(new Uint8Array(sab, 12, Atomics.load(head, 2))).toString('utf8')
  return { status: code >= 0 ? code : code === -1 ? 'ENOENT' : code === -2 ? 'TIMEOUT' : 'FAILED', out }
}

try { parentPort.postMessage(decide(workerData, { runDetached })) } catch (e) { parentPort.postMessage({ code: 2, message: `guard: the check failed (${e?.message ?? e}); refusing to be safe.` }) }
