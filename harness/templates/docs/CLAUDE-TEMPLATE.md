# <Project> — CLAUDE.md

**This file is a router**: it points at the documents that hold the
decisions and restates none of them. If it disagrees with a document, the document is right and this file is stale.

## What this is

One paragraph, and who the owner is.

## Read in this order

| Need | Read |
|---|---|
| The rules of the docs | [docs/README.md](docs/README.md) |
| What is decided | [docs/DECISIONS.md](docs/DECISIONS.md) |
| What is undecided — never answer these yourself | [docs/OPEN-QUESTIONS.md](docs/OPEN-QUESTIONS.md) |
| What to build next | [docs/READY.md](docs/READY.md) |

## How sessions behave

1. **Provenance on every claim:** the owner's words with the date ≠ what the code does (path) ≠ your inference. Never call a
   proposal decided.
2. **Dates are absolute.**
3. **When the owner decides something,** record it in the owning document with their words and the date, in the same commit
   as the change.
4. **A failing test first** for a bug (reproduce it) and for anything touching money, stored data or sign-in.
5. **Anything over a day, or a new area,** needs a goal file and the owner's yes before it is built.
6. **A question only the owner can answer** goes on the register; the job stops and says it is blocked.
