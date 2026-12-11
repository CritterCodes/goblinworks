# Talking to Claude Code through the glasses — what you already built, and the fastest way to a working v1

**Kind:** descriptive (research), as of 2026-12-09.

Research only, 2026-12-09. Nothing was changed on the laptop, the runner or GitHub.

## Summary (read this first)

- **The version you remember is "Glasses Claude v3"**, built on the night of **2026-09-02 → 2026-09-03** (about three months ago, not six). The file is still on your laptop: `glasses-claude\glasses-claude.apk` in your user folder. You tapped the right arm of the glasses, heard a beep, asked your question, and Claude answered in your ears. No screen needed.
- **How the tap worked:** a tap on the glasses' touchpad sends the ordinary Bluetooth "play/pause" button signal, the same as headphone buttons. The app pretended to be a music player that was always playing (a silent, muted sound looping forever). That way Android sent every play/pause tap to the app and not to Spotify.
- **Why the battery drained:** that silent "music" never stopped. The phone streamed silent audio to the glasses all day, so the glasses' audio link stayed open the whole time. That is the "always open, like a phone call" feeling you remember. On top of that, each question opened the glasses' call-style microphone link (a Bluetooth "hands-free" call connection), and a background service kept a connection to the server and retried every 5 seconds whenever it dropped.
- **Why the BARF app "didn't work right":** BARF was the same tap-to-talk engine with a bigger app around it. The first try wrapped the web console in the app, and the pages rendered black. The phone also couldn't reach the server over home Wi-Fi until Tailscale was turned on, so it showed "disconnected, retrying". The final native version worked on 2026-09-04 ("it works!"). It then grew into a Claude-desktop clone with a database, several projects and many sessions. Its server (`barfd`) on BenchGoblin is **switched off right now**: the service is installed but disabled, and its log stops on 2026-09-03.
- **Recommended v1 (about 2 days of work):** keep the v3 app's tap-and-talk engine, but **stop the all-day silent music**. With that fixed, the glasses' audio link is only open while you are talking or Claude is answering. Connect the app over Tailscale to a small **channel server** on BenchGoblin, the same idea as VisionClaude's. It feeds your words into a **real, running Claude Code session** and sends Claude's short spoken answer back. Skip the wake word for v1, because an always-listening microphone is exactly what eats the battery.

---

## 1. The projects, one by one

