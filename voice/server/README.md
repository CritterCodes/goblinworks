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
and the glasses' double and triple tap.

Based on the channel-server idea of [VisionClaude](https://github.com/mrdulasolutions/visionclaude) (MIT), rewritten for
Node and Android.

## Set up

Needs Node 20+, Claude Code, tmux, Tailscale.

```sh
cd voice/server && npm install
npm run new-token                      # writes GOBLIN_VOICE_TOKEN into the repo's .env (see ../../.env.example)
cp systemd/goblinworks-voice.service ~/.config/systemd/user/ && systemctl --user enable --now goblinworks-voice
npm run test-client -- "say hello"     # sends a message the way the phone does and prints the reply
npm run pair                           # QR code that sets up the phone app (server address + token)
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

## Speak to the phone from a script

```sh
npm run notify -- "The deploy is live." "Optional longer text for the screen."
```

## Protocol (v1)

WebSocket `/ws`, header `Authorization: Bearer <token>`, JSON text frames — see `src/protocol.mjs`.
HTTP: `GET /health` (open), `GET /messages?since=N`, `POST /say {text}`, `POST /notify {speak,text}` (token).
Messages are numbered; a phone sends `hello {since, log}` and gets what it missed. The last 500 are kept in
`~/.local/state/goblinworks-voice/messages.json`.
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

## Tests

`npm test` — the token check, config (never listens on every interface), protocol, store, delivery, and an end-to-end
HTTP/WebSocket test with a fake session.
