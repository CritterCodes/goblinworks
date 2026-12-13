# The Goblinworks MCP

**Kind:** descriptive — what this piece is and how to set it up, as of 2026-12-10 (job R3, S1c).

One remote MCP server for every project on your [dev team hub](../devteam/README.md). An AI app or an agent can use it
to go through a project's open questions with you, one at a time, and save your answers in your own words. It can also
file "build this" requests and say how each build stands. The hub stays the only place anything is kept. The MCP keeps
nothing and decides nothing: every tool is a call to the hub's API with your own token, so the hub says who may do what.

It is optional. The hub works without it, and it works with any hub you can reach.

## The tools

| Tool | What it does | Hub route |
|---|---|---|
| `list_projects` | The projects your token may use, and who you are on the hub | `GET /projects` |
| `list_questions` | A project's open questions (parked ones too if asked), with how many answers wait on each and whether you answered | `GET /projects/<p>/questions` |
| `read_question` | One question in full, with the answers given so far | `GET /projects/<p>/questions/Q<n>` |
| `record_answer` | Saves your answer: a stance (answer, agree, disagree, talk, note) and your own words | `POST /projects/<p>/questions/Q<n>/answers` |
| `take_back_answer` | Takes your answer back, until a session has written it into the docs | `POST /projects/<p>/answers/<id>/take-back` |
| `request_build` | Files a build request in your words | `POST /projects/<p>/requests` |
| `build_status` | Where the requests stand, or one request in full | `GET /projects/<p>/requests[/<n>]` |

The server's instructions tell the app how to talk to you, especially by voice. It goes one question at a time and says
each one briefly first. It never suggests what you think. It reads your answer back and waits for a yes before it saves,
and it saves your own words, not a summary. These rules are in [src/tools.mjs](src/tools.mjs) and name no project.

**Who may answer:** the hub decides. Today only the owner's token may answer; a teammate's (filer) token can read the
board and file requests, and is told "not for this token" when it tries to answer. Who else may answer is an open
question for the owner (Goblinworks' own register, Q5). An answer is saved under the name on the token. It records how it
came as `mcp:<app>`, from the app's User-Agent. (The app's own name, which it gives when it connects, is not used: this
server keeps no sessions, so a tool call does not carry it.)

## Set up

It needs Node 20 or later and a running hub (the dev team piece, served today by the voice hub in `voice/server`).

```sh
cd mcp && npm install
npm start                      # listens on 127.0.0.1:8791 and talks to the hub at 127.0.0.1:8790
```

Settings come from the repository's git-ignored `.env` (see [`.env.example`](../.env.example)):

| Setting | Default | What |
|---|---|---|
| `GOBLIN_MCP_HUB` | `http://127.0.0.1:<GOBLIN_VOICE_PORT or 8790>` | The hub's address |
| `GOBLIN_MCP_HOST` | `127.0.0.1` | Where to listen. Never every address: apps reach it through a proxy or a tunnel (below) |
| `GOBLIN_MCP_PORT` | `8791` | The port |
| `GOBLIN_MCP_PUBLIC_URL` | none | The HTTPS address apps use. Calls must name this server: its host here, or `localhost`, `127.0.0.1` or `[::1]` with its port; anything else is refused (DNS rebinding). OAuth will need it too |
| `GOBLIN_MCP_STATE_DIR` | `~/.local/state/goblinworks-mcp` | Its own private folder, made with mode 700 (folders above it are made as usual). Keep it out of shared temporary folders such as `/tmp`, where another user could make or replace a folder above it. `known.json` holds the tokens checked good in the last 24 hours, each as an HMAC-SHA256 under this install's secret, never the token. The secret is in `key`, beside it, made on first run. Copies of the MCP that share the folder know each other's tokens. It refuses to start if the folder or `known.json` can be written by others, or `key` read by others |
| `GOBLIN_MCP_TRUST_PROXY` | none | The IP addresses of your proxy or tunnel (comma-separated, bare addresses), whose `X-Forwarded-For` names the real caller. Set it to `127.0.0.1` behind a tunnel or proxy on this machine; left empty, the header is ignored. A value that is not a bare address is refused at start |
| `GOBLIN_MCP_REQUEST_TIMEOUT_MS` | `30000` | How long a whole request may take |
| `GOBLIN_MCP_HEADERS_TIMEOUT_MS` | `10000` | How long a new connection may take to send its request's headers (a silent one too); the deadlines are checked every second |
| `GOBLIN_MCP_MAX_CONNECTIONS` | `256` | Connections open at once; past it new ones are closed |
| `GOBLIN_MCP_MAX_CONNECTIONS_PER_ADDRESS` | `32` | Connections open at once from one caller (an IPv4 address, or an IPv6 /64); a trusted proxy counts only in the total |
| `GOBLIN_MCP_ENV` | the repo's `.env` | Another settings file |

