# Incident, 2026-12-10: every Remote Control session disconnected

**Kind:** descriptive — what happened and why, as of 2026-12-10.

**Reported by the owner, 2026-12-10 ~10:00:** *"All my sessions disconnected"*
**Status:** fixed at 10:03. The cause stays in place; since the afternoon the hub heals dropped links itself (below).

## Summary

At 09:52 Claude Swap moved BenchGoblin from **account 1 (main)** to **account 2 (backup)**. When the signed-in account
changes, Claude Code drops **every** Remote Control link on the machine. So every session vanished from the Claude app.
The sessions themselves kept running, and talking to them through the glasses kept working.

The switch was not needed. Account 1 was at 51 % of its 5-hour limit and 67 % of its weekly limit, below the 90 % switch
point. Claude Swap had simply lost its view of account 1's usage for a few minutes and moved to be safe.

## Timeline (BenchGoblin's clock)

| Time | What happened |
|---|---|
| 00:17–00:19 | The same blind spot happened overnight: Claude Swap could not read account 1's usage ("rate-limited"). It stayed, because account 2 had no fresh reading either. |
| ~09:44 | Claude Swap's usage check for account 1 starts being refused again ("usage refresh rate-limited"). |
| 09:50, 09:51 | Claude Swap counts the blind minutes: 1 of 3, 2 of 3. |
| **09:52** | **3 of 3: it switches account 1 → account 2** (trigger "active-stale"). Account 2 had a fresh reading this time. |
| 09:52 | Every Remote Control session on the machine shows: *"Remote Control disconnected — signed-in claude.ai account or organization changed on this machine."* |
| 10:02 | The three older Remote Control services (another project's, Dev, Goblinworks) re-register themselves, under account 2. |
| ~10:00 | The owner reports it. |
| 10:02–10:03 | Fixed (below). |
| 10:07 | Claude Swap reads account 1 normally again: 67 % weekly, no switch. |

## Why it happened

1. **Claude Swap switches the whole machine.** It rewrites Claude Code's sign-in for every program on BenchGoblin.
2. **Remote Control is tied to the signed-in account.** When it changes, Claude Code ends the Remote Control link of every
   running session. The session keeps working in its terminal, but the Claude app can no longer reach it.
3. **Claude Swap left without needing to.** It reads each account's usage every minute. When Anthropic refuses that reading
   (a rate limit on the usage check, not on Claude itself), Claude Swap treats the account as unknown. After 3 unknown
   minutes it moves to an account it can see (its "active-stale" rule). 3 minutes was too short for a blip.

## A correction

On 2026-12-09 I told the owner that a Remote Control session stays in the account it started in while borrowing the other
account's usage. **That was wrong.** It holds only while the account never changes: any switch drops the link.

What this means for the owner's wish (DECISIONS 13: *"all my sessions in my main account … any other … is just extra
usage"*): the voice side does work across a switch. The Claude app view does not, until the machine is back on
account 1, or until each session reconnects under the other account.

## What was done

1. **Switched BenchGoblin back to account 1:** `cswap switch 1`.
2. **Made Claude Swap more patient:** `autoswitch.unhealthyTicks` from 3 to **20**. It now waits 20 blind minutes, not 3,
   before moving. Undo with `cswap config set autoswitch.unhealthyTicks 3`.
   - The cost: if account 1 truly runs out during a blind spot, Claude Swap moves up to 20 minutes later than before.
3. **Reconnected Remote Control** in the three voice sessions (the other project's, `goblinworks`, `fix-session`) by running
   `/remote-control` in each. All three are back in account 1. the other project's session and `fix-session` got new links;
   `goblinworks` kept its link.
4. **Restarted the voice hub,** so the phone picks up the new links. Sessions keep running across a hub restart.

Not touched: the three older Remote Control services. They re-registered under **account 2** at 10:02 and are still
there.

## Fixed afterwards (2026-12-10, the goblinworks session, on the owner's "Read and fix this")

- **The hub now reconnects dropped links itself** (`voice/server/src/rclink.mjs`, run every minute from `hubd.mjs`):
  - It follows each running voice session's transcript as it grows. Claude Code writes `Remote Control disconnected …`
    when the link drops and `/remote-control is active` when it is back. Only a drop that says **the account or
    organization changed** counts: a link ended from the app, or a sign-in that expired, is left alone.
  - On the home account (`GOBLIN_VOICE_HOME_ACCOUNT`, checked with `cswap list --json`), it types `/remote-control` into
    the session's own tmux pane, only when the screen shows its empty, idle prompt. Typing it into a live link opens a
    menu whose first choice is "Disconnect", so it never types into a turn, a menu or a dialog. At most 2 tries, 5 minutes
    apart. If the link is still down after those, or after 15 minutes for any reason (never at an empty prompt, busy, not
    in its own pane; counted from when the machine is home again), it tells the owner once to run `/remote-control` himself.
  - On another account it tells the owner once, in his ear and on the phone, and reconnects when the home account is back.
  - Account unknown (Claude Swap not answering): it waits, and says so in the hub's log.
  - While a session start borrows the home account (`bin/home-account.mjs`), every link on the machine drops; the hub
    waits until the switch back is done, and 2 minutes more, before it acts.
  - Known limit: a session whose conversation changes (`/clear`, `/resume`) drops out of the check until it restarts.
- Tests: `voice/server/test/rclink.test.mjs`. Reviewed with fresh eyes; the first review's findings are fixed. Item 1
  below is done.

## A second problem the same day: two sessions tangled into one

**Reported by the owner, 2026-12-10 ~16:10:** *"our sessions got all fucked up. This session WT test was originally Voice
Goblin Works and now they're all tangled together. We need to keep that from happening in the future."*

**What happened.** At 04:29 the goblinworks voice session tested the launcher (`bin/voice-session.sh start wttest`) with a
stand-in for Claude. A voice session's environment carries its own settings (`GOBLIN_VOICE_SESSION_STATE`,
`GOBLIN_VOICE_PROJECT_DIR`), and the launcher took them over the test's: it started "wttest" in the goblinworks folder,
on **the goblinworks session's own conversation**. That started a second Claude on the same conversation, named
"Voice · wttest". The goblinworks session was cut off, and its title stayed "Voice · wttest" (the Claude app's "WT test")
until it restarted at 14:51. Only this session was affected: the transcripts of the other project's session and fix-session carry only their
own names.

**Fixed so it cannot happen again** (`voice/server/bin/voice-session.sh`):
- A session's folders and conversation come from its own name. A session's settings in the environment count only when
  they name that same session, and the launcher no longer hands one session's settings to another through tmux.
- One conversation, one Claude: before starting Claude, the launcher checks Claude Code's records of running sessions
  (with the process's start time, so a reused process number does not count); if the conversation is already running
  anywhere, it does not start a second copy, checks again each minute, and after about 2 minutes tells the owner once.
- The tmux server's own environment (every later session's default) no longer carries one session's settings or the
  caller's Claude Code settings.
- Tests: `voice/server/test/launcher-identity.test.mjs`. Both fail on the old launcher and pass on the new one.

## What is left

1. ~~**The hub should notice a dropped link and handle it by itself.**~~ Done (above).
2. **A real switch will still drop the links.** When account 1 truly runs out, Claude Swap has to switch, and Claude Code
   will drop the Remote Control links. Item 1 makes that visible and self-healing; it cannot prevent it.
3. **Claude Swap 1.5.0 is out** (1.4.0 is installed). Its notes have not been checked for a fix to this blind-spot rule.
4. ~~**The three older Remote Control services**~~ Stopped and turned off at boot on 2026-12-10 (the owner: *"Yeah I guess you can stop them."*): `claude-remote`, `claude-remote-dev`, `claude-remote-goblinworks`. Undo with `systemctl --user enable --now <name>`. They are registered in account 2. They should be restarted while account 1
   is signed in, or stopped if the voice sessions replace them.

## Questions for the owner

1. ~~Which session should build the self-reconnect (item 1)?~~ The goblinworks session, on the owner's *"Read and fix this"* (2026-12-10).
2. ~~The three older Remote Control services: restart them on account 1, or stop them?~~ Stop them (2026-12-10).
