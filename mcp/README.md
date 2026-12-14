# The Goblinworks MCP

**Kind:** descriptive — what this piece is and how to set it up, as of 2026-12-12 (job R3, S1c; OAuth sign-in, job R8, S1c2).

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
| `request_build` | Files a build request in your words; optionally its kind (`build`, `check`, `text`, `ready`) and a model, when you name one (DECISIONS 99). `build_status` on one request lists its sessions' models and where each came from | `POST /projects/<p>/requests` |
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
| `GOBLIN_MCP_PUBLIC_URL` | none | The HTTPS address apps use. Calls must name this server: its host here, or `localhost`, `127.0.0.1` or `[::1]` with its port; anything else is refused (DNS rebinding). Set, it turns on OAuth sign-in (below), its origin the issuer: give the origin only, no path |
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
- **Answering needs the owner's token.** From an AI app, that is the owner's app token, made by OAuth sign-in (below):
  it may read the boards, answer, take back and file, and nothing more. The hub's own key (`GOBLIN_VOICE_TOKEN`) answers
  too, but it does far more: it drives the live Claude Code sessions (it can type into them and send them files), says
  "ship it", withdraws anyone's requests, and reads everything on the hub. Use it only from agents on the hub's own
  machine at `http://127.0.0.1:8791/mcp`. Never send it through a tunnel, a proxy on another machine or any third
  party, and never paste it into an app's settings or a web page.

**The Claude app (custom connector), or any app that signs in with OAuth:**

1. Set `GOBLIN_MCP_PUBLIC_URL` to your public address (above) and restart the MCP.
2. In the app, add `https://<your address>/mcp` as a custom connector (in the Claude app: Settings → Connectors → Add
   custom connector). The app registers itself and opens this server's sign-in page in a browser.
3. On the hub's machine, make a one-time sign-in code for it:
   `node devteam/bin/hub.mjs token issue '<name>' --app '<app>' --host '<host>'` — the owner's app; add `--filer` for a
   teammate's, which reads and files only; `--project <p>` keeps it to some projects. `--host` (the host the app sends
   you back to, `claude.ai` for the Claude app) makes the code work for that host only; without it, the code works for
   the first app that uses it. The code is shown once, lasts ten minutes and works once.
4. The sign-in page says, large, **"Signing in sends access to `<host>`"**. Type the code only if that is your app's
   host: the app's name on the page is one it chose itself, and anyone can register an app called "Claude". The app
   is sent back signed in, and the connector works in chats and in the app's live voice conversations.

