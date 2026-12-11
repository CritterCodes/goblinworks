// Runs the guard's decision off the main thread, so bin/guard.mjs can stop it when it takes too long.
import { parentPort, workerData } from 'node:worker_threads'
import { decide } from './hook.mjs'
try { parentPort.postMessage(decide(workerData)) } catch (e) { parentPort.postMessage({ code: 2, message: `guard: the check failed (${e?.message ?? e}); refusing to be safe.` }) }
