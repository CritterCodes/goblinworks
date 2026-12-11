# Goblinworks dev team

The hub that sits between you and your build sessions. It is one of Goblinworks' optional pieces and is usable without
the voice piece: anything that can make an HTTP request can use it. Today it does two things, and more is being built
(see [../docs/GOAL-DEVTEAM.md](../docs/GOAL-DEVTEAM.md)):

- **Requests**: build requests filed by you, your teammates or your programs, each with its own token. A runner claims a
  request, builds it in a fresh worktree, and reports back.
- **The questions board**: each project's open questions, read from the register on its main branch (the
  [docs kit](../harness/README.md#the-docs-kit) keeps that register). You answer from your phone or an AI app. The
  hub keeps the answer until a records session writes it into the project's docs with a marker, and counts it as
  recorded once that marker is on main. Until then you can take it back.

The docs stay the truth: the hub never edits a project's documents itself.

## Set up

It needs Node 20 or later. The hub runs inside the voice hub today (`voice/server`); with the voice piece installed, the
dev team's routes are on at `/projects/<name>/…`.

```sh
cd devteam && npm install                    # only needed for the MongoDB storage
node bin/hub.mjs project add <name> <folder> # a project the hub takes requests for, and reads questions from
node bin/hub.mjs token issue <name> --filer  # a token for someone who files requests
```

### Storage: a database, or none

The hub keeps its data through one small storage interface ([src/storage/index.mjs](src/storage/index.mjs)). Choose
one in `.env`:

| Setting | Storage | Good for |
|---|---|---|
| *(nothing)* | Plain JSON files beside the hub (`~/.local/state/goblinworks-voice/devteam/store`) | Trying it out; one machine |
| `GOBLIN_MONGO_URI=mongodb://user:password@host:27017/goblinworks?authSource=goblinworks` | MongoDB | Several machines and hubs at once |
| `GOBLIN_STORE=files` | Plain files even when a database is set | Tests, offline |

`GOBLIN_STORE=memory` is refused outside the tests: it keeps nothing once the process ends.

Give the hub a database user that can reach only its own database. Every change is a compare-and-set, so any number of
hubs can share one database. Another database (Postgres, MySQL/MariaDB) is a new adapter that passes the same contract
test ([test/storage.test.mjs](test/storage.test.mjs)). Adapters are welcome.

What is kept there: the build requests (collection `requests`, one document per request, numbered per project, each
number held by a document of its own in `request_numbers` so no two requests share one), the answers (`answers`) and the
tokens (`tokens`, only a hash of each, with `token_names` keeping names unique among the live ones: a reservation per
name, never deleted, only changed by compare-and-set). Two hubs claiming the same request at once get one claim and one conflict; two issuing the same token name at once
get one token and one "already taken", whatever their clocks say. A hub's or a session's word on a request is checked against the request's claim inside the same compare-and-set that writes it. A token issued or withdrawn on one hub, or with `bin/hub.mjs`, counts on every hub
at once. `bin/hub.mjs` opens the same storage as the hub, from the same `.env`. With plain files only one process holds
the folder at a time, so stop the hub to issue or withdraw a token (or use a database).

**Moving from the files of before (2026-12-10):** earlier versions kept each project's requests in
`devteam/projects/<name>/requests.json` and the tokens in `devteam/tokens.json`. The hub copies them into the storage the
first time it opens them (`bin/hub.mjs` does too, for the tokens), keeping every id, number and token, and renames each
file to `….imported`. A requests file is copied only while no other request holds one of its numbers. Tokens are copied
one by one, each live one the way a token is issued, so a name another live token holds is never given twice: that
token is left out. A live token's copy is stored inert (no hub accepts it) and is in force only once its name's
reservation is marked stored for it; the import never removes or withdraws a copy, so two hubs importing the same file
at once never lose or withdraw a token another counted in. An import's reservation holds its name 15 minutes
(`GOBLIN_TOKEN_IMPORT_HOLD_MINUTES`, the importing hub's setting, kept on the reservation so every hub respects it; a
bad value turns the hub's request API off, said in its log, voice staying up, and stops `bin/hub.mjs`'s token commands) where an issue's holds one: an import cut off blocks the name that long, and the file
stays, so the next start finishes it. An issue refused meanwhile names the old token; if the import was cut off before
copying it, it says to restart that hub (or run `bin/hub.mjs token list` there), and withdrawing that id withdraws the
old token for good. What can still happen: a hub whose clock is ahead by more than that, or an
issue of the name after a cut-off import's hold ran out, takes the name; the old token then stops working (its user is
refused) until the owner withdraws the new one and the import runs again, or issues a new one. The import says it: its
result and the note ("another hub took its name meanwhile"), and `token list` shows the copy "not in force". A copy
left out stays inert; a later start counts it in once its name is free, so withdraw it by its id if it should not come
back. A token the file says live but the
storage has withdrawn stays withdrawn, and is said. When anything is left out, the file stays, the hub says so in its log, and a note is kept until an
import succeeds: the owner's request list carries it (`note`), and `bin/hub.mjs token list` says which tokens came in
and which did not.

**Every hub sharing one database must run this version** (2026-12-10 or later, with the review fixes). Hubs of the
first S1f commits number requests without holding the number and reserve token names without marking them, so the
safety above does not hold while one of them still writes.

**A known limit:** whether a token is withdrawn is read from the token's own document, inside the same compare-and-set
that changes a request, but it is not part of it. A withdrawal that lands a moment before another hub writes a
report may not stop that one report. Everything after it is refused.

**The hub's secret stays a file** (`devteam/secret`, private to the hub's machine). It signs the build sessions' tokens,
and a secret is not put in a database that other machines reach. Hubs that share a database need the same secret file:
copy it to each, or a session token made by one hub is refused by the others.

## The questions board's routes

| Route | What | Who |
|---|---|---|
| `GET /projects` | The projects the token may use (`{ name, board }`, no folders; `board`: whether the hub reads questions for it, added with a folder) and who it is; the [MCP](../mcp/README.md)'s `list_projects` and the app's Questions tab | owner, filer, runner |
| `GET /projects/<p>/questions` | Open and parked questions, each with its answers (each answer says `yours`: the caller's to take back) | owner, filer, runner |
| `GET /projects/<p>/questions/Q<n>` | One question | owner, filer, runner |
| `POST /projects/<p>/questions/Q<n>/answers` | `{ stance, words, via }`: `stance` is one of answer, agree, disagree, talk or note; `via` is voice, phone or `mcp:<app>` | owner |
| `GET /projects/<p>/answers?unrecorded=1` | Answers waiting to be written into the docs, with the prompt for the records session | owner, runner |
| `POST /projects/<p>/answers/<id>/take-back` | Takes an answer back, before it is recorded | whoever gave it |

The phone app's **Questions** tab uses these routes with the paired key (voice/android/README.md).

## Tests

```sh
cd devteam && node --test test/*.test.mjs
GOBLIN_MONGO_TEST_URI=mongodb://… node --test test/*.test.mjs   # the storage contract, requests and tokens on a test database too
```
