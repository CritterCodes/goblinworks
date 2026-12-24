# Goblinworks voice — the Android app

Tap your glasses, hear a beep, talk; a live Claude Code session answers in your ears, and the full answer is on the
phone. Claude can also speak first. Built for Ray-Ban Meta glasses on Android, but any Bluetooth headset with a
play/pause button works the same way: the glasses are just the phone's headset.

**Version 0.37.1** (2026-12-24; 0.37.1: a hung speech engine is bound again, then given up on with the problem tone, never a silent wait (core/SpeechStart.kt); 0.37.0: Save and Share on a chat attachment, *Keeping an attachment* below; 0.36.0: assets review on Ops, a chip per set with its "Needs your eye" queue and gallery (DECISIONS 100); 0.35.0: each open request says the model its last build ran on and where that came from (DECISIONS 99); 0.34.0: the stall and hall only with their feeds, the Projects card on the shop's live shape (DECISIONS 98); 0.33.0: the village's market stall and Scribe's Hall, *The chief's market* below; 0.32.0: Bolin's *Now* card, below; 0.31.1: a feed's time far in the past never reads "just now", product lines one line each; 0.31.0: Bolin's project feeds, *Bolin's projects* below; 0.30.0: the goblin village is the world, *The village* below). Android only; side-loaded, built from this folder (*Build* below). The app is also the
owner's surface for the other pieces: every session's chat, Bolin the chief, the questions board, the runner's
requests and Ship.

## The map: where things are (0.29.0, DECISIONS 78, 80)