From the settings file it reads only its own settings (`GOBLIN_MCP_*`) and `GOBLIN_VOICE_PORT`, never the rest.

To keep it running, use a systemd user service like the runner's
([../devteam/systemd/goblinworks-runner.service](../devteam/systemd/goblinworks-runner.service)), with
`ExecStart=/usr/bin/node %h/goblinworks/mcp/bin/mcp.mjs`.

## A public address: your own server, or a free tunnel

AI apps such as the Claude app connect from their own servers, so they need an HTTPS address that reaches this machine.
Pick one of these (DECISIONS 50). Neither needs a paid service.

**Your own server, behind a reverse proxy.** If you already run a web server with HTTPS, send one path or one subdomain
to `127.0.0.1:8791`. With Caddy, for example:

```
mcp.example.com {
    reverse_proxy 127.0.0.1:8791
}
```

The MCP's address is then `https://mcp.example.com/mcp`; set `GOBLIN_MCP_PUBLIC_URL=https://mcp.example.com`. If the proxy is on another machine, put the MCP on an address
only that machine can reach (a private network such as Tailscale), and set `GOBLIN_MCP_HOST` to it.

**A free tunnel from this machine.** No server, no open port, no domain:

- Cloudflare quick tunnel, with no account: `cloudflared tunnel --url http://127.0.0.1:8791`. It prints an
  `https://….trycloudflare.com` address. The address changes each time it starts, so it suits trying things out; set
  `GOBLIN_MCP_PUBLIC_URL` to it and restart the MCP each time.
- Tailscale Funnel, free on Tailscale's personal plan: `tailscale funnel --bg 8791` gives a fixed
  `https://<machine>.<tailnet>.ts.net` address; set `GOBLIN_MCP_PUBLIC_URL` to it.

Your token travels in a header on every call. Use HTTPS (both of these do), and never put a token in an address. A
tunnel's company sees the traffic it carries, headers included: a filer token through a tunnel is fine, **the owner's
key never** (below).

**Behind a proxy or a tunnel on this machine, set `GOBLIN_MCP_TRUST_PROXY=127.0.0.1`.** Otherwise every caller seems to
come from 127.0.0.1 and shares one address's limit (below). The MCP reads `X-Forwarded-For` from its end, passing over
your proxies; the first other entry is the caller if it is a bare IP address, and anything else (a port, a name,
"unknown") counts as the proxy itself, since what comes before it may be made up. IPv6 callers count by their /64, the
block one home or one server usually has. **And rate-limit at the proxy or the tunnel** when the
address is public: this server keeps a flood from reaching the hub, but a flood of junk tokens can still keep out a
token it has not seen before, and a flood of connections can keep out everyone (below). With Caddy, the `rate_limit`
module; with nginx, `limit_req` for requests and `limit_conn` for connections per caller; with Cloudflare, a
rate-limiting rule on your own domain (a quick tunnel has none, so keep its address to yourself).

## Connect an app or an agent

**Claude Code, or any agent that can send a header.** An agent on the MCP's own machine uses the local address. The
token comes from an environment variable, not typed into the command, and the server is added for you alone
(`--scope local`, this project on this machine; or `--scope user`, all your projects here), never `--scope project`,
whose `.mcp.json` is shared with everyone who clones the repository:

```sh
claude mcp add --scope local --transport http goblinworks http://127.0.0.1:8791/mcp --header 'Authorization: Bearer ${GOBLIN_MCP_TOKEN}'
```

