# Goblinworks — CLAUDE.md

A CritterCodes open-source project. The name, the owner 2026-12-09: *"I like Goblin Works. Let's do that."* (after BenchGoblin, the
machine the team runs on). Pieces: **goblinworks-voice** (glasses), **goblinworks-harness**, **goblinworks-crew** (the dev team) — names
proposed by Claude, not yet decided.

**What this is (the owner, Jacob Engel, 2026-12-09):** *"This new thing that we're building right now is for all my development
outside, [another project] included, but this is not a [another project] project … something that we can release open source on GitHub for other people to use:
from the glasses to the dev team workers, all of that, like our whole development system … all of it optional. If somebody wants to
just use the glasses part for sessions, that's fine. If they want to adopt the harness, the orchestrator, and the whole dev team … they
could use that too … This would be like a Critter Codes project, so yeah, open source."*

So: a development system in **optional, separate pieces**, each usable alone:
1. **Voice** — tap your glasses, talk to a live Claude Code session, hear it answer (first: Ray-Ban Meta on Android). **v1 starts here.**
2. **The harness** — the rules, hooks, docs layout and checks a session works under.
3. **The orchestrator / dev team** — requests in, builders on several machines, a merge queue, a night shift of critics and checks,
   proposals for the owner — a system the owner built for another project over 2026-09 to 2026-12, taken out and made general.

**It is general.** No other project's names, data, URLs or business rules in this repository: the owner's own projects are users of
it, like anyone else's.

## Read first

0. [`docs/README.md`](docs/README.md) — the rules every document keeps (its kind, provenance), and where things are. Open
   questions are in [`docs/OPEN-QUESTIONS.md`](docs/OPEN-QUESTIONS.md) — never answer one yourself; decided jobs, in order, in
   [`docs/READY.md`](docs/READY.md).
1. [`docs/DECISIONS.md`](docs/DECISIONS.md) (60 on) and [`docs/DECISIONS-0-59.md`](docs/DECISIONS-0-59.md) — the owner's decisions, his words and dates. Never decide what is not there; ask, one
   question at a time.
2. [`docs/GOAL-V1.md`](docs/GOAL-V1.md) — the voice piece, v1.
3. [`docs/research/GLASSES-REVIEW-2026-12-09.md`](docs/research/GLASSES-REVIEW-2026-12-09.md) — the earlier attempts and why the
   glasses' battery drained.
4. [`docs/IDEAS.md`](docs/IDEAS.md) — the harness and orchestrator pieces, and what is later.

## Rules

- **Open source from day one:** nothing private in the repo — no tokens, hostnames, IPs, emails, customer data or other projects' data. Settings and
  secrets come from a git-ignored `.env`; examples in `.env.example`. Licence: MIT (DECISIONS 51).
- **Provenance:** the owner's ruling (quote + date) ≠ what code does (path) ≠ your inference. Never call a proposal decided.
- **Absolute dates.** **Decisions go into the docs in the same unit of work.** **A failing test first** for bugs and for anything
  touching sign-in or tokens.
- **Secrets:** never in chat or a shell's `source`; load them in code. The old Glasses Claude token (in CritterCodes/barf-voice and its
  app) is burned — make a new one.
- **Commits:** CritterCodes with GitHub's no-reply address (DECISIONS 53), short, ending with the session's `Co-Authored-By:` line.
- **The owner reviews by using it,** one question at a time.

## Where things are in this repo

- `voice/server` — the channel server (Node) and the live-session launcher; `voice/android` — the app (Kotlin); its world,
  the goblin village page, in `voice/android/app/src/main/assets/village` (Node tests: `voice/android/village-test`). How they were
  built and tested: `docs/RUN-2026-12-09.md`. Build tools live in `~/.local/goblinworks` on BenchGoblin (no sudo).

Machine-specific notes (where earlier code lives, the owner's devices) go in a git-ignored `CLAUDE.local.md` at the repo root,
which Claude Code loads beside this file.
