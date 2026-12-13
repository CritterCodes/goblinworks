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

## Voice: next ideas from the round-2 critic (2026-12-11; Claude's proposals, not decided)

5. **Glasses state from Meta's glasses SDK** (Device Access Toolkit 1.0.0: battery, worn/folded, link) — a battery and
   "on your face" indicator, pause when he takes them off. Meta's terms, a new dependency. Size M.
6. **"Look at this"**: a glasses photo sent with his words (`capturePhoto()`, experimental). Known trap: the camera drops
   when the call mic opens — drop the mic, take the photo, restore (rayban-meta-god-mode does this, MIT). Keep only the
   last two images per chat (visionclaude, MIT). Size L.
7. **Start a call from a glasses hold** without a tap: tupo_vision's trick (hold → Music in Meta AI, caught through
   `MediaSessionManager`; MIT; README only, needs notification access). Size M.
8. **Answer notifications as `MessagingStyle` with inline reply**, so Android Auto and a watch read answers and take a
   spoken reply. Size M. *Built 2026-12-11: app 0.20.0, branch `work/2026-12-11-notify` (see `voice/android/README.md`).*
9. **An offline wake word** (Vosk, as rayban-meta-god-mode does, MIT) — only in a call or as an option, for the battery.
   Size M.
10. **Reconnect polish**: stop retrying after the hub refuses the token; say each glasses problem as its own plain state
    (VisionClaw's pattern). Size S. *Built 2026-12-11: app 0.20.0, branch `work/2026-12-11-notify`.*

## Usage shares per project (the owner's idea, 2026-12-11; not decided)

11. **Give each project's runners a share of the usage.** The owner (by voice, 2026-12-11): *"Let's say we had 3 projects
    running and we wanted to allocate usage: 70% to one, 20% to another, and 10% to the last one. We could make the runners
    all build off of their queues with an allotted amount of allowance. Is that correct?"* Builds on the usage card
    (DECISIONS 59) and on idea 1's "share of machines and usage per project". Claude's notes, not decided:
    - The limits are per account; Claude Swap reports one 5-hour and one weekly percentage each, as whole numbers.
      Nothing reports usage per project.
    - Per-project usage can be measured: Claude Code's transcripts record each message's tokens, so each runner's
      sessions can be summed and turned into a share of what the accounts' percentages rose by in the same time.
    - A scheduler then gates the runners: one over its share waits, or gets only what the others leave unused (shares
      as floors, not caps, so nothing sits idle), and the weekly pace sets how fast all of them may go.
    - Open: shares of the 5-hour window, the week or both; per account or pooled across accounts; what a runner does
      at its limit (pause, cheaper model, finish the current job first).

## Bolin as second in command (the owner's vision, 2026-12-11; not decided, building paused — DECISIONS 61)

12. **Bolin keeps every project healthy.** After the research in
    [`research/APP-IDEAS-AND-ASSISTANTS-2026-12-11.md`](research/APP-IDEAS-AND-ASSISTANTS-2026-12-11.md), the owner, by
    voice: *"Honestly I don't care about phone calls. That's the last thing I'm worried about. I want him to be my second
    in command, be my development partner, and be completely centered around just keeping things healthy … monitoring
    the releases, letting me know, sending me notifications … maybe even telling conversations, chats, and subagents and
    everybody that they're making sure they're doing things right. Essentially we've been having a lot of problems with
    the dev team at [another project]: blocks, errors, and things that are keeping the release from happening … being
    able to send you messages, being able to send them messages, and just kind of keep an eye on everything on a
    day-to-day basis … monitoring all the projects and keeping things well greased. Not me coming back to not having
    problems but having solutions built and things, with problems being caught as soon as they're happening instead of
    hours of shit going by before I notice and now we've lost a whole day of development."*
    Claude's reading, not decided: phone calls dropped. The job is a watcher of every project's runner, queue, builds,
    releases and sessions that catches a block or error within minutes, tells him, messages the sessions involved
    (through the hub, as he does), and starts a fix within limits he sets — so he comes back to solutions, not problems.
    First steps in the research doc's phased path (event feed and rule alerts, then a brief), aimed at the release path.

## The dev team: later (2026-12-10; not decided)

Numbered 5–7 on main until the voice branch was merged in (2026-12-12), whose 5–12 came first.

13. **A hub-side idempotency key on `POST …/answers`.** Later; not decided. Source: the round-5 review of job R4 (S1d, the app's
   Questions page), 2026-12-10, not the owner. Like `x-report-id` for reports: the app sends a key with each answer, so a save whose
   reply was lost can be sent again safely. It would replace most of the app's board-lookup checking (`core/SaveGuard.kt`) and help
   the MCP too.
14. **An answer tied to the wording it answered.** Later; not decided. Source: the final check of job R4 (S1d), 2026-12-10, not
   the owner. The hub keeps an answer by question id only, so a question edited on main while he writes is answered in its
   new wording without his seeing it at Save. Either record the board's commit with each answer, or show the question's
   body in the read-back. Whether the gap is acceptable at all is the owner's call.
15. **Flag pull requests that change what sessions do.** Claude's proposal (2026-12-10, from review 2 of S1e): a pull
   request that touches a project's ready list or `.goblinworks/runner.json` changes what future build sessions are
   told and how freely they run (main is the trust boundary: devteam/README.md). The review screen could mark such pull
   requests so the owner reads those lines before he ships. Later; not a decided job.
