# Goal: Bolin, the always-on Chief of Staff, with his own place in the app

**Kind:** plan
**Status:** approved 2026-12-11 (DECISIONS 64: *"do it"*); in use. As of 2026-12-13 jobs 1 and 2 are built, reviewed
and merged into the voice branch (`work/2026-12-11-voice-qol`; app 0.29.2), job 3 runs on his machine but is not in
this repository, and the owner uses him (job 4). Next for him: the hub's event history (DECISIONS 82, READY R9,
being built); his village as the app's world (DECISIONS 83, R10) is built in app 0.30.0, not merged yet.

**Why:** the owner, 2026-12-11, about Bolin (IDEAS 12): *"I want him to be my second in command … keeping things healthy …
problems being caught as soon as they're happening"*; then *"no I want to make him always on"* and *"yes chief of staff"*
(DECISIONS 63, 64).

## What exists today (2026-12-13)

- **Bolin's machine** (DECISIONS 63, 67, 68): a small board on the owner's private network. On it: a heartbeat (main
  machine and hub up?), the rule-only watcher (`voice/server/src/watch.mjs`, DECISIONS 62) reading the main machine
  through a read-only SSH window, alerts through ntfy, his always-on Claude Code session, and his workshop. None of that
  glue is in the repo yet (the owner's machine notes hold it).
- **The hub** (job 1, `voice/server/README.md` *The chief*): his bridge joins from his machine with his own token; his
  tools `ask_session`, `propose_to_session`, `sessions_now`, `nudge_session`, `note_day`, `brief` and `usage`; every
  session's `tell_bolin`; his live line from his hooks; his day and his briefs kept on the hub.
- **The app** (job 2, `voice/android/README.md` *The map*): the world is home, with Chat · Bolin · Ops floating over it
  (DECISIONS 78, replacing the bar of 64 and 77); his sheet is Chat | Today | Briefs, with a mic; his proposals wait in
  Ops' *Needs you* for Approve / Deny; his goblin is in the world.
  Before 2026-12-11 the hub took bridges only from its own machine and the app had three plain tabs (DECISIONS 60).

## Decided

- Bolin is the **Chief of Staff**, a **live Claude session on his machine, always on**, keeping context; the owner talks to
  him in the app; **alerts go to him first** and he decides what reaches the owner; **sessions can tell him things**, so
  he knows the why (DECISIONS 64).
- He is **not a session in the sidebar**: he has a **place in the bottom nav**, which is **redesigned**: a floating bar with
  a raised goblin in the middle, **Chat · Dashboard · [Bolin] · Waiting · Projects**; Projects = every project and its
  sessions, each with what it is doing now (DECISIONS 64). That bar was replaced by the owner on 2026-12-13: first by
  Chat · Inbox · Bolin · Project (DECISIONS 77), then by the world with Chat · Bolin · Ops (DECISIONS 78).

## To decide (later, one at a time, never by Claude)

- What Bolin may **do** beyond reading and telling (start a fix, nudge a session, pause a runner): the owner's limits
  (IDEAS 12, "start fixes within limits he sets"). Until he sets them: Bolin reads, explains, tells sessions and the owner,
  asks sessions questions (DECISIONS 65), and changes nothing. DECISIONS 66 (2026-12-12) adds small safe requests to
  sessions and plans that wait for the owner's OK (below, job 1).

## Developer calls (Claude's, overrulable)

1. **How Bolin joins the hub:** his session's bridge connects from his machine over Tailscale. The hub accepts a remote
   bridge only for one configured name (`GOBLIN_CHIEF_SESSION`, e.g. `bolin`), from configured addresses, with its own
   token (`GOBLIN_CHIEF_TOKEN`, not the phones' token); every other bridge stays loopback-only. Failing tests first
   (sign-in and tokens, CLAUDE.md).
2. **The hub treats that session as the chief:** left out of the session list (so not in the sidebar or Projects), shown
   on the Bolin tab; the phone talks to him with the same say/reply frames, addressed to his name.
3. **Sessions tell Bolin** through one new bridge tool, `tell_bolin` (a line, from the session's name), delivered to him
   as a channel message. He keeps what matters in his own notes file.
4. **Alerts go to him first:** the watcher on his machine hands each new alert to his session; he decides whether to tell
   the owner (by `reply`, which reaches the app, and ntfy for anything urgent). The heartbeat stays direct to ntfy (it
   must work when the main machine is down).
5. **Always on:** his Claude runs in tmux under a systemd service on his machine, restarted if it exits, resuming its
   last conversation; his role, rules and tools are in his own `CLAUDE.md` there. Idle costs nothing; he spends tokens
   only on messages and alerts.
6. **The nav:** a floating rounded bar over the content, four tabs with icon + label, the goblin raised in the centre
   (the static head art; his animation stays parked, DECISIONS 60); the goblin shows a dot when Bolin has something new.

## The build, in order (each job reviewed by a fresh agent, fixed until clean)

1. **Hub: the chief session** — remote bridge for the one name, its token and addresses (tests first); the chief left out
   of the session list and given to the app as `chief`; `tell_bolin` for every session.
   **Built 2026-12-12; reviewed, fixed and merged** (branch `work/2026-12-12-chief-hub`): who may open `/bridge` in
   `voice/server/src/auth.mjs` (`bridgeAccess`), settings in `src/config.mjs` (`loadChief`, `bridgeSettings`), the
   chief in `src/hub.mjs` (`chief` frame, `tell`), the bridge's `tell_bolin` and remote hub in `src/bridge.mjs` and
   `src/link.mjs`; tests `voice/server/test/chief.test.mjs`; how to set it up: `voice/server/README.md` "The chief".
   Claude's calls in it (overrulable): a `tell_bolin` while he is away is kept for him (the outbox, up to an hour),
   not refused; the hub keeps no turn state for him (his Stop hook never reaches it); `lastActivity` is when he last
   answered; `tell_bolin` is allowed without a prompt by default. Review fixes (2026-12-12): sessions' lines are marked
   as such (not the owner's words) and his instructions say so, and that `[alert]` lines are his watcher's; bridges are
   pinged and a silent remote hub is dropped; his chat is left out of phone search; `{type:"chief", name:null}` when
   there is no chief.
   **He may ask sessions questions** (DECISIONS 65; the owner, 2026-12-12, option A: *"a i need him to get caught up on [another
   project]"*): `ask_session`, his bridge only; sessions answer with `tell_bolin` and change nothing for it; built
   2026-12-12 on `work/2026-12-12-chief-ask` (`voice/server/src/bridge-tools.mjs`, `src/hub.mjs` `ask`; a session's turn
   for a question is never read to the owner, `src/transcript.mjs`). Reviewed, fixed and merged.
   **His upgrades** (DECISIONS 66, 2026-12-12: *"I want all of it. plus a path for me to give him explicit permission on
   a plan"*), built on `work/2026-12-12-bolin-upgrades`; reviewed, fixed and merged:
   - *The owner's OK on a plan:* `propose_to_session({session, message, why})`, his bridge only; waits on the phones with
     the prompts (Approve / Deny, a notification), 24 h; Approve sends it to the session as the owner's word
     (`[The owner approved, via Bolin] …`, kind `approved`; at most 1200 characters), and he hears `[approved]` / `[declined]` / `[expired]`
     (`voice/server/src/hub.mjs` `propose`, tests `voice/server/test/chief-plans.test.mjs`).
   - *He sees what every session is doing:* `sessions_now()`, his bridge only: each session's running?, state, current
     step, last answer's first line, and what waits for the owner there, as the Projects tab shows it (`sessionsNow`).
   - *Small safe requests (option B of 65):* `nudge_session({session, request})`, his bridge only; the session gets
     `[Bolin requests] …` (kind `nudge`, never spoken) and does it only if small and safe (re-run, rebuild, rebase,
     restart a stuck process it owns, re-check), else tells him it needs the owner; the owner gets a quiet notification
     and a note in Bolin's chat. What counts as small and safe is Claude's proposal, changed by use (DECISIONS 66).
   - *Voice to Bolin:* "Bolin, …" / "hey Bolin …" / "tell Bolin …" at the start of what he says, in any session, goes
     to Bolin as the owner's words (`voice/server/src/commands.mjs`); the app's Bolin tab gets a mic (app 0.24.0).
   **See what he is doing** (DECISIONS 74, 2026-12-13: *"yes to bolin upgrades"*, to Claude's options 1 and 2; the
   pixel office later), built on `work/2026-12-13-bolin-live`; reviewed, fixed and merged:
   - *His live line:* his hooks on his machine post his turn's start, each step and its end to the hub's `/state` with
     his own token (`GOBLIN_VOICE_HUB_URL` set: `voice/server/src/config.mjs` `hookTarget`); the hub takes his token there
     only — that one route, his own session's name, his listed addresses (`src/auth.mjs` `chiefHttpAccess`, tests first
     in `test/chief-live.test.mjs`) — and sends `state`, `activity`, `activityAt` in the `chief` frame. This replaces job
     1's "no turn state for him". His Stop hook speaks nothing (he speaks by `reply`). App 0.25.0: "Thinking…", his step
     in plain words, or "Idle since 6:05 PM" under his name.
   - *His day:* the hub writes down what passes through it for him (tells, asks, requests, proposals and their
     outcomes, his replies' first lines; `src/chief-day.mjs`, 7 days, capped) and he adds the rest with `note_day`
     (looked, quiet, built, other), told to note especially alerts he chose not to raise and why; phones get it with
     `chiefDay`; the app's Bolin tab has Chat | Today. Claude's calls (overrulable): alerts from the watcher on his
     machine don't pass through the hub, so he is told to note each one he handles; the owner's own words to him are
     not entries (they are in his chat). After review (2026-12-13, the coordinator's): his "thinking" ends after 10
     minutes with no word from his hooks, and his Stop post is tried three times; his hooks never send the phones'
     token off his machine.
   **His briefs** (DECISIONS 76, 2026-12-13: the owner's *"Yes."* to Claude's proposal), built on
   `work/2026-12-13-bolin-briefs`; reviewed, fixed and merged: his bridge's `brief({kind: morning | evening | other, spoken, text})`
   (his instructions: morning and evening briefs with `brief`, not `reply`); the hub sends it as his reply (`spoken` in
   the glasses, `text` the full markdown), keeps it 30 days (`voice/server/src/chief-briefs.mjs`, beside his day), notes
   it in his day, and phones list it (`briefs`) and mark it opened on every phone (`briefOpened`). App 0.26.0: his tab is
   Chat | Today | Briefs; Briefs dated, tapped open in full; the newest unopened pinned at the top of Today until opened.
2. **App: the new nav + Bolin page + Projects page** — the floating bar; Bolin's page (his conversation with the owner,
   what he watches and what fired); Projects (projects → sessions → what each is doing, tap to open).
   *Built 2026-12-12, app 0.23.0 (branch `work/2026-12-12-chief-app`; reviewed and merged; the bar since replaced by DECISIONS 77, then 78, app 0.28.0):* the bar, Bolin's tab
   (his chat and a typed composer, from the hub's `chief` frame) and Projects (`MainActivity.kt`, `core/Overview.kt`).
   Claude's calls there: on Bolin's tab he is typed to only (no pictures or mic: both go to the active session); the goblin's
   dot is an answer of his not seen yet; "what he watches and what fired" waits for the hub to send it. After review
   (2026-12-12, the building session's call, not the owner's): his answers are spoken in full whichever tab is open (he
   speaks only when it is worth the owner's attention), never the "has an answer" cue; the dot stays until his tab is seen.
   They count as the answer the owner waits for only when they reply to words typed to him, outside a call; otherwise
   they are said as another session's line (held over a barge, never ending the active session's turn).
3. **Bolin's machine** — his session as a service (tmux, resume, restart), his `CLAUDE.md` (role: Chief of Staff; reads
   through the window; changes nothing until the owner sets limits; keeps notes), the watcher handing alerts to him.
   *Set up on his machine (DECISIONS 63, 67, 68); none of it is in this repository yet.*
4. **Live check** — the owner talks to Bolin from the Bolin tab; a session tells him something; an alert reaches him and he
   decides. *In use: the owner approved Bolin's first plan with one tap (DECISIONS 67, 2026-12-12).*