- **The single quotes matter.** With double quotes your shell puts the token itself into Claude Code's settings file;
  with single quotes the settings keep `${GOBLIN_MCP_TOKEN}`, which Claude Code fills in when it starts.
  `claude mcp get goblinworks` should show the variable's name, not the token.
- **Set the variable only for the session that needs it,** e.g. `GOBLIN_MCP_TOKEN=… claude` in that one terminal (read
  from a private file), never in a shell profile such as `~/.bashrc`, where every program you run would have it.
- **If the variable is not set** when Claude Code starts, it sends the words `${GOBLIN_MCP_TOKEN}` as the token. The
  MCP answers 401 with "The token sent was the words ${GOBLIN_MCP_TOKEN}: that variable was not set when the app
  started", and Claude Code shows the server as failed (`/mcp` lists it so). Set the variable and start Claude Code
  again.

An agent on another machine uses `https://<your address>/mcp` the same way, with a filer token only (below).

Which token:

- **A teammate or a program:** its own filer token (`node devteam/bin/hub.mjs token issue <name> --filer`). It reads the
  boards and files requests; it cannot answer.
- **Answering needs the owner's token,** which today is the hub's own key (`GOBLIN_VOICE_TOKEN`). That key does far more
  than answer: it drives the live Claude Code sessions (it can type into them and send them files), says "ship it",
  withdraws anyone's requests, and reads everything on the hub. Until OAuth (R8, below) gives each app a narrower token
  of its own, use it only from agents on the hub's own machine at `http://127.0.0.1:8791/mcp`. Never send it through a
  tunnel, a proxy on another machine or any third party, and never paste it into an app's settings.

**The Claude app (custom connector):** the Claude app's custom connectors sign in with OAuth and cannot send a fixed
header, so the app needs the next job, OAuth sign-in. Then you add `https://<your address>/mcp` under Settings →
Connectors → Add custom connector, sign in once in the browser, and the connector works in chats and in the app's live
voice conversations.

## Sign-in with OAuth (the next job)

DECISIONS 49 asks for the sign-in the Claude app's custom connectors use, which is OAuth as the MCP's authorization spec
describes it. This is a design for the job that builds it (READY R8). It is Claude's proposal, not the owner's ruling:

1. **This server says where to sign in.** A 401 carries `WWW-Authenticate: Bearer resource_metadata="<public
   url>/.well-known/oauth-protected-resource"`, and that document names this server as its own authorization server
   (`/.well-known/oauth-authorization-server`). Both are built from `GOBLIN_MCP_PUBLIC_URL`.
2. **Apps register themselves** (dynamic client registration, `POST /register`), as the Claude app does. It uses the
   authorization code flow with PKCE (S256 only). Redirects go only to the address registered.
3. **The sign-in page** (`GET /authorize`) asks for one thing: a one-time sign-in code made at the hub's machine by a
   person (`node devteam/bin/hub.mjs token issue <name> --app <app>`, shown once, valid for 10 minutes). It also says
   which app is asking and what it will be able to do. No password is kept anywhere. Nobody pastes the hub's own key
   into a web page.
4. **The tokens are the hub's.** The code is exchanged (`POST /token`) for an access token and a refresh token, both
   issued and kept, hashed, in the hub's token book, as every other token is. Withdrawing one with
   `hub.mjs token withdraw` ends that app's access within a few seconds, as on the bearer path built in R3.
5. **The owner's app token is narrower than the owner's key:** it may read the board, answer, take back and file, but
   never "ship it", withdraw others' requests or act as a runner. Answering stays the owner's until Q5 is answered. A
   teammate's app token is a filer's.

This needs a new kind of token in the hub's book, a narrowed owner role and the three OAuth routes. The SDK in this
package already has the OAuth server pieces (`@modelcontextprotocol/sdk/server/auth`). Tests come first: a wrong
PKCE verifier, a reused or expired code, a foreign redirect and a withdrawn token are all refused.

## Why it is built this way

- **Its own package (`mcp/`), not inside the hub.** It is a client of the hub's HTTP API like the phone app or a
  runner, so it can run on another machine, and the hub keeps no MCP code or dependencies. Someone who does not want
  it never installs it.
