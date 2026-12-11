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

Committed in the project, chosen by the project's user, and read from main as committed. With an origin remote, that
is origin's default branch (`origin/HEAD`, else `origin/main`): the runner fetches origin at most every five minutes, in
the background with a timeout, and runs `git remote set-head origin -a` after each fetch, so a session that moved
`origin/HEAD` in the project's folder is put right at the next fetch (until then, the moved one is read). With no
remote, the local main. A change in a working folder or on a branch counts for nothing until it is on main. When origin
cannot be reached, the runner says so once in its log (and once when it is back) and uses the last-fetched main's
`runner.json` and ready list. Nothing is built until `permissionMode` is set.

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

**On a shared runner, set `identity`.** With none set, a project's commits are made as whatever git identity the
runner's machine has, usually its owner's. So a stranger's project built on your runner commits under your name and
email unless its `runner.json` names its own. (Using the machine's git config as the fallback is Claude's reading of
DECISIONS 52, 2026-12-10, not the owner's ruling.)

### What it does each pass (once a minute)

1. Tells the hub how any session ended that it could not tell before (kept in its state file, tried again each pass).
2. Tidies each project's stops (a session that ended early is tried once more, then set aside).
3. Ends a hung session: one running past eight hours, or silent for two (no report, no new line in its log). Its
   request is handed back, saying so. It stops the session and every process under it, found by parent id in /proc:
   each process group in that tree, SIGTERM then SIGKILL 15 seconds later, each time only what is still the same
   process (pid and start time). A tool that made a process group of its own (a dev server, a watcher) is stopped too.
   This needs no systemd scope, so it works on any Linux. A process that double-forked out of the tree before the stop
   is not found.
4. Takes up orphans: a request this machine holds, working, with no session here and silent two hours, is read as a
   session that ended (if it pushed and opened its pull request, it becomes ready; else it is handed back). After any
   session, the runner marks a request ready only from working: one the session stopped, for the owner or for another
   job, stays stopped even with its pull request open.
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
`.goblinworks/docs.json` puts it). It takes rows in state `ready`, top to bottom, after the filed requests.

