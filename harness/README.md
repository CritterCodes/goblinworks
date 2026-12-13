# Goblinworks harness

The rules a Claude Code session works under, as hooks you install per project. It is one of Goblinworks' optional
pieces: use it alone, with the voice piece, or under the dev team.

It needs Node 20 or later, git, and Claude Code 2.1.295 or later. It has no dependencies.

## What it does

- **The guard** runs before every shell command and file edit (a `PreToolUse` hook).
  - A session never pushes to a protected branch. It pushes its own branch and opens a pull request.
  - It never merges a pull request itself, unless the project allows that.
  - It never writes the owner's go-ahead phrase ("ship it") on a pull request or issue.
  - It never moves the refs the rules are read from.
  - It never edits the guard's lists on this machine (its pins and trusted commands) or Claude Code's settings files,
    where the guard is hooked in. The guard's code is not guarded: a project that edits the harness installs it with
    `--stable` (below).
  - If the guard cannot run (node is missing, it crashes, or it times out), the command is refused, not let through.
- **The session summary** runs when a session starts (a `SessionStart` hook). It tells the session where it stands:
  - the project, its branch, uncommitted work, its upstream and the last commits;
  - the rules it is held to;
  - the output of the project's own status command, once a person has trusted that command.
- **The heavy turn** makes heavy jobs, such as a full check or a walk of every page, run one at a time per machine.
  Two at once can run a machine out of memory.

The guard reads commands the way a careless but cooperative session writes them. It is a seatbelt against a shell run
by the same user, not a lock: a session set on getting round it can (a script file is enough). What actually stops a
push to `main` is the server: turn on branch protection for `main` on GitHub (a ruleset or a protected branch that
requires a pull request and blocks force pushes and deletions), so a push that gets past the guard is refused there.

## Install

```sh
node <harness>/bin/install-hooks.mjs <project folder>              # the guard and the session summary
node <harness>/bin/install-hooks.mjs <project folder> --uninstall  # takes out only those
node <harness>/bin/install-hooks.mjs <project folder> --stable     # from a read-only copy of the harness on main
```

Use `--stable` when the project's sessions edit the harness itself, as in Goblinworks. Without it the hooks run the
working copy, and one broken edit there refuses every command, including the fix. The copy lives in
`~/.local/share/goblinworks/harness/<commit>`. Run the install again to move to a newer main. Old copies stay until a person deletes them; the guard keeps sessions
from changing or deleting any copy.

The installer writes into the project's `.claude/settings.local.json`:
- It merges with what is already there.
- Running it again never adds a second copy, and replaces an install from another harness folder.
- That file is per machine (the hooks name this machine's paths) and is kept out of git.

Node is named by its full path. If you upgrade node with a version manager such as nvm, run the install again.

## Settings: `.goblinworks/harness.json`

The guard reads the project's settings **from the last commit on main** (the remote's default branch, else `main` or
`master`), never from the working folder. A session's own branch cannot loosen its rules. Leave a setting out to keep
its default:

```json
{
  "protectedBranches": ["main"],
  "sessionsMayMerge": false,
  "ownerPhrases": ["ship it"],
  "leaveOut": [],
  "statusCommand": null
}
```

- `protectedBranches`: branch names or patterns (`release/*`) a session never pushes to.
- `sessionsMayMerge`: whether a session may merge a pull request itself.
- `ownerPhrases`: the owner's words a session never writes on a pull request or issue.
- `leaveOut`: files only the merge queue changes (generated files). They are left out of a session's commits.
- `statusCommand`: a command whose output the session summary shows. It runs only once trusted (see below).

