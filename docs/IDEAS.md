# The other pieces, and later (not v1)

**Kind:** proposed — ideas, not decisions; one becomes work through a goal file and the owner's yes.

The owner, 2026-12-09, in a Claude Code session: *"I kind of see it all as one ecosystem and then later having plugging."*

1. **The build team as its own project.** *"I really like our dev team … Right now we're using pretty much all of our usage and all of
   our memory on all of our devices towards [another project]. It would be nice to start ripping this code out of [another project] so
   that I can apply everything that we've done to new projects, so we always have a constant build team."* The earlier system's
   runner, merge queue, night shift, critics and request board made into a reusable orchestrator any project plugs into, with a share
   of machines and usage per project. A large change to the earlier system's own engine: a goal file and his yes first.
2. **(The owner's other project, not this repo)** How that project may use the voice piece through its own MCP. Kept so the
   numbering holds; it lives there, not here.
3. **Hardware to sell.** *"I want to get the white-labeled speakers so that we can sell hardware. Find some white-label glasses …
   We'll have the Meta glasses support but also if we can find cheap white-label smart glasses that could run our [another
   project]."* — research white-label speakers and smart glasses (an open platform, a microphone, speakers, a touch or button,
   ideally a camera; price; SDK; who makes them). Not started.
4. **(The owner's other project, not this repo)** An assistant of that project on glasses and speakers. Kept so the numbering holds.
5. **A hub-side idempotency key on `POST …/answers`.** Later; not decided. Source: the round-5 review of job R4 (S1d, the app's
   Questions page), 2026-12-10, not the owner. Like `x-report-id` for reports: the app sends a key with each answer, so a save whose
   reply was lost can be sent again safely. It would replace most of the app's board-lookup checking (`core/SaveGuard.kt`) and help
   the MCP too.
6. **An answer tied to the wording it answered.** Later; not decided. Source: the final check of job R4 (S1d), 2026-12-10, not
   the owner. The hub keeps an answer by question id only, so a question edited on main while he writes is answered in its
   new wording without his seeing it at Save. Either record the board's commit with each answer, or show the question's
   body in the read-back. Whether the gap is acceptable at all is the owner's call.
7. **Flag pull requests that change what sessions do.** Claude's proposal (2026-12-10, from review 2 of S1e): a pull
   request that touches a project's ready list or `.goblinworks/runner.json` changes what future build sessions are
   told and how freely they run (main is the trust boundary: devteam/README.md). The review screen could mark such pull
   requests so the owner reads those lines before he ships. Later; not a decided job.
