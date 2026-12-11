# The dev team's backbone: how the system Goblinworks generalises was actually built

**Kind:** descriptive (research), as of 2026-12-10. **By:** Claude, from five read-only reads of the owner's earlier project
(its docs, its questions board, its goals and night shift, its testing, and its full git history from the first commit). No
names, data or business rules from that project are carried here; the detailed private notes stay outside this repo.

**Why this exists.** The step-2 plan in [GOAL-DEVTEAM](../GOAL-DEVTEAM.md) was drawn from the earlier project's *runner code*
and put documentation, testing and the questions board late or nowhere. The owner, 2026-12-10, by voice: *"The documentation,
the testing, the questions board: all of these things are a crucial backbone to how that development team rides on all of that
stuff. If you missed that you need to go back and do more deep research and leave no stone unturned"*, and: *"you clearly didn't
look at the Git history, which will clearly show you that all started first."* He was right. This report records what the
history shows, so the plan can be rebuilt in the order the system actually grew.

**What went wrong in the earlier read** (Claude's): the local working copy of that project was a *shallow* clone whose history
began on 2026-11-20 with one commit adding every file at once — so everything older looked as if it had always been there, and
the newest, biggest code (the runner) looked like the centre. The full history tells a different story.

---

## 1. The order it was built in

| Date | What arrived | Why (the failure or the owner's words behind it) |
|---|---|---|
| 2026-09-22 | **The first commit: the documentation rules.** A docs index with four rules; a plain-language view of the open questions for people who don't read code | An earlier prototype had five overlapping rulebooks that contradicted each other: *"descriptive docs stay true, prescriptive docs rot."* |
| 2026-09-23 | **The open-questions register** | A consistency audit found the same question numbered four different ways in four places |
| 2026-09-23 | **Provenance as rule one** | An audit found a "decision" in the architecture doc the owner never made — quoted back to him as his; *"it cost a day"* |
| 2026-09-23 → 27 | **Decision records (ADRs), each ratified by the owner**, including *every new test suite fails first* | Nothing counts as decided until he rules |
| 2026-09-27 | **CLAUDE.md, written last, as a router** | It points at the documents and restates nothing: *"a router, never a fifth opinion"* |
| 2026-09-27 → 30 | The first checks, the friction log, the walk of every page on phone and desktop, the ideas list | Ideas and annoyances were being lost in chat |
| 2026-10-01 | **One home per function**, the guardrails table and its tests, the code map, a drift audit | Duplicated helpers and duplicated logic in the prototype |
| 2026-10-02 | **Goals in the docs.** The owner: *"Any time that we make decisions, the docs must be updated."* | A goal that lived only in chat |
| 2026-10-07 | Checks moved from GitHub Actions to the owner's own machine | — leads, later, to the runner |
| 2026-10-12 | **The questions board** — the register shown in the admin app, taking answers — and **the first hooks** (session start; a commit blocked while an answer is unrecorded) | The owner: *"It needs to be a required task for you to make sure that those questions are staying up to date … That all needs to be enforced."* |
| 2026-10-15 | The blocking hook found never to have fired; fixed | A hook that crashes must block, not allow; seven answers had gone unrecorded |
| 2026-11-20 → 23 | **The MCP** (the board by voice), **the runner**, branches and **the merge queue**, Focus, the milestone gate, staging and the owner's Release | Two sessions collided on main (2026-11-22) |
| 2026-11-24 | **Two modes** — everyday and long-run | The owner: *"Am I overengineering?"* — strictness moved to the Release for watched work |
| 2026-11-28 → 12-07 | **The night shift**: a ready list of decided work, routines, critics, proposals, independent scores, routines as skills | *"Why are the docs going stale?"* (11-28); critics' work must be approved (12-02) |

**How docs-led it was.** The first five days were 95 % documentation commits and no code. After that, almost every code commit
also changed docs (code-only commits stayed at 2 % or less until the runner), because rulings go into the docs in the same unit
of work. Code-only commits reach 19 % only in the night-shift phase, when machines write generated files.

**The order to replicate**, each piece reading or enforcing the ones before it:

1. the documentation rules and provenance;
2. the open-questions register, and its plain-language view;
3. decision records ruled only by the owner;
4. CLAUDE.md as a router;
5. fail-first tests and the gate;
6. guardrails that make written rules mechanical;
7. hooks that close the loops;
8. goals, milestone gates and Focus;
9. the runner, the merge queue, staging and Release;
10. the night shift.

The runner and the night shift come last *because they only automate loops that already existed*. In the earlier project the
decision layer (goals, focus, ready list, proposals) is the largest module family, and the runner asks it for work every minute.

---

## 2. Documentation: the first layer

- **CLAUDE.md is a router.** A "read in this order" table pointing at the documents that hold decisions; a short list of
  session-behaviour rules that belong to no document; if it disagrees with a document, the document wins.
- **Four rules** (from the first commit): every document declares its **kind** — *descriptive* (what is, with an as-of date),
  *decided* (a ruling: who and when), *proposed* (never cited as a reason); every claim carries **provenance** — the owner's
  words and date ≠ what the code does (a path) ≠ an inference; a prescriptive rule that **cannot be checked mechanically** is
  written as a decision with its reason, not as a rule (*"as prose in a constitution, it is a wish"*); **open questions are
  numbered and visible**, never quietly answered.
- **Owning documents and precedence.** Each subject has one home; precedence is split by subject; superseding is explicit;
  decision records are never edited, only superseded (with an append-only errata section).
- **A ruling becomes a doc in the same unit of work**: written into the owning document with his words and the date, closed on
  the register, committed together. A ruling that lives only in chat is lost.
- **Goal files** for anything over a day or a new area, with a status line from a fixed vocabulary (proposed → approved →
  built, or deferred), *Moves:* (which milestone), his words, what exists today, what is decided, what is still to decide, the
  developer's own calls, and *the build in order* — one session per step. Approved steps become rows on a **ready list** of
  decided work, each quoting the decision; the merge queue strikes a row when a pull request names it in *Closes:*.
- **Generated views have one writer.** Open work, the code map, the register's data, the plan's data are regenerated by the merge
  queue after a merge; builders never commit them (the guard takes them out). Shared tables that many builders append to go
  through an inbox of small files the queue folds in, so parallel builders don't conflict.
- **Doc upkeep is a routine**: a nightly docs writer working from merged changes; a weekly sweep that strikes built rows only with
  proof; a weekly *fresh-reader walk* — an agent with no memory must find three real tasks from the docs alone, and every place it
  gets lost is filed.
- **Not worth copying as it was:** the kind header was never made mechanical (many documents lack it); the goal-file parser
  knew only three of its five statuses. A general version checks both from the start.

## 3. The questions board

- **The truth is markdown in the repo**: an open-questions register (id, kind, state, who answers, owning doc), a closed record
  with the quote and the date, and a plain-language page for non-developers tagged by question id, each with a *why this needs you* line.
- **Kinds**: a question for the project's business people, the owner's own, a developer call (Claude decides and
  reports), a to-do. Sessions never answer a question; a job that needs one stops, puts it on the register and reports blocked.
  Parked questions stay parked until the owner reopens them.
- **The database mirrors the docs and collects answers.** An answer is an *input*: a stance (agree, disagree, talk, note), the
  person's own words, the app it came through. It counts as **recorded only when its marker is written into the owning document**;
  until then it can be taken back. A daily records session writes inputs into the docs; **Release is refused while any is
  unrecorded**.
- **One MCP** (later several dozen tools): list and read questions, record and take back an answer, notes between people, what's new, the
  plan, focus, why we decided (answered from the docs, never memory), is it live, a to-do list, proposals waiting and deciding
  them, ticking a milestone's human step, filing a build, build status, approving a change, ship it. OAuth sign-in; membership
  re-checked at every call.
- **The spoken contract**, in the server's own instructions: one question at a time; say it plainly first; never suggest what
  they "probably" think; read the answer back and hear a yes before saving; save their own words, not a summary.
- **Enforcement**: guardrail tests (every plain-language section tagged, no id twice, the *why* line present, the generated list current);
  hooks that count unrecorded input at session start and block commits in long runs; a weekly audit that *proposes* closes, moves
  and rewordings and changes nothing.
- **Lessons for a general version**: a blocking hook that errors must block; the records-before-Release step needed about eight
  fixes in ten days — design it explicitly; state roles per project instead of inferring them; give people unique handles (two
  people with the same first name had answers saved under the wrong one). **One MCP serving many projects' boards is new**: the
  earlier project had one board.

## 4. Testing and checks

- **A check that cannot fail is not a check.** Every guardrail ships with a planted violation that proves it fires.
- **A failing test first** for bugs (reproduce first) and for rules, money, stored data and sign-in; a new suite's first run is
  deliberately red and recorded on its pull request. This one is prompted and reviewed, not mechanical.
- **The gate, three speeds**: a builder checks only what its branch changed; the merge queue's quick check decides the merge; the
  full walk of every page runs on staging afterwards and before each Release. **One heavy job per machine** (out-of-memory kills
  had taken the owner's phone sessions down).
- **Honest re-runs**: re-run only when the machine failed, not a test; a test that fails then passes alone is recorded as flaky and
  gets a fix request when it flakes twice; nothing is skipped or quarantined quietly.
- **Guardrails**: "one home per function" rules, and *ratchets* — lists that may only shrink (copy-pasted code, raw database calls,
  pages without a check, page weight); a code map and a "searched, no duplicate" line in commits; a **leak scanner** over every
  tracked file (essential for an open-source project); layering rules.
- **Pages**: every page opened signed in on phone and desktop with detectors for layout faults; a Test Plan of human-readable
  checks tied to pages, re-read at Release when their pages changed.
- **Feedback comes back as work**: a tester's Fail becomes a build request that starts with a reproducing test, and the tester is
  told when the fix is live; live errors are listed until recorded as fixed or harmless; a ledger of red walks measures false
  reds (a share of them had no real bug).

## 5. Deciding what gets built

- **Nothing is decided without the owner's words and date.** An ordered goals page; milestone gates, each with machine jobs and
  **human steps** he ticks by phone or voice; the ready list; a generated *open work* view.
- **Focus**, generated from those docs, shown at every session start, in the app and by voice: what is being built and the gate it
  moves, what is next, what stalled, what needs him. A request that moves no gate is parked as an idea unless he says *build it
  anyway* (a *drift guard*).
- **The pull request template is read by machines**: *Moves* a gate (or *Off the gate*), *Release note*, *Closes* (rows struck at
  merge), *For your OK* when it touches stored data, money or sign-in.
- **The night shift**: routines are skills filed as requests, run while builds pause, one heavy job per machine; critics walk the
  product as personas; **critics cannot add work** — each finding is agreed with an expert, then scored by a separate agent
  (before the milestone, after it, or not at all) against a visible budget; he decides by phone or voice; a lessons file stops
  declined ideas coming back.
- **Two modes**: unattended runs keep every strict rule; watched work and builders move the strictness to the Release.
- The principle behind all of it: *the owner's attention is the scarcest resource — spend it only on decisions and Release.*

---

## 6. What this means for Goblinworks

Goblinworks already has some of the first layer, by habit rather than as a kit: a [DECISIONS](../DECISIONS.md) file with the
owner's words and dates, goal files, an ideas list, absolute dates, provenance in CLAUDE.md, and step 1's harness (the guard, the
session-start summary, the heavy turn). What it lacks is everything that turns those habits into a **system a project adopts**:
document kinds and their check, a register of open questions separate from decisions, ADR-style records, the router template,
goal-file statuses a machine reads, the ready list, Focus, the board and its MCP, the records step, the gate, the guardrail engine,
ratchets and the leak scanner.

The revised plan built on this report is in [GOAL-DEVTEAM](../GOAL-DEVTEAM.md), *Revised order (proposed 2026-12-10)*. It is a
proposal until the owner says yes.