**The hub decides what is filed, from main.** A runner names only a row's id (`POST /projects/<p>/requests {"row": "R5"}`).
The hub reads that project's ready list and register from main itself (the questions board's read). It takes the row's
words from there and refuses a row that is not `ready` on main. A runner token cannot choose what a session builds, and
it cannot file into a project whose main has no such row. Each runner may file 30 rows an hour: only filings count
(a new row, or an edited row's new words, by a filing or by a row check), not a 404, a 409 or a sent-back row. A place
under the cap is held while main is read, so calls at once cannot pass it. The count is kept in the hub process's
memory, so it starts again when the hub restarts, and each hub process counts on its own.

**The hub fetches the project itself.** The hub reads the project's folder on its own machine and fetches its origin
in the background: at most once a minute per project, `set-head -a` after each fetch. A fetch still running after a
minute is sent SIGTERM (so git removes its lock files), and its whole process group SIGKILL five seconds later. A fetch
ends when git does, even if something the transport started is still running. Only a folder that is a git repository of its own is fetched. A read never
waits on a fetch; it gives the main fetched last, so the hub files a row from a main up to a minute old. A row check
fetches again when the last fetch is more than two seconds old (or shares one already running), waits for it up to 10
seconds, and then reads main afresh: never a board cached or a read begun before that fetch (a fetch that brings
something in drops the cached board). A fetch that finds another fetch of the same folder holding its refs (the
runner's, on the same machine) is tried once more, and if it is still held, called busy: nothing is said, and it is
tried again in about two seconds. A lock held twice in a row is not busy: it stays (a git killed mid-fetch can leave
one), so it is said once in the log, naming the lock, and tried at the normal pace. The hub fetches without
`--prune`: the runner's disk clean-up counts a worktree's commits as pushed by origin's remote-tracking refs, and a
prune could hide that. So a branch-name clash (origin replaced `foo` with `foo/bar`) is said once, with the command that
clears it (`git remote prune origin` in the folder). So the hub's folder needs an origin it can fetch without a prompt: an SSH key (the project's own
`core.sshCommand`, a deploy key say, is used) or a credential helper for the user the hub runs as. Prompts are off
(ssh `BatchMode`, no askpass), and the fetch runs no hooks and no housekeeping. When origin cannot be reached, the hub
says so once in its log and reads the main it fetched last.

**Two runners never take the same row.** The hub files the row with two keys: the row's id (`ready:R5`) and a hash of
its words. It files a row only while no other request for it is open, and each set of words only once. A second runner
gets 409 and moves on. Then the claim's compare-and-set decides who builds it, as for any request. The row is marked in
the docs by the build itself: its session is told to move the row off `ready` in its own pull request
using the states the list itself uses (a built one with the date, or an in-progress one; the prompt names no
particular words). Until that merges, main still says ready, but the hub's
keys hold the row.

- **A row that names an open question** (any `Q<n>` in the row that is open or parked in the register on main) is
  filed already stopped for the owner, naming the question. No runner can claim it, because a session never answers an
  open question. The hub marks it with the questions it waits on (`waitsOn`, stored with the request). Only the hub sets
  that mark, when it files the row or checks it, and it lives only on that stop: any other move drops it, so no report
  can set or keep it. When the row's open questions change on main, a runner names the row and the hub updates the mark. A session that stops itself
  `{for: owner, why: waiting}` is the owner's to answer, and is never sent back by a runner. Once main no longer has
  the questions open, any runner names the row again and the hub sends it back to be built. Both have to have caught
  up: the hub's main (fetched at most a minute ago) and the runner's (fetched every five minutes), so a closed question
  sends its row back within a few minutes, not at once.
- **Before a ready-row session starts, the hub checks the row** on its own fetched main
  (`POST /projects/<p>/requests/<n>/row-check`, by the runner that holds it). Go; or the hub moves it itself: stopped
  on a question that is now open (with its mark), replaced by new words, or stopped for the owner when the row is no
  longer ready. The runner's own copy of main never decides, so a runner whose fetch is behind never strands a row.
  The hub acts only if, after reading main, the request is still that runner's claim. When the hub cannot read main,
  or cannot be reached, the runner stops the request "for later": tidy sends it back after ten minutes, and that never
  counts toward setting it aside. A run of them goes on as long as each stop follows a "later" stop, however far apart
  the tries are; it ends when the request reaches ready or gets a different stop. A week after the first stop of a run,
  the request is set aside.
- **A row edited on main** while its old request waits unbuilt (filed, or stopped before any session started) is filed
  afresh: the hub checks the new words can be filed, then withdraws the old request, saying why, and files them, both
  in one step. The hub knows a session started from its row check (it marks the request `startedAt`, for good). A
  request whose session has run, even once, is never withdrawn by an edit, in any open state (stopped, filed again,
  being built, ready or shipping): its branch or pull request may be out there. It is left as it is, and the owner is
  told on it, once for each new set of words: "its row was edited on main since this session ran; the open branch or
  pull request was built on the old words". The request's status says so too (`statusText`, `requestText`) until it
  is shipped. If it is built again, it is built on the old words, and its session is told so (from the request as the
  row check left it, so an edit the check itself finds is told too, and one it cleared is not): it moves the row to the
  list's in-progress state, not built, and says in its pull request that it builds the row's earlier words. A row edited
  back to the words the request was built on clears the mark, with a note. When a row's request has the mark, the hub
  reads main afresh (a fetch then) before it answers about that row at all, so a hub whose last fetch is behind neither
  keeps a mark main no longer bears nor clears one a newer read set; a row check clears a mark only if no newer read set
  it while main was read. A runner names a row edited back at most once every 5 minutes until the hub clears the mark,
  and not again after. The question rules still follow main: the new
  words' open questions stop it (with the hub's mark), and send it back once they close, as for any row. A request
  claimed but not yet started is left alone; the edit waits for it.
- A row whose request was withdrawn or set aside is not filed again with the same words. To build it again, edit them.
- A row someone builds by hand should be moved off `ready` first (to any other state), or a runner may take it.

