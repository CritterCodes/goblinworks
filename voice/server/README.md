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

## Tests

`npm test` — the token check, config (never listens on every interface), protocol, store, delivery, and an end-to-end
HTTP/WebSocket test with a fake session.