### 1a. Glasses Claude v3 — *the one you remember*
- **Where:** the laptop, `glasses-claude\` in the owner's user folder (`android/`, `server/`, and the APKs `glasses-claude.apk` dated 2026-09-02 and `barf.apk` dated 2026-09-03). The same code was pushed on 2026-10-14 as the private repo `CritterCodes/barf-voice`, in a single commit. In that repo, `server/` is this original bridge.
- **What it is:** an Android app plus a small bridge program. The glasses are used as an ordinary Bluetooth headset. It uses no Meta software and no "Hey Meta".
- **How a turn starts:** a tap on the glasses' touchpad. The app listens for the standard media buttons (play/pause, play, pause, and the headset "hook" button) in `GlassesService.kt`. A tap while Claude is talking stops it and starts listening again. The phone's on-screen mic button does the same thing.
- **How your reply is sent:** you don't press anything to send. Android's speech recognizer notices when you stop talking and sends the text.
- **Speech to text:** Android's built-in `SpeechRecognizer` (Google). It uses the glasses' microphone, because the app switches the phone's "call" audio over to the glasses' Bluetooth hands-free link (SCO) **only for the moment you're speaking**, then switches it back (`Voice.kt`).
- **Text to speech:** Android's built-in voice, played through the glasses' speakers.
- **How it reaches Claude:** over a WebSocket connection to `server/index.js`, which runs `claude -p --output-format json --resume <session>` in one project folder. Every question is a fresh run that resumes the same conversation. It is not a live terminal session. Each prompt starts with an instruction to begin the answer with a line `SPEAK: <two short sentences>`. That line is spoken, and the full answer is shown on the phone.
- **What it needed running:** the bridge, first planned for the Windows PC. Because `claude` wouldn't start in PowerShell that night, it was moved to BenchGoblin. Phone and server had to be on the same Wi-Fi, which your home network actually blocks between devices, or on Tailscale.
- **What drained the battery:** see section 2.
- **Unfinished:** the README's own "v2 ideas" are a wake word, the glasses camera via Meta's toolkit, and switching projects by voice.

### 1b. BARF voice (barfd + native BARF app) — *what v3 grew into*
- **Where:** the laptop's `glasses-claude\barfd` and `android/` (the current code), a copy on BenchGoblin, and GitHub `CritterCodes/barf-voice`. Last worked on 2026-09-04. It was pushed to GitHub on 2026-10-14 without changes.
- **What it is:** the same tap engine (identical `GlassesService` and `Voice`) inside a Claude-desktop-style app: a project switcher, a list of sessions per project, chat history, and "new session" or "switch to <project>" by voice. The server, `barfd`, keeps sessions and messages in MongoDB (an older database of the owner's). It runs `claude -p --resume` per session, one turn at a time per project and at most two projects at once. It also feeds the web console (barf-app).
- **What it needs running:** `barfd` on BenchGoblin (a user service, `barfd.service`, now **disabled and stopped**), MongoDB, and Tailscale on the phone. The app tries the saved address first, then BenchGoblin's Tailscale address, then the home LAN address. BenchGoblin's Tailscale address hasn't changed.
- **What went wrong, in order (from the 2026-09-03/04 conversation):**
  1. The voice link connected only once and silently gave up. This was fixed with a retry every 5 seconds.
  2. Home Wi-Fi blocks phone-to-server connections. Tailscale was needed.
  3. The web console inside the app rendered black (a WebView problem). The app was rebuilt as native screens.
  4. It then worked, but the design kept growing: database, projects, sessions, and console sync. More moving parts meant more to break.
- **Known debt:** the connection password is written into `barfd/config.json`, `server/config.json`, and as a default inside the app. The values were not read for this review. The connection is plain, unencrypted `ws://`, with the password in the address. Tailscale encrypts the traffic in practice.

### 1c. barf (`dev\crittercodes\barf`) — *not voice*
- The July 2026 "autonomous builder" harness (`watcher.mjs` and `ops.mjs`): it planned tasks, built them on branches, checked them, and made previews. The last commit is 2026-07-17. You parked it because the code it produced wasn't good enough and it was too autonomous. There is no glasses or voice code in it. The local copy also has uncommitted edits.

### 1d. barf-preview-contract — *not voice*
- An older copy of the same barf repo on another branch. Its last commit is 2026-07-14, about feature-preview rules. Not relevant here.

