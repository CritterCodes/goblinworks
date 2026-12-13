# The docs — how this project keeps its decisions

**Kind:** view — the index, and the rules every document here keeps (made 2026-12-10 by the Goblinworks docs kit).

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

In the same commit as the work it changes: his words and the date go into the document that owns the subject (or
[DECISIONS](DECISIONS.md)), the question moves from [OPEN-QUESTIONS](OPEN-QUESTIONS.md) to
[CLOSED-QUESTIONS](CLOSED-QUESTIONS.md) with the answer and the date, and anything ready to build goes on [READY](READY.md).
A ruling that lives only in chat is lost.

## Where things are

| Need | Read |
|---|---|
| What is decided | [DECISIONS](DECISIONS.md) — numbered, the owner's words and dates |
| What is undecided — never answer these yourself | [OPEN-QUESTIONS](OPEN-QUESTIONS.md) · closed: [CLOSED-QUESTIONS](CLOSED-QUESTIONS.md) |
| What to build next | [READY](READY.md) — decided jobs, in order |
| Goals | [GOAL-V1](GOAL-V1.md) (voice) · [GOAL-DEVTEAM](GOAL-DEVTEAM.md) (the dev team, in four sections) · [GOAL-CHIEF-OF-STAFF](GOAL-CHIEF-OF-STAFF.md) (Bolin, the always-on chief) · new ones from [TEMPLATE-GOAL](TEMPLATE-GOAL.md) |
| Research | [research/](research/) — the glasses, the camera, and [how the dev team's backbone was built](research/DEVTEAM-BACKBONE-2026-12-10.md); app ideas and assistants: [APP-IDEAS-AND-ASSISTANTS](research/APP-IDEAS-AND-ASSISTANTS-2026-12-11.md) |
| What happened | [RUN-2026-12-09](RUN-2026-12-09.md) · [INCIDENT-2026-12-10](INCIDENT-2026-12-10-REMOTE-CONTROL.md) |
| Ideas, annoyances | [IDEAS](IDEAS.md) · [FRICTION-LOG](FRICTION-LOG.md) |
| Bolin, the mascot | [BOLIN](BOLIN.md) · the app against BARF: [parity/](parity/BARF-PARITY.md) |
| The standing prompt | [LOOP-PROMPT](LOOP-PROMPT.md) |

Check the docs keep these rules: `node harness/bin/docs.mjs check .` (a new session is told the open questions and ready jobs).
