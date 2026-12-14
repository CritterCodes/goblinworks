// Time since a stamp, for "is it due yet" checks. A stamp in the future — made while the clock ran fast (BenchGoblin
// once booted 6 hours ahead, its hardware clock read as local time, until NTP set it right; bug 2026-12-14) — counts
// as long ago: due now, never "not for another 6 hours".
/** Milliseconds from `at` to `now`; Infinity when `at` is in the future (or not a time). -Infinity, "never", is Infinity too. */
export const since = (now, at) => {
  const d = now - at
  return Number.isFinite(d) && d >= 0 ? d : Infinity
}