### 1e. barf-app (`dev\crittercodes\barf-app`) — *the web console*
- A Next.js chat console on Vercel (barf-pi.vercel.app). It never calls Claude itself: it writes your message to MongoDB and waits for a reply. Its only voice feature is a dictation button in the message box (`hooks/use-speech.ts`, the browser's speech recognizer). Last commit 2026-07-17, also with uncommitted local edits.

## 2. Why the battery drained

From the code in `GlassesService.kt` and `Voice.kt`:

1. **A silent song that never ended.** `startSilentLoop()` plays one second of silence on repeat, forever, at volume zero. It tells Android "I am playing music" (`STATE_PLAYING`). That is how the app made sure every glasses tap came to it. The cost: the phone kept a Bluetooth music stream open to the glasses all day. To the glasses this looks like nonstop music playback, so their audio chip and radio never rested. This is the "always open" part, and the biggest drain on the **glasses'** battery.
2. **A call-style link for every question.** Before each question the app routes the microphone to the glasses through the Bluetooth hands-free "call" link (SCO), then releases it. That makes the glasses switch into call mode each time, which feels like a phone call. If the release ever failed after an error, the link could stay up.
3. **A phone service that never sleeps.** A foreground service (the permanent notification) kept the microphone and media rights, a WebSocket with a heartbeat every 20 seconds, and, whenever the server couldn't be reached, a reconnect attempt every 5 seconds, forever. That costs **phone** battery, especially while the server was down or Tailscale was off.

The app did **not** keep the screen on or hold an explicit wake lock. It did not listen all the time: it only listened after a tap, which matches "it wasn't always listening, but it was listening".

## 3. The tap: does it reach an Android app, and what about during a "call"?

- **What the old code proved:** with a media session that is the current "player", a single tap on the right arm's touchpad reaches the app as a play/pause button press. That is what v3 and BARF relied on, and you used it. Meta's help pages and Android's AI-glasses design guide describe the touchpad single tap as **play/pause**, and double/triple tap as skip forward and back.
- **During a phone call or call-style link:** the glasses change what the touchpad does. Meta's guides describe a **double tap to answer or end a call** and press-and-hold to decline. While the hands-free call link (SCO) is open, button presses travel as call-control commands, and Android hands them to its phone-call system, not to a music app. **So, in practice: don't expect a tap to reach the app while the call-style link is open.** Worse, a double tap may "hang up" the link. The old code avoided this by opening the link only *after* the tap and closing it right after you finished speaking. Keep that design. I could not find an official statement either way for a call link opened by an app (not a real phone call), so it should be tested on your glasses in the first hour of the build.
- **Samsung note:** Android sends media buttons to whichever app played audio most recently. If you play music in Spotify, Spotify gets the taps until our app "plays" again. The v1 plan below handles this by quickly re-claiming the button after other audio stops. That works best for occasional music listening and needs a test on the S26 Ultra.
- **Meta's developer toolkit (Device Access Toolkit):** this is mainly for the **camera**, and it is what VisionClaude uses for glasses video. It isn't needed for the tap. I did not confirm whether it exposes touchpad events on Android, so treat that as unknown.

## 4. VisionClaude compared (github.com/mrdulasolutions/visionclaude, MIT, last change 2026-05-25)

- **iPhone only.** There is no Android app, so its phone app can't be used on an Android phone.
- **Its best idea is the channel server** (`ClaudeVision/channel/server.ts`, about 530 lines, Bun). It is a small plugin that sits **inside a running Claude Code session**. Messages from the phone arrive in that session as if typed ("channel" notifications). Claude answers by calling a `reply` tool, which sends text, plus ElevenLabs voice audio if you give it a key, back to the phone over a WebSocket. It has a token, a status page, and image uploads. The Claude Code on BenchGoblin (version 2.1.337) supports this: the hidden flag `--dangerously-load-development-channels` and the channel message type are both in the program. It is a "development" research-preview feature, so it may change.
- **Its voice design is the battery-heavy one.** It listens continuously with on-device recognition and keeps the audio in "voice chat" mode with the Bluetooth hands-free link open. That is the same always-open call link that drains glasses. It decides you're done by a silence timer. There's no tap-to-start. Tapping the phone screen interrupts Claude.
- **Camera:** glasses video at 720p through Meta's toolkit. That's nice for later ("look at this"), but not needed for v1.

| | Glasses Claude v3 / BARF | VisionClaude |
|---|---|---|
| Phone | Android (yours) | iPhone only |
| Start a turn | Tap on glasses | Always listening |
| Mic link | Opened per question | Open all the time |
| Speech to text | Google, on the phone | Apple, on the phone |
| Voice | Android voice | ElevenLabs (paid) or Apple voice |
| Claude | `claude -p --resume` per question | **Live running Claude Code session** via channel |
| Server | Node bridge / barfd + MongoDB | Bun channel plugin, no database |

## 5. Recommended v1 — fastest way to something you'll actually use

**Goal:** phone in your pocket. Tap the glasses, beep, talk, and the running Claude Code session on BenchGoblin answers in your ears. The full text is on the phone if you look. Battery is close to normal when you're not using it.

**Reuse:**
1. **From Glasses Claude v3 / BARF, the Android tap engine.** That means `GlassesService.kt` (media-button capture, beep, foreground service, reconnect) and `Voice.kt` (call link only while speaking, Google speech recognition, Android voice). Take them from the simpler v3 version, not the BARF session drawer.
2. **From VisionClaude, the channel server idea.** Port its ~530-line `server.ts` to run on BenchGoblin, keeping the token, the WebSocket, the `reply` tool and the status page. Drop the iPhone-only parts. Add the old "say the short answer first" rule, so the `reply` tool gets a two-sentence spoken summary and the full text separately.
3. **From barfd, only the "SPEAK:" prompt rule and the Tailscale address list.** Leave MongoDB, projects and the console behind.

**Write fresh / change:**
- **Fix the battery bug (the main change):** remove the forever-playing silent loop. Play a fraction of a second of silence once, so Android hands the play/pause button to the app, then show "paused" instead of "playing". Re-claim the button quietly after another app stops playing. The glasses' audio link then sleeps between questions.
- **Gentler reconnecting:** back off from 5 seconds to a few minutes when the server can't be reached, and reconnect immediately when the network or Tailscale comes back.
- **A safety net on the call link:** always release it after a set time, even after an error.
- **On BenchGoblin:** a user service that starts `claude` with the channel plugin inside a `tmux` window, in the project folder you choose. You can then also look at the same session from a terminal or the laptop. Write the token to a file on the server, not into the code.
- **Rotate the old token** that is written in the barf-voice repo and app.

**Leave for later:** the wake word (an always-on mic plus the call link is the battery problem again), the glasses camera, multiple projects and sessions, ElevenLabs voice (optional, needs a paid key), and a screen in the console.

**Rough effort:** Android changes and new APK, about 1 day. Channel server port and the service on BenchGoblin, about half a day. Testing on the glasses, including whether a tap during a call link hangs up and whether Spotify steals the button, about half a day. **About 2 days in total.** A tested shortcut for the first hour: install the old `glasses-claude.apk` against a revived `server/index.js` on BenchGoblin to remind yourself of the feel. Expect the battery drain while you do.

**Risks to know:**
- The channel feature is a research preview and its flag name says "development".
- Only one thing can drive a running session at a time. Don't send voice turns while typing in the same session.
- The automatic permission mode (`acceptEdits` before) decides what Claude may change without asking. Pick it on purpose.

## Sources
- Code: the laptop's `glasses-claude` folder (android/, server/, barfd/), barfd's copy and its user service (`barfd.service`) on BenchGoblin, `CritterCodes/barf-voice` (commit 97afff8, 2026-10-14), `dev\crittercodes\barf`, `barf-app`, `barf-preview-contract` (git logs read 2026-12-09).
- Build conversation: Claude Code session on the laptop, 2026-09-02 → 2026-09-04 and 2026-10-14. The v3 "tap the touchpad on the right arm" explanation is from 2026-09-03 01:11–01:16 UTC.
- VisionClaude: github.com/mrdulasolutions/visionclaude (`ClaudeVision/channel/server.ts`, `ARCHITECTURE.md`, `README.md`, iOS `SpeechManager.swift`, `AudioSessionManager.swift`).
- [Meta: touchpad / audio controls on AI glasses](https://www.meta.com/help/ai-glasses/712314367577455/) · [Meta: calls on AI glasses](https://www.meta.com/help/ai-glasses/1296226131989237/) · [Android AI glasses input guide (tap = play/pause/confirm)](https://developer.android.com/design/ui/ai-glasses/guides/interaction/inputs) · [Geeky Gadgets: Ray-Ban Meta 2 controls](https://www.geeky-gadgets.com/ray-ban-meta-2-controls/) · [Meta: customize touchpad gestures](https://www.meta.com/help/ai-glasses/38451597954487814/)
