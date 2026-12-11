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
came as `mcp:<app>`, from the app's User-Agent.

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
| `GOBLIN_MCP_PUBLIC_URL` | none | The address apps use, for the log now and for OAuth next |
| `GOBLIN_MCP_ENV` | the repo's `.env` | Another settings file |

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

The MCP's address is then `https://mcp.example.com/mcp`. If the proxy is on another machine, put the MCP on an address
only that machine can reach (a private network such as Tailscale), and set `GOBLIN_MCP_HOST` to it.

**A free tunnel from this machine.** No server, no open port, no domain:

- Cloudflare quick tunnel, with no account: `cloudflared tunnel --url http://127.0.0.1:8791`. It prints an
  `https://….trycloudflare.com` address. The address changes each time it starts, so it suits trying things out.
- Tailscale Funnel, free on Tailscale's personal plan: `tailscale funnel --bg 8791` gives a fixed
  `https://<machine>.<tailnet>.ts.net` address.

Your token travels in a header on every call. Use HTTPS (both of these do), and never put a token in an address.

## Connect an app or an agent

**Claude Code, or any agent that can send a header:**

```sh
claude mcp add --transport http goblinworks https://<your address>/mcp --header "Authorization: Bearer <token>"
```

Which token: a teammate or a program uses its own filer token (`node devteam/bin/hub.mjs token issue <name> --filer`).
Answering needs the owner's token, which today is the hub's own key (`GOBLIN_VOICE_TOKEN`) and opens the whole hub.
Give it only to agents on your own machines until OAuth (below) gives each app a token of its own.

**The Claude app (custom connector):** the Claude app's custom connectors sign in with OAuth and cannot send a fixed
header, so the app needs the next job, OAuth sign-in. Then you add `https://<your address>/mcp` under Settings →
Connectors → Add custom connector, sign in once in the browser, and the connector works in chats and in the app's live
voice conversations.

## Sign-in with OAuth (the next job)

DECISIONS 49 asks for the sign-in the Claude app's custom connectors use, which is OAuth as the MCP's authorization spec
describes it. This is a design for the job that builds it (READY R7). It is Claude's proposal, not the owner's ruling:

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
   `hub.mjs token withdraw` ends that app's access at its next call, and the bearer path built in this job checks it
   the same way.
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
- **Every call is checked with the hub first** (`GET /projects` with the caller's token). An unknown or withdrawn
  token is refused 401 before any tool runs. If the hub cannot be reached, the answer is 503, never a sign-in failure.

## Tests

```sh
cd mcp && npm test
```

They run the hub's real API in the same process, with memory storage and a throwaway project repository. They cover
sign-in refused (no token, a bad one, a withdrawn one, one withdrawn mid-conversation), the hub down, the hub's role
checks passed on (a filer cannot answer, a runner cannot file, a token stays in its projects), and each tool's normal
use through the SDK's own client.
