# The docs — how this project keeps its decisions

**Kind:** view — the index, and the rules every document here keeps (made {{today}} by the Goblinworks docs kit).

## The four rules

1. **Every document says its kind** near the top: `**Kind:** descriptive` (what is — with an as-of date), `decided` (a
   ruling — who and when, with the date), `proposed` (never quoted as a reason), `plan` (goals and jobs), `register` (a
   list of questions), `view` (made from other documents), `generated` (written by a program), `template`.
   A proposal must never drift into being quoted as a decision because it sat here long enough.
2. **Every claim says where it comes from:** the owner's words with the date ≠ what the code does (a path) ≠ an inference.
3. **A rule nobody can check is a decision, not a rule.** Write it as a decision with its reason; make the rules that
   matter checks that fail.
4. **Open questions are numbered and visible** — in [OPEN-QUESTIONS](OPEN-QUESTIONS.md). A session never answers one: a job
   that needs an answer stops, puts the question there and says it is blocked.

Dates are absolute (2026-01-31, never "today"). Each subject has one home; nothing is said twice.

## When the owner decides something

In the same commit as the work it changes: the owner's words and the date go into the document that owns the subject (or
[DECISIONS](DECISIONS.md)), the question moves from [OPEN-QUESTIONS](OPEN-QUESTIONS.md) to
[CLOSED-QUESTIONS](CLOSED-QUESTIONS.md) with the answer and the date, and anything ready to build goes on [READY](READY.md).
A ruling that lives only in chat is lost.

## Where things are

| Need | Read |
|---|---|
| What is decided | [DECISIONS](DECISIONS.md) |
| What is undecided | [OPEN-QUESTIONS](OPEN-QUESTIONS.md) · closed: [CLOSED-QUESTIONS](CLOSED-QUESTIONS.md) |
| What to build next | [READY](READY.md) — decided jobs, in order |
| Bigger work | goal files, `GOAL-<NAME>.md` (from [TEMPLATE-GOAL](TEMPLATE-GOAL.md)): anything over a day needs one and the owner's yes |
| Ideas, annoyances | [IDEAS](IDEAS.md) · [FRICTION-LOG](FRICTION-LOG.md) |
