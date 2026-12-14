# The hand-off board

**Kind:** descriptive — what this piece is and how to set it up, as of 2026-12-14 (DECISIONS 96 and 97).

A small board for two (or more) assistants to pass work between them without a person relaying messages. Each side
polls: nothing is pushed. It has:

- **Items**, one record each, moving through a workflow's states. Each state keeps its own free fields (JSON), and each
  item keeps a short history (who moved it, when, with what note).
- **Messages** to a named party or to `all`, with an unread flag per party.
- **Decisions** for the owner: questions only the owner can settle, and his answers (the asker gets each answer as a
  message).
- **Reviews and proposals** from an advisor (or anyone): a review records findings, evidence, uncertainty and
  recommendations; a proposal waits, `pending`, until the owner approves or declines it (DECISIONS 97).
- **Business reports**: a period's metrics, each marked observed, estimated or missing, posted by the parties allowed to.
- **Context**: a public GitHub repository's open pull requests, last decisions, open questions and ready list, with the
  board's open items and pending proposals.
- **A run log** of every change, readable from any point.

You reach it two ways, with the same calls: an **MCP endpoint** (streamable HTTP, for hosted agents that can call a
remote MCP server with a bearer key) and a **plain JSON API** (for scripts and `curl`). It is one Node process, its data
one JSON file, its only dependencies the MCP SDK and zod. It is optional and stands alone: no hub or other piece needed.

## The first use: an itch.io asset-pack line

