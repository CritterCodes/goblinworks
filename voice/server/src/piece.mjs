// Starting an optional piece of the hub (the dev team's request API): one that fails — a bad setting of its own
// included — is left off and said in one line of the log, and the voice hub goes on without it (never stopped: under
// systemd that would be a restart loop with voice down).
/** `start()`'s result, or null when it failed (said in one line through `log`). */
export async function startPiece(start, log, what = 'request API') {
  try { return await start() } catch (e) {
    log(`${what} off: ${String(e?.message ?? e).split('\n')[0]}`)
    return null
  }
}
