# Goblinworks voice — the Android app

Tap your glasses, hear a beep, talk; a live Claude Code session answers in your ears, and the full answer is on the
phone. Claude can also speak first. Built for Ray-Ban Meta glasses on Android, but any Bluetooth headset with a
play/pause button works the same way: the glasses are just the phone's headset.

## How it works

| Piece | File |
|---|---|
| The turn logic (tap → listen → send → speak; a reply never talks over the open mic) | `core/TurnMachine.kt` |
| The tap: a media session that owns the play/pause button — **the battery fix** | `ButtonClaim.kt` |
| The mic: beep, the glasses' call-style mic link only while you speak, always closed by a 20 s timer | `Mic.kt` |
| The voice: chime, then text-to-speech as media audio; other audio ducks | `Speaker.kt` |
| The light connection: one WebSocket, a ping a minute, back-off 2 s → 5 min, retry at once when the network returns | `Connection.kt`, `core/Backoff.kt` |
| The backup: every 15 minutes, if the connection is down, fetch Claude's messages and notify | `CatchUpWorker.kt` |
| Server address and token checks (plain `ws://` only to Tailscale/private addresses) | `core/Pairing.kt` |
| Wire protocol | `core/Protocol.kt` (server side: `../server/src/protocol.mjs`) |
| The Questions tab: the questions board's data, rules and HTTP calls | `core/Board.kt`, `core/BoardClient.kt` (server side: `../../devteam/src/api.mjs`) |

**The battery fix.** The earlier app (Glasses Claude v3) kept its media session "playing" a silent loop all day, so the
glasses streamed audio nonstop and never slept. This app plays ~150 ms of silence once to own the button, then sits
**paused** — the button still comes to it, but no audio stream is open. It plays only while Claude speaks, opens the
mic link only after a tap, and takes the button back quietly after another app's music stops.

With no glasses (or headphones) connected, a message from Claude waits on the phone as a notification instead of
playing out loud (Setup → "Speak on the phone…" changes that).

## The Questions tab

With the dev team piece on the hub (`devteam/`), the **Questions** tab shows each project's questions board: the open
questions from the project's register (number, title, the question briefly; parked ones below), and a tap opens one in
full. To answer, pick a stance (Answer, Agree, Disagree, Let's talk, Note), then type or tap **Say it** (the phone's own
voice input) — your own words. **Read it back** shows exactly what will be kept; nothing is saved until you tap **Save**
on "Save this answer?". Your answers that wait to be recorded show **Take back**; recorded ones (written into the docs
by a records session) are marked; an answer taken back after it was written in is flagged at the top. The hub out of
reach, its store not serving (503) and a refused key (401) are said plainly, with Try again or Settings.

A save outlives the screen being rebuilt (dark mode, split screen, folding), and if its reply is lost — or the hub answers with a failure, or the app was closed mid-save — the page reads the board again rather than inviting a second send: an answer found there is
said to be saved; otherwise it says it may have been saved, to check the list first. An outcome that comes while you are elsewhere in the app is said in the message line, and a failed save's words come back on the question. Saves not yet shown to you outlive the app being stopped by Android: one that was under way is judged on return (the board read and looked at), never sent again — the judging is unit-tested; the restore itself on a device is not. The tab is there only while the
hub keeps a board (the dev team piece is optional); it appears once one does. A project shows here once the hub knows its folder: `node devteam/bin/hub.mjs project add <name> <folder>`. The page
uses the pairing key (the owner's), and the hub's `GET /projects` (added for this page). Pairing with another hub drops the
old one's settled saves and warnings (never one still under way; disconnecting drops nothing); the "may have been saved" warning clears once your answer shows in the list, or once the question is no
longer on a fresh board read whole. A new pairing takes the old hub's board off the screen; a board is shown, and
answered, only on the hub and project it was read from. A save that finishes after a switch to another hub never shows its board on the new one, and its
message names the hub it was saved on.

Known limits (2026-12-10): a save's "answers before" list is the board as the page last read it, so an answer that landed
between that read and the send (from the MCP, say) is counted as already there — a lost reply may then end in "may have
been saved" where a fresh read would have found it; and words with an unpaired surrogate (a broken emoji half) are not
handled specially: the hub's copy may differ from the app's, and the lookup after a lost reply may then not match them.
A hub-side key on each answer would end most of this (docs/IDEAS.md 5).
A hub is known by the address it was paired with: one hub reached by two addresses (say, its name and its IP) counts as
two hubs, so a save or warning kept under one is not seen under the other.
The hub keeps an answer by the question's id only: if the question's wording is changed on main while you are writing,
the answer goes to the new wording, which the read-back does not show at Save. Whether that is acceptable is the
owner's call, not decided (docs/IDEAS.md 6).

## Build

```sh
./build-apk.sh       # unit tests + signed debug APK in ../../out/
```

Gradle needs a JDK: `build-apk.sh` uses `$GOBLIN_JDK`, else `$JAVA_HOME`, else `~/.local/goblinworks/jdk`. Run `./gradlew`
yourself with it set, e.g. `JAVA_HOME=~/.local/goblinworks/jdk ./gradlew :app:testDebugUnitTest`.

Live check of the app's network code against a running server (reads the token from the .env file itself):

```sh
JAVA_HOME=~/.local/goblinworks/jdk GOBLIN_VOICE_LIVE_ENV=$HOME/goblinworks/.env GOBLIN_VOICE_LIVE_URL=ws://<tailscale-ip>:8790/ws ./gradlew :app:testDebugUnitTest
```

## Set up on the phone

1. Install the APK (side-load), open it, allow the microphone, notifications and nearby devices.
2. On the server: `cd voice/server && npm run pair`, and scan the QR code with the phone's camera → "Connect".
3. Phone settings → Apps → Goblinworks Voice → Battery → **Unrestricted**, so Android doesn't stop the connection.
4. Tap the glasses.
