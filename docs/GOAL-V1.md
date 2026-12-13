# Goal: the voice piece, v1 — tap the glasses, talk to a live Claude Code session, hear it answer

**Kind:** plan

**Built 2026-12-09 (unattended run, [`RUN-2026-12-09.md`](RUN-2026-12-09.md)); in use since: most of the owner's
rulings from 2026-12-11 on were given by voice through it (DECISIONS 60 on). The battery test against v3 (below) has
no recorded result. What the app does now (0.29.2): [voice/android/README.md](../voice/android/README.md).**

**Status: approved in direction by the owner 2026-12-09 ("Okay this all sounds good"); details below are Claude's proposal from the
review — confirm anything not in DECISIONS.md with him before building it.** About 2 days of work (the review's estimate).

## What v1 does

1. **Tap the glasses' touchpad → a beep → talk → it sends when you stop.** The tap is the Bluetooth play/pause button: the app is the
   media session that owns it (as Glasses Claude v3 did). Speech-to-text on the phone.
2. **A live Claude Code session on BenchGoblin hears it** — VisionClaude's channel-server idea (`mrdulasolutions/visionclaude`,
   MIT), run beside a Claude Code session in tmux in a project directory the owner picks (any project; his first will be his own), not `claude -p` per
   question. Reached over Tailscale only, with a new token.
3. **Claude answers out loud through the glasses** — a short spoken summary first (two sentences, as v3 did), the full reply on the
   phone screen. Spoken as **media audio**, with a short chime first so the waking speakers don't clip the first word.
4. **Claude can speak first** (decision 7): "the build finished", "the deploy is live" — the phone keeps a light connection to
   BenchGoblin in a small foreground service; a message plays chime + speech through the glasses and shows on screen; a push
   notification is the backup if Android drops the connection. Off the face or in the case: the message waits on the phone.

## The glasses' battery (decision 6) — the must-fix

v3 played silence on a loop so it could own the tap: the glasses believed music played all day and never slept. v1: claim the
button once with a split second of sound, then sit **paused** (it still gets the taps); open the call-style microphone link only
after a tap, close it on a timer; speak as media and stop. **Test:** a few hours in use, glasses battery before and after, against v3.

## Test first

- Does a tap still reach the app while the microphone link is open? (During a real call the glasses switch to call controls.)
- Reconnect: back off when BenchGoblin is down (v3 retried every 5 s).

## Out of v1

The camera (v2, decision 4), a wake word (an always-on mic is the same drain), ElevenLabs voices, several sessions at once, iPhone.

## First steps for the session

1. Read the review; read v3's Android code (on the owner's laptop) and VisionClaude's `ClaudeVision/channel`.
2. Make a new Android project here (Kotlin), bring v3's tap/talk/speak pieces across, fix the battery, point it at the channel.
3. Put the channel server on BenchGoblin; a new token in `.env`.
4. Install on the owner's phone (the old APK was side-loaded the same way) and test with him.

## Standing instructions for an unattended run (the goal-file way, as the earlier system's overnight runs worked)

The owner, 2026-12-09: *"I don't have much time for managing a second conversation so I just want to make sure it's autonomous … we'd
write a goal file and then I would use a goal prompt and point it at that file and it would run until it was built."*

- **Build in this order, committing each step when it works:** (1) the channel server on BenchGoblin, with a new token in `.env` and a
  `.env.example`, started by a user systemd service beside a Claude Code session in tmux, reachable on Tailscale only; a test client
  that sends a message and gets the reply; (2) the Android app (Kotlin): install the Android command-line SDK and a JDK on BenchGoblin
  (in the home folder, no sudo) and build from the command line; v3's tap → beep → talk → send, the media-session tap with the battery
  fix, the light connection in a foreground service, spoken replies with a chime; (3) unit tests for what can be tested without the
  glasses (the turn state machine, reconnect back-off, message parsing, the token check); (4) a signed debug APK.
- **Never do:** publish anything (no GitHub repository, no store) — publishing is the owner's call; open a port to the internet;
  put a token, IP or email in the repo; touch the owner's other projects or their runner, services, builders or usage beyond this session; kill a
  process this run did not start.
- **When only the owner can do it** (install the APK on his phone, pair or test the glasses, a choice not in DECISIONS.md): finish
  everything else first, then write it in the run report as a numbered step for him — plain words, one thing at a time — and stop.
  Deliver the APK by putting it in `~/goblinworks/out/` and saying how to get it to the phone (over Tailscale, e.g. `scp` to Bushcat or
  a link served only on the tailnet).
- **Done when:** a message typed on the test client reaches the live session and the reply comes back; the APK builds; tests pass;
  the run report says exactly what the owner tests with the glasses (tap, talk, reply, Claude speaking first, the battery test).
- **End with a run report:** `docs/RUN-<date>.md` — what was built (with paths), what was tested and how, what is left, the owner's
  numbered steps, and any question for him.