That a row naming any open question waits on it, and that the ready list is opt-in, are Claude's design for job S1e
(2026-12-10), not the owner's rulings.

**Open points.**

- An edited row whose request's session has already run is left as it is, with a note (above). That is a safe default
  (Claude, S1e review 5, 2026-12-10), not a decision: the owner may want another rule, such as building the new words
  on the same branch, or withdrawing the old request and closing its pull request.

**The trust model: main is the boundary.** Whoever can change the project's main decides what its sessions do. A ready
row's words go into a build session's prompt word for word, and `runner.json` sets the session's permission mode
(`bypassPermissions` included). Nothing a runner, a session or a branch says changes either: only main does. So a
pull request that touches the ready list (`docs/READY.md`, or where `docs.json` puts it) or `.goblinworks/runner.json`
changes what future sessions do and how freely, and the owner should read those lines before it ships, the way he
would read a change to a deploy script. The hub's fetch also uses the project folder's own `.git/config` (its
`core.sshCommand`, its credential helpers), which the build worktrees share: a session that edits it changes how the
hub fetches. The hub and the runner run as the same user, so this gives a session nothing it did not have, but it is
part of what main does not guard. (Claude's description of the design, 2026-12-10. Flagging such pull requests
on the review screen is an idea for later: [docs/IDEAS.md](../docs/IDEAS.md).)

**For the storage-backed store (another branch, S1f).** The two key rules must hold across hubs sharing one database.
Today's file store checks them inside one process. On storage, the design the review suggested (Claude's proposal,
2026-12-10) uses reservation documents:

- `reqkey` collection, one document per set of words (id = the key), naming its request. It is inserted with the
  request, never deleted, and a duplicate insert is the 409.
- `reqopen` collection, one document per row (id = the open key), naming the request that holds the row. It is never
  deleted either. A new request takes it over by compare-and-set (`update(id, v, …)`) only when the holder is shipped or
  withdrawn, or is missing after a grace period (a hub that died between the reservation and the request).

The request is written after its reservations, so a reservation that names a missing request is a half-done filing,
not a lost row.

**To carry over to `work/2026-12-10-next` (the storage branch), from review 2 of S1e (2026-12-10).** Not ported here;
whoever combines the branches needs all of it:

- The reservations above for `key` and `openKey`, and `waitsOn` as a stored field of the request (the hub's mark).
- `byKey(key)`.
- `#move` drops `waitsOn` unless the move sets it (the mark lives only on the hub's waiting stop); `waitOn` also
  re-marks a request already stopped with the mark. A "later" stop's `since`: kept while the stop before was "later",
  cleared when the request reaches ready.
- `refile(…, { questionClosed: true })`: allowed only for a blocked request with a non-empty `waitsOn`, and it clears
  the mark.
- `fileReplacing(old, args, why, { working })`: the new words checked, the old request withdrawn and the new one filed
  together (on storage: a transaction, or the reservations' compare-and-set with the old request's withdrawal undone
  on failure). `waitOn(ref, { waitsOn, words })`: filed or working → blocked for the owner, claim cleared.
- `fileRow` and `rowCheck` in `api.mjs` check then act after an `await` (reading main). In the file store nothing waits
  between the check and the write; on storage every write must re-check under its compare-and-set.
- `entryProblem`: `key`, `openKey` and `waitsOn` checked on load, and `importRequests` must keep (and reserve) them.
- `list`, `get` and `claim` must return `key`, `openKey` and `waitsOn` (the runner reads them).
- The runner cap (30 filings an hour, row-check replacements included, a place held before the await) is in memory,
  per hub process; across hubs it would need storage.
- `startedAt` and `editedOnMain` (stored fields), `started()` and `noteEdited()`; `fileReplacing` refuses a request whose
  session has run.
- Tests to port: the S1e tests in `test/store.test.mjs` and `test/api.test.mjs` (keys, waiting rows, `waitsOn`,
  edited rows, row-check, the cap), run against the storage-backed store too.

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
