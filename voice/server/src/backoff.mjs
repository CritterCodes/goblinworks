// Reconnect delays that double up to a ceiling (the same idea as the app's core/Backoff.kt).
export class Backoff {
  constructor({ initialMs = 1000, maxMs = 30000 } = {}) { this.initialMs = initialMs; this.maxMs = maxMs; this.attempts = 0 }
  next() { return Math.min(this.initialMs * 2 ** this.attempts++, this.maxMs) }
  reset() { this.attempts = 0 }
}
