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

Give the hub a database user that can reach only its own database. Every change is a compare-and-set, so any number of
hubs can share one database. Another database (Postgres, MySQL/MariaDB) is a new adapter that passes the same contract
test ([test/storage.test.mjs](test/storage.test.mjs)). Adapters are welcome.

## The questions board's routes

| Route | What | Who |
|---|---|---|
| `GET /projects` | The projects the token is for, each with `board`: whether the hub reads questions for it (added with a folder) | owner, filer, runner |
| `GET /projects/<p>/questions` | Open and parked questions, each with its answers (each answer says `yours`: the caller's to take back) | owner, filer, runner |
| `GET /projects/<p>/questions/Q<n>` | One question | owner, filer, runner |
| `POST /projects/<p>/questions/Q<n>/answers` | `{ stance, words, via }`: `stance` is one of answer, agree, disagree, talk or note; `via` is voice, phone or `mcp:<app>` | owner |
| `GET /projects/<p>/answers?unrecorded=1` | Answers waiting to be written into the docs, with the prompt for the records session | owner, runner |
| `POST /projects/<p>/answers/<id>/take-back` | Takes an answer back, before it is recorded | whoever gave it |

The phone app's **Questions** tab uses these routes with the paired key (voice/android/README.md).

## Tests

```sh
cd devteam && node --test test/*.test.mjs
GOBLIN_MONGO_TEST_URI=mongodb://… node --test test/storage.test.mjs   # the storage contract on a real database too
```
