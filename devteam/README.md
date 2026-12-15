# Goblinworks dev team

The hub that sits between you and your build sessions. It is one of Goblinworks' optional pieces and is usable without
the voice piece: anything that can make an HTTP request can use it. Today (2026-12-13) it does four things; more is
planned (see [../docs/GOAL-DEVTEAM.md](../docs/GOAL-DEVTEAM.md)):

- **Requests**: build requests filed by you, your teammates or your programs, each with its own token (or a project's
  decided jobs from its ready list, when the project turns that on).
- **The runner** ([below](#the-runner)): one per building machine. It claims a request, builds it in a fresh worktree
  with a headless Claude Code session under the harness's guard, and reports back; the session ends in a pull request.
  It runs from a pinned copy of main and updates itself; systemd's watchdog restarts it if it hangs. Goblinworks has
  built itself with it since 2026-12-13 (DECISIONS 79).
- **The questions board**: each project's open questions, read from the register on its main branch (the
  [docs kit](../harness/README.md#the-docs-kit) keeps that register). You answer from your phone or an AI app. The
  hub keeps the answer until a records session writes it into the project's docs with a marker, and counts it as
  recorded once that marker is on main. Until then you can take it back.
- **Ship** ([below](#ship-pull-requests-safe-to-merge-decisions-80-2026-12-13)): each project's open pull requests with
  a plain verdict, safe to merge or what it waits on, holds, and Merge from the phone (with the phone's own key).

The docs stay the truth: the hub never edits a project's documents itself.

**Not built yet** (GOAL-DEVTEAM sections 2 to 4): the merge queue, releases, the night shift, critics and proposals.
**Being built** (2026-12-13, [../docs/READY.md](../docs/READY.md)): OAuth sign-in for the MCP (R8) and one event
history on the hub (R9, DECISIONS 82). Build sessions run as your own user: a deny list and the guard keep them off
your settings and secrets, but they are not sealed (DECISIONS 79); branch protection on main is what stops a push there.

## Set up

It needs Node 20 or later. The hub runs inside the voice hub today (`voice/server`); with the voice piece installed, the
dev team's routes are on at `/projects/<name>/…`.

```sh
cd devteam && npm install                    # only needed for the MongoDB storage
node bin/hub.mjs project add <name> <folder> # a project the hub takes requests for, and reads questions from
node bin/hub.mjs token issue <name> --filer  # a token for someone who files requests
node bin/hub.mjs token issue <name> --app <app> [--host <host>] [--filer]  # a one-time sign-in code for an AI app (the MCP's OAuth page); --host: only for that host
node bin/hub.mjs token issue <name> --proposer [--projects a,b]  # one that only proposes; you approve each (see below)
node bin/hub.mjs token issue <name> --reader # a read-only token: requests, board, ship list, events (below)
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

## The runner

A runner is a program on each machine that builds: it claims a request from the hub, makes a git worktree for it,
starts a detached `claude -p` build session there, and reads how it ended. It never merges and never pushes to the
base branch; a session ends in a pull request (and under the [harness](../harness/README.md), the guard refuses the
rest). Install it as a user service ([systemd/goblinworks-runner.service](systemd/goblinworks-runner.service)):

```sh
node bin/hub.mjs token issue <machine>-runner --runner <machine> --project <p>   # on the hub's machine; put it in this machine's .env
node bin/runner-start.mjs --install                                # once, from a checkout of main: the runner's own pinned copy (below)
cp systemd/goblinworks-runner.service ~/.config/systemd/user/      # edit its paths if the repo is not in ~/goblinworks
systemctl --user daemon-reload && systemctl --user enable --now goblinworks-runner
loginctl enable-linger "$USER"   # once: else the service stops when you log out and waits for a login after a boot
```

**Which projects it builds** is said twice, and both must agree: the token's `--project` (one per project; left out,
the token is for every project the hub has, `*`), which the hub enforces, and `GOBLIN_RUNNER_PROJECTS`, which this
runner reads at its start (its log's first line names them: `ready on <machine>: <projects>`). Name the projects in
both. `GOBLIN_RUNNER_MACHINE` (default: the host name, up to its first dot) must be the same name as the token's
`--runner <machine>`, letter for letter: the hub records a claim under the token's machine, and the runner looks for
its own requests (orphans after a restart) under its own name. The token is printed once: send it straight into the
`.env` (mode 600), never into a terminal's scrollback or a chat.

**A token the hub's plain-files storage holds** can only be issued with the hub stopped (one process at a time); with a
database (`GOBLIN_MONGO_URI`), issue it while the hub runs. A project added with `bin/hub.mjs project add` is seen by a
running hub at once (it reads the list at each call).

The service runs under systemd's watchdog (`WatchdogSec=600`): the runner sends a keepalive (`systemd-notify WATCHDOG=1`)
every few minutes while its loop comes round, so one whose event loop is stuck is restarted after ten minutes; one
whose loop has not come round in 45 minutes (counted from its last step: a GitHub check, a worktree, a setup) exits on
its own. Its sessions never get the watchdog's settings. After
updating the unit file: `systemctl --user daemon-reload && systemctl --user restart goblinworks-runner`.

Its settings are in `.env` (see [../.env.example](../.env.example)): `GOBLIN_RUNNER_HUB` (scheme, host and port only),
`GOBLIN_RUNNER_TOKEN`, `GOBLIN_RUNNER_PROJECTS` (`name=/path,…`), and optionally `GOBLIN_RUNNER_MACHINE`,
`GOBLIN_RUNNER_STATE` (default `~/.local/state/goblinworks-runner`: worktrees, logs, its state), `GOBLIN_RUNNER_MAX`
and `GOBLIN_SUBSCRIPTIONS` (what each job cost the subscription, below).

### Its own code: a pinned copy of main, updated by itself

The runner never runs from your working checkout (a session there, or your own edit, would change the code under it).
It runs from a pinned copy: a git worktree of main at one commit, `<state>/code/<commit>`, with `<state>/code/current`
naming the one the service starts (`--install` makes the first, from origin's main, or the local main with no remote).
The service starts `bin/runner-start.mjs` from that copy, a small launcher that starts the runner beside it.

- **When the runner's own code changes on main** (`devteam/bin`, `devteam/src`, the harness's `src`, or their package
  files, and the usage reader it shares with the hub, `voice/server/src/usage.mjs`; docs and tests do not count), looked at after each pass with main fetched at most every five minutes: nothing
  new is claimed, its sessions finish, and then it installs that commit in a new copy (`git worktree add`, `npm ci
  --ignore-scripts` without the runner's secrets in its environment, the new copy's `--self-test`), points `current` at
  it and exits; `Restart=always` starts it on the new code. The copy it ran from is kept as the way back; older ones are
  removed. A stop that comes while it installs leaves `current` as it was (the next runner tries again).
- **A drain that takes over 20 minutes** (a long session still running) is said once to the owner, through the hub.
- **An install that fails** (npm, the self-test) is said; the runner goes on building on the code it has. The same
  code is tried once more six hours later (npm or a full disk may have been the trouble), then not again, nor later
  commits whose runner code is still the same; the next change to the runner's code on main is. A failed commit that
  is no longer on main (main rewritten) holds nothing back.
- **Three crashes on start** (the runner exiting before its first pass, not stopped and not cleanly) on a new copy:
  the launcher points `current` back at the previous copy, and that commit is never installed again (nor later
  commits with the same runner code). The owner is told
  by the runner once it is back on the previous copy. A settings mistake in `.env` that stops the runner at start
  counts as a crash too (the previous copy then fails the same way, and the log says why). The counting is done by the
  launcher in the copy itself, so a new copy whose launcher does not load is not caught by it: the install's
  `--self-test` runs that launcher before any switch.
- **systemd's watchdog** names the launcher (the service's main process), but it is the runner that sends the
  keepalives (`NotifyAccess=all`); the launcher tells it the watchdog is its own. A hung runner sends none: systemd sends
  the launcher SIGABRT, which kills the runner and its process group at once, and exits non-zero, and the service
  starts again. Its setups and git fetches run in groups of their own: each is recorded in `<state>/groups/` while it
  runs, and the launcher kills those too; a runner that starts after one that died kills any left there before it takes
  up worktrees. Its build sessions are left running (groups of their own, not recorded) and are adopted by the next
  runner, as after any restart.
- **Local edits in the runner's copy** (changed or new files, or commits made there) are kept before an update: as a
  commit on a new branch, `kept/runner-<machine>-<time>`, in the repository the copies come from (your checkout's, so
  `git branch` there shows it), and said to the owner. The new copy does not have them; put them in a pull request.

What it keeps is in `<state>/code/copies.json` (the current and previous copies, failed and bad commits, crash counts).
A copies file that cannot be read stops the self-update, said, until a person fixes or removes it. Run from a checkout
instead (`node bin/runner.mjs`), the runner says its self-update is off and never touches the copies. The updates need
the service: a runner run by hand exits to update and nothing starts it again.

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
| `model` | Any model name or alias Claude Code takes: the default for every kind of job `models` does not name | Claude Code's default (the model it ran on is still named, from its stream) |
| `models` | A model per job kind, e.g. `{ "build": "opus", "check": "sonnet", "ready": "sonnet", "text": "haiku" }`. A filed request is a `build` unless it was filed with its own `kind` (`build`, `check`: review, verify or test only, `text`: small text, docs or formatting, `ready`; DECISIONS 99), a ready-list row a `ready`. A request filed with its own `model` runs on that one (`modelFrom`: `the request`) | Every kind on `model` |
| `fallbackModel` | A model to start a session on again when it failed before any output (it ended with an error before a model answered or a tool ran, and not on usage): once, and never after any output, so no work is thrown away | No fallback: the request is handed back as usual |
| `base` | The branch builds start from and pull requests go into | `main` |
| `identity` | Who build sessions commit as. Hosts that deploy on a push (Vercel, say) may refuse commits whose email is not a member's, so set the one your deploys accept | The project's own git config on that machine (`git -C <project> config user.email …`), then the machine's. With none at all the request is stopped and says so; no address is made up |
| `readyList` | Also build the project's ready list (below), not only filed requests | `false`: nothing is built that nobody asked for |
| `repository` | The GitHub repository, `owner/name`: sessions get it as `GH_REPO`, and the runner names it on its own `gh` calls | What `gh` reads from the project's origin remote |
| `setup` | The command that readies a new worktree (`"npm ci"`), or `{ "command": "npm ci", "minutes": 20 }` (1 to 40). Run with `sh -c` in the worktree before the session, its output at the top of the session's log. One that fails or runs out of time stops the job: no session, the request handed back saying it failed (its output stays in its log on the machine, never in the request), tried once more, then set aside. At most one setup a pass; one still running when the runner exits is stopped | No setup |
| `envFiles` | The git-ignored files copied from the project's folder on the runner's machine into each worktree, at the same path (mode 600), e.g. `[".env.local"]`. Only these: a worktree never gets any other. One missing on the machine, tracked by git, or not ignored by git (a session could commit and push it) stops the job for its user | None |
| `check` | The command a session checks its change with (one line); every session's prompt names it | None named |
| `env` | Environment for sessions and setup: `{ "*": { "NODE_ENV": "test" }, "ready": { … } }`, everyone's then the job kind's. Names in capitals; never one the runner sets (`GOBLIN_*`, `GIT_*`, `GH_*`, `GITHUB_*`, `CLAUDE*`, `ANTHROPIC_*`, `PATH`, `HOME`, `USER`, `SHELL`, `EMAIL`). This file is on main for anyone who can read the repository: **no secrets here** — those go in an env file | None |
| `deny` | Claude Code permission rules every session is refused, passed as `--disallowedTools`: `Edit(<path>)` keeps every file tool (Edit, Write, NotebookEdit) off a path, `Read(<path>)` keeps it from being read, `Bash(<prefix>:*)` refuses a command by how it starts. They hold in every permission mode, `bypassPermissions` included (tried 2026-12-13). Paths: `~/…` from home, `//…` absolute. A shell command can still reach a denied path another way (`Bash` rules match the command's start only): for what must never be touched, see the harness's guard and the note below the table | None |

**Keeping sessions off the machine's own folders** (`deny`, A10, 2026-12-13). A build session runs as the same user as
the hub and the runner, so it can reach their folders unless something stops it. What stops what today:

| What | File tools (Read, Edit, Write) | Shell commands |
|---|---|---|
| The guard's lists (`~/.config/goblinworks/`), the harness copies (`~/.local/share/goblinworks/`), Claude Code's settings files | the harness's guard, and `deny` | the harness's guard (a speed bump: see its README) |
| The hub's and the runner's state (`~/.local/state/goblinworks-voice/`, the runner's `code/`, `logs/`, state files), the live checkout and its `.env` | `deny` | only `Bash(…)` prefixes in `deny`: a speed bump |
| The live hub's API | a session holds only its own session token (the runner strips every `GOBLIN_*` setting, so no owner or runner token and no database address), which reports on its own request and nothing else | the same |
| Stopping or restarting the hub (`systemctl`, `tmux kill-…`) | — | `Bash(…)` prefixes in `deny`: a speed bump |

The session's own worktree is inside the runner's state folder (`<state>/worktrees/`), so deny that folder's parts by
name, never `~/.local/state` whole. Real containment of shell commands (Claude Code's own bash sandbox, with paths it
may not read or write, or a user of its own for the runner) is not set up: it is the owner's to decide, and a network
sandbox would also need the session's `git push` and `gh` to work through it.

The identity is put in the session's environment (`GIT_AUTHOR_*`, `GIT_COMMITTER_*`). The runner's own author
settings never reach a session.

**What else a session gets, and nothing more.** Its GitHub sign-in is checked at each session's start: the first of
`GOBLIN_RUNNER_GH_TOKEN`, `GH_TOKEN`, `GITHUB_TOKEN` (the runner's environment), then what `gh auth login` keeps, that
GitHub takes (`gh api user`). Only that one reaches the session, as `GH_TOKEN`; a stale one is never passed. When none
works, the runner says so once in its log and tells the owner through the hub (`POST /projects/<p>/runner/notice`, said
on the phone), and sessions start without one (they cannot push until one works). Every prompt carries the general
working rules: check the pull request's state before each push, decide on exit codes and never on grepped output, never
`git stash`, never source an env file in a shell, remove any other worktree made for a branch once it is pushed. A
project's own rules stay in its `CLAUDE.md`. No session or setup ever runs in the runner's own checkout: a state folder
(`GOBLIN_RUNNER_STATE`) inside it stops every job for its user, saying so.

The model is always named: the runner's log says which model a session starts on and where that came from
(`the request`, `runner.json models.ready`, `runner.json model`, `runner.json fallbackModel`, or Claude Code's default), and the request
keeps the same in its `sessions` (below), with `fallbackFrom` on a session started again on the fallback. Claude Code's own
`--fallback-model` is not used: it may switch models in the middle of a session, after work was done.

**On a shared runner, set `identity`.** With none set, a project's commits are made as whatever git identity the
runner's machine has, usually its owner's. So a stranger's project built on your runner commits under your name and
email unless its `runner.json` names its own. (Using the machine's git config as the fallback is Claude's reading of
DECISIONS 52, 2026-12-10, not the owner's ruling.)

### A new project, start to finish

The steps the first end-to-end run took (A10, 2026-12-13, on a throwaway repository), in order:

1. **A checkout on the runner's machine** (`git clone …`), whose origin the runner and the hub fetch without a prompt
   (an SSH key, or a credential helper for the user they run as).
2. **The hub takes it:** `node bin/hub.mjs project add <p> <folder>` on the hub's machine (the folder only when the hub
   runs there: it reads the project's questions from it).
3. **`.goblinworks/runner.json` on main** (above), with `repository` and `check`. It counts only once it is on main, so
   it goes in through a pull request that a person merges: a session under the harness's guard can neither push to main
   nor merge. Until then the runner's log says "There is no .goblinworks/runner.json on main" and nothing is built.
   **The permission mode in a build session:** `claude -p` has nobody to answer a permission prompt, so with
   `acceptEdits` (or `manual`, `dontAsk`) a session can edit files, but every shell command the project's Claude Code
   settings do not allow is refused: its check, `git commit`, `git push`, `gh pr create`. It then ends without a pull
   request. Either allow those commands in the project's committed `.claude/settings.json` (`permissions.allow`), or use
   `bypassPermissions` with the harness's guard installed (step 4). (Claude's reading of Claude Code's headless mode,
   2026-12-13; the A10 run used `bypassPermissions` under the guard.)
4. **The harness, if you want its guard:** `node <goblinworks>/harness/bin/install-hooks.mjs <folder> --stable`, in the
   project's own folder; the runner installs it from there into each worktree. The project's `.gitignore` must list
   `.claude/settings.local.json`.
5. **The runner:** its token for that project and `GOBLIN_RUNNER_PROJECTS` (above), then `systemctl --user restart
   goblinworks-runner` (it reads its projects at its start).
6. **A request:** `POST /projects/<p>/requests` with `{"words": "…"}` (optionally `"kind"`: `build`, `check`, `text` or `ready`, and `"model"`: a model's name, only when the filer names one — DECISIONS 99; anything else is refused, 400) and a filer's token (`bin/hub.mjs token issue
   <name> --filer --project <p>`) as `Authorization: Bearer …`; or the [MCP](../mcp/README.md)'s `request_build`, or
   the phone app. Load the token in code, never by sourcing the `.env` in a shell.
7. **Watching it:** `journalctl --user -u goblinworks-runner -f` (claim, worktree, session start with its log's path,
   end); the session as words, live, with `node bin/session-log.mjs <log> --follow`; and `GET
   /projects/<p>/requests/<n>`: its state (`ready` once its pull request is open) and `sessions` (model, tokens, cost).
   `systemctl --user show goblinworks-runner -p WatchdogTimestamp -p NRestarts` shows the keepalives arriving (every
   200 seconds) and that it has not been restarted. A session that reported ready itself ends in the log as
   `session ended (exit code 0, <model>, … tokens) — already reported ready to ship by its session`: the runner's own
   report was refused because the session had already said where it got to, so it left the request as it was. In A10 each
   tiny request took one session of about 25 seconds and $0.16–0.18 on Sonnet, with the unit's memory peaking near
   550 MB.

### What it does each pass (once a minute)

1. Tells the hub how any session ended that it could not tell before (kept in its state file, tried again each pass).
2. Tidies each project's stops (a session that ended early is tried once more, then set aside). A request stopped
   waiting on another job (`--waiting-on`) goes back to filed — its number kept, so its place in the queue — with an
   update saying why, once that job ends (request 41, 2026-12-15): the runner reads its project's list first, looks
   each wait up on GitHub (a pull request's state; for a request, the pull requests whose body has its `Request:` line),
   at most every five minutes while it stays open, and tells the tidy (`POST …/runner/tidy`, `merged: { requests,
   pulls, closedRequests, closedPulls }`). Merged: "has merged; this goes back to be built". Closed without merging, or
   a request withdrawn: back too, saying so, to be looked at again. The hub reads a waited request itself as well —
   shipped counts as merged, withdrawn as closed. A wait GitHub did not show is said once and asked again next pass,
   never released on a guess. Before this, nothing told the tidy what merged, and no wait was ever released.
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
   Once a start (A7), it sweeps each project's ready requests that no pull request names (by its body's `Request:`
   line, or the runner's branch for it) and that have stood ready two hours: the hub closes them as shipped, "it
   finished with nothing to release", with their last words (a job found already built, a check that found nothing).
   A session that said it was done with no pull request is looked at again at the next pass (GitHub's search may not
   have a just-opened pull request yet; words naming "PR #N" or "pull request #N" count too). Nothing is closed when
   GitHub's list of pull requests was not read whole, or the project's settings (its repository) were not read; a
   failed sweep is tried again an hour on, and a project with more pull requests than one list holds (5,000) is not
   swept, said once.
5. Starts nothing more if a session is running (one at a time unless `GOBLIN_RUNNER_MAX` says more), usage is paused,
   or the disk is short. Only when free disk is under 20 GB are the worktrees looked at, and the oldest finished ones
   removed. A worktree with uncommitted changes, unpushed commits or git-ignored files is never removed, except for files
   that are made again (`node_modules`, build output, the harness's hooks file, the env files the project lists).
6. Claims the oldest filed request of its projects; else, for a project with `readyList`, the next ready-list row.

**Review fixes go onto the same pull request** (DECISIONS 85, 2026-12-13). A request whose words fix an open pull
request ("fixes for PR #13", "review fixes on pull request #13", "fix PR #13", "fixes for #13", "fix the review
comments on PR #13", "branch from #13's head") is built on that pull request's branch. The fix word is right before
the number, or a few words before a "for", "on", "to" or "in" that is, and not negated in its clause: "see PR #13",
"the crash PR #13 introduced", "a regression from PR #13" and "do not branch from #13's head" fix nothing. Quotations
are passed over — double, single and curly quotes, backticks, fenced code and `>` blockquote lines (an apostrophe, as
in "#13's", is not a quote), each leaving a word behind, so 'Fix "the" PR #13 introduced' does not read as "Fix PR #13". Every "PR #N", "pull request #N" and "#N's" outside them is counted: more than one, and which
to fix is not known (review 1 of #18, 2026-12-13):

- The runner reads the pull request on GitHub (`gh pr view`). Open, on the project's own repository, its head neither the
  base nor `main`/`master`: the worktree's branch (the request's own, `work/<date>-request-<n>`) is made from origin's
  copy of that head, fetched first. Its own name, because the head may still be checked out in the earlier request's
  worktree.
- The session commits there and pushes with `git push origin HEAD:<head>`, so the pull request updates. It opens no new
  pull request and writes no "replaces #N". It posts a short comment on the pull request listing what the fixes changed
  (`gh pr comment N --body-file …/pr-comment-request-<n>.md`, written beside the saved bodies, ending with its
  `Request:` line), and its ready words name the pull request. The runner notes on the request at the start that its
  fixes go onto pull request #N, so the request links to it. A push rejected (someone else pushed there meanwhile) is
  never forced: the session fetches the head, rebases or merges onto it, and pushes again; it posts the comment only
  once `git ls-remote` shows its commit there. Not only the prompt says so (review 2 of #18): the runner starts a fix
  session with `GOBLIN_GUARD_NO_FORCE=1`, and the harness guard then refuses every forced or deleting push
  (`--force`, `-f`, `--force-with-lease`, a `+refspec`, `--delete`, `:branch`; `harness/README.md`). A project not
  under the harness has no guard: there the prompt is all that stops it.
- One fix request at a time for a pull request, on a runner: a second waits ("later") while the first's session runs,
  and while its end is not yet settled (the runner's `finishing` list: telling the hub can fail and be tried again).
- At the session's end, the runner reads the pull request's branch, not the request's own. Its head counts as the
  session's push only when it is the session's own work: past where it began, in the session's history (its branch,
  or a commit it made on a detached HEAD; `git merge-base --is-ancestor`), and holding at least one commit the session
  made itself — read from its branch's and its worktree HEAD's reflogs: a commit, an amend, a cherry-pick, a rebase's
  picks, a merge git made; never a fast-forward, a reset or a checkout (review 2 of #18). Origin's head moved by
  another fix or the owner is not its push, nor is a session that only pulled the owner's newer push. The branch gone
  from origin (pushed, merged, and deleted by GitHub): the merged head is read from the pull request and counts the
  same way. Pushed and not reported: ready on that pull request when it is open, or merged with what was pushed as its
  merged head; merged
  without it (the push may have made the deleted branch again, with no pull request), closed meanwhile, or not
  readable: a person looks. Before ready, the pull request must carry a comment ending with the request's `Request:`
  line; the session posted none, the runner posts the one it saved (when it names the request), else a short one of
  its own. Nothing pushed of its own: as any session that ended without a word. It never opens a pull request for a
  fix.
- After a fix push to an open pull request, the runner puts a Ship hold on it (`POST …/ship/<n>/hold`, reason "new
  commits from request <n>, waiting for review") before it marks the request ready, whether or not the session
  reported ready itself; it never takes a hold off. A hub without Ship holds (404) is skipped, and the ready words
  say so; any other failure is tried again next pass, never ready without its hold (asked in request 18, 2026-12-13).
- Falls back to building a new pull request, as before, and says why (on the request and in the session's prompt,
  which has the session say it in its pull request's body), when the pull request is merged or closed, is a fork's,
  has a head that is the base or `main`, is not found, or its branch is gone from origin, or when the words name more
  than one pull request. A pull request GitHub did not answer about is tried again a few minutes later, never built
  into a new one on a guess.

The guard's rules are kept: nothing is pushed to the base or `main`, and nothing is merged.

A session it starts is recorded in its state file (pid and the process's start time). A restarted runner adopts those
that still run and are under eight hours old, stops older ones, and takes up requests whose session is gone. It never
adopts another process that happens to work in the worktree. But a working request it has no record of (its state file
removed or lost) whose worktree some process under eight hours old still works in is neither handed back nor taken up as
an orphan — it may be the session itself — and a leftover worktree with a process in it is never cleared for a new
session (A7 review, 2026-12-12). A request's branch is named for the day it was claimed, so every later look finds it.
A session that ran out of usage after opening its pull request is made ready on it (the usage pause still kept), never
built again into a second one. A project's settings or git identity that could not be read (git failed, origin not
fetched yet), a worktree a process still works in, or a setup cut short by the runner's stop, stop the request for
later (tried again, never counted against it), not for its user. A process counts as working there only under eight
hours old, so a leftover dev server never blocks a request for good.

**Session logs, the model and tokens, the end marker.** Sessions run `claude -p … --output-format stream-json
--verbose`, so a session's log (`<state>/logs/<project>/request-<n>-<time>.log`, named in the runner's own log when the
session starts) grows as the session works: one JSON event per line. To read it as words, live:
`node devteam/bin/session-log.mjs <log> --follow`. Each session is noted on its request (`sessions` in the request,
the last 20, by the runner that holds it: `POST /projects/<p>/requests/<n>/session`): at its start the model asked for
(`null` when the project names none: Claude Code's own default, named from the stream at the end), and at its end the
model that ran, its tokens (input, output, cache read and written, the session's own count from its last event), its
subscription usage (below), its API-equivalent cost (`costUsd`: what Claude Code reckons the API would have charged,
not what the subscription paid), its turns and its exit code. A note the hub did not take at the end is tried again each
pass with the session's end, never holding the end up (a refusal — the request no longer this runner's — is nothing
to note). Each session runs under a small shell that, when it ends, writes its exit
code and a random word the runner keeps to `<log>.end`. A session that ended while no runner was running reports its
real exit code when the runner starts again (a marker with another word is someone else's and is not read). A session
stopped with its whole process group leaves no marker; its end is said as not known.

**What a job cost the subscription** (DECISIONS 88, 2026-12-13; `src/jobUsage.mjs`). With Claude Swap on the runner's
machine (`claude-swap` or `cswap` on PATH or in `~/.local/bin`, or `GOBLIN_USAGE_CMD`, read as the hub's usage card
reads it: `voice/server/src/usage.mjs`), the runner reads the active account's usage — 5-hour and weekly percent, and
which account — just before a build session starts and when it ends. The job's usage is the rise in each window's
points from its start to its end; where other sessions of this runner ran at the same time, the rise over that time is
split evenly between them (each start and end is a reading; a reading that failed leaves a longer stretch, split by
the time each ran). An account switch or a window reset during the job is said rather than a wrong number ("unknown:
the account switched during the job", "5-hour: unknown: the window reset"), and so is a reading that failed at the
start or the end. When Claude Swap has no fresh reading, only its last good one, that one counts at a job's end only if
it was fetched after the job started, and never at its start (else the same old reading at both ends would say 0
points and $0): the job's usage is said as unknown. A read takes at most 5 seconds; one that fails is logged in fixed
words (Claude Swap's exit status), never Claude Swap's own text, which can carry the accounts' addresses. The runner's
state keeps readings by the same `Account <number>`. With `GOBLIN_SUBSCRIPTIONS` set (`<accounts>x<monthly dollars>`, e.g. `3x40`), weekly points are
also dollars: points × monthly × 12 ÷ 52 ÷ 100 (about $0.09 a point at $40); 5-hour points are usage only. It is
noted on the session's end as `usage: { account, fiveHourPts, weekPts, dollars, note? }` (`dollars` null without the
setting; `account` is `Account <number>`, Claude Swap's number for it — never its email, any part of it, or its alias,
since filers and proposers read it; the hub refuses anything else), beside `costUsd`, and is readable
with the rest of the request: `GET /projects/<p>/requests/<n>` → `request.sessions[].usage` (the chief reads it there
for briefs). The runner's log says it first and the API-equivalent second: `session ended (exit code 0, <model>, …
tokens, 10 weekly points ($0.92), 12 5-hour points, API-equivalent $1.25)`. What it cannot tell apart: sessions the
runner did not start (your own, the voice session) on the same account count in the job's rise, and Claude Swap serves
readings up to a few minutes old, so a short job's numbers are rough. Without Claude Swap nothing is noted. The event
history (DECISIONS 82) is not built yet; its `session.end` is to carry the same `usage` when it is.

**One runner per machine, and a gentle stop.** A runner first takes the runner turn (the harness's heavy-turn code; the
file `runner-turn.json` in its state folder, so two runners sharing one folder can never both run) and beats it every
minute. A second runner on the machine waits, saying so once, for as long as it takes. A holder that has gone away is
taken over at once; one still running but silent for 50 minutes (hung so hard its own 45-minute stall exit never came)
is sent SIGTERM, then SIGKILL 15 seconds later, and taken over. Stopped once (SIGTERM, as `systemctl --user stop` sends,
or Ctrl-C), the runner drains: it claims nothing more, stops a setup command under way (one may run 40 minutes, past
systemd's stop timeout; its request is handed back), finishes the pass under way (a request it has just claimed is
started, never left working with nobody), tells the hub what it still owes, and exits with its sessions still running;
the next runner adopts them. Stopped twice, it hands back: the pass under way settles first (for up to 20 seconds), then each
of its sessions is stopped and its request handed back saying so; a claim that comes back meanwhile starts nothing and
is handed back too. A third stop exits at once. A stop sent to a hung session that is still running five minutes later is sent
again, and said. A runner that has started three times in 15 minutes is said to be starting over and over (once, not at
every start).

**A read that failed is "unknown", never "nothing there".** When git, `gh`, /proc, the state file, the project's hooks
file, a session's log or `du` cannot be read, the decision that needed it is not taken, the failure is logged with what
the command wrote to stderr, and it is tried again later: a failed `git ls-remote` is not "not pushed", a failed
`gh pr list` is not "no pull request", a hooks file that cannot be read stops the worktree (no session starts unguarded),
a log that cannot be read never makes a session "silent", a base branch not read is never guessed as `main`. A state
file that is not whole JSON stops the runner from starting anything (it is said once in its log, told to the owner through the hub once for each time it breaks, and left as it is): look at
`runner-state.json` in its state folder, then fix or remove it — the runner reads it again each pass and goes on, with
no restart. While it is broken, the sessions it records cannot be watched. A session whose start could not be read
when it began is still counted and kept; the read is tried again each pass. If the sessions from before a restart cannot be looked
for (the hub or /proc not read), nothing new starts until they are.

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

**Ready-list rows on the storage.** The two key rules (a row's words filed once ever; one open request per row) hold
across hubs sharing one storage. S1e was built on the earlier file store; when its branch was combined with the storage
branch (2026-12-10) its store and API were moved onto the storage, following the carry-over list review 2 of S1e wrote
(Claude's design, 2026-12-10, not the owner's ruling):

- **Reservations** (`src/store.mjs`): `reqkey`, one document per set of words, and `reqopen`, one per row, each naming its
  request (the id is a hash of the project and the key). They are inserted, or taken over by compare-and-set, before the
  request is written, and never deleted. A key held by any request that is there, or a row held by an open one, is a
  409 naming that request. A row whose holder is shipped or withdrawn is taken over. A reservation naming a request that
  is missing is a filing cut off midway: it holds for 5 minutes (`RESERVE_GRACE_MS`), then is free. Once the request is
  written, its reservations are marked `stored` (one more compare-and-set each); a hub whose write landed after another
  took its reservation over (its grace ran out) withdraws its own copy, saying so, and answers 409. A filing that fails
  before its request is written gives its reservations back.
- **An edited row** (`fileReplacing`): the new key reserved, the row's reservation taken over from the old request, the old
  request withdrawn (its rule, the words the caller saw it hold and the caller's own check all checked inside that
  compare-and-set), then the new request written. If it cannot be written, the old request is put back as it was and the
  reservations with it, unless another hub moved them meanwhile.
- **Every other write** checks its rule inside the request's compare-and-set: `refile(…, { questionClosed })`, `waitOn`,
  `started`, `noteEdited`, and `clearEdited` (which clears only the mark the caller began with). The API's `fileRow` and
  `rowCheck` read, then await main and the store; a row check's writes each check that the request is still the same
  claim of the same runner, working.
- `byKey`; `key`, `openKey`, `waitsOn`, `startedAt` and `editedOnMain` are stored fields, checked whenever a request is read
  (`entryProblem`) and returned by `list`, `get` and `claim`. The import of an old requests file keeps them and makes
  the reservations; a row of the file that another request holds in the storage leaves the file for a person, with
  the note.
- **The runner cap** (30 filings an hour, a row check's replacement included) is kept in each hub process's memory, as
  the other caps are: hubs sharing one storage count on their own.
- Tests: the S1e store and API tests run on every storage kind (memory and files; MongoDB when a test database is
  named), with tests of their own for two hubs filing one row at once, a filing cut off midway, and a replacement
  that cannot be written.

## Requests: their states and who may do what

A request moves `proposed → filed → working → blocked / ready → shipping → shipped`, or ends `withdrawn`:

| State | What it means |
|---|---|
| `proposed` | A proposer's request, waiting for your yes. No runner ever picks it up. You approve it (→ `filed`) or decline it (→ `withdrawn`, with a word why if you like). |
| `filed` | Waiting to be picked up; runners take filed requests oldest first, by number. |
| `working` | A runner claimed it; its build session is running. |
| `blocked` | Stuck: it needs an answer, another job, or the runner's retry. |
| `ready` | Its pull request is open. |
| `shipping` | You said "ship it". |
| `shipped` | Merged or closed as done. |
| `withdrawn` | Withdrawn or declined. It never runs. |

Each caller has a token (`node bin/hub.mjs token issue …`). The owner's is the hub's own:

| Role | May | May not |
|---|---|---|
| owner | everything below; the only one who says "ship it", approves or declines a proposal, and answers questions | — |
| filer (`--filer`) | file requests (filed at once, as itself), read the list and any request, withdraw its own | claim, report, ship, approve |
| proposer (`--proposer`) | propose requests (always `proposed`, as itself, whatever it asks), read its own and their states (declined ones too), withdraw its own while still `proposed` | file directly, approve or decline, claim, report, ship, refile, read the queue, the questions board or anyone else's requests |
| runner (`--runner <machine>`) | read the list and queue, claim filed requests as its own machine, report, tidy | file anything but ready-list rows, ship, approve |
| session (made by a claim) | report on its own request while its claim lasts | anything else |

Every role but the session's can be kept to some projects (`--project p`, repeated, or `--projects a,b`).

A proposer is for an assistant that should suggest work but not start it (DECISIONS 87, 2026-12-13: the chief of staff
files work as proposals the owner approves with one tap). Its proposals count toward the same cap as a filer's (30 an
hour).

### The proposal routes (for an app)

| Route | What | Who |
|---|---|---|
| `POST /projects/<p>/requests` `{ words }` | From a proposer: answers `201 { request }` with `state: "proposed"` and `proposedBy` (its token's name) | proposer (owner and filer: filed as before) |
| `GET /projects/<p>/requests?state=proposed` | `{ requests, count }`: the proposals, newest first, each with `proposedBy` | owner, filer, runner; a proposer sees only its own |
| `GET /projects/<p>/requests` | The list as before, plus `proposals`: how many wait for you (a badge) | owner, filer, runner; a proposer gets only its own, in every state |
| `POST /projects/<p>/requests/<n>/approve` | `proposed → filed`: it joins the queue by its number. `409` if it is no longer proposed | owner |
| `POST /projects/<p>/requests/<n>/decline` `{ words? }` | `proposed → withdrawn`, the words kept on it ("Declined by …"). `409` if it is no longer proposed | owner |
| `POST /projects/<p>/requests/<n>/withdraw` `{ words? }` | A proposer takes back its own while it is still proposed (`409` once approved, `403` for another's) | owner, filer (its own), proposer (its own) |

A request approved or declined has `approvedBy` or `declinedBy` on it. When the hub keeps an event history, it records
`request.proposed`, `request.approved` and `request.declined` (project, number, id, who). Recording never holds up the
request, and a history that fails is only logged. (The app's approve and decline buttons are built separately, on the
voice branch.)

**Who reads a proposal's words:** the owner, and also every filer and runner kept to that project — they read the list
and any request, proposals included (`?state=proposed` too). Only another proposer is kept from them. So a proposal
should say nothing a filer or a runner of that project may not read.

**Rolling the hub back across proposals** (to a version from before DECISIONS 87, or one storage shared by an older and
a newer hub): an older hub does not know the state `proposed`, and a request in it makes that project's list fail on the
older hub ("not one this version reads"). Before such a rollback, approve or decline every proposal still waiting
(`GET /projects/<p>/requests?state=proposed` lists them, with `count`), and withdraw or stop the proposer tokens (an older
hub does not know the role either, so it refuses them). A proposal approved, declined or withdrawn is stored in a form an
older hub reads: the update it was proposed with is kept as `filed` (its words still say "Proposed by …"), and the
`proposedBy`, `approvedBy` and `declinedBy` fields an older hub leaves alone.

## Ship: pull requests, safe to merge (DECISIONS 80, 2026-12-13)

Each project's open pull requests, read on GitHub by the hub with **its own `gh` sign-in** (`gh auth login` as the
hub's user, or `GH_TOKEN` in the hub's environment; run in the project's folder, so its `origin` names the repository).
Nothing of that sign-in is ever sent on: callers get only the fields read ([src/ship.mjs](src/ship.mjs)). Each pull
request comes with a **verdict**: **safe to merge** = checks green (or none at all, said: "Safe to merge (no checks run
on it)") **and** mergeable **and** no hold; otherwise "Waiting on …": `checks running`, `checks red: <names>`,
`conflicts`, `GitHub working out whether it merges`, `a hold: <who>, <why>`, and, since each would make the merge fail,
`it being a draft`, `changes asked for in a review`, `a review`, `the branch's protection rules`. No checks at all is
safe only from someone with write access to the repository (read with `gh api …/collaborators`; not readable: nobody),
never from a fork: otherwise `checks not run (outside contributor)` (an outside contributor's checks may not have been
let run). `behind main (the repository wants branches up to date)`: GitHub says BEHIND only when the repository
requires it, so it waits (the security review, 2026-12-13).
GitHub's mergeable UNKNOWN (`GitHub working out whether it merges`) is transient: still not safe, but its line is
**"Checking…"** (the card's `checking: true`) when it is all, and left out of the "Waiting on …" line beside anything
else. The hub reads such a pull request again **once**, 10 s later, into its cached list (once per pull request head,
never a loop; a failed re-read changes nothing), so the card settles (app 0.29.1, 2026-12-13).

**Holds.** A hold is the label `hold` on the pull request **and** the hub's own record of who put it and why
(`ship-holds.json` beside the dev team's files, 0600). An owner or runner token puts one with a reason (Claude puts
one while a review is pending: `POST …/ship/<n>/hold {reason}`); **who** is the token's name, never what the caller
says; the hub's record is written
first (it stops the app's Merge by itself), then the label (made in the repository the first time, `D93F0B`); a label
that could not be put on is said in the answer (`problem`). A bare `hold` label put on GitHub by hand counts too ("the
hold label on GitHub (no reason given on the hub)"). `unhold` takes both off: by the token that put the hold, else only
with the phone's own key (a bare label included). A broken `ship-holds.json` turns off Ship only (503, naming the file);
the rest of the API serves.

**Merge and Close are the phone's**: they need the phone's own key (`X-Goblin-Phone-Key`, checked by the voice hub's
phone keys: `voice/server/README.md`, *The phone's own key*) beside the owner's token; the owner's token alone — which
every session on the hub's machine holds — is refused (403), as is any other token. Merge reads the pull request
afresh and judges it; **not safe → 409** with what it waits on, unless `{anyway: true}` (the app's "Merge anyway",
asked first). It merges with the repository's allowed method (a merge commit if allowed, else squash, else rebase) and
only the head that was judged (`--match-head-commit`: a push meanwhile makes GitHub refuse it). The hold, if any, is
forgotten. The runner is told nothing: it sees main move. Close needs a reason, written on the pull request as a
comment ("Closed from the Goblinworks app: …"). **"Ship it"** on a request (`POST …/requests/<ref>/ship`) takes the
phone's key too.

**What it does not do** (the security review, 2026-12-13): the key stops a session from using **the hub's API** (Merge, Close, ship it) to
act as the owner. It does not stop a session **set on getting round it**: a session runs as the same user, so it can
read the hub's files, run the shell, and use `gh`, signed in with the repository's scope, to merge on GitHub directly.
What stops a session merging today is the harness guard refusing merges, plus this key; real protection needs the
sessions sealed off from the owner's files and sign-ins (DECISIONS 79 B) or GitHub's branch protection.

**Board answers are not keyed** (Claude's choice, said to the owner): the Claude app's MCP answers questions with the
same owner token, through the MCP server, which holds no phone key and can't be told apart from a session by the hub;
keying them would end answering from the Claude app. A session could post an answer as the owner; the answers are
listed with how they came (`via`) before a session records them.

| Route | What | Who |
|---|---|---|
| `GET /projects/<p>/ship` | `{ pulls: [{ number, title, url, author, request, requestN, branch, head, draft, checks: { state, failing, running, total }, review, mergeable, hold, safe, line, waitingOn, updatedAt }] }`; a project without a folder: 404; GitHub not readable: 503, said | owner, runner |
| `POST /projects/<p>/ship/<n>/hold` | `{ reason }`: a hold (label + who (the token's name) and why) | owner, runner |
| `POST /projects/<p>/ship/<n>/unhold` | the hold taken off | the token that put it; else owner or runner with the phone's own key |
| `POST /projects/<p>/ship/<n>/merge` | `{ anyway? }`: `{ merged, method, anyway }`; not safe and not anyway: 409 | the owner, with the phone's own key |
| `POST /projects/<p>/ship/<n>/close` | `{ reason }` | the owner, with the phone's own key |

The list is kept ten seconds per project (a merge, close or hold reads it again). Tests: `test/ship.test.mjs` (GitHub
faked: no real pull request is read, labelled, merged or closed).

## The questions board's routes

| Route | What | Who |
|---|---|---|
| `GET /projects` | The projects the token may use (`{ name, board }`, no folders; `board`: whether the hub reads questions for it, added with a folder) and who it is; the [MCP](../mcp/README.md)'s `list_projects` and the app's Questions tab | owner, filer, runner, app, reader |
| `GET /projects/<p>/questions` | Open and parked questions, each with its answers (each answer says `yours`: the caller's to take back) | owner, filer, runner, app, reader |
| `GET /projects/<p>/questions/Q<n>` | One question | owner, filer, runner, app, reader |
| `POST /projects/<p>/questions/Q<n>/answers` | `{ stance, words, via }`: `stance` is one of answer, agree, disagree, talk or note; `via` is voice, phone or `mcp:<app>` (from the owner's app: always `mcp:<the app named with --app>`, from its token) | owner, the owner's app |
| `GET /projects/<p>/answers?unrecorded=1` | Answers waiting to be written into the docs, with the prompt for the records session | owner, runner |
| `POST /projects/<p>/answers/<id>/take-back` | Takes an answer back, before it is recorded | whoever gave it |

The phone app's **Questions** tab uses these routes with the paired key (voice/android/README.md).

## The event history

DECISIONS 82 (the owner, 2026-12-13, by voice: *"yes"*; recorded on the voice branch `work/2026-12-11-voice-qol`, not
yet on main): one event history on the hub — an append-only, timestamped, typed log of what the dev team did, for
briefs, timelines and a replay of a day. Code: `src/events.mjs`; its routes in `src/api.mjs`.

**An event:** `{ id, at, type, project?, data }`. `id` is a whole number that rises with each event (the storage's
counter); `at` the hub's time (ISO); `project` absent for a machine-wide event (a runner's own). It is kept through the
storage interface (collection `events`; memory, files or MongoDB, DECISIONS 47–48) and bounded: events older than
`GOBLIN_EVENTS_DAYS` (90) — counted back from the newest event, so a clock that jumps ahead lets nothing go — and the
oldest past `GOBLIN_EVENTS_MAX` (20 000) are let go, checked every 50 events. On the files storage `GOBLIN_EVENTS_MAX`
goes up to 50 000 (event review 2: the whole history is read into memory when first asked and a prune rewrites the file —
200 000 events took 820 ms to load and held the hub 193 ms a prune); a larger history needs MongoDB.

**What recording costs the hub** (event review 1, 2026-12-13; the hub is also the voice hub, so a held event loop is a
stalled call): no route waits for an event to be kept — a claim, a report or a filing answers at once, and the events
are kept in the order asked, behind it (at most 1000 waiting; past that, they are let go — said in the hub's log once
when it starts, and once with the count when the storage answers again — when the waiting is down to half, so a
storage that is slow rather than stopped is said once, not on and off with each event let through: event review 3). On the
files storage the history is its own JSON-lines file, `events.jsonl`: an event is one line appended, never a rewrite. A
prune runs beside the appends, never inside one: one bulk remove each for the size and the age (`removeMany` in the
storage contract — one `deleteMany` on MongoDB, one rewrite written off the event loop on files). Measured in
`test/events.test.mjs`: a prune of 20 000 on files holds the event loop about 15 ms (the test allows 50).

**What is recorded, and where** — the hub records what it sees; a runner tells it only its own:

| Type | `data` | Recorded |
|---|---|---|
| `request.filed` | `n, by, via?` (the owner's: voice, phone…), `row?, machine?, replaces?, waiting?` (a ready-list row) | `POST /requests`; a row filed, or replaced at its row check |
| `request.claimed` | `n, machine` | `POST /requests/<n>/claim` |
| `request.ready` | `n, machine, commit, pull?` | a report `ready`; `move-on` |
| `request.stopped` | `n, machine, for, why, onRequest?, onPull?` | a report `blocked` for the owner or another job; a row gone or waiting on a question |
| `request.handedBack` | `n, machine, why` | a report `blocked` with the runner's own stop (it is built again) |
| `request.refiled`, `request.withdrawn` | `n, by?, machine?` | `refile`, `withdraw`, the runner's tidy |
| `request.shipping` | `n, by` | `ship` ("ship it" said: on its way, not yet shipped) |
| `request.shipped` | `n, state` (`shipped`), `machine, how` | `close-finished` (it finished with no pull request); once per request, so a count of these is a count of shipped requests (event review 2). Nothing yet moves a request from `shipping` to `shipped`: `close-finished` (from `ready`) is the only move to shipped on main. Whatever adds that step — the merge queue — must record `request.shipped` there too (event review 3) |
| `session.start`, `session.end` | `n, name` (the session's key), `machine, model, kind?`; at the end `exitCode, tokens, costUsd, turns` when known | `POST /requests/<n>/session` |
| `notice` | `machine, speak, text?` | `POST /runner/notice` (told to the owner) |
| `runner.up`, `runner.down`, `runner.updated`, `runner.watchdog` | `machine, commit`, and `why`, `from`, `projects` | the runner (`bin/runner.mjs`) through `POST /runner/event`: at start; when it exits; when it installs new code; when its own 45-minute stall check makes it exit |
| `runner.rolledBack` | `machine, commit` (the copy it went back to), `from` | the runner on its previous copy, with its word to the owner (`src/selfUpdate.mjs`) |
| `pr.opened`, `pr.held`, `pr.unheld`, `pr.merged`, `pr.closed` | `project, number` (needed), `by?, reason?` | accepted from a runner (`POST /runner/event`); nothing on main records them yet — the merge queue that holds and merges pull requests (`ship.mjs`, on the voice branch) is where they belong once it lands |
| `memory.alert` | up to 12 fields, each short text or a number (no shape written for it yet) | accepted from a runner; nothing on main records it yet |

Any other well-formed type (`word.word`, letters and digits) the hub records is kept and read back as it is. A runner's
`POST /projects/<p>/runner/event` `{ type, data }` tells only its own: the `runner.*`, `pr.*` and `memory.alert` types
above, each `data` in the shape the table gives (a field not listed, a commit that is not 7–40 hex digits, a project
that is not one, text past its cap: 400; `RUNNER_EVENTS` in `src/api.mjs`); every other type is refused (400). Its
`machine` is always its token's, and a `runner.*` event is machine-wide. The answer is 201 with the event when it is
kept within 200 ms, or 202 when it is taken and not yet kept (a slow storage holds up no runner).

**A broken events file** (files storage): a line in the middle of `events.jsonl` that cannot be read stops the history —
nothing more is recorded, `GET /events` answers 503, the hub's log says each event let go, and the owner is told once
(a notice on the phone) with the file and the line. (A last line cut short by a kill is not broken: it is let go when the
file is read.) While it is broken the file is not read again for each event: the failure is remembered until the file's
mtime changes (a person saved it) or the hub restarts (event review 3). A write that fails — a full disk, permissions —
is not a broken file: the event is said in the hub's log and counted with those let go, and the owner is not told; a
broken line found later is still told (event review 3). To fix it: stop the hub; open `events.jsonl` in the hub's storage folder (`devteam/store/` in the voice
hub's state folder: `~/.local/state/goblinworks-voice/` unless `GOBLIN_VOICE_STATE_DIR` says otherwise); each line is one event as JSON — delete the line the notice names, or mend
it; start the hub. To start the history afresh instead, move the file aside. Event ids come from the `counters` file, so
they keep rising either way.

**Never in an event:** a token, a secret, a prompt or a transcript. The hub records no request's words (a session's
prompt) and no report's words; `data` is cleaned before it is kept (`cleanData`): keys naming secrets, passwords,
prompts, transcripts, cookies, credentials or keys are dropped (and `pw`, `pwd`, `auth`), a key naming a token is kept
only for counts, a `__proto__`, `constructor` or `prototype` key is left out and said in the hub's log, token-like text
(this hub's tokens, `Bearer …`, API, GitHub and AWS keys, JWTs, a password in an address, `pwd=…`, `auth: …`) is hidden, each text is cut at 500
characters, and an event's data at 4 KB. A storage that cannot take an event is said in the hub's log; what the hub was
doing goes on.

**Reading it:** `GET /events?since=<id or ISO time>&type=<type[,type…]>&project=<p>&limit=<n>` — oldest first, up to
`limit` (100; at most 1000). `since` an id gives the events after it; a time, those at or after it; none, the latest.
A time is ISO with its zone (`2026-12-13T10:00:00Z`, `2026-12-13T12:00+02:00`); a day that does not exist
(2026-02-30), an hour past 23 or a time with no zone is refused (400).
The answer: `{ events, last, more }` — `last` the highest id given (or the `since` id when there is nothing new),
`more` whether there were more than `limit`. Who: the owner, and a **reader** token.

**The reader role:** `node bin/hub.mjs token issue <name> --reader [--project <p>]…` — reads the requests (the list, one,
the queue: the ship list), the questions board and the event history, and writes nothing: every `POST` refuses it
(403), before any route is looked at (tests: `test/api.test.mjs`, "a reader … every write refuses it"). A reader kept
to some projects reads only their events; a machine-wide event (a runner's own) is for a reader of every project.

**A live tail, later:** no websocket is needed. A client follows the history by polling: read `GET /events?since=0`
(or a time) once, keep `last`, then every few seconds ask `GET /events?since=<last>` and keep the new `last`; while
`more` is true, ask again at once. Ids rise in the order one hub recorded them; when several hubs share one storage,
an id can land a moment after a higher one from another hub — a follower that must not miss one asks a few ids behind
its `last` and skips the ids it has.

## Tests

```sh
cd devteam && node --test test/*.test.mjs
GOBLIN_MONGO_TEST_URI=mongodb://… node --test test/*.test.mjs   # the storage contract, requests and tokens on a test database too
```