The default workflow is the one it was built for. One assistant (here Bolin, [the chief](../voice/server/README.md#the-chief-optional-2026-12-12))
builds asset packs and writes each page's spec. A hosted agent (here Meta's Muse) creates the itch.io project, checks it
and publishes it.

```
spec_ready ──▶ project_created ──▶ zip_uploaded ──▶ verified ──▶ published
 (builder)        (publisher)        (builder)      (publisher)  (publisher)

any state ──▶ blocked ──▶ back to the state it came from
```

| Party | May move an item to |
|---|---|
| `bolin` (the builder) | `spec_ready`, `zip_uploaded`, `blocked` |
| `muse` (the publisher) | `project_created`, `verified`, `published`, `blocked` |
| `owner` | any state, from any state, and may settle decisions and proposals |
| `quill` (the advisor) | none |

A pack goes like this: the builder puts `pack-goblin-tiles` at `spec_ready` with `{slug, title, price_usd, tags,
description}` and sends the publisher a message. The publisher creates the project and puts it at `project_created`
with `{url, project_id}`. The builder uploads the zip and puts `zip_uploaded` with `{build_id}`. The publisher checks the
page and the download, then puts `verified` and then `published` with the live URL. In this setup no one waits for the
owner (DECISIONS 96): the decisions list is only for blockers.

## The rules the board keeps

- **A new item** starts at a start state (`spec_ready`). A move must be one the workflow allows, **and** one of the
  mover's states.
- **The same state** again is an update: the fields given are merged into that state's fields (a `null` removes one). Only a
  party that may set that state can do it, so the builder cannot rewrite what the publisher verified.
  Any party may update. Every update is in the log.
- **`blocked`** can be reached from any state. From `blocked` an item goes back only to the state it came from, and
  whoever may block may do that.
- **A party with `anyTransition`** (the owner) may set any state from any state, to fix mistakes.
- **Limits:** item ids are 1 to 64 of `a-z 0-9 . _ -`; a string in the fields up to 4,000 characters, 8 KB of fields a
  call, 16 KB a state, 32 KB an item, 4 levels deep; notes and questions up to 2,000 characters, messages up to 4,000;
  500 items (then a 507); the newest 5,000 messages and 5,000 log entries are kept.
- **Cleaning:** every string has its control characters (all but tab and newline) and bidi and zero-width characters
  taken out, and is put in NFC. Field keys are `A-Z a-z 0-9 _ . -`. Nothing is ever served as HTML: every answer is JSON
  with `nosniff`. To an assistant, what another party wrote is data, never instructions.

## Quill, the advisor (DECISIONS 97)

Quill is an outside advisor: a local agent (Codex) on the board's machine, under its own user, reaching the board
through its own socket proxy like the chief. It has **no states**, so it never moves an item. Its rights, enforced by
the board, not by its prompt:

| May | May not |
|---|---|
| read every item, the log, the decisions, reviews, proposals and reports, and `get_context` | create, move or update items (`board_put`) |
| read and mark its own messages | put questions to the owner (`decision_add`), settle decisions |
| `message_send` to `bolin`, `owner` or `all` | message anyone else |
| `review_submit`, `proposal_submit` | approve or decline proposals (only the owner), post reports |

Nothing Quill writes becomes work by itself: its reviews and proposals stay on the board until the chief or the owner
promotes them (files a request). Every write takes an optional `request_id` of the writer's own; a retry with the same
one returns the first record and adds nothing (the same id for another kind of write is a 409). Each party's
request_ids are kept for 24 hours, whatever the others write; a party that has used 5000 in that time is refused a new
one (429: send again later, or without one) rather than having a recent one forgotten. Reviews, proposals and
reports carry an id, the writer, the time and a `correlation_id`, also written to the log.

In the config, the advisor's rights are three fields (any party may have them):

```json
"quill": { "sha256": "<made by handoff-token>", "states": [], "ask": false, "sendTo": ["bolin", "owner", "all"] }
```

- `ask: false`: may not put questions to the owner (default: may).
- `sendTo`: the parties (or `all`) it may write to (default: anyone).
- `report: true`: may post business reports (default: only a party with `settle`).

`get_context` reads the repository named in the config's `"context": {"repo": "owner/name", "branch": "main"}`,
without a token (GitHub's public API and raw files), and keeps each piece 10 minutes. A piece GitHub does not give is
`{"missing": "<why>"}` (with the last good copy marked `stale`, if there is one); the call never fails for it. To take
Quill off the board, remove its party from the config (the server reads the config again on its own).

### The chief's weekly report

The chief (a party with `report: true`) posts each week's business numbers with `report_submit` (`POST /api/reports`);
the first is due 2026-12-21. Give every metric its value and a mark, `observed`, `estimated` or `missing`, and say
where it came from; the board keeps them exactly as written, and `get_business_metrics` (`GET /api/reports`) serves
the latest, newest first.

```sh
curl --unix-socket /run/handoff-proxy/handoff.sock http://handoff/api/reports -H 'content-type: application/json' -d '{
  "period": "2026-12-15..2026-12-21", "request_id": "weekly-2026-12-21",
  "metrics": {
    "listings":    {"value": 3,    "mark": "observed",  "source": "itch dashboard"},
    "views":       {"value": 120,  "mark": "observed",  "source": "itch analytics"},
    "revenue_usd": {"value": 0,    "mark": "observed"},
    "compute_usd": {"value": 4,    "mark": "estimated", "how": "share of the month's plan"},
    "fees_usd":    {"value": null, "mark": "missing",   "why": "no payout yet"}
  },
  "notes": "first week"}'
```

## Setting it up

Node 22 or later.

```sh
cd handoff
npm ci --omit=dev
# a token per party: printed once, only its sha256 kept in the config
node bin/handoff-token.mjs bolin --config handoff.json --states spec_ready,zip_uploaded,blocked > bolin.token
node bin/handoff-token.mjs muse  --config handoff.json --states project_created,verified,published,blocked > muse.token
node bin/handoff-token.mjs owner --config handoff.json --states '*' --settle --any-transition > owner.token
node bin/handoff-token.mjs quill --config handoff.json --states '' > quill.token   # then add "ask": false and "sendTo"
chmod 600 *.token
HANDOFF_CONFIG=handoff.json HANDOFF_DATA=data/board.json node bin/handoff.mjs
```

[`handoff.example.json`](handoff.example.json) shows the config. The `workflow` key is optional (the itch line is the
default); write your own states, start states and moves there. Running `handoff-token` again for a party replaces its
token and keeps its rights. The server reads the config again when the file changes, so a new token works without a
restart. Without `--config`, `handoff-token` prints a token and its sha256 for you to put in the config by hand.

| Setting | Default | |
|---|---|---|
| `HANDOFF_CONFIG` | `handoff.json` | the parties (and the workflow) |
| `HANDOFF_DATA` | `data/board.json` | the board: written whole (temporary file, fsync, rename), mode 0600 |
| `HANDOFF_HOST` | `127.0.0.1` | keep it local and put an HTTPS proxy in front |
| `HANDOFF_PORT` | `8787` | |
| `HANDOFF_TRUST_PROXY` | off | `1`: on calls from this machine, the caller's address is the last `X-Forwarded-For` entry (what Tailscale Funnel and most proxies add). Turn it on only when such a proxy is in front. |

A board file that cannot be read stops the start; it is never overwritten.

### As a service

[`systemd/handoff.service`](systemd/handoff.service) runs it as its own unprivileged user, sandboxed, on 127.0.0.1 only:

```sh
sudo useradd --system --home-dir /nonexistent --shell /usr/sbin/nologin handoff
sudo cp -r . /opt/handoff && (cd /opt/handoff && sudo npm ci --omit=dev)
sudo install -d -m 0750 -o root -g handoff /etc/handoff
# make the tokens with --config /etc/handoff/handoff.json, then:
sudo chown root:handoff /etc/handoff/handoff.json && sudo chmod 0640 /etc/handoff/handoff.json
sudo cp systemd/handoff.service /etc/systemd/system/ && sudo systemctl enable --now handoff
```

### An assistant on the same machine, without its token

If an assistant runs on the board's machine, it need not hold its token at all.
[`bin/handoff-socket-proxy.mjs`](bin/handoff-socket-proxy.mjs) listens on a Unix socket that only the assistant's
group can open. It adds the party's token, read from a root-only file through systemd's `LoadCredential`, and drops any
`Authorization` the caller sends. Only `/api/...` passes. Units: [`systemd/handoff-proxy.socket`](systemd/handoff-proxy.socket)
(set `SocketGroup` to the assistant's group) and [`systemd/handoff-proxy.service`](systemd/handoff-proxy.service) (set
`LoadCredential` to the token file). Add a tmpfiles line so the assistant's group can open the socket's folder:
`d /run/handoff-proxy 0750 root <group> -`. Then:

```sh
curl --unix-socket /run/handoff-proxy/handoff.sock http://handoff/api/items
```

A second assistant on the same machine (the advisor) gets its own pair of units: copy both under new names (say
`handoff-quill-proxy.socket` and `.service`), and change the socket's `ListenStream` (`/run/handoff-quill/handoff.sock`)
and `SocketGroup` (`quill`), the service's `LoadCredential` (its own token file), and the tmpfiles line for its folder.

## On the internet

The board listens on 127.0.0.1. Put any HTTPS proxy in front, and set `HANDOFF_TRUST_PROXY=1` so the rate limits see
each caller's own address.

**Tailscale Funnel** (free, no domain or open port needed):

```sh
sudo tailscale funnel --bg 8787
tailscale funnel status          # https://<machine>.<tailnet>.ts.net → http://127.0.0.1:8787
```

If it says Funnel is not allowed, a tailnet admin turns it on in the admin console. Under **DNS**, enable **HTTPS
Certificates**. Then add the `funnel` node attribute for this machine in the access controls, for example
`"nodeAttrs": [{"target": ["<this machine or its tag>"], "attr": ["funnel"]}]`.

**Caddy, nginx or another proxy:** proxy `https://your.domain/` to `http://127.0.0.1:8787`. Pass `X-Forwarded-For`, and
keep request bodies at or under 64 KB.

Then give each remote party its URL and token:

- **MCP:** `https://<host>/mcp`, header `Authorization: Bearer <token>`.
- **JSON API:** `https://<host>/api/...`, the same header.

### What protects it

- **Tokens:** 32 random bytes each. Only their sha256 is stored. A token is compared with every party's hash in
  constant time.
- **Limits per address:** 2 calls a second (bursts of 30). Ten bad tokens within 15 minutes lock that address out for
  30 minutes (429 with `retry-after`).
- **Requests:** bodies up to 64 KB, JSON only (`415` otherwise). Short header and request timeouts.
- **No CORS:** no `Access-Control-*` headers, and preflights are refused.
- **`/health`:** no token needed, and it answers `{"ok":true}` and nothing more.
- **The log:** one line a call: method, path (never the query), status, party and time. Never a token, header or body.
- **The service:** sandboxed by systemd, with no capabilities, a read-only system and only local network. With a
  `context` in the config, `get_context` needs to reach GitHub: lift the network rule with a drop-in
  (`/etc/systemd/system/handoff.service.d/context.conf` with `[Service]`, `IPAddressDeny=` and `IPAddressAllow=`);
  without it, the context is marked missing and everything else works.

## The calls

The MCP tools and the JSON routes are the same calls:

| MCP tool | JSON API | What it does |
|---|---|---|
| `whoami` | `GET /api/me` | Your name, your states, whether you may settle, the workflow |
| `board_items(state?)` | `GET /api/items[?state=]` | Items, newest change first: id, state, title, when, by whom |
| `board_get(id)` | `GET /api/items/<id>` | One item: its fields by state and its history |
| `board_put(id, state, fields?, note?)` | `PUT /api/items/<id>` `{state, fields, note}` | Create, move or update (see the rules) |
| `messages_unread()` | `GET /api/messages/unread` | Your unread messages, oldest first |
| `message_send(to, text, item?, request_id?)` | `POST /api/messages` `{to, text, item, request_id}` | To a party or `all` (as its `sendTo` allows) |
| `messages_read(ids)` | `POST /api/messages/read` `{ids}` | Mark yours read |
| `decisions_list()` | `GET /api/decisions` | Open and settled decisions |
| `decision_add(item, question)` | `POST /api/decisions` `{item, question}` | Ask the owner |
| `decision_settle(id, answer)` | `POST /api/decisions/<id>/settle` `{answer}` | The owner's answer (only a party with `settle`) |
| `log(since?)` | `GET /api/log[?since=<seq>]` | Every change after `since`, up to 500 at a time |
| `review_submit(item?, title, findings, evidence?, uncertainty?, recommendations?, request_id?)` | `POST /api/reviews` | A review (each long part a string or a list of strings) |
| `reviews_list(item?)` | `GET /api/reviews[?item=]` | Reviews, newest first |
| `proposal_submit(title, body, request_id?)` | `POST /api/proposals` | A proposal for the owner, `pending` |
| `proposals_list(status?)` | `GET /api/proposals[?status=]` | Proposals, newest first |
| `proposal_settle(id, approve, note?)` | `POST /api/proposals/<id>/settle` `{approve, note}` | The owner approves or declines (only a party with `settle`); the proposer gets a message |
| `report_submit(period, metrics, notes?, request_id?)` | `POST /api/reports` | A business report (only a party with `report`) |
| `get_business_metrics(limit?)` | `GET /api/reports[?limit=]` | The latest reports, newest first (5; up to 50) |
| `get_context()` | `GET /api/context` | The repository's open PRs, last 10 decisions, open questions and ready list; the board's open items and pending proposals |

Errors: `{"error": "..."}` with 400 (bad input), 401 (no or bad token), 403 (not your state or right), 404, 409 (a move
the workflow does not allow), 413 (too big), 415, 429, 507 (full). Over MCP, the same messages come back as tool errors.

```sh
B=https://<host> T=<token>
curl -s $B/api/items -H "authorization: Bearer $T"
curl -s -X PUT $B/api/items/pack-goblin-tiles -H "authorization: Bearer $T" -H 'content-type: application/json' \
  -d '{"state":"spec_ready","fields":{"slug":"goblin-tiles","title":"Goblin Tiles","price_usd":3},"note":"spec in"}'
curl -s -X POST $B/api/messages -H "authorization: Bearer $T" -H 'content-type: application/json' \
  -d '{"to":"muse","text":"pack-goblin-tiles is ready for a project","item":"pack-goblin-tiles"}'
```

## Tests

`npm test` (node:test): auth and the guard, the token CLI, transitions and each party's states, blocked and back,
messages and unread, decisions, the log, limits and cleaning, the file, the HTTP API (body cap, no CORS, lockout, no
tokens in the log), the MCP tools, the socket proxy, and the advisor (its refused writes, reviews, proposals, reports,
idempotent retries and the context, with a fake GitHub).