**The world is home.** The app's background is the **world**: the workshop, drawn from live data — each project a
room (Bolin's room first, with him in it), each voice session a goblin in its project's room, coloured by its state:
**lime, glowing** while it works; **amber** while it waits on you (a permission prompt or a question, Bolin's proposal
for it, or an answer you haven't heard); **grey** when idle (dimmed when not connected). The session you talk to has a
white ring; the current project's room a lime edge. **Tap a goblin** and that session is selected and Chat opens; tap
Bolin for his sheet; tap a room elsewhere for that project on Ops. App start shows the world (or Chat, when opened
from a session's notification; Bolin's sheet from his).

The bar is **Chat · [Bolin] · Ops**, nothing more — the same floating bar as before (dark, lime glow, Bolin raised in
its notch, icon + label), only with two tabs, balanced round him. Each opens an **overlay sheet** over the world:
rounded, ending above the bar, a strip of the world left showing above it. A sheet closes to the world by a tap on
the world outside it, a drag down on its handle, back, or **its tab tapped again**. **The rule for where a page goes**
(77's, kept): it asks you something → Ops' **Needs you**; it is about one project → an **Ops section**; it is
global and rare → the **switcher**. (Ops was called the Desk until 0.28.2: the owner, 2026-12-13, *"let's do ops"*; in
code it is still `Desk`, its label the one constant `Desk.LABEL`.)

- **Chat**: the selected session's conversation — all of the old Chat page: composer, player, call, quiet, search, ⋯
  (Open in Claude, Remove session). No session-name pill at the top (0.29.0, the owner, 2026-12-13: *"remove this"*):
  switch sessions with the swipe up on the bar; the selected session is the goblin with the white ring in the world.
- **Bolin** (the raised goblin): his Chat | Today | Briefs, as before.
  **Now** (0.32.0, DECISIONS 95; the owner: *"its still hard to see in bolins mind"*): a card at the top of his
  Today — a dot (green working, blue Codex, grey idle, red out of Claude usage, a hollow ring when stale) and what he
  is doing in words ("Working: listing Winter on Etsy", "2 Codex jobs: …", "Idle 18 min"), the steps of the last 15
  minutes (his own and his Today entries, newest first, at most 8), and "No update for 12 min: this may be out of
  date" once nothing has come for 10 minutes. From the hub's `chiefMind` frame (`voice/server/README.md`, *His Mind*);
  the words in `core/ChiefMind.kt`, tested in `ChiefMindTest`.
- **Ops** (an inbox tray; its badge is the count of what needs you): **Needs you** — 77's Inbox, all of it:
  one list, newest first, of everything that needs you across projects (sessions asking, answered on their cards;
  Bolin's proposals, Approve / Deny on their cards; answers you haven't heard; open questions on a board you haven't
  answered; the runner's requests ready to ship or stopped for you; pull requests safe to merge, with Merge on their
  cards (0.29.0); Bolin's newest brief while unopened), each tagged
  with its project and filtered by the project chips at its top (with one chip or none, the filter goes); a tap goes to
  the place. Then **the current project's sections**: **Dashboard** (sessions, code, recent answers) · **Ship** (its
  open pull requests, 0.29.0: see *Ship* below) ·
  **Questions** (the board) · **Requests** (the runner's) · **Sessions** · **Decisions** (not served by the hub yet: a
  placeholder). The chips are a row at the bottom of the sheet, in thumb reach: Needs you (with its count), then the
  sections; no project pill (0.28.2, the owner: *"the switcher doesn't need to be in the desk"*: projects are changed in
  the switcher, or by tapping a room). From the bar Ops opens on the **Dashboard** (0.28.2, the owner: *"dashboard
  should be the default tab"*), whatever needs you; Needs you is one chip away, and the tab's badge still counts it. The
  projects, and which is current, are as in 77: the voice sessions'
  and the hub's own, one each, matched by name; the active session's unless you picked another.
- **Switcher**: **swipe up on the bar** — from the bar itself, not the notch round Bolin or the clear strip above it.
  Its tell (0.29.0, the owner: *"there is still no tell for swiping up"*): a short muted grab handle on the bar's top
  edge each side of Bolin (a tap on one opens the switcher too), and for the first three starts a pill above the bar,
  "Swipe up for sessions", gone after 5 s or for good at the first swipe (`core/SwipeHint.kt`).
  Projects with their sessions, most recent first, with status dots, then the hub's
  projects no session works in; tap a project for it on Ops, a session to talk to it; "+" for a new session in a
  project; a new project; then Settings, **Claude usage** (0.28.2, the owner: *"usage can move into the switcher like
  settings"*; it was the Dashboard's first card), notifications on/off, theme and Disconnect (`Switcher.FOOTER`).
  Settings, Claude usage, a new project and a new session open in the sheet; back returns to the sheet (or the world) they were opened over.

The Inbox and Project tabs (77) are gone: both live on Ops.

**Where new pages go, in code** (`MainActivity.kt`): a new per-project page is **one entry** in `projectSections`
(`Section(id, label) { project -> content }`); its chip appears on Ops. Something that needs the owner is a new
`Inbox.Kind` and a few lines in `Inbox.items` (`core/AppMap.kt`): it shows in Needs you and counts in Ops' badge.
Global and rare: an entry in `Switcher.Footer` and its row in the switcher. The rules are in `core/AppMap.kt` (Needs you's merge and
order, the switcher's order, the current project; tested in `AppMapTest`) and `core/World.kt` (the world's rooms and
goblins, the sheets opening and closing, back, app start, the first section of Ops; tested in `WorldTest`).

**The World seam** (the drawn world: since 0.30.0 the fallback behind the village, *The village* below). The world is one composable, `World(rooms, onPick)` in
`WorldView.kt`. Everything it knows comes in as `List<Workshop.Room>` — a room is a project (or Bolin's, `chief`),
with its name, whether it is the current project, and its goblins; a goblin is a session (or Bolin) with its state
(`WORKING`, `WAITING`, `IDLE`), whether it is connected and whether it is the selected session. Everything it does goes
out through `onPick(Workshop.Pick)`: a session, Bolin, or a room. The rooms are made from live data by
`Workshop.rooms` (`core/World.kt`); what a pick does is `MainActivity.pick`. Its drawing is simple
(rooms as cards on a faint grid, goblins as coloured blocks). It is always dark green-black, whatever the app's theme (so once paired
the system bars' icons are always light). `still` says a sheet covers it: nothing moves then; otherwise only working
goblins do (`Workshop.animates`), animated in the draw phase, never by recomposing; it keeps clear of the system bars
itself and never reads the keyboard. With the hub not connected every goblin is grey and dimmed.

## Bolin's projects (0.31.0, DECISIONS 87)

The chief runs a small project of his own and PUTs a compact JSON feed for it to the hub each hour (voice/server
README, *The chief*, "His project feeds"). The hub sends the feeds to the app as plain data (`chiefFeeds` after hello,
`chiefFeed` on each change or delete); nothing in them is shown as HTML. Read in `core/ChiefFeeds.kt` (tests
`ChiefFeedsTest`), leniently: a field missing or of the wrong kind shows "—", never a crash.

- **Bolin tab → Projects** (the fourth view beside Chat, Today and Briefs, shown once he has a feed): a card per
  feed, by title — the week's views, downloads and purchases, earned, cost and margin in dollars (a negative margin
  red); the current bet (name, price, state, success measure, pieces); the team's roles with a dot (green running,
  amber partial, grey anything else); the products (the name, or "Product N"; public or draft; their numbers; the
  24 h and 7 d change). The card's corner says "updated 12 min ago"; after 3 hours, "Not updated for 5 hours", in
  amber.
- **The switcher** (swipe up on the bar): under the projects, "Bolin's projects", a row per feed with this week's
  earnings ("stale" after 3 hours); a tap opens his tab on Projects, scrolled to that card.

## Assets review (0.36.0, DECISIONS 100)

When the chief has sent a set of assets to the hub (`PUT /chief/assets/<set>`, the voice server's README), Ops shows a
chip for it after the project's sections, named by the set's title (from its data: "Goblin Goods" on the owner's) with
how many wait for him. Its page: **Needs your eye** on top (each critic-passed asset with its pictures, the critic's
notes behind a tap, **Approve**, and **Request changes** with an optional note), then the **gallery** (every asset as a
card, its pictures inline, a status chip: draft, critic-passed, owner-approved, changes requested). GIFs and animated
WebPs play (`AnimatedImageDrawable`); a contact sheet shows whole. Every picture is decoded no bigger than about the
screen's width (a large one whole would run the app out of memory). Everything is read from the hub with the phone's
token (`Assets.kt`), never an outside link; the rules are in `core/AssetsReview.kt` (`AssetsReviewTest`). Pictures are
read and kept by the set's revision, so new artwork the chief sends under the same paths is fetched anew; a verdict names
the asset's revision and the hub refuses one on artwork it no longer keeps. A verdict marks the card at once (on the
page as it is when the hub answers, so quick verdicts in a row all stay); the hub tells Bolin.

## The village (0.30.0, DECISIONS 83)

The world behind Chat · Bolin · Ops is a **goblin village**: a dependency-free canvas page shipped in the app's
assets (`app/src/main/assets/village/`, MIT) and shown in a WebView (`VillageView.kt`). Projects are halls (the first
three take the village's project plots in the app's order, the rest are built as they come; an unused plot is a
*Free plot*), machines are build wings (a wing per machine the hub's requests are being built on; a third wing with no
machine is a dark *Spare*), each request being built is a builder at a bench, voice sessions sit at their project's
desks, open pull requests wait at the shipping dock (a red or held one is a red parcel), Claude usage fills the
granary's silos, the chief keeps the watchtower and your name is on the founder's hall (Settings › **World**: *Your
name on the founder's hall*, kept on the phone; empty: "Founder"). The season and the light follow the phone's date
and clock.

**How data flows.** The page holds no token, reads no file but its own and makes no network call (the WebView blocks
network loads and file access too). The app reduces what it already reads to plain fields — `Village.bundle`
(`core/Village.kt`): the founder's name, the chief's name, the projects, the sessions by project, each request's number,
state and machine (never its words), each open pull request's number and whether it is red, held or safe, the usage
reading — and hands it in with `evaluateJavascript("GoblinTown.hub(…)")`, only when it changed (a new snapshot cuts
short the animations in flight). The page's `TownAdapters.fromHub` turns that into its snapshot. While the world shows,
the hub's side (requests, pull requests, boards: the Inbox's own read) is read again every 2 minutes, and the hub's
event history (`GET /events?since=…`, DECISIONS 82) every 5 seconds, from the moment the world showed (what happened
while it was hidden is in the next bundle, not replayed). New events go in raw with `GoblinTown.hubEvents(…)`;
`TownAdapters.fromEvents` turns each into a village event: a runner picking up a request or starting a build session
→ the crew goes to work; a session's end → a courier carries the work to the dock with its cost; ready to ship, or a
request stopped for you → a crow carries a letter to the founder; shipping → a courier to the dock; shipped → the
release cart leaves; a pull request merged → a green parcel through the gate; closed → to the archive bin; held → a red
parcel; the runner up / down / updated → its chimney smokes / its crew waits outside / a repair courier; a roll-back,
the watchdog, a notice or a memory alert → the watchtower flashes. Filed requests and opened pull requests show in the
next bundle. A request, pull request or session event also asks for a fresh read of the hub's side (at most every
15 s). **A hub without the event history yet** (404) is no events, quietly: asked again every 5 minutes; the bundle
alone keeps the village right.

**The chief's market** (0.33.0; the owner, 2026-12-14: *"Quill wants in the village too … bolin was working on an
update to the village to get goblin Goods on the map"*). Below the dock, two buildings from two of the chief's project
feeds (`PUT /chief/feeds/<name>`, the server's README; the app passes only these two into the bundle, as the hub sent
them, and only with a chief): **an open market stall** from `goblin-goods` (its title names it): his team (from `team[]`:
`{role, state, doing}`) works behind the counter or waits on the crates in front; a buyer and jumping coins while a sale
is under two hours old (`lastSale.at`); a sign when close: listings (Etsy · itch), orders in the last 30 days (and today,
when sent), revenue, fees of the budget, the current experiment. A missing value is "—", never 0. No feed, or one over
3 hours old (`asOf`, else when the hub got it): a cloth over the counter, everyone idle, "No news". **The Scribe's
Hall**, a small stone hall with a lantern and an inkwell sign, for **Quill**, a visiting scholar and outside advisor on
the hand-off board, from `quill` (`{connected, lastCallAt, unreadForQuill, lastLetter:{at, from, to}}`, pushed by root
on the chief's machine): its desk, candle, windows and lantern lit only while `connected` with a call in the last 10
minutes; otherwise dark, with "letters waiting: N" and the letters in the box by the door. Never shown as always
working. **The courier**: when `lastLetter.at` is newer than the last one seen (or, when the page has just opened, under
10 minutes old), a goblin walks the letter between the hall and the stall (from Quill: to the stall; else back). Every
string from a feed is untrusted: tags, control, bidi and zero-width characters out, capped, drawn as canvas text only
(`TownAdapters.fromFeeds`, `goodsView`, `quillView`, `courier`; tests in `village-test/adapters.test.js` and
`embed.test.js`). Each building is there only once its feed has been sent (0.34.0: the village is general, and most
users have neither), and without a chief neither is; without both no courier walks. Counts below zero read as 0, more
than 99 letters waiting as "99+". Taps on them open nothing in the app yet. The look is a
default: the owner chooses later.

**Taps** come back through one bridge method (`GoblinBridge.tap(json)`, a small card of plain fields;
`Village.tap` reads it): a project's hall → that project on Ops; the watchtower → the chief's sheet; the dock → the
current project's Ship; the granary → Claude usage; a builder → its project's Requests. The page's own dialogs stay shut
in the app.

**Battery.** At most 30 frames a second; no frame at all (and no reading of the hub for it) while a sheet covers the
world, the app is in the background or the screen is off (`GoblinTown.setRunning(false)` and the WebView paused); it
picks up again when the world shows. The page also stops by itself while hidden.

**The fallback.** If the phone has no WebView (or one being updated), the page fails to load or its renderer dies,
the drawn world (`WorldView.kt`, the World seam above) shows instead for the rest of the run, and Settings › World says
so. The same switch turns the village off.

**The page alone**, for working on it: serve `app/src/main/assets/village/` (`python3 -m http.server`) and open
`index.html` for the made-up demo (Tour, Fit, ⋯ for night watch, sound, seasons and a replay of a sample afternoon),
`?fixtures=1` for the sample feeds in `data/fixtures/`, `#embed` for the app's mode (empty until a host calls
`GoblinTown.hub`). Its tests (no browser): `node --test village-test/*.test.js` from this folder — the adapters
(`fromHub`, `fromEvents` and the collector feeds), the page's API, embed mode (empty start, bundle, events, taps to the
bridge, the capped and paused frame loop) and the demo's drawing, growth and replay.

**0.28.1** (review of 0.28.0): over the world, pills above the bar say *Not connected · Tap to retry* and, during a call,
*On a call* (tap: Chat; End). The new-user hint shows while there is no project's room, even beside Bolin's. The
composer's draft and the chat's search (open, with its words) are kept per session while the sheet is closed. Settings
opened from a question goes back to it. The dim layer reaches the screen's edges; the sheet's tap-blocker is not
announced by TalkBack; a closing sheet's inner backs are off; the drag offset resets once the sheet has gone.

**0.28.2** (the owner's feedback on 0.28, 2026-12-13): the Desk is **Ops**; no project pill in its chips; it opens on
the Dashboard; Claude usage is its own page in the switcher. **Drafts** (*"if I go to a chat, type, then switch to
another chat, type and send, then go back to the other chat my message should still be there"*): every box reads and
writes one map, `AppState.drafts` (`core/Drafts.kt`), by session (Bolin's under his name) and by question (its answer
and stance), never a copy beside it, so switching sessions (switcher, world, notification), going to Ops or Bolin and
back, all keep each box its own; a send clears only its own. A question's answer was lost on leaving its page before
(it lived in the page's saved state); now it stays. The map is written to the phone's storage half a second after he
stops typing and on leaving the app (at most 40 boxes, 8000 characters each), and read back when the app starts
again. Tests: `OpsFeedbackTest`.

## How it works

| Piece | File |
|---|---|
| The turn logic (tap → listen → send → speak; a reply never talks over the open mic; a tap while Claude talks only stops it; the call) | `core/TurnMachine.kt`, `core/CallWords.kt` |
| The tap: a media session that owns the play/pause button — **the battery fix** | `ButtonClaim.kt` |
| Quiet mode and the call (DECISIONS 56): answers held while quiet; the glasses' call link held for a whole call | `core/TurnMachine.kt`, `CallLink.kt` |
| The mic: beep, the glasses' call-style mic link only while you speak, always closed by a 20 s timer | `Mic.kt` |
| The voice: chime, then text-to-speech as media audio; other audio ducks; his chosen voice and speed (Settings → Voice), sentence by sentence | `Speaker.kt`, `VoiceSettings.kt`, `core/TtsVoices.kt`, `core/Playback.kt` |
| Tones that mix over the voice: link lost / back, the soft tick while a session works in a call | `Tones.kt`, `core/Chime.kt` |
| The light connection: one WebSocket, a ping every 15 s, back-off 2 s → 5 min (in a call: every 0.5 s for 20 s), retry at once when the network returns | `Connection.kt`, `core/Backoff.kt`, `core/Liveness.kt` |
| The backup: every 15 minutes, if the connection is down, fetch Claude's messages and notify | `CatchUpWorker.kt` |
| Server address and token checks (plain `ws://` only to Tailscale/private addresses) | `core/Pairing.kt` |
| Wire protocol | `core/Protocol.kt` (server side: `../server/src/protocol.mjs`) |
| The chat's thread: the hub's chat list as it is, changed items set in place; day dividers and times | `core/Chat.kt` |
| What was seen and notified, shared by the service and the backup check, reset when the hub's message log is new | `core/Seen.kt` |
| Project › Questions: the questions board's data, rules and HTTP calls | `core/Board.kt`, `core/BoardClient.kt` (server side: `../../devteam/src/api.mjs`) |

**The chat** (2026-12-11). The hub keeps one list per session, each item under a stable id (see *Using the chat*);
the app shows it as it is. Scrolled up to read, new messages don't pull you down: a "New messages ↓" button appears instead.
Long-press a message to select and copy it; each day starts with a divider, and each message shows its time. An
answer is notified once, even if the backup check saw it first.

**The battery fix.** The earlier app (Glasses Claude v3) kept its media session "playing" a silent loop all day, so the
glasses streamed audio nonstop and never slept. This app plays ~150 ms of silence once to own the button, then sits
**paused** — the button still comes to it, but no audio stream is open. It plays only while Claude speaks, opens the
mic link only after a tap, and takes the button back quietly after another app's music stops.

With no glasses (or headphones) connected, a message from Claude waits on the phone as a notification instead of
playing out loud (Setup → "Speak on the phone…" changes that).

## Answers as a conversation, and the connection's states (0.20.0, 2026-12-11)

Built from IDEAS 8 and 10 (Claude's proposals, under DECISIONS 55–56: day-to-day use first).

- **An answer's notification is a conversation with Claude** (`Notification.MessagingStyle`), one per session, titled
  with the session's name. Each answer is added to it (its short spoken line, then the full text when it says more,
  700 characters at most), so a run of answers waits together. It goes when you open that session's chat in the app
  or hear its answer in your glasses, and when you swipe it away.
- **Reply** right on it: type (or, on a watch or in Android Auto, say) your words; they go to *that* session as a typed
  message, never read as a voice command, by the same path as the app's chat box. Your reply then shows in the
  conversation, saying where it is: sent; *(sends when the hub is back)*; *(sends when Goblinworks Voice is on)* when
  the voice service is off (a Reply never starts it: you may have pressed Exit, and from a car or a watch Android would
  refuse it the mic); or *(not sent: …)* when the key was refused or it waited over 10 minutes. Held replies are kept
  in the app's storage and the line is redrawn once they go.
- Play, Open in Claude, and the permission notifications' Approve / Deny are as before; in quiet mode answers still
  arrive without a sound.
- Each session is a long-lived **conversation shortcut**, so Android 11+ files it under Conversations, and Android Auto
  and a Wear watch can read it aloud and take a spoken reply (the app declares itself to Auto for notifications;
  a hidden *Mark as read* action is there for it).
- **The hub refusing this phone's key** (401 or 403 when it connects) **stops the retries**: the status line says *The
  hub refused this phone's key; pair again*, and the service's notification offers **Pair** (it opens Settings, where
  a new QR code from `npm run pair` or a new key goes in). Reconnect in Settings still tries once more on request.
- **Each connection problem is its own plain state**, in the status line, the notification and Settings: *Offline: no
  network*, *Hub unreachable · retry in N s*, *The hub refused this phone's key*, and, once connected, *Connected · tap
  your glasses to talk* or *Connected · glasses not connected*. Settings shows the hub and the glasses on their own
  lines, with the last error's words underneath while down. The line above the chat box says the same; tapping it
  retries, or opens Settings when the key was refused.
- **The status line is worked out from the state every time** (a critic's finding, 2026-12-11: it said *Connected*
  after the hub dropped mid-call, and *demo needs your OK* or *Queued for demo.* stayed in it long after). In order:
  the connection's problem, the call, quiet (*Quiet · 2 waiting*), then connected with or without the glasses. One-off
  events show over it for 6 seconds, then it goes back. With no sessions while offline, the chat says *Can't reach the
  hub · Tap to retry* instead of *No voice session yet*, and the app tries the hub at once whenever it comes into view.

Code: `Notifications.answer` / `replied` / `seen`, `NotificationReceiver.kt`, `VoiceService.reply` / `refreshStatus` /
`flash`, `core/NotifyThreads.kt`, `core/HeldReplies.kt`, `core/LinkState.kt`, `Connection.kt` (`refused`). Tests: `core/NotifyRoundTest.kt`.
Not tried yet on a car or a watch: only built and unit-tested on 2026-12-11.

## Permission prompts and Claude's questions (0.19.0, 2026-12-11)

When a session asks for permission ("may I run this command?") or asks you a question with choices, Goblinworks says
it once in your glasses (*"demo needs your OK."*, *"demo is asking you something."*; in quiet mode a soft tick only)
and shows it:

- **In the session's chat**, a card above the composer: the tool and its command or file (or the question), with
  **Approve** / **Deny** (or one button per option, and **Cancel**).
- **In the Inbox** (the Waiting screen before 0.27.0), the same card for every session that is asking.
- **As a notification** with the same buttons (the first two options and Cancel when there are more). They need the
  phone unlocked, so nobody answers from the lock screen. Tapping it opens that session's chat.

Only the buttons answer it, never your voice (DECISIONS 56): a misheard word could approve. The hub presses the key in
the session's window only if it still shows that prompt; if it was answered at the terminal meanwhile, nothing is sent
and the card goes. A question with several parts can't be answered from here: the card offers the chat and *Open in
Claude*. Code: `core/Prompts.kt`, `PromptCard` in `MainActivity.kt`, `Notifications.prompt`.

## Ship (0.29.0, 0.29.1, DECISIONS 80)

Ops › **Ship**: the current project's open pull requests, as the hub reads them on GitHub with its own sign-in (the
phone never holds a GitHub token; `devteam/README.md`, *Ship*). Each card: the title; who built it (`#7 · author ·
request #3`, from the body's `Request:` line); and **one line**, green **Safe to merge** (checks green, mergeable, no
hold) or amber **Waiting on …** (checks running · checks red: their names · conflicts · a hold: who, why · a draft · a
review), or grey **Checking…** while GitHub still works out whether it merges (beside other waits: a grey
"Checking whether it merges…" under the amber line; a card still checking makes the app read the list once more, 12 s
later; 0.29.1). **Merge** (the lime button, only on a safe card) merges at once (the repository's allowed method); on
one that waits, the button is a quiet outlined **Merge anyway…** (0.29.1), which asks first and says what it waits on. **Close…** asks why and writes it on the pull request.
**Open on GitHub** opens it there. Merge and Close need the phone's own key (below): without it the card says so
instead of offering buttons that would fail. Pull requests safe to merge also show in **Needs you**, with the same card.
Read with the rest of the hub's side (on connect, when Ops opens, the refresh button). Code: `core/Ship.kt`,
`ProjectShip` / `ShipCard` in `MainActivity.kt`, `BoardClient.ship|merge|close`. Tests: `ShipTest`.

## The phone's own key (0.29.0, DECISIONS 80)

Approve / Deny (a permission prompt, a question's option, Bolin's proposal) and Ship's Merge and Close need a key of
this phone's own, beside the server's shared key, which sessions on the hub hold too (`voice/server/README.md`, *The
phone's own key*). The pairing link from `npm run pair` carries it (`&key=gwp_…`); the app keeps it beside the token,
the same way, and sends it on the socket and the board's calls (header `X-Goblin-Phone-Key`). A phone paired before
0.29 works as before for everything else; Settings › Server says which it has, and while the hub holds no phone key yet
offers **Upgrade this phone's key** (one tap, only while no phone key was ever made on that hub; after that, unpairing
included, keys come only from `npm run pair`). The key stops a session using the hub's API as the owner, not a session
set on getting round it (same user: files, shell, `gh`; `voice/server/README.md`, *The phone's own key*).
A prompt's or proposal's notification stays until the hub takes the answer; without the key its buttons don't send, and
the notification comes back with **Upgrade this phone's key**.
The same card shows above Needs you while this phone can't approve or merge. **Disconnect** (the switcher) asks the hub
to remove this phone's key before forgetting the server. Saving a new address in Settings drops the key (it belonged to
the old hub). Code: `core/PhoneKey.kt`, `core/Pairing.kt`, `KeyBanner` in `MainActivity.kt`. Tests: `PhoneKeyTest`.

## Round 3 (0.21.0, 2026-12-11)

A critic's list after call mode, quiet, prompts and the chat list were combined (DECISIONS 56; details in
`docs/RUN-2026-12-09.md`):

- **A prompt is never answered by voice.** While the session waits on a prompt, nothing listens over Claude and the
  working ticks stop; words you say then wait on the hub until the prompt is answered by its buttons.
- **A hub restart mid-call keeps the call**: the app retries every half second for 20 s, words said meanwhile are sent
  when it is back, and the hub's *ready* says the turn is still on when Claude Code is busy.
- **Ending a call** no longer flashes quiet on and off; **starting a call while quiet** leaves quiet (what waited plays
  first). The **mic button** on screen in a call cancels only that turn; the **phone button** ends the call.
- **Settings**: one switch, *Interrupt by talking*, which also holds the glasses' call link for the call (off: the
  link is opened each turn); a *Quiet* card with *Tick for waiting answers*; the battery test appears on a long press
  of the version line. "Call" everywhere: the button, the line above the chat box, Settings, and the spoken
  *Call started* / *Call ended*.

## Crash reports, and the crash of 2026-12-11 (0.22.3)

0.22.0 or 0.22.1 crashed on the owner's phone ("closed because this app has a bug") with no log. From 0.22.3 the app
keeps one (`CrashCapture.kt`, `core/CrashReport.kt`): an uncaught exception on any thread is written to the app's files
(stack trace, app version, time, thread) before Android's own handler runs; on the next connect it goes to the hub,
which keeps it (`GET /crashes`) and says `crashSaved`, and the copy here is deleted. What was made safe, without the log
to say which one it was: chat list keys that could repeat (a numbered repeat meeting a real key: a repeated key crashes
the list); the voice picker's keys (a voice listed twice, or one named ""); the Waiting page reading an answer that had
gone; a "read up to here" mark taken from an emptied list; a notification Android refuses (it is skipped, not fatal);
and a microphone service Android 14+ refuses from the background (a sticky restart after a crash, which made one crash
a loop): media only then, else the service stops quietly.

## Keeping an attachment (0.37.0, request 38)

The owner, 2026-12-15: *"no way to download"* — a reply's files showed in chat, but none could be kept on the phone.
Now each attachment in chat (a picture, a video, any file; the session's or his own) has a small button in its corner,
and a long-press does the same: **Open**, **Save** or **Share**. A tap still opens it.

- **Save** writes it through MediaStore, so no storage permission is asked (the app needs Android 12 anyway):
  pictures to *Pictures*, videos to *Movies*, anything else to *Downloads*. The toast says where: *Saved to Pictures*,
  *Saved to Movies*, *Saved to Downloads*. It is written pending, so a half-written file is never seen, and taken away
  again if the copy fails.
- **Share** opens the system share sheet with the file (read only, through the app's FileProvider).
- The type and the folder come from the file's name (`core/Keep.kt`, tested in `KeepTest.kt`); a name Android knows but
  the table doesn't is asked of Android; an unknown one goes to Downloads as `application/octet-stream`.

## Using the chat

App 0.19.0 (2026-12-11, under DECISIONS 56), with a hub that keeps the chat list (`voice/server/src/chat.mjs`):

- **One list, as the hub keeps it.** The chat shows the hub's list of the session's conversation, each item under a
  stable id; nothing is merged on the phone any more (`core/Chat.kt`: `upsert`, `withEarlierItems`, `withLatestItems`).
  New items and changes arrive as they happen. Scrolling up loads older pages by item number, back to the
  conversation's start (no 16 MB limit, no item lost where two share a time).
- **Tool activity is one folded line per turn**: *Ran 6 commands, edited 2 files*. Tap it for the list of tools.
- **Search**: the magnifier in the chat's top bar searches every session's chat as you type (all your words, any
  order), newest first. Tap a result: the chat loads down to the item, scrolls to it and lights it. A result in
  another session opens that chat for reading only (0.21.0): a *Viewing demo · Switch* bar stands in for the chat box
  and your voice stays with the session you were in; *Switch* moves it there, *Back* returns.
- **Read up to here**: a *New* line above the first answer this phone hasn't seen at the bottom of the chat.
- The hub and the app ship together (0.21.0): the older hub's merged chat is gone from the app.

What changed on 2026-12-11 (branch `work/2026-12-11-ui-fixes`):

- **Offline or starting.** The line above the chat box says *Offline · reconnecting… (tap to retry)* when the phone can't
  reach the hub (tap it to try at once), and *Starting session…* for a minute and a half after you start a session
  (after that, or for one you didn't just start, *Session not running*). Offline, Bolin
  dozes instead of looking busy. *Start session* shows *Starting <name>…* until the new session is there.
- **Stop.** While Claude works and the box is empty, the send button is a ■: tap it to stop Claude's turn (the hub
  presses Escape in the session's window, only while it is busy; "Couldn't stop it" if the key didn't go in). A tap
  within a second of sending is ignored, so a double tap on Send never stops the turn it started. Typed words are sent as they are: typing "goodbye" or "back" goes to
  Claude, it is never taken for a voice command.
- **Typed words are kept** if they could not be sent (offline): only a sent message clears the box.
- **What Claude is doing**: *Running tests…*, *Editing code…*, *Running a command…* while the session says so; the
  playful words only when nothing specific is known.
- **Code blocks** (``` or ~~~ fences, any length of three or more) in answers are boxes in a fixed-width font that scroll sideways, lines and indentation as written.
  From 0.29.2 (the owner, 2026-12-13: *"code blocks need a copy button"*) each has a copy button at its top right; it
  shows a tick once copied.
- **Load earlier**: scroll to the top of the chat and the conversation before it loads above.
- **Badges**: an answer counts as seen once you go to its session or its chat is on screen, so its dot doesn't come back.
- **Small things**: Settings has a back arrow (and the back gesture works); *Start listening for taps* comes back after
  *Stop*; *Check for update* says *Up to date* or *Can't reach the hub* instead of staying on *Checking…*; a refused
  microphone shows a line to tap that asks again or opens the app's Android settings; the theme switch goes round
  *follows the phone → light → dark*; *Pick a folder* says *No folders* or *Offline* instead of *Loading…*.

## Project › Questions (the Questions tab before 0.27.0)

With the dev team piece on the hub (`devteam/`), **Project › Questions** shows the current project's questions board: the open
questions from the project's register (number, title, the question briefly; parked ones below), and a tap opens one in
full. To answer, pick a stance (Answer, Agree, Disagree, Let's talk, Note), then type or tap **Say it** (the phone's own
voice input) — your own words. **Read it back** shows exactly what will be kept; nothing is saved until you tap **Save**
on "Save this answer?". Your answers that wait to be recorded show **Take back**; recorded ones (written into the docs
by a records session) are marked; an answer taken back after it was written in is flagged at the top. The hub out of
reach, its store not serving (503) and a refused key (401) are said plainly, with Try again or Settings.

A save outlives the screen being rebuilt (dark mode, split screen, folding), and if its reply is lost — or the hub answers with a failure, or the app was closed mid-save — the page reads the board again rather than inviting a second send: an answer found there is
said to be saved; otherwise it says it may have been saved, to check the list first. An outcome that comes while you are elsewhere in the app is said in the message line, and a failed save's words come back on the question. Saves not yet shown to you outlive the app being stopped by Android: one that was under way is judged on return (the board read and looked at), never sent again — the judging is unit-tested; the restore itself on a device is not. Without a board for the project (the
^dev team piece is optional), the section says so. A project keeps one here once the hub knows its folder: `node devteam/bin/hub.mjs project add <name> <folder>`. The page
uses the pairing key (the owner's), and the hub's `GET /projects` (added for this page). Pairing with another hub drops the
old one's settled saves and warnings (never one still under way; disconnecting drops nothing); the "may have been saved" warning clears once your answer shows in the list, or once the question is no
longer on a fresh board read whole. A new pairing takes the old hub's board off the screen; a board is shown, and
answered, only on the hub and project it was read from. A save that finishes after a switch to another hub never shows its board on the new one, and its
message names the hub it was saved on.

Known limits (2026-12-10): a save's "answers before" list is the board as the page last read it, so an answer that landed
between that read and the send (from the MCP, say) is counted as already there — a lost reply may then end in "may have
been saved" where a fresh read would have found it; and words with an unpaired surrogate (a broken emoji half) are not
handled specially: the hub's copy may differ from the app's, and the lookup after a lost reply may then not match them.
A hub-side key on each answer would end most of this (docs/IDEAS.md 13).
A hub is known by the address it was paired with: one hub reached by two addresses (say, its name and its IP) counts as
two hubs, so a save or warning kept under one is not seen under the other.
The hub keeps an answer by the question's id only: if the question's wording is changed on main while you are writing,
the answer goes to the new wording, which the read-back does not show at Save. Whether that is acceptable is the
owner's call, not decided (docs/IDEAS.md 14).

## Build

```sh
./build-apk.sh       # unit tests + signed debug APK in ../../out/
```

Gradle needs a JDK: `build-apk.sh` uses `$GOBLIN_JDK`, else `$JAVA_HOME`, else `~/.local/goblinworks/jdk`. Run `./gradlew`
yourself with it set, e.g. `JAVA_HOME=~/.local/goblinworks/jdk ./gradlew :app:testDebugUnitTest`. The village page's
own tests are Node's: `node --test village-test/*.test.js`.

Live check of the app's network code against a running server (reads the token from the .env file itself):

```sh
JAVA_HOME=~/.local/goblinworks/jdk GOBLIN_VOICE_LIVE_ENV=$HOME/goblinworks/.env GOBLIN_VOICE_LIVE_URL=ws://<tailscale-ip>:8790/ws ./gradlew :app:testDebugUnitTest
```

## Set up on the phone

1. Install the APK (side-load), open it, allow the microphone, notifications and nearby devices.
2. On the server: `cd voice/server && npm run pair`, and scan the QR code with the phone's camera → "Connect".
3. Phone settings → Apps → Goblinworks Voice → Battery → **Unrestricted**, so Android doesn't stop the connection.
4. Tap the glasses.

## The Claude usage card (0.22.4, 2026-12-11)

The "Claude usage" card (Project › Dashboard since 0.27.0; its own page in the switcher since 0.28.2) (DECISIONS 59) asks the hub with the phone's time zone, so "Today" starts at the
phone's midnight (an older hub that cut the day elsewhere shows it as "Thu (hub's day)"). The account in use is outlined
and badged "in use"; an account's trouble is said plainly (signed out, login running out, no fresh reading); an old
reading is dimmed with its age in amber; a window past its reset says "reset since this reading"; under the account in
use, Claude Swap's auto-switch point. The words are in `core/Usage.kt` (tests: `UsageTest`).

**0.22.5 (2026-12-11): the chat list crash.** The first crash reports (0.22.3) showed `IndexOutOfBoundsException` in the chat
list: the lazy list asks for item keys outside composition, and it counted the live thread while the keys were a copy made
before a new message came in. The count, the keys and the rows now come from one copy.

**0.22.6 (2026-12-11): the rest of that kind of crash.** A sweep for the same mistake (a list read twice, at two
moments, by code that indexes into it): the chat's rows, keys and "read up to here" line are now made together, once
per composition, as one value (`Chat.Rows`), and the lazy list captures that value, never the live list; the scroll to
the bottom works its index out when it runs, never `-1` (`Chat.bottomIndex`; `scrollToItem(-1)` throws); the search
results list takes its own copy's items directly; and every list the hub replaces (sessions, projects, conversations,
search results, the chat) is cleared and filled in one snapshot (`replaceWith` in `AppState.kt`), and a chat change set
in one, so the screen never sees it empty or half-filled. The hub's frames were already handled on the main thread
(`Connection.kt` posts them). Tests: `ChatTest`.

**0.22.7 (2026-12-11): Bolin hidden for now (DECISIONS 60).** The chat's top is the buttons and the session's name in a
pill under them (104 dp, was 246), so the replies get the room. `HeaderGoblin` and `BolinView` stay for his return.

**0.24.0 (2026-12-12): Bolin's upgrades (DECISIONS 66).** His **proposals** (a message for a session that waits for
your OK) are listed first on the Waiting tab, with his head, "Bolin asks your OK", the session, the message and why,
and Approve / Deny; each gets a notification with the same buttons (the phone unlocked to answer). Approve sends the
prompts' own `answer` frame; only then does the session get it, as your word, and its chat shows it as your message
"you approved, via Bolin". His **small requests** to sessions show as a silent notification "Bolin asked demo: …".
His tab has a **mic**: it records and sends to him the way the Chat tab's mic does (one utterance, then the next mic
goes to the active session again; `core/MicTarget.kt`); his answers are spoken in full, as before. By voice, "Bolin, …"
at the start of what you say in any session goes to him too (the hub's doing). Tests: `ProposalTest`. After review
(2026-12-12): the Waiting card shows the whole message and why; the notification has Approve / Deny only when all of it
fits there (otherwise it says to open Waiting); each button's intent is its own (a fresh request code, the proposal in
its data) and is taken only while that proposal still waits for that session; your own message ids start "s-".
