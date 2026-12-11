// Claude Swap (optional): every session starts in the home account.
//
// Claude Swap switches the whole machine's sign-in when an account runs low. A Remote Control session registers in
// the account signed in when it starts and stays there, whichever account's usage it runs on later. So a session
// started while a backup account is signed in shows up in the backup account (that is how sessions were lost from the
// main account on 2026-12-04). The fix: for the few seconds of a start, sign in as the home account, then go back.
// With one account, or without Claude Swap, this does nothing.

/** What to do before starting a session. `list` is `cswap list --json` (null when Claude Swap isn't there). */
export function planStart(list, home) {
  if (!home) return { action: 'none', reason: 'no home account set' }
  if (!list) return { action: 'none', reason: 'Claude Swap not found' }
  const acct = (list.accounts || []).find(a => String(a.number) === String(home) || a.email === home)
  if (!acct) return { action: 'error', reason: `home account "${home}" is not one of Claude Swap's accounts` }
  if (Number(list.activeAccountNumber) === Number(acct.number)) return { action: 'none', reason: 'home account is active' }
  return { action: 'switch', to: Number(acct.number), previous: Number(list.activeAccountNumber) }
}

/** After the session registered: go back to where we were, unless something else switched meanwhile. */
export function planRestore(list, home, previous) {
  const active = Number(list?.activeAccountNumber)
  if (active === Number(home)) return { action: 'switch', to: Number(previous) }
  if (active === Number(previous)) return { action: 'none', reason: `already back on ${previous}` }
  return { action: 'none', reason: `account ${active} is active now; leaving it` }
}
