// Reconnect delays that double up to a ceiling (the same idea as the app's core/Backoff.kt).
export class Backoff {
  constructor({ initialMs = 1000, maxMs = 30000 } = {}) { this.initialMs = initialMs; this.maxMs = maxMs; this.attempts = 0 }
  next() { return Math.min(this.initialMs * 2 ** this.attempts++, this.maxMs) }
  reset() { this.attempts = 0 }
  /** A bridge and its hub on the same machine: a hub restart takes seconds, so never wait long (item 10, 2026-12-11). */
  static LOCAL_HUB = { initialMs: 500, maxMs: 4000 }
  /** A bridge on another machine (the chief's, over Tailscale): the hub or the link may be down for long; don't hammer it. */
  static REMOTE_HUB = { initialMs: 1000, maxMs: 30000 }
}