**No forced pushes, for one session** (goblinworks review 2 of #18, 2026-12-13): a session whose environment has
`GOBLIN_GUARD_NO_FORCE=1` (the Goblinworks runner sets it for a session that pushes onto another's pull request) has every
forced or deleting push refused: `--force`, `-f`, `--force-with-lease`, a `+refspec`, `--delete`, `-d`, `:branch`,
`--mirror`, `--prune`, and a forced `git send-pack`. The hook reads it from its own environment, which is the session's
from its start; a command in the session's shell cannot change it. Other sessions are as before.

**A project with no remote** takes its rules from its own `main`, which a session could change. So the settings on
`main` are pinned on each machine the first time the guard runs there:
- A change that only makes the rules stricter is accepted by itself.
- A looser change stops the guard until a person confirms it at a terminal: `node <harness>/bin/confirm-rules.mjs <project>`.
- A session cannot run that command or edit the pin list.

**Creating a repository** is a session's to do (DECISIONS 54). A session may connect a new, empty remote (no branches, no
tags) and push its first `main` there, with a plain `git push <remote> <branch>:main`: no force, nothing else in the
command, the remote's one address asked whether it is empty (a remote on this machine shows all its refs then, whatever
its own `uploadpack.hideRefs` hides). The pinned rules stay as a floor: the remote's rules are taken
only if they are the same or stricter. Adding a remote that already has a `main`, or one with looser rules, needs a person.
Until `origin`'s `main` is fetched, every push waits (to `origin` by any name or address, and to any other remote), except
that first push to a new, empty repository. So push `main` first: if a work branch goes first, the repository has
branches but no `main`, and pushing `main` there is a person's, from a terminal (then `git fetch origin && git remote
set-head origin -a`).

**How the guard reads a push.** It reads a push's options as git does: any unique start of a long option (`--rep` is
`--repo`), a value option's value as git takes it (`-uo x`, `--push-opt x`), and the last of `--dry-run`/`--no-dry-run`
or `--tags`/`--no-tags`. An option git would refuse (unknown, ambiguous or missing its value) is refused. A push without
`src:dst` is refused when git's config could send it elsewhere: `remote.<name>.push` or `.mirror`, or `push.default`
upstream, tracking or matching, set in the config files or in the environment (`GIT_CONFIG_COUNT`, `GIT_CONFIG_PARAMETERS`
…), or given by the command itself (`git -c`, `--config-env`, `GIT_CONFIG_*=`, `HOME=`, or a `git config` change beside
the push, or a word naming a git config file such as `.git/config` or `~/.gitconfig`). Name the destination (`git push
origin HEAD:work/<topic>`) and make a config change in a command of its own. A push run in another checkout (`cd`,
`pushd`, `git -C`, `--git-dir`, `GIT_DIR`, `env -C`, `sudo -D`) must name a `src:dst` whose destination is not
protected: the guard does not read that checkout's branch or config. So must every push in a command that `cd`s into
another checkout anywhere (a function or a loop may push after it); `env -C <dir> <cmd>` and `sudo -D` move only the
command they run. The guard follows `cd -`, `pushd`/`popd`, `cd -P` and `git -C` through links, and `cd "$(git rev-parse
--show-toplevel)"` (with a folder after it too). A `CDPATH` set in the command, or in the environment the hook runs in,
makes `cd <name>` unknown; one set only in your shell profile is invisible to the guard, so with one there, write
`cd ./name`. The branch checked out is followed through the command the same way: `git checkout`/`git switch
<branch>` (not `checkout <tree> -- <paths>`; `-b`/`-c <new>` moves it to the new branch) and `git rebase <upstream>
<branch>` move it, so `git checkout main && git merge work/x && git push` is refused like a push from `main`. After
`checkout -`, `--detach`, `gh pr checkout` or a branch named only when it runs, the branch is not known, and a later push
of `HEAD`, `@` or no destination counts as one to a protected branch. A destination known only when it runs is refused
when the command sets the variable it uses to a protected branch (`B=main; git push origin HEAD:$B`), when it reads the
remote's default branch (`$(git symbolic-ref … origin/HEAD)`, `git remote show`), and for `xargs … git push` (its input
gives the destination) when that input's text names a protected branch, or from a protected branch.