- **The official SDK** (`@modelcontextprotocol/sdk`, with `zod` for the tools' inputs). The protocol (version
  negotiation, Streamable HTTP, errors) is the SDK's to get right, and it brings the OAuth pieces the next job needs.
  Its dependencies stay in this package.
- **Stateless.** Each POST is answered by a server made for that caller and then dropped. There are no sessions to lose
  in a restart, and several copies can run at once. It does not stream; `GET` and `DELETE` are answered 405, as the
  spec allows.
- **Every caller is checked with the hub first** (`GET /projects` with the caller's token). An unknown or withdrawn
  token is refused 401 before any tool runs. A good check is kept for 5 seconds per token, so a tool call costs one
  hub read, not three; **a withdrawn token stops working within those 5 seconds**.
- **Junk tokens cannot flood the hub or keep known tokens out.** A token checked good in the last 24 hours is known:
  it is still asked about every 5 seconds (so withdrawing it works), but straight away. Known tokens are kept on disk
  (`GOBLIN_MCP_STATE_DIR`, as an HMAC under this install's secret, with the ones found withdrawn, so another copy
  cannot put them back), so a restart or another copy of the MCP knows them too. A token not known waits for one of 4
  slots checking with the hub at once, with 64 more waiting, and one caller (an IPv4 address or an IPv6 /64) holds at
  most 8 of those; past them it is answered 429 with `Retry-After` and the hub is not asked.
- **Connections are capped:** 256 open at once in all, 32 from one caller, and a connection that sends nothing, or
  whose headers or request take too long, is cut within a second of its deadline.
- **What a flood can still do.** Junk tokens can keep a token this MCP has not seen good in the last day waiting, or
  refused with 429, for as long as the flood lasts: always at the flood's own address, and for everyone when the flood
  comes from many addresses at once, or through a proxy not named in `GOBLIN_MCP_TRUST_PROXY` (then all callers share
  its address). Known tokens get past that, but not past a flood of connections: connections from many addresses at
  once can fill the 256, and then nobody gets in, known tokens included, until the deadlines cut them. **One caller
  coming through a trusted proxy can fill all 256 by itself**: the proxy's connections are not capped per caller here
  (the MCP sees only the proxy's address when a connection opens), so cap connections per caller at the proxy
  (nginx `limit_conn`). Neither kind reaches the hub. That is why a public address should be
  rate-limited at its proxy or tunnel too (above).
- **The hub's own trouble stays on this machine.** When the hub cannot be reached or fails (5xx), the caller gets 503
  "The hub can't serve just now", and the detail goes to this server's log: the hub's messages can name its files. A
  hub that does not know `GET /projects` (started before this piece, or without the dev team piece) is said as such.
  The hub's 429 is passed on as 429 with `Retry-After`.
- **Host and Origin are checked** before anything else, here and in the SDK (DNS rebinding): a web page cannot use a
  browser to reach this server under another name. Allowed: `localhost`, `127.0.0.1`, `[::1]` and the address the call
  came in on, each with the port (an IP address cannot be rebound, so a proxy may name the MCP's private address), and
  the host in `GOBLIN_MCP_PUBLIC_URL`, with or without its scheme's default port.

## Tests

```sh
cd mcp && npm test
```

They run the hub's real API in the same process, with memory storage and a throwaway project repository. They cover
sign-in refused (no token, a bad one, a withdrawn one, one withdrawn mid-conversation, one that is not plain text), real
tokens getting in while junk floods (with the default limits), the slots for unknown tokens and the limit per address,
the caller's address behind a trusted proxy (made-up and unparseable `X-Forwarded-For` entries), IPv6 /64s, the proxy
setting refused when it cannot match, known tokens kept on disk (across a restart, between two copies, expiring after a
day, a broken file, removals kept, times after now), the install's secret and the refusal of a state folder or file
others may write, connections capped per caller and silent ones cut, a caller gone while it waited, an unset `${VARIABLE}` as the token, the server's deadlines,
the sign-in cache, the hub down or broken (its detail never reaching the caller), its 429 passed
on, Host and Origin, the hub's role checks passed on (a filer cannot answer, a runner files only ready-list rows, never words, a token stays in its
projects), and each tool's normal use through the SDK's own client.
