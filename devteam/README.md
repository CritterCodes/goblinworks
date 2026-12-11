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

## The runner

A runner is a program on each machine that builds: it claims a request from the hub, makes a git worktree for it,
starts a detached `claude -p` build session there, and reads how it ended. It never merges and never pushes to the
base branch; a session ends in a pull request (and under the [harness](../harness/README.md), the guard refuses the
rest). Install it as a user service ([systemd/goblinworks-runner.service](systemd/goblinworks-runner.service)):

```sh
node bin/hub.mjs token issue <machine>-runner --runner <machine>   # on the hub's machine; put it in this machine's .env
cp systemd/goblinworks-runner.service ~/.config/systemd/user/      # edit its paths if the repo is not in ~/goblinworks
systemctl --user daemon-reload && systemctl --user enable --now goblinworks-runner
loginctl enable-linger "$USER"   # once: else the service stops when you log out and waits for a login after a boot
```

Its settings are in `.env` (see [../.env.example](../.env.example)): `GOBLIN_RUNNER_HUB` (scheme, host and port only),
`GOBLIN_RUNNER_TOKEN`, `GOBLIN_RUNNER_PROJECTS` (`name=/path,…`), and optionally `GOBLIN_RUNNER_MACHINE`,
`GOBLIN_RUNNER_STATE` (default `~/.local/state/goblinworks-runner`: worktrees, logs, its state) and `GOBLIN_RUNNER_MAX`.

### A project's runner settings: `.goblinworks/runner.json`

Committed in the project, chosen by the project's user. Nothing is built until `permissionMode` is set.

```json
{ "permissionMode": "acceptEdits", "model": "opus", "base": "main",
  "identity": { "name": "Your Name", "email": "you@example.com" }, "readyList": true }
```

| Setting | What | Left out |
|---|---|---|
| `permissionMode` | How build sessions run: `acceptEdits`, `auto`, `bypassPermissions`, `manual`, `dontAsk` or `plan` | Required: nothing is built |
| `model` | Any model name or alias Claude Code takes | Claude Code's default |
| `base` | The branch builds start from and pull requests go into | `main` |
| `identity` | Who build sessions commit as. Hosts that deploy on a push (Vercel, say) may refuse commits whose email is not a member's, so set the one your deploys accept | The project's own git config on that machine (`git -C <project> config user.email …`), then the machine's. With none at all the request is stopped and says so; no address is made up |
| `readyList` | Also build the project's ready list (below), not only filed requests | `false`: nothing is built that nobody asked for |

The identity is put in the session's environment (`GIT_AUTHOR_*`, `GIT_COMMITTER_*`). The runner's own author
settings never reach a session.

### What it does each pass (once a minute)

1. Tells the hub how any session ended that it could not tell before (kept in its state file, tried again each pass).
2. Tidies each project's stops (a session that ended early is tried once more, then set aside).
3. Ends a hung session: one running past eight hours, or silent for two (no report, no new line in its log). Its
   request is handed back, saying so.
4. Takes up orphans: a request this machine holds, working, with no session here and silent two hours, is read as a
   session that ended (if it pushed and opened its pull request, it becomes ready; else it is handed back).
5. Starts nothing more if a session is running (one at a time unless `GOBLIN_RUNNER_MAX` says more), usage is paused,
   or the disk is short. Only when free disk is under 20 GB are the worktrees looked at, and the oldest finished ones
   removed. A worktree with uncommitted changes, unpushed commits or git-ignored files is never removed, except for files
   that are made again (`node_modules`, build output, the harness's hooks file).
6. Claims the oldest filed request of its projects; else, for a project with `readyList`, the next ready-list row.

A session it starts is recorded in its state file (pid and the process's start time). A restarted runner adopts those
that still run and are under eight hours old, stops older ones, and takes up requests whose session is gone. It never
adopts another process that happens to work in the worktree.

### Jobs from the ready list

With `"readyList": true`, the runner also builds the rows of the project's ready list (`docs/READY.md`, or where
`.goblinworks/docs.json` puts it). It reads the list as committed on main, as the questions board reads the register,
never from a working folder or a branch. It takes rows in state `ready`, top to bottom, after the filed requests.

**Two runners never take the same row.** The runner files the row as a request through the hub, with two keys: the
row's id (`ready:R5`) and a hash of its words. The hub files a row only while no other request for it is open, and
each set of words only once. A second runner gets 409 and moves on. Then the claim's compare-and-set decides who
builds it, as for any request. The row is marked in the docs by the build itself: its session is told to move the row
off `ready` in its own pull request (`built <date> (in review 1)` with a short note, or `building`). Until that merges,
main still says ready, but the hub's keys hold the row.

- A row the hub has filed before is not filed again. That holds even when its request was withdrawn or set aside.
  To build a row again, edit its words; the new words are a new job.
- A row that names a question open or parked in the register (`Q5` anywhere in the row) is not built. A session never
  answers an open question, so the runner files the row and stops it for the owner, naming the question. Once the
  register no longer has the question open, the runner that holds the row sends it back to be built.
- A row someone builds by hand should be marked `building` first, or a runner may take it.

That a row naming any open question waits on it, and that the ready list is opt-in, are Claude's design for job S1e
(2026-12-10), not the owner's rulings.

## The questions board's routes

| Route | What | Who |
|---|---|---|
| `GET /projects/<p>/questions` | Open and parked questions, each with its answers | owner, filer, runner |
| `GET /projects/<p>/questions/Q<n>` | One question | owner, filer, runner |
| `POST /projects/<p>/questions/Q<n>/answers` | `{ stance, words, via }`: `stance` is one of answer, agree, disagree, talk or note; `via` is voice, phone or `mcp:<app>` | owner |
| `GET /projects/<p>/answers?unrecorded=1` | Answers waiting to be written into the docs, with the prompt for the records session | owner, runner |
| `POST /projects/<p>/answers/<id>/take-back` | Takes an answer back, before it is recorded | whoever gave it |

## Tests

```sh
cd devteam && node --test test/*.test.mjs
GOBLIN_MONGO_TEST_URI=mongodb://… node --test test/storage.test.mjs   # the storage contract on a real database too
```
