# Goblinworks voice — the Android app

Tap your glasses, hear a beep, talk; a live Claude Code session answers in your ears, and the full answer is on the
phone. Claude can also speak first. Built for Ray-Ban Meta glasses on Android, but any Bluetooth headset with a
play/pause button works the same way: the glasses are just the phone's headset.

## How it works

| Piece | File |
|---|---|
| The turn logic (tap → listen → send → speak; a reply never talks over the open mic; a tap while Claude talks only stops it; the call) | `core/TurnMachine.kt`, `core/CallWords.kt` |
| The tap: a media session that owns the play/pause button — **the battery fix** | `ButtonClaim.kt` |
| Quiet mode and the call (DECISIONS 56): answers held while quiet; the glasses' call link held for a whole call | `core/TurnMachine.kt`, `CallLink.kt` |
| The mic: beep, the glasses' call-style mic link only while you speak, always closed by a 20 s timer | `Mic.kt` |
| The voice: chime, then text-to-speech as media audio; other audio ducks | `Speaker.kt` |
| Tones that mix over the voice: link lost / back, the soft tick while a session works in a call | `Tones.kt`, `core/Chime.kt` |
| The light connection: one WebSocket, a ping a minute, back-off 2 s → 5 min, retry at once when the network returns | `Connection.kt`, `core/Backoff.kt` |
| The backup: every 15 minutes, if the connection is down, fetch Claude's messages and notify | `CatchUpWorker.kt` |
| Server address and token checks (plain `ws://` only to Tailscale/private addresses) | `core/Pairing.kt` |
| Wire protocol | `core/Protocol.kt` (server side: `../server/src/protocol.mjs`) |

**The battery fix.** The earlier app (Glasses Claude v3) kept its media session "playing" a silent loop all day, so the
glasses streamed audio nonstop and never slept. This app plays ~150 ms of silence once to own the button, then sits
**paused** — the button still comes to it, but no audio stream is open. It plays only while Claude speaks, opens the
mic link only after a tap, and takes the button back quietly after another app's music stops.

With no glasses (or headphones) connected, a message from Claude waits on the phone as a notification instead of
playing out loud (Setup → "Speak on the phone…" changes that).

## Build

```sh
./build-apk.sh       # unit tests + signed debug APK in ../../out/
```

Live check of the app's network code against a running server (reads the token from the .env file itself):

```sh
GOBLIN_VOICE_LIVE_ENV=$HOME/goblinworks/.env GOBLIN_VOICE_LIVE_URL=ws://<tailscale-ip>:8790/ws ./gradlew :app:testDebugUnitTest
```

## Set up on the phone

1. Install the APK (side-load), open it, allow the microphone, notifications and nearby devices.
2. On the server: `cd voice/server && npm run pair`, and scan the QR code with the phone's camera → "Connect".
3. Phone settings → Apps → Goblinworks Voice → Battery → **Unrestricted**, so Android doesn't stop the connection.
4. Tap the glasses.
