# Goblinworks voice — the hub and the voice sessions

Lets a phone talk to **live Claude Code sessions**, several at once. Each voice session is Claude Code in tmux, in a
project folder, with Remote Control on (so it is also in the Claude app) and a bridge to the **hub**. The hub is one
small service: it holds the phone's connection (Tailscale only, with a token), the messages, the app's updates, and
the list of sessions, and keeps every session running.

```
phone ──ws /ws (Tailscale, token)──► hub (src/hubd.mjs) ──ws /bridge (this machine)──► bridge in session A ──channel──► claude
                                                         └──────────────────────────► bridge in session B ──channel──► claude
phone ◄── {speak, text, session} ── hub ◄── reply tool, or the Stop hook (a turn typed in the Claude app) ──┘
```

**One session is active**: what you say goes there. Answers from every session reach the phone, tagged with their
session. The hub answers some things itself, at no Claude usage: "switch to demo", "go there" (jump to the session
that answered last, and hear its answer), "go back", "which sessions are there". The app does the same with buttons
and the glasses' double and triple tap. With a chief set (below), "Bolin, …", "hey Bolin …" or "tell Bolin …" at the
start of what you say goes to him instead of the active session.

Based on the channel-server idea of [VisionClaude](https://github.com/mrdulasolutions/visionclaude) (MIT), rewritten for
Node and Android.

**What else the hub carries** (as of 2026-12-13, each optional): the [dev team's](../../devteam/README.md) routes
(requests, the runner's claims, the questions board, Ship) under `/projects/<name>/…`; [the phone's own
key](#the-phones-own-key-decisions-80-2026-12-13), which merging, approving and a session's permission prompts need;
[a project watcher](#watching-a-project-optional-2026-12-11); and [the chief](#the-chief-optional-2026-12-12), an
always-on session on another machine with his live line, his day (`note_day`), his briefs (`brief`) and Claude usage
(`usage`). Being built next: one event history on the hub (DECISIONS 82, READY R9).

## Set up

Needs Node 20+, Claude Code, tmux, Tailscale.

```sh
cd voice/server && npm install
npm run new-token                      # writes GOBLIN_VOICE_TOKEN into the repo's .env (see ../../.env.example)
cp systemd/goblinworks-voice.service ~/.config/systemd/user/ && systemctl --user enable --now goblinworks-voice
npm run test-client -- "say hello"     # sends a message the way the phone does and prints the reply
npm run pair                           # at a terminal: QR code that sets up the phone app (address, token, its own key)
```

Sessions are made, brought back from old conversations, switched and removed from the app. By hand:
`bin/voice-session.sh attach <name>` shows a session (detach: Ctrl-b d); `status`, `stop` and `start` take a name too.
The list is `~/.local/state/goblinworks-voice/sessions.json`; each session's state is in `sessions/<name>/`.

## Two ways in

- **tmux** (default): the owner's words are typed into the session as one line,
  `[goblin-voice message_id=…] what he said`, then Enter. Works on every plan. Don't type in the session at the same
  moment as you talk to it.
- **channel**: Claude Code's research-preview channels (`--dangerously-load-development-channels`). On a claude.ai
  Team or Enterprise plan an admin must first set `channelsEnabled: true` in managed settings. Set
  `GOBLIN_VOICE_DELIVERY=channel` and restart.

Either way Claude answers with the `reply` tool: `speak` (one or two short sentences for the ears) and `text` (the full
answer for the screen). Without `in_reply_to` it is Claude **speaking first** ("the build finished").

**For the ear** (2026-12-11, `src/ear.mjs`): everything the hub sends to be spoken — a reply's `speak`, the Stop
hook's answer, a block spoken as Claude writes it in a call — is shaped there; the phone shows `text` as written. Code
blocks and tables become "The code is on your phone." / "The table is on your phone."; `voice/server/src/hub.mjs:287`
becomes "hub.mjs in voice server"; a URL becomes its site ("GitHub"); commit hashes and ids are left out; "0.19.2"
becomes "0 point 19 point 2", "e.g." "for example", "PR" "pull request"; a short list is one sentence ("a, b, and c"),
a long one an item at a time; emoji and markdown marks go. Without its own `speak`, an answer is its first two
sentences (three for a call's block, about 300 characters), then "The rest is on your phone."

## One session: the Claude app and the glasses together

The voice session starts with Remote Control on (`remoteControlAtStartup`, set for this session only through
`--settings`), so it shows in the Claude app like any Remote Control session. A Stop hook (`bin/speak-turn.mjs`) reads
each turn's answer aloud in the glasses. So when you type in the app, you hear the first sentences and see the rest.
Turns that came from the glasses are already spoken by `reply` and are not read twice. Turn it off with
`GOBLIN_VOICE_REMOTE_CONTROL=false`.

With channels, Claude Code asks once per start to confirm loading a development channel. The launcher answers
"I am using this for local development" (it is this repo's own server), so unattended restarts don't hang.

## Bring an existing conversation into the voice session

```sh
bin/voice-session.sh list ~/my-project          # that folder's conversations: id · last active · title
bin/voice-session.sh adopt <id> ~/my-project    # copy it (whole history and context) into the voice session
systemctl --user restart goblinworks-voice
```

It uses Claude Code's own `--resume <id> --fork-session`: the voice session continues a **copy**, in that
conversation's folder, and the original is left as it is. Stop using the original, or the two drift apart. A folder
Claude Code has never seen asks once at the terminal whether you trust it. `new-conversation` goes back to a fresh
conversation in the `.env` folder. Each turn's answer is spoken by the Stop hook even when Claude answers a glasses
message in plain text instead of with `reply`; `~/.local/state/goblinworks-voice/speak-turn.log` says what it did.

## Several Claude accounts (Claude Swap, optional)

[Claude Swap](https://pypi.org/project/claude-swap/) switches the whole machine's sign-in when an account runs low. A
Remote Control session registers in the account signed in **when it starts** and stays there, whatever account's
usage it runs on later. So set `GOBLIN_VOICE_HOME_ACCOUNT` (number or email) and every voice session starts in that
account: if another is signed in, the launcher switches to the home account, waits until the session has registered,
and switches back (`bin/home-account.mjs`, log in `~/.local/state/goblinworks-voice/home-account.log`). The other
accounts then only lend usage. With one account, leave it empty.

**Usage on the dashboard** (optional, 2026-12-11, `src/usage.mjs`): with Claude Swap on this machine (`claude-swap` or
`cswap` on PATH or in `~/.local/bin`), or `GOBLIN_USAGE_CMD` naming a command that prints the same JSON as
`claude-swap list --json`, the hub reads every account's usage every minute (and when a phone asks, at most once a
minute; run without a shell, 30 s timeout) and the app's Dashboard shows a "Claude usage" card: per account its 5-hour
and weekly use with their resets, the weekly pace (when it would run out at this rate), per-model limits, and
**today**. Claude has no daily limit, so today is derived: the rise in the weekly percentage since midnight in the
phone's time zone (the app names it in `usage?`; after a weekly reset, counted from the reset), from readings kept by
the hour in `usage.json` in the state folder (about a week, for the 7-day row). Phones see each account's alias, or its
email before the @, never the email or organization. Without a source the card is hidden and nothing is logged.
Frames: `usage` (on hello and on change), `usage?` to ask; `GET /usage` with the token.

Why every minute (2026-12-11): a run costs ~0.1 s of CPU, and Claude Swap goes to Anthropic only when its own usage
store says a reading is due (it serves anything younger than ~3 minutes to every caller), so polling more often adds no
requests. The Remote Control check (`GOBLIN_VOICE_HOME_ACCOUNT`) shares the same run instead of starting its own. With
Claude Swap the hub also reads `claude-swap config list --json` every 15 minutes, for the auto-switch point the card
shows under the account in use ("Auto-switches away at 90%"; an account's own `claude-swap threshold` wins); each
account's `loginExpiresAt` and its reading status are passed on, so the card says "Signed out: run claude-swap login 2"
or "Login expires tomorrow 9am" instead of a stale number.

**Stopping** (2026-12-11): on SIGTERM or Ctrl-C the hub first finishes the chat-list writes still on their way (files
or the database) and the message log, at most ~3 s, then exits; a second signal exits at once. The unit file's
`TimeoutStopSec=15` leaves room for that.

## Speak to the phone from a script

```sh
npm run notify -- "The deploy is live." "Optional longer text for the screen."
```

## Protocol (v1)

WebSocket `/ws`, header `Authorization: Bearer <token>`, JSON text frames — see `src/protocol.mjs`.
HTTP: `GET /health` (open: `{ok, inCall}`, `inCall` true while any phone is in a call, so whoever restarts the hub
can wait for it to end), `GET /messages?since=N`, `POST /say {text}`, `POST /notify {speak,text}` (token).
Messages are numbered; a phone sends `hello {since, log}` and gets what it missed. The last 500 are kept in
`~/.local/state/goblinworks-voice/messages.json`, written at most once a second and on exit (SIGTERM/SIGINT).
Since 2026-12-11: `say` with `typed: true` is never read as a voice command; `interrupt {session?}` stops a session's
turn (Escape in its tmux pane); `history {session, before?, limit?}` pages back through the conversation (`more` says
whether older items remain).

Since 2026-12-11:
- **The log has an id**, made with the file. The hub sends it first after `hello` (`{type:"log", id}`) and in
  `GET /messages`; if the file is lost and the numbers start again, a phone that knew another log gets the whole new
  log and starts its count again, instead of hearing nothing until the numbers catch up.
- **Ids that match the chat history.** A message of the owner's keeps its `id`; Claude's answers carry `src`: the
  `reply` call's tool-use id (Claude Code passes it to the bridge as `_meta["claudecode/toolUseId"]`), or for an
  answer the Stop hook spoke, the uuid of the turn's last Claude row. History items carry the same: `id` for the
  owner's words, `ids` for the rows and `reply` calls behind Claude's. The app matches them, so nothing shows twice.
- **One reply per call.** The bridge sends each `reply` with a `replyId`; the hub stores a repeat of one it has
  (a slow ack, a resend) once, and answers with the first one's number.
- **Messages sent while Claude is busy** (Claude Code records them as `queued_command`) show in the history and
  start a turn, so the answer to one is spoken even after an earlier `reply` in the same turn.
- The Stop hook reads only the end of the transcript (2 MB, doubled until the turn's start is in it), not the whole file.

## The chat history (2026-12-11)

Under DECISIONS 56 (*"Chat history in the storage layer … one list keyed by stable ids, full scroll-back, search
later … Tool activity shows as one folded line per turn"*). What the code does (`src/chat.mjs`):

- **One list per session**, each item under a stable id: his message id (or the transcript row's uuid for words typed
  in the terminal or the Claude app), the row's uuid for each text block Claude writes, the `reply` call's tool-use id,
  and one folded tool line per turn (`tools-<first tool-use id>`, "ran 6 commands, edited 2 files", with the list of
  tools). Each item has a `seq`, its place in the list.
- **Followed from the transcript** every 2 s: a stat and the new bytes from the last offset (kept in the index). The
  first time a session is seen its whole transcript is read in (8 MB at a time; a 38 MB transcript took about 0.2 s).
  A new transcript for the session (a fork, a new conversation) is read from its start, rows newer than the list only.
- **What the hub says itself** goes in at once: his words, a `reply`, a block spoken in a call, the Stop hook's
  answer, a script's notice (a note). The transcript's copy lands on the same item by id; a hub copy whose id the
  transcript never uses (the Stop hook naming an earlier row, a bridge-made reply id) is matched by its words.
- **Kept** on files by default: `chat/<session>.jsonl` in the state folder (append-only, one line per change; a file
  with many old versions is written again whole when next opened) and `chat/index.json` (where each transcript was
  read to). With `GOBLIN_MONGO_URI` in the `.env` (and the `mongodb` driver, an optional dependency `npm install`
  brings), in the database instead: collections `voice_chat` and `voice_chat_meta`. `GOBLIN_STORE=files` keeps files
  anyway. A database that can't be reached at the start (a reboot: the hub up before the network) is tried again with
  backoff for up to 2 minutes, then the history is kept on files (said in the log). The next start with the database
  merges those files into it: per session, the items newer than its last one, renumbered after its last `seq`, ids
  already there skipped; then the files are renamed `<session>.merged-<time>.jsonl` so they are never merged twice
  (bug, 2026-12-14). This is the
  voice piece's own small store, so the voice piece works alone; it does not use the dev team's storage.
- **A removed session's list** is put aside (`<name>.removed-<time>.jsonl`, or renamed in the database), not deleted.
- **To the phone**: `history {session, beforeSeq?, fromSeq?, limit?}` answers from the list (`store: true`, items with
  `key` and `seq`); pages go by item number, so items sharing a time, or with none, are never lost at a page edge. An
  older app's `before` (a time) still works. Changes go out as `{type:"chat", session, items}`. `search {q, session?}`
  answers `{type:"search", q, results}`: items holding all of q's words, newest first, 50 at most. If the list fails,
  `history` falls back to reading the transcript as before.
- **No double answers** (2026-12-12; the owner: *"im still getting double messages from you"*): in a turn started by
  a voice message and answered with `reply`, the text Claude writes right after the reply (no tool call between), or
  in the reply's own message, restated it. Those items are now kept with `hidden: true`: left out of `history` pages
  and `chat` pushes, still found by `search`. Typed and terminal turns, text written before the reply, and text after
  further work (a reply "On it." first, the answer at the end) show as before. Known limit: words already pushed
  before the reply's row was read (the same message, read in two looks; a call's spoken block) stay on an open phone
  until the list is reloaded; the app has no removal yet. The app's tools
  line shows one ellipsized line per tool, so the words were not folded there. The session's instructions
  (`src/bridge.mjs`) now say to end the turn after `reply` without restating. Doubles already stored stay as they are
  (not fixed on read); new ones are not made.

## Nothing lost, nothing doubled (2026-12-11)

From a critic's list after DECISIONS 55 (what the code does, `src/hub.mjs`, `src/link.mjs`, `src/outbox.mjs`):

- **His words** wait in the hub's outbox (`outbox.json` in the state folder, written atomically) until the session's
  bridge confirms them (`{type:'delivered', id}`, sent once the channel notification or the tmux typing succeeded).
  Anything unconfirmed is sent again when the bridge reconnects, and survives a hub restart; the bridge puts an id in
  only once. A session that is not running, or is mid-turn, is said at once ("demo isn't running; it gets this when
  it's back", "Queued for demo."). A bridge started before this change (no `x-goblin-receipts` header) is sent to
  once, as before, until its session restarts.
- **"Thinking"** ends only at the turn's end (the Stop hook), when the session's bridge goes away, or when Claude
  Code's own session record says idle for 15 s (a watchdog, every 5 s). A `reply` mid-turn no longer ends it.
- **Replies** carry a `replyId`, one per `reply` call (Claude Code's tool-use id when it gives one; stored as `src`). While the hub is away, restarting or slow, the bridge
  keeps the reply and sends it when the hub is back; the hub stores and shows a `replyId` once. Claude is told
  "kept … do not send it again" instead of "the owner will not hear this". The bridge reconnects within 4 s.
- **Phones** are pinged every 20 s and one that does not answer is dropped, so "delivered to N phones" is true.
  Every `say` is acked by id (`{type:'ack', id}`), spoken commands included; an id the hub already handled is never
  run, stored or delivered again. The app sends again, after a reconnect, what was not acked (up to 10 minutes old),
  naming the session it was spoken to.
- **Retries and limits** (review 1, 2026-12-11): unconfirmed words are sent again every 30 s, three sends in all,
  then dropped with "Couldn't deliver to demo." (and the watchdog can end "thinking"); words waiting more than an
  hour are dropped with "Dropped N old messages for demo."; removing a session clears its waiting words. For 5 s
  after a hub start a missing session is "reconnecting", not "not running". A bridge that reconnects and confirms
  words it had already put in (`again: true`) starts no "thinking".
- **After an end-to-end test drive** (round 2, 2026-12-11):
  - **"Thinking" follows Claude Code both ways.** If the hub shows idle but Claude Code's session record says busy
    (the hub restarted mid-turn, the bridge came back mid-turn), the phone shows thinking. This happens as soon as
    the bridge connects, or after two watchdog looks 4 s apart. It never happens within 10 s of the hub ending a
    turn or him stopping one, so Claude Code's record has time to catch up. In a call, Claude is heard again for
    the rest of that turn. A bridge that drops while Claude Code says busy keeps "thinking"; if the session is gone
    for good, the watchdog ends it.
  - **"Couldn't deliver to demo."** ends "thinking" at once when nothing else is behind it: no words waiting, and
    Claude Code not busy.
  - **Say ids survive a restart.** The newest 500 handled ids are kept in `said-ids.json` beside `outbox.json`
    (written atomically). A command re-sent after a hub restart is not run again.
  - **One bridge per session.** Each bridge sends `x-goblin-started`, the time its process started. The hub keeps
    the newer process's bridge, whatever order they connect in; a bridge that does not send the header counts as
    new. The other bridge is closed with close code 4001 (`replaced`). The link (`src/link.mjs`) treats this as
    final: it does not reconnect, it logs why, and its `reply` returns an error instead of "kept". Before, the two
    took turns forever.
  - **The Stop hook's `POST /state {state: "idle"}`** goes through the same turn-end check as its spoken answer, so a
    turn answered with `reply` does not flash idle during a talk-over either. If Claude Code is gone and no bridge
    is up, waiting words no longer hold "thinking" on.
  - **Words go in in order.** A bridge with receipts gets only a session's first waiting message. The next one is
    sent after that one is confirmed or dropped, and only the first is re-sent.
  - **In a call:** a transcript row counts as spoken by its row id, so the same short words in two rows of one
    turn ("Done." … "Done.") are both said. Words the Stop hook or a `reply` already said still silence the one
    row that repeats them. A live block is sent to phones not in the call marked `said`, so they show it without
    speaking it. If he talks over Claude and the old turn ends before his words reach the transcript, "thinking"
    stays on (no idle flash) until the new turn ends. This uses the same talk-over mark as call round 2's barge
    mute (`hushed`): while his words are not in the transcript yet, the old turn's writing stays unspoken and its
    end does not show idle.
- **The hub's event loop**: the project list is read with `fs/promises` and kept 30 s; a session's worktree (git and
  the harness installer) is made asynchronously; the Remote Control check reads a transcript from its end the first
  time, back only to its last link event (at most 8 MB).
- **Hooks**: the activity hook (`bin/activity.mjs`) runs as an async hook, so tool calls never wait on it, and posts
  only when the activity changes (or every 20 s; forgotten at each turn's end, through a Stop hook). PreCompact shows and says "demo is compacting"; PostCompact clears
  it. Sessions pick up the new hook settings when their Claude restarts (the launcher writes them at each start).

## Permission prompts and Claude's questions (2026-12-11)

DECISIONS 56: a permission prompt is said and shown ("demo needs your OK") with Approve / Deny buttons in the app,
and never approved by voice. How it works (`src/approvals.mjs`, `src/hub.mjs`; checked against Claude Code 2.1.337):

- **What it says.** The launcher registers the activity hook for **PermissionRequest** too. Claude Code runs it the
  moment a permission dialog opens, with the tool and its input; its questions (AskUserQuestion) come through it as
  well. The hook posts `{session, activity, prompt, at}` to `/state`: `prompt` is `{kind:"approval", tool, detail}`
  (the command, the file, the address) or `{kind:"question", question, options}` (options only when there is one
  question with one answer to pick; otherwise the phone opens the chat). The Notification that follows a few seconds
  later changes nothing. A session started before this change has no such hook: its "needs your permission"
  notification makes the hub read the dialog from the session's tmux pane (`capture-pane`) instead.
- **Said and shown.** The hub says it once (`announce`, kind `approval` / `question`, with the prompt) and lists it
  on the session in every `sessions` frame (`prompt`, or null).
- **Answered.** The phone's buttons send `{type:"answer", session, id, choice}`: `approve` → key `1` (Yes, once),
  `deny` → Escape (Claude Code then ends the turn, so the hub ends "thinking"), an option's number → that digit. The
  hub sends the keys only if the pane still shows that same dialog: its footer is the pane's last line, and it shows the
  command's whole first line or the file's name, or the question and its numbered options; it is the same dialog
  the hub first saw there; and a second look just before the key still shows it. Otherwise nothing is sent and the
  phone is told. An old prompt's id answers nothing. Several dialogs at once (parallel tool calls) wait in order:
  the phone shows and answers the first, then the next (review 1, 2026-12-11).
- **Cleared** when another tool starts (a post from a hook that ran before the dialog opened is ignored), when the
  turn starts or ends (the Stop hook, the stop button, the watchdog, the bridge going), after it is answered, or when
  the pane has stopped showing it two looks in a row (every 5 s: answered at the terminal).
- **Restart needed:** the hub, for the new frames; each session's Claude, for the new hook (the launcher writes its
  settings at each start). Until a session restarts, its prompts are read from its pane.
- Voice sessions run in the machine's default permission mode; with *bypass permissions* (`docs/RUN-2026-12-09.md`,
  question 2) Claude Code asks for nothing, and none of this shows.

## The phone's own key (DECISIONS 80, 2026-12-13)

The shared token (`GOBLIN_VOICE_TOKEN`) opens the hub for the phone **and** for every session on this machine (their
bridges, hooks and scripts read the same `.env`), so the hub could not tell the owner's tap from a session's frame: a
session could Approve a proposal or answer another session's permission prompt. Now the phone also holds a **key of its
own**, and the **phone-only actions** take it: answering a proposal (Approve / Deny), answering a session's permission
prompt or question (the app's buttons send the same `answer` frame, so both are phone-only — Claude's choice), and
Ship's Merge and Close (`devteam/README.md`, *Ship*: the hub checks the key on those routes too), "ship it" on a
request, taking off a hold another token put, and **stopping a session's turn while it waits on the owner** (the app's
stop button sends Escape, which at a permission prompt is Deny). Everything else works as before with the shared token
alone.

**What it does not do** (the security review, 2026-12-13): the key stops a session from using **the hub's API** to
act as the owner. It does not stop a session **set on getting round it**: a session runs as the same user, so it can
read the hub's files, run the shell, and use `gh`, signed in with the repository's scope, to merge on GitHub directly.
What stops a session merging today is the harness guard refusing merges, plus this key; real protection needs the
sessions sealed off from the owner's files and sign-ins (DECISIONS 79 B) or GitHub's branch protection.

- **Where it lives.** The hub keeps only a SHA-256 of each key, in `phone-keys.json` in its state folder (mode 0600,
  written whole through a temp file; `src/phone-keys.mjs`), never the key. The phone keeps it beside the token, the same
  way (the app's private settings). The hub and `npm run pair` both write the file; each reads it again when it changes,
  so a key made or removed by the script counts at once, with no restart. A file that can't be read counts no key (said
  in the hub's log at start) and is left as it is for a person to look at.
- **How it is sent.** Beside the token, never instead of it: header `X-Goblin-Phone-Key: gwp_<64 hex>` on the
  `/ws` upgrade and on the dev team's HTTP calls. The key alone opens nothing (401). After `hello` the hub says
  `{type:"keyState", own, offered, canUpgrade}`: `own`, this connection carries a key the hub holds; `offered`, one was
  sent (held or not: a removed key); `canUpgrade`, the one-tap upgrade would work. A key removed while its phone is
  connected stops counting on that open socket at once.
- **Refused without it.** `{type:"error", error, needsPhoneKey:true}`, the error saying plainly: *"Only this phone's
  own key can do that: this connection has the shared token only. Upgrade this phone's key (Settings › Server), or pair
  it again (npm run pair on the hub)."* Nothing reaches the session; the proposal or prompt still waits. A bridge's
  `answer` is ignored, as before.
- **Issued at pairing.** `npm run pair` makes a new key each time and puts it in the QR code's link (`&key=…`) beside the
  address and token. It runs **only at a terminal** (stdin and stdout a TTY): from a script or a Claude session it
  refuses and prints nothing, so a session that runs it by mistake never mints itself a key. That is a guard against
  careless use, not a lock (a session runs as the same user; DECISIONS 79). `--label <name>` names the key in the list.
- **Listed and removed.** `npm run pair -- --list` (id, name, when, how made; never a key), `npm run pair -- --unpair
  <id>`, `npm run pair -- --unpair-all`. **Unpairing** from the app (the switcher's Disconnect) sends `{type:"unpair"}`
  and the hub removes that phone's key (`{type:"unpaired"}`); then the app forgets the server.
- **Migration: a phone paired before keys** keeps working for everything else and gets a **one-tap "Upgrade this
  phone's key"** (Settings › Server, and above Needs you): it sends `{type:"phoneKey?", label}` and the hub answers that
  socket only with `{type:"phoneKey", id, key}`; the socket counts as keyed at once and the app keeps the key. **The
  upgrade opens once**: only while no phone key was ever made on this hub. The first key made, by either way, leaves a
  flag in `phone-keys.json` and a marker beside it (`phone-keys.json.used`), so unpairing, `--unpair-all` or deleting
  the keys file never opens it again (the security review, 2026-12-13); after that a key is made only by `npm run pair`
  at the hub's terminal, and the upgrade says so. Every phone is told when the upgrade made one (a quiet
  notice: "A phone key was made for … If that wasn't you, remove it: npm run pair -- --unpair <id>"), so a key that
  something else took first would be seen. A phone that has its key and asks again gets `{type:"phoneKey",
  already:true}`. **Why not upgrade on connect by itself** (Claude's choice): anything holding the shared token
  connects to `/ws` the way the phone does — `npm run test-client`, a session's script — so an automatic upgrade would
  give the first such connection the key; the one tap is the owner's, and it is there only until the first key.
- **Never logged or printed.** The hub logs a key's id and name only; the key goes to the asking socket and the QR code,
  nowhere else (tested: `test/phone-key.test.mjs`).

## The app's crash reports (2026-12-11)

The app 0.22.x crashed on the owner's phone with no log (no crash reporting, no adb). From app 0.22.3 (what the code
does, `src/crashes.mjs`): the app writes any crash to its own files as it dies and sends it on its next connect as
`{type:"crash", id, version, at, thread, trace}`. The hub logs its first lines, keeps it in `crashes/` in the state
folder (one JSON file each, the newest 50), and answers `{type:"crashSaved", id}`, after which the phone deletes its
copy (a write that fails is not answered: the phone sends it again next time). `GET /crashes` (with the token) lists
them, newest first. No third-party SDK. Restart needed: the hub.

## Watching a project (optional, 2026-12-11)

Bolin v0 (DECISIONS 62; Claude's design, `src/watch.mjs`): a watcher in the hub with **no AI model**. It checks rules
over local files and commands and tells you when one fires. It is off unless its config file exists:
`GOBLIN_WATCH_CONFIG`, default `~/.config/goblinworks/watch.json` (`$XDG_CONFIG_HOME/goblinworks/watch.json`). Keep
it outside any repo: rules name a project's own paths. With no file, the hub logs one line and does nothing more.

The file is a JSON list of rules (or `{ "rules": [...] }`); a rule with a mistake is skipped and named in the log and
at `GET /watch`, the others still run. The file is read again when it changes. Each rule:

```json
{ "id": "swap", "title": "Swap is high", "every": 60,
  "check": { "kind": "memory" }, "fire": { "swapPercent": 80 }, "clear": { "swapPercent": 60 },
  "message": "Swap is high: {output}", "remindAfter": 7200 }
```

- `every`: seconds between checks (default 60, at least 5). `remindAfter`: seconds before it reminds you while it
  keeps firing (default 7200). `speak`: the spoken line (default: the title). `message`: the full text; `{output}`
  (cut to 300 characters), `{title}`, and the check's numbers (`{minutes}`, `{count}`, `{signature}`, `{value}` …).
- `check.kind`, kept cheap (no network unless a command of yours does it):
  - `command`: `cmd` is a list (`["~/bin/check.sh", "arg"]`), run without a shell, `timeout` seconds (default 20).
    Gives `exit` and `output` (stdout; more than 256 KB of it is an error).
  - `file-age`: `path` (a `*`/`?` glob in its last part is fine). Gives `minutes` since the newest match changed.
  - `file-match`: `path` and `json` (a dotted path, `a.b.0.c`): gives `value`. Or `path`, `lines` (the tail, default
    200) and optionally `select` (a regex: only the last line matching it): gives `output`.
  - `repeat`: `path`, `regex`, `lines` (default 500). Each match's signature is its capture groups (or the whole
    match). Gives `count` (of the commonest signature), `signature`, and `distinct` (how many different ones).
  - `memory`: from `/proc/meminfo`. Gives `swapPercent` and `memPercent`.
- `fire`: it fires when **any** of its tests holds: `exit: "nonzero"`, `match` / `noMatch` (a regex over the output),
  a number for `minutes`, `count`, `distinct`, `swapPercent`, `memPercent` (at or above), `equals` / `notEquals` /
  `above` / `below` (the JSON value). `for`: seconds it must stay bad first. A command's default `fire` is a non-zero
  exit.
- `clear` (optional): it clears only when **all** of its tests hold (numbers: below). Without it, it clears when
  `fire` no longer holds.

What you get: when a rule fires, one notice (the same as `/notify`: a short spoken line and the full text; the phone
holds it in quiet mode and never speaks it then). Nothing more until it clears, or until `remindAfter` while it keeps
firing. When it clears, a "Resolved: …" notice, shown and never spoken. A check that cannot run (a missing file or
command, a timeout) is an `error`, shown at `GET /watch` and logged once, never an alert. The states are kept in
`watch-state.json` in the state folder, so a restart does not alert again. `GET /watch` (with the token): each rule's
state (`ok`, `pending`, `firing`, `error`), since when, its last check and output. Restart needed: the hub.

## The chief (optional, 2026-12-12)

The owner's Chief of Staff (Bolin, DECISIONS 64; `docs/GOAL-CHIEF-OF-STAFF.md`): one always-on Claude Code session
that runs on **another machine** and joins this hub over Tailscale. Off unless set. On the hub's machine, all three or
none (the hub refuses to start with only some):

| Setting | What |
| --- | --- |
| `GOBLIN_CHIEF_SESSION` | His session's name, e.g. `bolin` (a session name: lowercase letters, digits, dashes). |
| `GOBLIN_CHIEF_TOKEN` | His own token, at least 32 characters, never the phones' `GOBLIN_VOICE_TOKEN`: `npm run new-token -- --chief`. |
| `GOBLIN_CHIEF_FROM` | The exact address(es) his bridge connects from (his machine's Tailscale address), comma-separated. No ranges or wildcards. IPv6 is lowercased and compressed (`FD7A:0:0::0001` → `fd7a::1`), as the hub sees a socket's. |

On **his** machine, his session's bridge (`src/bridge.mjs`) needs `GOBLIN_VOICE_HUB_URL=ws://<the hub's Tailscale
address>:8790/bridge`, the same `GOBLIN_CHIEF_TOKEN`, and `GOBLIN_CHIEF_SESSION` set to his own name (without it his
bridge doesn't get the chief's instructions: that session lines and `[alert]` lines are not the owner); it signs in with that token and, the hub being remote,
reconnects at a remote link's pace (1 s doubling to 30 s; `Backoff.REMOTE_HUB`). The hub must listen on its Tailscale
address (`GOBLIN_VOICE_HOSTS`, the default).

**Pictures for him** (the owner, 2026-12-13: *"I need … a way to send him pictures"*): the app's + on his tab sends
them with `POST /upload` naming his session (`session`); the hub keeps them in `uploads/<his session>/`, as a local
session's. The paths it names are no use on his machine, so his bridge (`src/chief-uploads.mjs`) fetches each from
`GET /upload/<his session>/<file>` with his token (the same base address as his hooks) into
`$XDG_STATE_HOME/goblinworks-voice/uploads/<his session>/` (0700, each file 0600; `GOBLIN_VOICE_STATE_DIR` moves it),
and the `[Images attached …]` line Claude gets names those copies. One that could not be fetched (hub away, 404, not a
picture, over 10 MB) is said in a line of its own, never dropped. The hub serves only a plain file directly in a
session's folder (no dot names, links or folders), at most 10 MB, with its picture type.

**Files for the owner** (the owner, 2026-12-14): any session, Bolin too, can send files with an answer: `reply`'s
`files`, absolute paths on the session's own machine (at most 6, 10 MB each). The bridge reads them there
(`src/reply-files.mjs`: a regular file only, opened without following a link; a missing, linked or too-big one fails
the reply with a line saying which) and sends their bytes as `attachments`; the hub keeps them in `uploads/<session>/`
as `<stamp>-f<i>-<name>`, owner-only, and lists them on the answer (`images`, hub addresses, as the owner's own). A
bridge's socket takes frames up to `BRIDGE_MAX_PAYLOAD` (about 81 MB; a phone's stays 64 KB). In the app the answer
shows pictures as pictures and other files by name; a tap fetches one with the token and opens it in another app.
Tests: `test/reply-files.test.mjs`.

**His hooks** (DECISIONS 74, his live line): nothing more to set. His machine runs his session with the same launcher
(`bin/voice-session.sh`, unchanged), whose settings already pass the hook commands (`bin/turn-start.mjs`,
`bin/activity.mjs`, `bin/speak-turn.mjs`); with `GOBLIN_VOICE_HUB_URL` set they post to that hub's base address
(`ws://h:8790/bridge` → `http://h:8790`, `wss` → `https`) with `GOBLIN_CHIEF_TOKEN` (`src/config.mjs` `hookTarget`,
`bin/env.mjs` `hubPost`), and only `/state`: a turn's start (`thinking`), each step (`activity`, never a permission
prompt: his dialogs are answered on his machine), and a turn's end (`idle`, tried three times). Without
`GOBLIN_CHIEF_TOKEN` beside `GOBLIN_VOICE_HUB_URL` they post nothing (never the phones' token off the machine) and say
why in `hooks.log` in the state folder. His Stop hook **speaks nothing** there (no
`/notify`): he speaks with `reply`, so a turn spent on an alert he chose to keep quiet stays quiet. `note_day` and `brief` are
allowed without a prompt by default (`GOBLIN_VOICE_ALLOWED_TOOLS`; a `.env` that sets the list itself must add
`mcp__goblin-voice__note_day` and `mcp__goblin-voice__brief`).

**His Mind** (DECISIONS 95, 2026-12-13; the owner: *"its still hard to see in bolins mind, I still feel like hes idle
a lot but there's no way to know"*): a timer on **his** machine collects what he is doing and sends it, about once a
minute, with his token from his address (`src/chief-mind.mjs`, tests in `test/chief-mind.test.mjs`):

```
PUT /chief/mind            Authorization: Bearer <GOBLIN_CHIEF_TOKEN>      (at most 8 KB of JSON)
{ "state": "working",                  // working | codex | idle | out of usage | codex-chat   (required)
  "since": "2026-12-13T17:50:00Z",     // when this state began (ISO time or ms)
  "step": "listing Winter on Etsy",    // his current tool step in plain words, from his session's activity
  "codexJobs": [ { "started": 1765648200000, "what": "goblin-goods: product photos" } ],
  "idleMinutes": 18,                   // minutes since his last turn ended
  "inProgress": 2,                     // his jobs in progress
  "at": "2026-12-13T18:00:00Z" }       // when the timer collected it
→ 200 {ok, state, receivedAt}   400 a bad body (said why)   413 over 8 KB   403 any token but his   401 not from his address
```

Only `state` is required; unknown fields are dropped. Cleaned like his other words: tags removed, control, line and
paragraph separators and bidi overrides made spaces, zero-width characters gone; `step` cut at 200 characters, a job's
`what` at 160, at most 10 jobs; `idleMinutes` rounded, `inProgress` a whole number, both 0 or more; times in ms (a
`since` or `started` in the future or older than 30 days: null; `at` outside 30 days before to 5 minutes after it came:
when it came). The hub keeps the latest and the distinct steps of the last 15 minutes in memory and in
`chief-mind.json` in its state folder (0600; a file that can't be read is set aside). The owner's token reads it:
`GET /chief/mind` → `{mind: {state, since, step, codexJobs, idleMinutes, inProgress, at, receivedAt, recent: [{at,
step}] (newest first), stale} | null}`; `stale`: nothing for 10 minutes. Phones get the same as `{type:"chiefMind",
mind}` after `hello` and on each PUT; the app's *Now* card above his Today shows it (`voice/android/README.md`). The
timer itself lives on his machine, not in this repository.

**A dead link is noticed both ways:** the hub pings every bridge every 20 s and drops one that missed a pong (a
half-open socket: his machine off the tailnet), so he shows away and lines for him are kept; his link drops a hub it
has heard nothing from (no words, no ping) for 65 s and connects again.

**Who may open `/bridge`** (`src/auth.mjs` `bridgeAccess`, tests in `test/chief.test.mjs`):
- From this machine (`127.0.0.1`, `::1`, `::ffff:127.0.0.1`) with `GOBLIN_VOICE_TOKEN`: any session's bridge, as before,
  **but never the chief's name** (review, 2026-12-13: such a bridge could send briefs as him and knock his real bridge
  off with "replaced", after which his link stopped for good). The hub learns which sign-in opened the bridge
  (`src/http.mjs` → `attachBridge(…, {access})`) and closes one naming the chief without his sign-in, or his sign-in
  naming anyone else, with **4003** (`CHIEF_ONLY`, `src/link.mjs`) before it touches his bridge: his stays up, nothing
  it sent is taken. A link closed with 4003 says why in its log and stops reconnecting (its settings are wrong); tests
  in `test/chief-briefs-review.test.mjs`.
- From anywhere else, only when **all** hold: a chief is set; the address is in `GOBLIN_CHIEF_FROM` (exact, after
  dropping `::ffff:`); the session it names (`x-goblin-session`) is exactly `GOBLIN_CHIEF_SESSION`; and it presents
  `GOBLIN_CHIEF_TOKEN` (constant-time compare).
- **Refused** (401): a remote bridge with the phones' token, naming another session, from an unlisted address, or with
  no chief set; the chief's token on `/ws` (phones) or on a bridge from this machine. The chief's token opens nothing
  but his own bridge and **his hooks' one route** (DECISIONS 74, `src/auth.mjs` `chiefHttpAccess`, tests in
  `test/chief-live.test.mjs`): `POST /state` (`CHIEF_HTTP_ROUTES`), only from an address in `GOBLIN_CHIEF_FROM` (never
  from this machine), and only when the body names his own session (`session` = `GOBLIN_CHIEF_SESSION`); a `prompt` in
  it is dropped; and **pictures delivered to him** (2026-12-13, `chiefUploadPath`, tests in
  `test/chief-pictures.test.mjs`): `GET /upload/<his session>/<file>`, from the same addresses; and **his project
  feeds** (DECISIONS 87, `chiefFeedPath`, tests in `test/chief-feeds.test.mjs`): `PUT /chief/feeds/<name>`, from the
  same addresses; and **his status** (DECISIONS 95, `CHIEF_HTTP_ROUTES`, tests in `test/chief-mind.test.mjs`):
  `PUT /chief/mind`; and **assets review** (request 36, `chiefAssetsPath`, tests in `test/assets-review.test.mjs`):
  `PUT /chief/assets/<set>` and `GET /chief/assets/<set>/verdicts`. Every other HTTP route, another session's name, or another address: 401.

**What the hub does with him** (`src/hub.mjs`):
- He is **never in the sessions list** (not the sidebar, not Projects). Phones get a `chief` frame instead —
  `{type:"chief", name, connected, lastActivity, state, activity, activityAt}` (`lastActivity`: when he last answered,
  ms; his live line from his hooks, DECISIONS 74: `state` `thinking` | `idle` (null until his hooks first report since
  the hub started), `activity` his current step as a session's (`testing`, `reading` …), `activityAt` when either last
  changed, ms) — after `hello` and with every sessions list, so on each change. The app shows "Thinking…", the step in
  plain words ("Running tests…") or "Idle since 6:05 PM" under "Bolin · Chief of Staff" (app 0.25.0); "Offline" when
  his bridge is down. Without a chief, `{type:"chief", name:null}` after `hello`, so an app
  forgets one that was removed. His chat is left out of the phones' search results.
- A local session under his name is never started by the hub (logged once), and new sessions never take his name.
- The phone talks to him with the usual `say`, `session` set to his name; words for him are never voice commands. His
  `reply` comes back as a message with `session` his name; his chat list fills like any session's (his words and
  answers, and the lines sessions tell him, as notes). He is not a session to switch to.
- His **turn state comes from his own hooks** (DECISIONS 74; before, 2026-12-12, the hub kept none): his words never
  start "thinking" here and are never "Queued for …"; his bridge going away ends a turn the hub shows him in, and so
  do 10 minutes with no post from his hooks (`CHIEF_QUIET_MS`: a Stop post that never arrived). Claude Code's own
  status can't be read for him: his pane is on his machine.
- **`tell_bolin`**: with `GOBLIN_CHIEF_SESSION` set (bridges read the same `.env`), every other session's bridge offers
  the tool `tell_bolin({ text })`; the hub puts the line into his session as `[from <session>] <text>` (one line:
  newlines and control characters become spaces, so no session can fake another's line), **marked as a session's
  line, not the owner's**: on the channel `source="session" kind="tell" from="<session>"` (the owner's words carry
  `source="phone"`), typed `[goblin-voice message_id=… kind=tell from=<session>]`. His own bridge's instructions say so,
  and that lines starting `[alert]` come from his watcher: context, answered with `reply` only when the owner needs to
  know. While he is away a line is **kept** (the outbox, on disk, for up to an hour; one older is dropped quietly,
  never announced to the phones) and delivered when his bridge is back; the tool says "kept". If the hub itself is unreachable the tool says so and nothing is kept. His own bridge
  has no such tool. The tool is allowed without a prompt by default (`GOBLIN_VOICE_ALLOWED_TOOLS`).

- **`ask_session`** (the owner, 2026-12-12, option A: *"i need him to get caught up"*): the chief, and only he, may
  **ask** a session a question — nothing more. His bridge offers `ask_session({ session, question })`; the hub puts it
  into that session as `[Bolin asks] <question>` (one line, as a tell), marked `kind="ask" from="<chief>"` (typed:
  `kind=ask from=<chief>`). Every other session's instructions say: a question from the Chief of Staff, not the owner;
  answer it with `tell_bolin`, plain, factual, brief; change, start, stop or build nothing for it; no `reply` to the
  owner for it. The session's turn for it is **never read to the owner** (the Stop hook only ends it; in a call nothing
  of it is spoken as it is written) and shows in its chat as a note, not his words. A question that arrives while his
  own turn is running joins that turn, and his answer is spoken as usual; his own words arriving during a question's
  turn are answered aloud (`src/transcript.mjs` `turnStart`, `src/hub.mjs` `sessionTurn`). A session not on the list is an error naming those there are; one that is away gets
  the question when it is back (the outbox, an hour), as a tell. Asks from any other bridge are refused. Allowed without
  a prompt by default, like `tell_bolin` (`src/bridge-tools.mjs`, `src/hub.mjs` `ask`).

- **`propose_to_session`** (DECISIONS 66, the owner: *"a path for me to give him explicit permission on a plan, hes
  making me copy and paste right now"*): the chief, and only he, may put a message for a session **in front of the
  owner** — `propose_to_session({ session, message, why })`. Nothing reaches the session yet. The message is at most
  1200 characters and the why 300 (longer is refused, "Shorten it": he must be able to read all of it before he
  approves); text of his that looks like the approval mark or a message's envelope (`[The owner approved`,
  `kind=approved`, `<channel`, `[goblin-voice`) is defanged, in asks and requests too. The hub keeps it (on disk,
  `proposals.json`; at most 20 at once; none loaded when no chief is set; dropped, and he is told `[expired] <session>:
  … (the session was removed)`, when its session is removed) and sends phones `{type:"proposals", list:[{id, kind:"proposal", from, session,
  text, why, at, expiresAt}]}` (after `hello`, and on every change), and announces it once (`kind:"proposal"`, "Bolin
  asks your OK for demo."); the app lists it with the permission prompts and posts a notification with Approve / Deny.
  Answered with the phones' usual `{type:"answer", session, id, choice:"approve"|"deny"}`: **only a phone can answer**
  (the chief's token opens no phone socket; an `answer` from any bridge is ignored).
  - **Approve:** the session gets one line, `[The owner approved, via Bolin] <message>`, marked `kind="approved"
    from="<chief>"` (on the channel `source="phone"`: the owner's word). Its instructions say it carries the owner's
    authority — act on it as if he typed it, answer it with `reply` as his voice messages, and tell Bolin with
    `tell_bolin` when done. Its turn is his: spoken as usual. In its chat it shows as his message with "via Bolin"
    (`via:"bolin"`). The chief gets `[approved] <session>: <message>` (`kind="outcome"`: not the owner speaking).
    A session that is away gets it when it is back, kept for 24 hours (not the outbox's hour); never delivered, the
    chief hears `[undelivered] <session>: …` and the owner gets a quiet notice (shown, not spoken).
  - **Deny:** the chief gets `[declined] <session>: <message>`; the session nothing.
  - **No answer in 24 hours:** it goes; the chief gets `[expired] <session>: <message>`.
  The proposal shows in his chat as a note (`[proposed to demo] …`), and each outcome too (`src/hub.mjs` `propose`,
  `answerProposal`; tests `test/chief-plans.test.mjs`).

- **`sessions_now`** (DECISIONS 66: Bolin sees what every session is doing): his bridge only, no arguments. For each
  session but him, what the phones' Projects tab shows, from what the hub already sends them: `name`, `dir`, `running`
  (its bridge is up), `active`, `state` (`thinking`, `idle`, or `waiting` when a prompt waits for the owner),
  `activity` (its hooks' word: `testing`, `coding` …), `now` (the overview's line: "Running tests…", "Waiting for the
  owner's OK: Bash", "Session not running", "Idle"), `lastAnswer` (its last answer's first line) and `lastAnswerAt`,
  and `waiting: {prompt, proposals}` (`src/hub.mjs` `sessionsNow`). Reading it changes nothing.

- **`nudge_session`** (DECISIONS 66, option B of 65: small safe requests): his bridge only,
  `nudge_session({ session, request })`. The session gets one line, `[Bolin requests] <request>`, marked `kind="nudge"
  from="<chief>"` (a session's line, like an ask: its turn is never read to the owner). Its instructions (Claude's
  proposal of what is small and safe, to be changed by use): do it only if it is small, safe and within its normal
  rules — re-run or rebuild a failed or stuck job, rebase, restart a stuck process it owns, re-check something;
  anything else (new work, deleting, merging, shipping, spending, changing plans) it does not do, and tells Bolin it
  needs the owner (he may then `propose_to_session`). Either way it answers him with `tell_bolin`. **The owner is told
  each time**, quietly: a note in Bolin's chat (`[requested of demo] …`) and phones get `{type:"nudge", id, from,
  session, request}`, which the app shows as a silent notification "Bolin asked demo: …". Kept for a session that is
  away (the outbox, an hour), as an ask.

- **Voice to Bolin** (DECISIONS 66): said in any session, "Bolin, …", "tell Bolin …" or "hey Bolin …" **at the start**
  of an utterance goes to him as the owner's words (source phone, stored and shown in his chat), not to the active
  session (`src/commands.mjs` `parseCommand(text, names, {chief})` → `{cmd:"chief", text}`, the words as said). What
  counts (review, 2026-12-12): "hey / tell / ask Bolin …" (there a near miss of his name counts: one letter off, same
  first letter, "Bolan"); "Bolin," with a comma or other pause mark after the name; "Bolin can you / could you / would
  you / please …". His bare name followed by anything else ("Bolin should …", "Bolin the heartbeat is broken") and a
  mention later in a sentence ("the build is fixed, tell Bolin") stay with the active session; typed words are never
  commands. The app's Bolin tab has its own mic too (app 0.24.0).

- **His day** (DECISIONS 74, Claude's option 2; the owner, 2026-12-13: *"yes to bolin upgrades"*; `src/chief-day.mjs`, tests `test/chief-day.test.mjs`): the
  hub keeps a list of short entries for him, in `chief-day.json` in its state folder (mode 0600; a file that can't be
  read is set aside as `chief-day.json.corrupt-<time>`, said once in the log; none without a chief), the last
  7 days, at most 1000 entries, each `{id, at, kind, text, session?}` (text up to 1000 characters: the first line is
  what shows, the rest when tapped). Written by the hub as things pass through it: a session's `tell_bolin` (`tell`,
  whatever it says: kinds say where an entry came from), his `ask_session` (`ask`), `nudge_session` (`nudge`), `propose_to_session`
  (`proposal`, with its why), each outcome line he gets (`outcome`: approved, declined, expired, undelivered), and his
  `reply` to the owner (`reply`, its first line). Alerts from the watcher on his own machine (typed into his session as
  `[alert] …`) never pass through the hub: his instructions say to note each one he handles, raised or not. Text is
  cleaned: control characters, line and paragraph separators, bidi overrides and zero-width characters go. **`note_day({ text, kind })`**, his bridge only (kind `looked` | `quiet` | `built` | `other`),
  for what the hub can't see; his instructions: note anything worth the owner seeing later, especially alerts he chose
  not to raise and why (`quiet`: "runner alert: builders paused on purpose, stayed quiet"), what he looked into
  (`looked`) and workshop builds (`built`). Phones ask `{type:"chiefDay", since?}` (`since`: their midnight, ms) and get
  `{type:"chiefDay", entries}` newest first (at most 500; empty with no chief); each new entry is pushed as
  `{type:"chiefDay", entries:[e], added:true}`. The app's Bolin tab has Chat | Today: today's entries, newest first,
  time, an icon per kind, one line each, tapped open when there is more or the line is cut off (app 0.25.0).

- **His briefs** (DECISIONS 76: Claude's proposal; the owner, 2026-12-13: *"Yes."*; `src/chief-briefs.mjs`, tests
  `test/chief-briefs.test.mjs`): **`brief({ kind, spoken, text })`**, his bridge only (kind `morning` | `evening` |
  `other`); his instructions: send morning and evening briefs with `brief`, not `reply`. The hub sends it to the phones
  **as his reply** (a message from him, `spoken` said in the glasses by his replies' speaking rules — shaped for the ear,
  capped; none given, the text's first sentences — and `text`, the whole brief in markdown, on the phone; the message
  carries `brief: <id>`), keeps it in `chief-briefs.json` beside `chief-day.json` (the last 30 days, at most 200, each
  `{id, at, kind, spoken, text, opened}`, text up to 20,000 characters; mode 0600; a file that can't be read is set
  aside as `chief-briefs.json.corrupt-<time>`, said once in the log; none without a chief), writes a `brief` entry in
  his day ("Morning brief: …", instead of a `reply` entry), and pushes `{type:"briefs", list:[b], added:true}`. The same
  tool call sent again is kept once. Phones ask `{type:"briefs"}` and get `{type:"briefs", list}` newest first, at most
  60, each **without its text** (`{id, at, kind, spoken, opened}`; empty with no chief); `{type:"brief", id}` answers
  one in full (`{type:"brief", id, brief}`, null if gone), asked when it is opened; `{type:"briefOpened", id}` marks one
  opened, kept, and every phone gets `{type:"briefOpened", id}`. In his transcript a `brief` call counts as a `reply`:
  the Stop hook doesn't speak that turn again, and the chat shows the brief as his answer.
  The app's Bolin tab has Chat | Today | Briefs: Briefs lists them dated ("Morning brief · Sun Dec 13, 8:00 AM"), a tap
  opens the full text (markdown) and marks it opened; the newest brief, while unopened, is pinned as a card at the top
  of Today (never an older one), and back from a brief opened there returns to Today (app 0.26.0).

- **His project feeds** (DECISIONS 87, item 4: his money project as a Goblinworks project; the owner, 2026-12-13:
  *"dashboard needs to be in goblinworks somewhere"*; `src/chief-feeds.mjs`, tests `test/chief-feeds.test.mjs`). He
  runs a small project of his own and writes a compact JSON feed for it, hourly, with **`PUT /chief/feeds/<name>`**:
  his token, from an address in `GOBLIN_CHIEF_FROM` only. The name is `^[a-z0-9][a-z0-9-]{0,39}$`; the body a JSON
  object of at most 32 KB (413 over it; past about 1 MB more the hub stops reading and cuts the stream); at most 8 feeds (a ninth new name: 409; one kept may always change). `title`
  in the body is the card's title (at most 60 characters; none: made from the name, `goblin-goods` → "Goblin Goods");
  the rest is kept **as data only**: strings cleaned of tags, control characters, bidi overrides and zero-width
  characters and cut at 300 characters (never inside one), lists cut at 50, numbers finite (else 400), at most 5 levels
  deep and 50 keys an object; keys cleaned the same way (one empty, clashing or `__proto__`-like after that: 400). What
  was cut is named in the answer (`{ok, name, receivedAt, trimmed:[paths]}`). Unknown fields are kept (the shape may
  grow). Nothing from him is ever rendered as HTML. Kept in `chief-feeds.json` beside his briefs (0600; a file that
  can't be read is set aside, said once in the log; none without a chief). The shape the app reads, as his shop's feed
  sends it (money in cents; `orders.month` is the last 30 days; `today` only when known):

  ```json
  {"title": "Goblin Goods", "asOf": "2026-12-14T04:55:19+00:00",
   "listings": {"etsy": 21, "itch": 5}, "orders": {"month": 3, "today": 0},
   "revenueCents": {"month": 123456}, "fees": {"spentCents": 680, "budgetCents": 1500},
   "lastSale": {"at": "2026-12-14T04:10:00Z", "what": "Swamp tiles", "where": "itch"},
   "experiment": "A free sampler beside each pack",
   "team": [{"role": "scout", "state": "working", "doing": "a daily market scan"}, {"role": "critic", "state": "idle"}]}
  ```

  Also read, from the first shape (0.31.0): `week` `{views, downloads, purchases, earned, cost, margin}`, `products[]`,
  `bet` `{name, pieces, price, state, success}` and `team` as `{role: state}`. A card shows only the sections its feed
  has; a feed with none of them (Quill's `quill`, for the village) is not a project: not on the Projects view or in
  the switcher (app 0.34.0).

  From his machine, with the token and hub address from his own environment (never typed into a chat). The base
  address is his bridge's `GOBLIN_VOICE_HUB_URL` made HTTP, as his hooks do (`ws://h:8790/bridge` → `http://h:8790`):

  ```sh
  HUB="$(printf %s "$GOBLIN_VOICE_HUB_URL" | sed -e 's#^ws#http#' -e 's#/bridge$##')"
  curl -fsS -X PUT "$HUB/chief/feeds/goblin-goods" \
    -H "Authorization: Bearer $GOBLIN_CHIEF_TOKEN" -H 'Content-Type: application/json' \
    --data-binary @feed.json
  ```

  The owner's token (the phones') reads and deletes: `GET /chief/feeds` (`{feeds:[{name, title, updatedAt,
  receivedAt}]}`, times in ms; `updatedAt` is the feed's own when from 30 days before it came to 5 minutes after, else when it
  came), `GET /chief/feeds/<name>`
  (`{feed:{name, title, updatedAt, receivedAt, data}}`), `DELETE /chief/feeds/<name>`. The owner's token cannot write
  one (403); his token cannot read or delete (401). Phones get `{type:"chiefFeeds", feeds}` after `hello` (all, an
  empty list too), `{type:"chiefFeed", feed}` on each PUT and `{type:"chiefFeed", name, removed:true}` on a delete.
  The app (0.31.0; 0.31.1 clamps a feed's time before reading its age) shows a card per feed on his tab's Projects view, and lists them under "Bolin's projects" in the
  switcher.

- **Assets review** (request 36; the owner via Bolin, 2026-12-14: a gallery and a "Needs your eye" queue, phase 1;
  `src/assets-review.mjs`, tests `test/assets-review.test.mjs`). General: a *set* of assets his team made, each with
  pictures, a status and a critic's notes. He sends a set whole, from his address with his token:

  ```sh
  curl -fsS -X PUT "$HUB/chief/assets/goblin-goods" \
    -H "Authorization: Bearer $GOBLIN_CHIEF_TOKEN" -H 'Content-Type: application/json' --data-binary @set.json
  ```

  The body is `{manifest, files: {"<relative path>": base64}}`; the manifest is `{generated, title?, assets: [{id,
  name, status: draft|critic_passed|owner_approved|changes_requested, images: [relative paths], critic?: markdown,
  verdict?, updated}]}` (`title` is what the app's entry says; none: made from the set's name). Checked whole: set
  names and ids `[a-z0-9_-]{1,64}`; paths relative, segments of letters, digits, `_`, `-` and dots, none starting with a
  dot (so no `..`); `.gif`, `.png`, `.jpg`/`.jpeg` or `.webp` only, and the bytes must begin as that type does; each
  picture at most 5 MB (413), all at most 50 MB (413), and at most 4096 pixels on a side, read from its header (PNG,
  GIF, WebP, JPEG; one whose size cannot be read: 400); no picture's path may be a folder of another's; every picture an
  asset names must be sent. A failure writing it is a plain 500 (the details in the hub's log, no path in the answer). It is kept under the
  hub's state (`assets/<set>/`, the owner's only) and replaces the one before atomically (a new version folder, then
  `current.json` renamed into place). Claude's choices: at most 8 sets, 500 assets, 20 pictures an asset, a critic's
  notes of 20,000 characters.

  Revisions (Codex on #44, 2026-12-14): the hub gives the set a `revision`, new with every PUT, and each asset a `rev`, a
  hash of what the owner sees of it (its name, pictures' paths and bytes, critic's notes and `updated`; not its status or
  verdict), so new artwork sent under the same paths is never shown or judged as the old.

  The phone (the owner's token) reads: `GET /chief/assets` (`{sets:[{set, title, generated, revision, receivedAt,
  counts}]}`), `GET /chief/assets/<set>` (`{set, manifest}`, with `revision` and each asset's `rev`), and `GET
  /chief/assets/<set>/files/<path>?rev=<revision>` (inline, its type, `nosniff`; a `..` in the path is refused, never
  resolved; a `rev` that is not the set's now: 404, so an old revision's name never gets the new picture). It gives a
  verdict with `POST /chief/assets/<set>/verdicts` `{id, verdict: approved|changes, note?, rev}` (note at most 2000
  characters; `rev`, the asset's revision looked at, required (400): not the one stored now, 409): the hub appends `{id, verdict, note, at, rev}` to
  the set's `verdicts.jsonl`, shows the asset as `owner_approved` / `changes_requested` at once, and tells him through
  his bridge as a hub notice (kind `outcome`, never the owner's typed words): `Asset "<name>" (<id>): approved` or
  `Asset "<name>" (<id>): changes requested. The owner's note: "<note>"` (the name, his own data, quoted and defanged;
  only the note is the owner's). He
  pulls them with `GET /chief/assets/<set>/verdicts?since=<at>` (`{verdicts:[…]}` after that time, oldest first). A
  verdict stays shown over his status while the asset's revision is the one it was given on (sent again unchanged, it
  stands; new artwork or words, his status shows), whatever either machine's clock says. His
  token reads no manifest or picture and gives no verdict (401); the owner's cannot send a set (403). Phones get
  `{type:"assetSets", sets}` after `hello` and on every change.

  Request 40 (the fresh review of #44, 2026-12-15; Claude's choices, for the owner to change):
  - **Removing a set:** `DELETE /chief/assets/<set>` with the owner's token (the chief's: 401, it is not one of
    his routes) removes it whole, its pictures and verdicts, and frees its slot of the 8;
    phones get the new `assetSets`. 404 when there is none.
  - **One path string:** any request whose path as sent or as read starts `/chief/assets` must have the two the same
    (no `.`, `..` or `%2e` segments): else 400, before the token is looked at.
  - **A verdict once:** the app sends `clientId` (8 to 64 of `[A-Za-z0-9_-]`) with each verdict; sent again with it,
    the hub logs nothing, tells nobody and answers the first entry (`repeat: true`); the same id for another asset or
    verdict: 409. Without one, each verdict is its own (older apps). Kept in the log as `clientId`.
  - **One PUT at a time:** while one is being read or stored, another gets 429 with `Retry-After: 5` (each holds up to
    about 300 MB); the pictures are hashed and written without holding the event loop.
  - **`?since=`** is a verdict's `at` exactly as the hub writes it (`2026-12-15T10:00:00.000Z`); anything else: 400.
  - What a crash left in a set's folder (`.tmp-*`, `current.json.tmp-*`) is removed when the hub starts.

- **`usage`** (the owner, 2026-12-13: *"also bolin needs access to usage data"*): his bridge only, no arguments,
  read-only. The hub answers with exactly what the phones' usage page gets (`src/usage.mjs` `UsageMonitor.ask`, the
  same once-a-minute reading): per account its label (alias, or the email before the @), plan, in use or not, the
  5-hour and weekly windows (percent, reset, pace), today and the last 7 days, the reading's age, and Claude Swap's
  auto-switch point; `{available:false}` when the hub has no usage source. Never an email, organization or token: the
  frame is built field by field from Claude Swap's listing. Bridge frame `{type:"usage?", call}` →
  `{type:"usageNow", call, usage | error}`; any other bridge is refused (`src/hub.mjs`; tests
  `test/chief-usage.test.mjs`). Allowed without a prompt by default; a `.env` that sets `GOBLIN_VOICE_ALLOWED_TOOLS`
  itself must add `mcp__goblin-voice__usage`.

Restart needed: the hub (for the settings), and each session (for the tools).

## Answering with Codex (optional, DECISIONS 94, 2026-12-13)

When Claude Code is out of usage, OpenAI's Codex CLI can answer a voice session instead (it runs on a ChatGPT plan;
install it and sign in with `codex login` first):

    node bin/codex-bridge.mjs --session <name> --cwd <the session's directory>

It reads the same `.env` as the Claude bridge (the session name, `GOBLIN_VOICE_TOKEN` or the chief's settings, the hub
URL) and connects as that session's bridge, so it **takes the session over**: the hub closes the Claude bridge, which
stops for good. To hand back, stop the Codex bridge and start or restart the Claude Code session. Each message (and
its pictures) runs one `codex exec` turn in `--cwd`, resuming one Codex conversation per session (kept in
`~/.local/state/goblinworks-voice/codex-<name>.json`); Codex reads the directory's `AGENTS.md`. Its final message is
the reply: the first paragraph spoken, the rest shown on the phone. "Still working on it." is said after a minute.
Settings: `GOBLIN_CODEX_ARGS` (Codex `-c` overrides; default no approval prompts and writes inside the directory, e.g.
add `-c sandbox_workspace_write.network_access=true` for network), `GOBLIN_CODEX_TIMEOUT_MIN` (default 15).

## Tests

`npm test` — the token check, config (never listens on every interface), protocol, store, delivery, and an end-to-end
HTTP/WebSocket test with a fake session.

## Round 3 (2026-12-11)

A critic's list after the voice features were combined (what the code does, `src/hub.mjs`, `src/chat.mjs`,
`src/store.mjs`):

- **Words wait behind a prompt.** While a session has a permission prompt or a question open, his words stay in the
  outbox (not sent, not counted as failed sends) and go in when the prompt clears: answered, denied, gone from the
  window, the turn moving on or ending. He hears "demo needs your OK first; it gets this after." A prompt is never
  answered by voice (DECISIONS 56).
- **After a restart, `ready` follows Claude Code**: if the active session's own record says busy (and the hub didn't
  just end its turn), the hub shows thinking before it answers `hello`, so a call that rode out the restart doesn't
  take the restart for the turn's end; the watchdog ends it when Claude Code goes idle.
- **A session made from the phone** (`create`, a new or imported project) is "starting" until its bridge is first up
  (90 s at most): "fresh is starting; it gets this in a moment."
- **Memory**: a session's chat list nobody used for 10 minutes (no page, no new words, no search) leaves memory; its
  transcript is then only stat'ed until it grows. Search reads a list that isn't in memory item by item from its file
  (`adapter.scan`; a cursor in MongoDB) without keeping it.
- **The call by voice** is said "Call started." / "Call ended."; "start a call" and "end the call" work too.

## Round 4 (2026-12-11)

A second end-to-end test drive (what the code does, `src/hub.mjs`, `src/outbox.mjs`):

- **Words naming a session that is not there** (a notification's reply after the session was removed) go nowhere.
  Before, they ran in the active session. The phone that sent them gets `{type:"error", id, final:true}` ("There's no
  session called other."); spoken words are also said to that phone only. The app (0.22.1) stops sending them again,
  and a notification reply's line says "not sent: there's no session called other". Words that name no session still
  go to the active one.
- **Prompts survive a hub restart.** Open prompts are kept in `prompts.json` beside `outbox.json` (written
  atomically) and come back at start with the same ids, so the Approve / Deny buttons return and the words held
  behind them stay held. Each is checked against the pane again and dropped after two looks without it. When a
  bridge comes up with words waiting and no prompt on record, the hub reads the pane first; a dialog there holds the
  words (DECISIONS 56: never approved by voice). A turn the hub finds on (Claude Code says busy) keeps its prompt.
- **The barge mute covers `reply` and the Stop hook's answer.** While he talks over Claude, or until his new words
  show in the transcript, a reply or the old turn's last answer is stored and shown marked `said: true`, not spoken.
  Its words count as spoken, so their transcript row is not said later either. Only while a call is on: a call that
  ends mid-barge does not silence the rest of the turn.
- **In a call, words to another busy session** (a notification's reply) do not wait for his words in that session's
  transcript: only the followed, active session is read (and only when its transcript can be followed). Its Stop
  hook ends its turn as usual.
- **Per phone:** "Queued for demo.", "needs your OK first", "isn't running" and "Call started/ended" go only to the
  phone that spoke, not to another phone's call.
- **Tests** wait for the frame or condition they need (`test/support.mjs`: `until`, `sync`), not fixed sleeps, and
  every server a test starts is closed after it, even when an assertion fails.
- **Restart needed:** the hub. The app 0.22.1 for the "not sent" line (older apps show the error and send the words
  again on each reconnect, which the hub refuses each time).