**What runs a command.** The guard peels off what runs a command (`env`, `sudo`, `nice`, `time`, `nohup`, `timeout`,
`xargs`, `setsid`, `stdbuf`, `ionice`, `flock`, `taskset`, `chrt`, `exec`, `watch`, `busybox`, `find -exec`, `script -c`,
`sg`, `ssh host '<command line>'` — read as run on another host), reading their options as getopt does (a cluster like `env -iC <dir>` or `env -iS "<cmd>"`), and reads the commands
they run: a shell's `-c` string (`bash -c -- "…"`, `sh -o errexit -c "…"`), `env -S`, `flock -c`, and what git runs itself
(`git rebase -x`, `git bisect run`, `git submodule foreach`, `git filter-branch`'s filters). In any other command that is
not text (`echo`, `grep` …), every later word that is `git`, a shell or one of those wrappers is read as the command it
would start (`strace -o git git push …`, `/usr/bin/time sh -c "…"`, `systemd-run … sh -c "…"`), so a program the guard
does not know cannot hide a push behind its own options. Commands in `$( … )` and backticks are read wherever they are,
in `$(( … ))` and in an unquoted heredoc too; a heredoc or here-string is read as commands only when a shell reads its
script from it (`bash <<EOF`, `… | sh`). A git alias given in the command itself (`git -c alias.…`) is refused; `$'…'`
and `$"…"` are read as the shell reads them, and a destination known only when it runs is refused when its text names a
protected branch. Making a local branch a symbolic ref to a protected one is refused too. A command too large to read
within the guard's time is refused as such: split it.

**Review 5 (2026-12-13).** A destination holding a shell glob (`?`, `[`, `*`) or braces counts as protected: a real ref
name never holds one, and `HEAD:[m]ain` becomes `HEAD:main` when a file of that name is there. git's other
repository-location variables (`GIT_COMMON_DIR`, `GIT_OBJECT_DIRECTORY`, `GIT_ALTERNATE_OBJECT_DIRECTORIES`,
`GIT_NAMESPACE`, `GIT_CEILING_DIRECTORIES`, `GIT_DISCOVERY_ACROSS_FILESYSTEM`) make a push "elsewhere", as `GIT_DIR` does
(`GIT_INDEX_FILE` does not). A push with a receive-pack of its own (`--receive-pack`, `--exec`, or
`remote.<name>.receivepack` anywhere in the command) is refused whatever its destination. `git send-pack` and `git subtree
push` are judged as a push is: refused to a protected branch, with `--all`, `--mirror`, `--stdin` or no ref (matching),
or a destination known only when it runs. `gh` writes to a protected branch are refused: `gh api` with a write method
(`-X`, or fields given) naming one in its path (`git/refs/heads/main`, `branches/main/…`) or in a `base`, `branch`, `ref`
or `default_branch` field (or an `--input` file's; a pull request's `base` is not one), a GraphQL mutation that moves refs
(`updateRef`, `updateRefs`, `deleteRef`) or names a protected branch, and `gh repo sync` of one, or without `--branch`.
A git subcommand git has no command for is looked up as an alias (`git config --get alias.<name>`, in the project's
config and the user's) and what it stands for is checked as the command. A `cd` into a folder that is not there, when
nothing else in the command names it, fails and leaves the push where it was.

**Known limits.** Like the rest of the guard it stops careless sessions, not determined ones: a session runs as the same
user and could change the machine's git setup by routes the guard does not see. Among those it does not read: a script
file, `eval`, a variable holding a command; aliases and functions the shell has from elsewhere (`shopt -s
expand_aliases` with an `alias` defined earlier in the command, a profile); process substitution into a shell (`tee
>(sh)`); positional parameters in a `-c` string (`bash -c 'git push origin HEAD:$0' main`); a command printed and piped
to a shell; git run under another name (a copy or link not called `git`), or commands git runs through config
set in the user's or the system's files (`core.pager`, `sequence.editor`, a global `core.sshCommand` or
`credential.helper`, hooks) or `git difftool -x`/`mergetool`; commands git runs for a fetch or `ls-remote` (only a push
is checked for them); a `case` pattern's `)` inside `$( … )`; a git alias set only in another checkout's own config (one
in this project's or the user's is read); a `git-<name>` program on a `PATH` the command sets; `gh api` writes whose
branch is in a field other than those named above, or in a body read from standard input; a gh extension; GraphQL
mutations that write to a branch without naming it in their text or variables (an id looked up earlier); an
interpreter's inline code (`node -e`, `python -c`, `perl -e`) and `make -f /dev/stdin`; a checkout inside a function or
loop whose push the command runs earlier in its text. A push that has git run a command of its own is refused whatever
its destination: `git -c` (or `--config-env`, `GIT_CONFIG_KEY_n`, `GIT_CONFIG_PARAMETERS`, a `git config` write beside
it) of `core.sshCommand`, `core.gitProxy`, `core.hooksPath`, `core.askPass`, `core.fsmonitor`,
`remote.<name>.receivepack`/`uploadpack`/`vcs`, `protocol.*.allow` or `credential.*helper`; `GIT_SSH`,
`GIT_SSH_COMMAND`, `GIT_PROXY_COMMAND`, `GIT_EXEC_PATH`, `GIT_ALLOW_PROTOCOL`, `GIT_ASKPASS`, `SSH_ASKPASS`, or config
moved (`GIT_CONFIG_GLOBAL`, `GIT_CONFIG_SYSTEM`, `GIT_CONFIG`, `HOME`, `XDG_CONFIG_HOME`) set by the command; an `ext::`
address; and `core.sshCommand`, or the pushed-to remote's `receivepack` or `uploadpack`, in this repository's own config
(set by an earlier command). Under moved config a git or gh subcommand neither has a command for is refused, since it may be an
alias there; aliases set earlier (git's and gh's) are read as what they run, through xargs and wrappers too. The guard stopped by
SIGTERM, SIGINT or SIGHUP kills what it started and refuses. The empty-repository check runs `git ls-remote` in a process group the
hook kills when its time is up or it exits; if the hook is killed outright (by Claude Code's own timeout), only a GNU
`timeout(1)` on the machine still ends it.

## Trusting a status command

A status command runs the project's own code at every session start, so it runs only once a person has trusted it on
that machine. One trust covers the project and all its worktrees:

```sh
node <harness>/bin/trust.mjs <project folder>   # shows the command; type yes
```

The trust list and the pin list live in `~/.config/goblinworks/`. You can put them elsewhere with
`GOBLIN_HARNESS_TRUST_FILE` and `GOBLIN_HARNESS_PIN_FILE`.
Give them a folder of their own. The guard refuses a session's shell writes that name that folder or the lists, and
Claude's file tools on the lists themselves. It also refuses copying or unpacking into that folder or the folder
holding it.
In a shared folder (home, `/tmp`, the project) only the files themselves are guarded.
With the default folder, copying into `~/.config` itself is refused too, and so is any command other than a read
that names a list (a backup copy included): those are a person's to run. Unpacking an archive into home is allowed,
since what is inside it is not known.

A session cannot run the trust command, write either list, or copy or unpack a folder over theirs. It can still get
round this with code of its own, for example a script that fakes a terminal. The guard is a speed bump here too.

## The heavy turn

```sh
node <harness>/bin/heavy-turn.mjs [--turn <name>] [--wait 90m] [--first] [--what <label>] -- <command> [args…]
```

The command runs when no other job holds the turn:
- **Exit codes:** it exits with the command's own code. If the wait runs out, the command does not run and the exit
  code is 75, so a caller can try again later.
- **`--first`** goes ahead of others waiting, for example for a merge queue's check.
- **Turns:** a name other than the default "heavy" is a separate turn, such as "light" for checks that may run beside
  a heavy job.
- **Nested jobs:** a job inside the turn that asks for the same turn again passes through.
- **Background work:** without a terminal, the command runs in its own process group, and the turn is held until
  everything in that group has ended.

A turn is never taken from a job that is still running, however long it takes. It is taken over only from a job that
is gone, or from before the machine restarted. Turns live in `~/.local/state/goblinworks/turns/` (or
`GOBLIN_HEAVY_TURN_DIR`), and they are per user. You can also call the library from Node:
`takeTurn(what, options)` in `src/heavyTurn.mjs`.

## The docs kit

Documents a session can trust, and a check that keeps them honest. `node harness/bin/docs.mjs init <project>` writes a
starting set into `docs/` and never overwrites anything:

- `README.md`: the four rules. Every document says its **kind** (`**Kind:** decided`, `proposed`, `plan`, `register`
  and others), every claim says where it comes from, a rule nobody can check is a decision, and open questions are
  numbered and visible.
- `OPEN-QUESTIONS.md` and `CLOSED-QUESTIONS.md`: the register of open questions (Q1, Q2 …, each linked to the
  document that owns it) and the answered ones, with dates.
- `READY.md`: the jobs decided and ready to build (R1, R2 …; their states are ready, building, built and held).
- `DECISIONS.md`, `IDEAS.md`, `FRICTION-LOG.md`, `TEMPLATE-GOAL.md`, and a `CLAUDE.md` for the project's root.

`node harness/bin/docs.mjs check <project>` reports every broken rule, with its file and line, and exits 1. Examples: a
document with no kind, a decision with no date, a question with no owning document, a job whose goal is not a goal file.
The session summary prints the counts, so each new session knows what is open and what is ready, and that it must
never answer an open question itself.

Paths can be changed in `.goblinworks/docs.json`: `root`, `register`, `closed`, `ready`, `goals` (a glob) and `exclude`
(globs). The check reads the docs as GitHub shows them, so examples in code blocks and comments don't count. It skips
what `.gitignore` leaves out and stops at its deadline rather than holding up a session.

## Tests

```sh
node --test test/*.test.mjs
```