To end it: `node devteam/bin/hub.mjs token withdraw '<name>'` (`token list` shows the host each app signed in to). Its
access and refresh tokens stop at once at the hub, and at this MCP within the 5 seconds a good sign-in is kept. An app
that gives its token back (`POST /revoke`) ends it the same way, at once. A sign-in lasts at most 90 days
(`GOBLIN_OAUTH_REFRESH_DAYS`, the hub's setting); then the app asks you to sign in again. To sign the app in again,
withdraw the name and issue a new code (a name is held while its sign-in is live, even before the code is used).

## Sign-in with OAuth

DECISIONS 49 asks for the sign-in the Claude app's custom connectors use: OAuth, as the MCP authorization spec
describes it. Built in R8 (2026-12-12; the design was Claude's proposal on R3, built as written except where said):

1. **This server says where to sign in.** A 401 carries `WWW-Authenticate: Bearer resource_metadata="<public
   origin>/.well-known/oauth-protected-resource/mcp"`. That document (also at `/.well-known/oauth-protected-resource`)
   names `<public origin>/mcp` as the resource and this server as its own authorization server, whose metadata is at
   `/.well-known/oauth-authorization-server`. All are built from `GOBLIN_MCP_PUBLIC_URL`; without it there is no OAuth,
   only the bearer path.
2. **Apps register themselves** (dynamic client registration, `POST /register`). Redirect addresses are https, or http
   to this machine (`127.0.0.1`, `[::1]`, `localhost`), without a fragment; one to five. A public app
   (`token_endpoint_auth_method: none`) proves itself by PKCE alone; one asking for `client_secret_post` or
   `client_secret_basic` (the RFC's default when none is named) also gets a secret, checked at `/token`. The MCP keeps
   nothing: the client id is the registration itself, signed with an HMAC under this install's secret (the `key` in
   `GOBLIN_MCP_STATE_DIR`), so copies sharing the folder know every app, and an id made up or altered is refused.
3. **The sign-in page** (`GET /authorize`) checks the app and its redirect first: an unknown app, or a redirect it did
   not register, is said on the page and never followed. Then OAuth's own checks: the code flow only
   (`response_type=code`), PKCE with S256 only, and the resource, when named, this server's — a bad ask is said on the
   page too, never by sending the browser to the app's redirect, since anyone may register any redirect (RFC 9700
   §4.11.2; review 1). The page says first where signing in sends access — the redirect's host, large — then the name
   the app chose (said to be the app's own choice) and what it will be able to do, and asks for one thing: the one-time
   sign-in code. No password is kept anywhere. A wrong code, or one made with `--host` for another host, is said on the
   page (the app is not told); 20 tries a minute per caller. The form is accepted only from its own page (Origin; an
   opaque `Origin: null` is refused too), and the page cannot be framed.
4. **The codes and tokens are the hub's** (`POST /oauth/authorize` and `POST /oauth/token` on the hub, in
   `devteam/src/api.mjs`; the token book in `devteam/src/tokens.mjs`). Issuing the code makes the app's entry in the
   hub's token book, holding its name like any token. The page trades the code for an authorization code bound to the
   app, its redirect and its PKCE challenge (5 minutes, once). `POST /token` trades that, with the verifier, for an
   access token (an hour) and a refresh token (each refresh gives a new pair and ends the old; none lasts past 90 days
   from the sign-in, `GOBLIN_OAUTH_REFRESH_DAYS`, review 1's suggestion). Each is kept as a SHA-256 hash on the entry,
   and each step is a compare-and-set there, so a code works once whichever hub is asked. An authorization code is
   spent by any try, right or wrong; presented again, it may have been stolen, and the app's entry is withdrawn (RFC
   6749 §4.1.2: Claude's choice to do so). The same for a refresh token rotated out and presented again (RFC 9700
   §4.14.2), however many rotations back (review 4: each refresh token, `gwr_<id>_<generation>_<secret>`, carries its
   generation, one more each rotation, and a mark only the hub makes — an HMAC under a key kept on the app's entry —
   so any genuine one older than current is known without keeping its hash; junk shaped like one withdraws nothing; a
   person who can read the hub's storage could make an old one, and so withdraw the sign-in, no more): the
   entry is withdrawn, said in the hub's log and told to the owner (the hub's notice) — but within a grace window after
   that rotation (60 seconds, `GOBLIN_OAUTH_REFRESH_GRACE_SECONDS`, 0 to 3600; review 2's suggestion) the token just
   rotated out is taken twice more (review 3: a refusal made the app's client drop its sign-in and start over), each
   use giving a sibling pair that stays good as current, said in the hub's log ("racing", so a copied token racing the
   app stays visible); a third is refused (`invalid_grant`), the sign-in kept — the cap stops a copied token minting
   without limit (2 from the review's "1 or 2"). Two refreshes at once with one token, or an app retrying a refresh
   whose answer was lost, are not a copy — but more than three at once (the first and `RACE_EXTRA_USES`, 2, more) still
   refuse the rest, and an app's client that drops its sign-in on that refusal is signed out. Review 5: only the very
   token presented at the last rotation races — the hub records which one it was; any other genuine token of that
   generation (a sibling never refreshed from, or the other pair of two refreshes at once) withdraws the sign-in and
   tells the owner, even within the window, so a copied sibling cannot be replayed after each of the app's rotations.
   The owner is told only what looks like a copy: a genuine old token (withdrawn), and a refresh from a sibling while
   another pair of its generation was in use too (two holders: each pair's first use is marked while siblings are
   out; the sign-in stands and the notice says how to withdraw it). Two or three refreshes at once and a retry whose
   answer was lost — the same token each time — keep the sign-in and are said in the hub's log only, once each.
   **Sign-ins made before review 4** (its refresh tokens `gwr_<id>_<secret>`, without a generation) are refused: the
   app must sign in again with a new sign-in code; the hub's log says so once per sign-in. Giving such an old-format
   refresh token back (`/revoke`) withdraws nothing — withdraw that sign-in by name (`bin/hub.mjs token withdraw`). The access token is checked at this MCP like any hub token. The hub's sign-in steps have a budget of 120 a
   minute per calling address — all of it this MCP's. A refresh whose token matched counts against that app's own 30 a
   minute instead; one that did not (junk, even shaped like a real app's token: ids can be read) counts against the
   address, so junk sent to `/token` cannot starve real refreshes. The address's budget applies before the hub reads
   its storage, except for a refresh token this hub process gave that app itself (the hashes of its newest few —
   review 4: not the one just rotated out — in its memory: junk carrying a known app's id is held by the address like any junk; after a
   restart, an app's first refresh waits while the address is full). Each budget's place is held before the storage
   is asked and given back when not to be charged, so calls at once cannot pass it (reviews 1 to 3; the numbers are
   Claude's choice).
6. **Giving a token back** (`POST /revoke`, RFC 7009; in the metadata as `revocation_endpoint`): the app, signing in as
   at `/token`, gives back its access or refresh token, and its sign-in is withdrawn at the hub (`POST /oauth/revoke`);
   the answer is 200 whatever the token was, so nothing is learnt from it. This MCP then drops from its 5-second cache
   only the sign-in the hub withdrew (review 2: junk drops nothing).
7. **Roles are not scopes** (no `scopes_supported`; a `scope` asked for is ignored): what an app may do is chosen by the
   owner when the code is made — `--app` for the owner's app, `--filer` for a teammate's, `--project` for which
   projects — never by what the app asks for. An answer from the owner's app records which app gave it (`via`:
   `mcp:<the app named with --app>`), from its token's entry, not from what the caller says.
8. **The owner's app token is narrower than the owner's key** (role `app` on the hub): the projects, the boards and one
   question, answering (as the owner: answering stays the owner's until Q5 is answered) and taking back, the requests
   and one request, filing (as the owner) and withdrawing what it filed. Never "ship it", the queue, the answers list
   with its records prompt, reports, others' requests withdrawn, or a runner's routes. A teammate's app token is a
   filer's. Either keeps its id across refreshes, so what it filed stays its own.

The SDK's own OAuth server pieces (`@modelcontextprotocol/sdk/server/auth`) are not used: they are Express routers,
and they keep clients and codes in this process, where the hub's token book is the one place a token lives
(`src/oauth.mjs`, plain `node:http`; Claude's choice).

## Why it is built this way

- **Its own package (`mcp/`), not inside the hub.** It is a client of the hub's HTTP API like the phone app or a
  runner, so it can run on another machine, and the hub keeps no MCP code or dependencies. Someone who does not want
  it never installs it.
- **The official SDK** (`@modelcontextprotocol/sdk`, with `zod` for the tools' inputs). The protocol (version
  negotiation, Streamable HTTP, errors) is the SDK's to get right. Its OAuth server pieces are not used (above).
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

OAuth (`test/oauth.test.mjs`, with the hub's side in `devteam/test/oauth.test.mjs`): the 401's pointer and both
metadata documents, none without a public address; registration (https or loopback redirects only, a client id altered
refused); the sign-in page (the redirect's host said first, the app's name escaped, framing refused); refused — a
foreign redirect (never followed), no or a plain PKCE challenge (said on a page, never redirected), a form from another
site or `Origin: null`, a wrong sign-in code, one made for another host, a wrong verifier, a reused or expired sign-in
or authorization code (a reused one withdrawing the app), a refresh token rotated out and used again (withdrawing the
app, logged and told, however many rotations old — even after a copied token raced in and was refreshed 20 times; junk
shaped like an old one of a real app withdrawing nothing; within the grace window taken twice more, each logged as racing, then refused — two refreshes at once both get a pair and leave it signed in; only the token presented at the last rotation racing — a sibling never refreshed from, presented after the app's rotation, withdrawing and telling, as does the other pair of two at once; three at once and a lost answer retried keeping the sign-in, told to nobody, a sibling refresh logged once; a refresh from a sibling while another pair was in use told to the owner; an old-format sign-in refused, logged once, its token given back withdrawing nothing), a refresh past the sign-in's lifetime, another app's code, a wrong client secret, a withdrawn
token (at the MCP within seconds, its refresh at once); junk at `/token` not starving a known app's refresh, even junk shaped like
its token, and no storage read for junk once the address is full, even junk carrying a known app's id; junk sent all at once held to the budget; revocation (RFC 7009), junk leaving the sign-in cache; the whole flow signing in to the MCP and refreshing; the owner's app role (board, answers with `via` from
the entry, filing; never "ship it") and a teammate's (a filer's); `hub.mjs token issue --app [--host]`.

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
