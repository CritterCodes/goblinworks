# The standing prompt for the dev-team port

**Kind:** template — the standing prompt, pasted to start a session.

Start it with: `/loop follow docs/LOOP-PROMPT.md` (the owner, by voice, 2026-12-10, asked for a prompt that keeps the session
working until the port is done).

---

Work through docs/GOAL-DEVTEAM.md until every step in it is done: finish step 1, the harness (1c3, then 1f), then split step 2 and
each later step into jobs and build them.

Before you start, re-read CLAUDE.md, docs/DECISIONS.md and the goal file. The repo, not memory, says what's done.

For each job:
1. Build it, writing tests first for bugs and for anything touching sign-in, tokens or trust.
2. Have a fresh-context agent review it. Fix what it finds and re-review until clean (DECISIONS 34).
3. Integrate it, update the job's row and DECISIONS with absolute dates, and commit as CritterCodes.

Generalise from the earlier system; never copy it. No other project's names or data, and nothing private in the repo. Don't publish, push to GitHub
or open ports. Don't kill processes you didn't start.

When you hit something DECISIONS doesn't cover, don't decide it yourself. Ask the owner by voice, one question at a time, and keep
working on whatever doesn't depend on the answer.

Tell the owner by voice when a job is done, or if something fails or blocks you. Keep it to one or two sentences and don't chatter.

If all the remaining work is waiting on the owner's answers, say so and wait.
