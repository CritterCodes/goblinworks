# Decisions — the owner's words, with dates

**Kind:** decided — the owner's rulings, his words and dates, from 2026-12-09. The rules every document here keeps: [README](README.md).

All from a Claude Code session in the owner's other project, 2026-12-09, unless marked.
**Entries 0–59 are in [DECISIONS-0-59](DECISIONS-0-59.md)** (moved 2026-12-13 for size; numbers unchanged). This file holds 60 onwards.


60. **Bolin hidden for now; the chat's top made small** (2026-12-11). Bolin had been a still picture since that day's
    chat crash loop (his crash guard keeps 3D off after any crash during his start). Asked whether to bring the
    animation back, the owner, by voice: *"Just hide him for now and we'll come back to him later. That'll give me more
    screen space to read replies anyways. He basically takes up like 25% of the phone. I was always expecting it to be
    the same size he is today, but like a round thing at the top of the screen, not like this huge rectangle that takes
    up 25% of the top of the screen."* Earlier the same day: *"The loop was bad … glitchy … poorly looped … we didn't do a
    very good job with animating him."* So (app 0.22.7): no Bolin and no "Bolin" name tag at the top of the chat; the
    session's name is the title, in a pill under the buttons; the top is 104 dp instead of 246. His code and model stay
    for later. **When he comes back** (not decided): small and round at the top, about the size of today's picture, with
    better animations (DECISIONS 29–32 hold until then).
61. **Building paused until next week; one cheap ideas run** (2026-12-11). Asked how fast to spend usage (the account in
    use near its weekly limit), the owner, by voice: *"Now we're just going to pause for next week but I wouldn't mind
    you doing another run for ideas and stuff to make the app better. Some cheap stuff that would make the app more
    useful, surrounding my development: not the glasses but the general app uses, the chat, and the dashboard … the chat
    might have some quality-of-life stuff that'll make it better on the day-to-day basis."* And: *"I'm also curious to
    know more about how Muse, Dot, Duet, and Grok bots all work and if we could ever build our own that works on our
    Claude subscription, something that was a little bit more autonomous … If Bolin was a true assistant … always doing
    something, making calls, and running the Goblin Works … managing usage … what actually goes into having something
    like that."* So: no builders until next week (crash fixes excepted, Claude's reading); one research run writes
    ideas (chat, dashboard, app) and a study of companion assistants to `docs/research/`, proposals only.
62. **Start Bolin simple: a rule-only watcher** (2026-12-11). After a read-only look at a day lost on his other project
    (releases waiting hours on a check that restarted, a looping job, a fix stuck unnoticed for hours), the owner, by
    voice: *"so should we send this to [another project] and start simple with bolin?"* Claude sent the findings to that project's
    session and starts IDEAS 12's first step despite the pause (DECISIONS 61), as the owner asked: a watcher in the hub
    with no model, rules over local files and commands, alerts to his phone (voice and notification) when a rule fires,
    each alert once until it clears. Rules for a project live in a git-ignored local config, never in the repo. Claude's
    design, not decided beyond "start simple". Built 2026-12-11 (what the code does: `voice/server/src/watch.mjs`, its
    README section "Watching a project"): five check kinds, a reminder after 2 h while firing, "resolved" shown not
    spoken, `GET /watch`; the app's Dashboard is left alone for now.
63. **Bolin gets his own machine** (2026-12-11, by voice, in order). A spare single-board computer, run headless:
    *"alright, I have this pi in my hand … we will get Colin [Bolin] set up"*; *"we will never have it plugged into a
    screen so we need to get into it by ssh immediately"*. On it, in the owner's words: a heartbeat that tells him when the
    main machine or the voice hub is down (*"sure, not very exciting but if its actually useful or a backbone"*); then
    *"1 then 2"*: (1) the rule-only watcher of DECISIONS 62 moved onto Bolin, (2) Claude Code on Bolin so he can look into
    what fires; *"then get him in all my machines .ssh config including termux on my phone"*; Claude accounts: *"both"*
    (his two, rotated with claude-swap). Claude's design, not the owner's: alerts go through ntfy (free, open source, no
    account), which works when the main machine is down; Bolin reads the main machine only through a read-only SSH window
    (a forced command that tails the runner's logs and runs two health checks, nothing else); Claude runs under its own
    user, not root. All of it lives on the machines for now, not in the repo (machine notes: `CLAUDE.local.md`).
64. **Bolin is the owner's Chief of Staff, always on, with his own place in the app** (2026-12-11, by voice). After his
    first look got the *what* right and the *why* wrong (builders were off on purpose, for engine work), the owner:
    *"no I want to make him always on"*; to Claude's reading (a live Claude session on Bolin around the clock that keeps
    context, is talked to in the app, gets alerts first and decides what reaches the owner, and hears from sessions so he
    knows the why): *"yeah pretty much!"*. Title: Claude proposed Chief of Staff over CTO (a CTO owns technical
    direction; this role keeps the operation healthy); the owner: *"yes chief of staff"*. Place in the app: *"I dont want
    him in a session in the sidebar, i want him to have a place in the bottom nav. let's also redesign the bottom nav"*,
    with a picture for the look (a floating bar, a raised goblin in the middle; *"tools was just filler … I was just
    trying to give reference to what I want th[e] bottom nav to look like"*). To Claude's proposal (Chat · Dashboard ·
    [Bolin] · Waiting · Projects, Projects being every project and its sessions with what each is doing now):
    *"do it"*. The plan: `docs/GOAL-CHIEF-OF-STAFF.md`.
65. **Bolin may ask sessions questions, nothing more** (2026-12-11, by voice). The owner: *"why cant bolin talk to
    them"*; Claude offered A (ask only), B (ask and nudge: small safe requests) or C (direct sessions like the owner),
    recommending A; the owner: *"a i need him to get caught up on [another project]"*. So Bolin gets a way to ask a session a question
    (sessions answer him and change nothing because of it), and read access to that project's docs, recent commits and
    open pull requests through his read-only window. B and C stay open (GOAL-CHIEF-OF-STAFF "To decide").
66. **All four Bolin upgrades, plus the owner's explicit OK on a plan** (2026-12-12, by voice). Asked for the next
    upgrade, Claude listed: 1 voice to Bolin (from the glasses, his answers spoken), 2 Bolin sees what every session is
    doing, 3 a morning and evening brief, 4 small safe requests to sessions (option B of 65), recommending 1. The owner:
    *"I want all of it. plus a path for me to give him explicit permission on a plan, hes making me copy and paste right
    now"* (Bolin had asked him to paste an approved plan into a session himself). So: all four, and a way for Bolin to put
    a message for a session in front of the owner, which reaches that session as the owner's own word only when he taps
    Approve. B's limits (what counts as small and safe) are Claude's proposal, to be changed by use (as 56).
67. **Bolin's workshop, read access to the owner's code, his own files, earning his keep** (2026-12-12). Bolin's
    proposal, approved by the owner with one tap (the first use of 66's Approve): *"1. A workshop of its own. Bolin may
    build its own projects on its own Orange Pi (8 GB), for fun and creativity, when there's spare Claude usage. They
    don't have to be jewelry or [another project]; it picks what it finds interesting. It shows me what it builds about
    twice a week. It must never touch BenchGoblin beyond today's read-only window, and ops always come first. 2. Read
    access to my code. … a fine-grained token with Contents read-only and an expiry, set up on Bolin's machine, never
    pasted in chat. It reads and clones only, never pushes. 3. Its own files. soul.md and a workshop folder now live in
    ~/office. Make sure Bolin reads soul.md on start along with notes.md … 4. Earning its keep. If Bolin earns $40 in
    honest ways, I'll buy it its own Claude subscription; more means API credits, a lot means new hardware. Any money
    runs through my accounts."* So Bolin's rules now allow the workshop and his requests (65–66), his session may run
    commands on his own machine (no ssh, sudo or push), and the owner sets the token himself with a script that reads
    it without showing it.
68. **Bolin gets the owner's Codex subscription for his own projects** (2026-12-12, by voice). The owner: *"im giving
    the codex sub to bolin for his personal projects"*. So the Codex CLI is installed on Bolin's machine, signed in by
    the owner himself (device sign-in, never through chat), for Bolin's workshop (67); Bolin's Claude usage stays for
    ops first.
69. **Goblinworks owns the runner and builders; [another project] becomes its first user** (2026-12-12, by voice).
    The owner: *"im starting to feel confusion with [another project] being in control of the runner and builders
    instead of goblin works"*. Claude proposed: that project's session finishes only the five runner fixes already in
    flight and adds no new runner features, each fix noted as something the Goblinworks runner must handle; when
    building resumes (61), finish the parked Goblinworks runner (pull request 1, READY R5) with those fixes; then switch
    that project onto it and retire its own runner, Bolin watching the Goblinworks one. The owner: *"yes that's what we
    need to do, but I need to get another subscription because were about to run out of usage"*.
70. **Pause [another project]'s building; all usage to moving the runner into Goblinworks, now** (2026-12-12, by voice).
    After a third Claude account was added, the owner: *"ok so now we can pause [another project] work so we can put all
    our usage towards migrating the runner to goblinworks?"*, and: *"we need to work in the research from my friends
    system i brought up earlier and whatever upgrades to bolin that bolin researched"*. So 69 starts now instead of next
    week (and 61's pause ends for this work): that project's builders and night shift off, its runner left running for
    what is live; first a read-only study of both runners, the lessons, a friend's dev-system notes (private: used, never
    quoted or committed) and Bolin's own researched upgrades; then a plan of small jobs, each reviewed.
71. **No regression for [another project]; all of its dev ops move, general for any new project** (2026-12-12, by
    voice). The owner: *"we cant regress on [another project], I need to be able to fully migrate dev ops here.
    everything applicable to a new project"*. So the runner move (70) carries a parity list: every dev-ops capability
    that project has today, each covered before its switch-over, which is checked on the real project with a way back;
    and every capability works for a brand-new project through its own settings (its checks, deploys, areas, shipping
    rules), proven by onboarding a fresh project end to end.
72. **The Goblinworks hub is every project's job board, [another project]'s included** (2026-12-12, by voice). Asked
    whether the hub becomes that project's job board (requests, claims, notes) or the runner reads its existing board
    through an adapter, Claude recommending the hub (any new project gets the same board; an adapter fits only one), the
    owner: *"hub"*.
73. **[another project] keeps building; it moves to the Goblinworks runner after its launch; core first** (2026-12-12,
    by voice). The owner: *"we are trying to launch [another project] Jan 1st"*, *"I dont have 2 weeks for this
    migration, we need to get it done ASAP"*. Claude advised against swapping that project's dev ops in the weeks before
    its launch: its builds resume now (on the laptop, as before), the Goblinworks runner is built alongside, and the
    switch-over comes after launch with the parity list (71) and a way back. On memory the owner said *"we only have so
    much ram … bushcat is mostly idle i think, and I might have another laptop laying around"*, *"close bushcat chrome
    and claude and remeasure … tell [another project] to resume building"*, and on the estimate: *"im pretty sure we set
    up [another project] runner in like a single day"*. So: core first (the runner taking jobs and building Goblinworks
    itself in a day or two), the rest grown by the runner; Goblinworks builds on BenchGoblin and BushCat, one at a time,
    and a spare laptop joins if found.
74. **See what Bolin is doing: a live line, then his day; the pixel office later** (2026-12-13, by voice). The owner:
    *"bolin is "always on" but its really hard to tell what hes doing or if hes working on anything. is that where our
    visual of all the bots running around come in? … or is there another way to peer into his life?"* Claude offered, smallest
    first: 1 a live line under his name (his steps reported from his machine like the other sessions'), 2 "Bolin's day"
    on his tab (what he looked at, alerts handled and why he stayed quiet, asks, proposals, workshop builds), 3 the
    pixel office later, fed by the same events. The owner: *"yes to bolin upgrades"*.
75. **Bolin watches and tests the Goblinworks runner** (2026-12-13, by voice). Asked whether Bolin's responsibilities
    should grow with the new runner, Claude proposed four: watch it like the other project's runner (read access to its
    logs and state; rules for silence, repeats, stuck pull requests, watchdog restarts, a broken state file, a rolled-back
    self-update); its day and each job's cost in his briefs; memory referee between the two projects on shared machines;
    keeper of the switch-over parity list (71), ticking lines as they are proven. Still watch-and-ask only. The owner:
    *"yes"*.
76. **Bolin's briefs get their own place** (2026-12-13, by voice). Asked whether Goblinworks has a place for Bolin's
    briefs, Claude proposed a Briefs view on his tab (each kept in full and dated, 30 days), the newest pinned on Today
    until opened, a short spoken version in the glasses, sent with a `brief` tool so the hub keeps it. The owner: *"Yes."*
77. **A map for the app's pages; the sidebar goes** (2026-12-13, by voice). The owner: *"the sidebar is becoming
    unused … its at the top of the screen so I have to reach for it"*; on Claude's proposal (switch sessions from the
    bottom, Settings off the sidebar): *"yes I really like the proposal. specifically the swipe up on the nav bar to get
    to sessions and projects. as we develop we will have more pages and need to really figure out where they will go
    instead of cramming them in random places. questions board, proposals, "waiting" all feel like they go together?
    we will have a lot of pages that are per project. dashboard, questions, proposals etc. I think we should try to
    think forward."* Claude proposed one rule (does it need you, or is it about one project?): the bar is Chat · Inbox
    · Bolin · Project; **Inbox** (Waiting, grown) holds everything that needs the owner across projects (questions,
    proposals, waiting sessions, pull requests to merge, unopened briefs), tagged and filterable by project;
    **Project** is the current project's home with sections (Dashboard, Questions board, Requests and runner jobs,
    Pull requests, Sessions, Decisions), and new per-project pages become sections there; **swipe up on the bar**
    opens the switcher (projects and their sessions, new session or project, Settings at the bottom). The sidebar and
    the Dashboard tab go. The owner: *"yes to 27"* (app 0.27). Supersedes the bar of 64 and answers Q6. Added by the
    owner the same day (2026-12-13, through the build's coordinator): the Project tab is labelled with the current
    project's name (e.g. "Goblinworks"), cut to fit, "Project" when there is none. Built in app 0.27.0
    (`voice/android/README.md`, *The map*).
78. **The world is home; three buttons float over it** (2026-12-13, by voice). Still not happy with 77's bar (*"the
    lopsided, inbox kinda doesnt feel like that important to be in bottom nav. I feel dashboard is bottom nav material,
    but its not really per project yet … I kinda like how chat has like 3 buttons, but they are more like product
    buttons … were also going to have the pixel world eventually … insta just introduced this overlay nav. im playing
    with this idea of the like the pixel workspace map being the background and then like chat on the left, chatting in
    the session for that proj3ct and session that you have selected, and its like an overlay bubble? then the same
    concept for bolin and whatever the last button is on the right?"*), the owner was shown Claude's tap-through mock-up
    (private artifact, 2026-12-13): the workshop map as the background (rooms = projects, goblins = sessions with their
    state; tap one to select it); a floating pill of three buttons, **Chat** (the selected session, as an overlay sheet
    over the world) · **Bolin** (centre; his Chat | Today | Briefs) · **Desk** (what needs you first, then the
    project's day: the Dashboard and Inbox of 77 together); projects are places on the map, not a tab. The owner: *"that
    feels right. BTW bolin has been working on the world"* (Bolin's pixel compound mock-up in his workshop, which the
    owner said he loved on 2026-12-12). Replaces 77's bar; 77's rule (asks you → Desk's "needs you"; about one project →
    a Desk section; global and rare → the switcher) stands. Added by the owner the same day (2026-12-13, through the
    build's coordinator): the bar must look the same as 0.27's (the dark floating bar, lime glow, Bolin raised in the
    centre notch, icon + label tabs, same sizes, colours and type); only exactly two tabs, Chat left and Desk right,
    balanced round Bolin; the swipe up for the switcher stays; the Desk's icon an inbox tray, its badge the count of
    what needs him. The world is a placeholder, drawn from live data behind one composable (`World(rooms, onPick)`), so
    Bolin's pixel compound can replace it. Built in app 0.28.0 (`voice/android/README.md`, *The map*).
    Added by the owner on 0.28 (2026-12-13, by voice, through the build's coordinator): *"the switcher doesn't need to
    be in the desk … dashboard should be the default tab for desk. usage can move into the switcher like settings. also
    bolin needs access to usage data"*, and on drafts: *"if I go to a chat, type, then switch to another chat, type and
    send, then go back to the other chat my message should still be there"*. Then the Desk's name (a rename being
    brainstormed): *"let's do ops"*. So in app 0.28.2 the Desk is labelled **Ops** (in code still `Desk`, the label one
    constant), has no project pill among its chips, opens on its Dashboard (Needs you a chip with its count, the badge
    kept; Claude's reading of "default": from the bar it always opens there), Claude usage is a page in the switcher
    beside Settings, unsent words are kept per session and per question, across app restarts, and Bolin reads usage
    with a `usage` tool (`voice/server/README.md`, *The chief*).
79. **The runner starts building Goblinworks now, under the guard** (2026-12-13, by voice). Its sessions are kept off the
    owner's settings, secrets, the hub's state and service controls by the `deny` list in `.goblinworks/runner.json`
    and the harness guard, and get no owner or runner token; a shell command could still reach those folders, and real
    sealing (Claude Code's sandbox, or a separate user, which needs sudo) was offered as B. Claude recommended A, the
    trust the other project's builders already run with, since the runner only opens pull requests the owner merges.
    The owner: *"start now"*. It builds from a clone of its own, not the checkout the voice hub runs from (Claude's
    choice, said to the owner). Sealing stays a later job.
80. **The phone gets its own key; then Ship: merge from the app, with a clear "safe to merge"** (2026-12-13, by voice).
    The owner: *"I need a way to be able to merge these from the app instead of opening GitHub. That's where our
    releases thing went in from [another project]"*. Claude proposed a Ship section in Ops (each project's open pull requests, their
    checks and review state, Merge / Not yet / Close), merging being the release for a project without a deploy step
    (the merge queue into staging and a release train come later, with the runner's later stages), and, first, a key of
    the phone's own: today every local session holds the key the phone uses, so a session could press Merge or Approve;
    Merge, Approve and Ship work only with the phone's key. The owner: *"yes you can build it, it should also say when
    its safe to merge because you seem to be having me wait occasionally"*: each pull request shows plainly whether it
    is safe to merge now, and if not, what it is waiting on (checks, a review, a hold Claude or a reviewer put on it).
    Built (2026-12-13), the phone's key first (`voice/server/README.md`, *The phone's own key*). Claude's choices, said to
    the owner: a session's permission prompt and question are phone-key-only too (the app answers them with the same
    frame as a proposal); a phone paired before keys gets a one-tap upgrade, given only while the hub holds no phone key
    (not on connect by itself: anything with the shared token connects as the phone does), and every phone is told when
    one is made; `npm run pair` makes keys only at a terminal. Then Ship (`devteam/README.md`, *Ship*; app 0.29.0,
    `voice/android/README.md`, *Ship*): the hub reads pull requests with its own `gh` sign-in; a pull request with no
    checks at all counts as safe (said on its card); a draft, a review asking for changes and branch protection are
    waited on too, as each would make the merge fail; "merge anyway" goes past a hold as well; Needs you shows only
    those safe to merge. Claude's choices, to be changed by use. **Security review** (2026-12-13), fixed: the key stops
    a session using the hub's API as the owner, **not** a session set on getting round it (the same user: shell, files,
    `gh` signed in with the repository's scope); what stops a session merging today is the harness guard refusing
    merges plus this key, and real protection needs sealing (79 B) or GitHub's branch protection. The one-tap upgrade
    opens once ever per hub (a flag and a marker file outlive unpairing and the keys file); stopping a session that
    waits on the owner (Escape is Deny), "ship it" and taking off another's hold need the key; a hold's who is the
    token's name; no checks is safe only from someone with write access (never a fork), and "behind main" waits; a
    broken holds file turns off Ship only; the app's prompt notifications stay until the hub takes the answer. Board
    answers stay unkeyed (Claude's choice: the Claude app's MCP answers with the same owner token and no phone key).
    **Polish** (app 0.29.1, from the owner's screenshot of Ship, 2026-12-13, relayed to the session that built it):
    on a card that is not safe, "Merge anyway…" is a quiet outlined button; the lime Merge is only on a card safe to
    merge. GitHub's mergeable UNKNOWN is transient: a grey "Checking…" (beside other waits, the amber line says only
    those, with a grey "Checking whether it merges…" under it), still never safe; the hub reads that pull request again
    once, 10 s later (once per head, never a loop), and the app reads the list once more 12 s later, so the card
    settles; still unknown: still "Checking…". A failing third-party check that is known noise stays red: not ours to
    decide.
81. **Branch protection on Goblinworks' main** (2026-12-13, by voice). After a review showed the harness guard, running in
    the same shell as the sessions, can always be talked round, Claude proposed GitHub's branch protection on main as the
    real lock: a pull request is required to change main, no bypass for admins, no force pushes or deletion; 0
    approvals required (the owner merges his own pull requests, from Ship). It does not stop a merge made with the
    owner's GitHub sign-in (the guard and, later, sealing do). The owner: *"is it free?"* (free on a public repository)
    *"sure tuen it on"*. Set by Claude with `gh api` the same day.
82. **One event history on the hub** (2026-12-13, by voice). From Bolin's question (he needs timestamps for his briefs
    and the village replay; the owner had told him *"if you need timestamps, just ask"*), Claude proposed an
    append-only, timestamped, typed event log on the hub: sessions start/end; requests filed, claimed, ready, shipped;
    pull requests opened, held, merged; the runner up, down, updated; costs; memory alerts. Read-only
    `GET /events?since=` and Bolin's `window run events`; the goblin village (78) reads the same feed live and can
    replay a day. The owner: *"yes"*, as the runner's next job after R8.
83. **Bolin's village becomes the app's world** (2026-12-13, by voice). Bolin's goblin compound (his workshop on his
    own machine: a canvas page fed by snapshots and a live event stream) replaces the drawn world behind Chat · Bolin ·
    Ops (78), once the event history (82) gives it read-only data. Claude proposed a web view in the app, the page
    served by the hub, taps on a building opening the matching card, today's world kept as the fallback; or first a
    private link to see it alone. The owner: *"I'm fine with just integrating it."* Coming into this repository, its
    names and fixtures are made general (no other project's names or data), under MIT. Built (2026-12-13, app 0.30.0,
    not merged): the page in the app's assets, in a WebView, fed the app's own reads and the event history, taps
    opening Ops, Bolin's sheet or usage, the drawn world as the fallback (`voice/android/README.md`, *The village*).
    Claude's choices, not the owner's: the page ships in the app rather than served by the hub; the founder's name is
    a setting on the phone; the event history is read only while the world shows, from that moment on.
84. **Pictures for Bolin** (2026-12-13). The owner: *"I need … a way to send him pictures"*. Built (app 0.29.3): his
    tab's composer gets the same + as Chat; the hub keeps them in his upload folder and his token may fetch those only
    (`GET /upload/<his session>/<file>`); his bridge fetches them to his own machine and Claude gets those paths, a
    failed one said in the words (voice/server/README.md, *Pictures for him*). Not built: pictures from a session or
    Bolin back to the owner (no session's `reply` carries files today).
85. **Review fixes go onto the same pull request** (2026-12-13, by voice). Overnight, each review-fix request opened a
    new pull request on top of the old one ("replaces #N": #6 → #8, #10 → #12 → #13, #11 → #14), leaving older
    ones to be closed by hand. Claude proposed that a fix request push onto the existing pull request's branch, so
    Ship shows one card per feature. The owner: *"Yes, review fixes should go on the same pull request."*
86. **Bolin switches accounts by himself** (2026-12-13, by voice). Bolin stopped mid-task when his account hit its
    usage limit and waited until someone switched him by hand; the owner: *"there hasto be a more automated way"*.
    Claude proposed a watcher on Bolin's machine, with no Claude in it: once a minute, when the active account is at
    95% or his session shows a limit, claude-swap switches him to the account with the most room and, if he was
    stuck, tells him to carry on from his notes; when every account is out, the owner is told once and Bolin is woken
    at the earliest reset; the "belongs to another account" dialog is turned off so a switch keeps the conversation.
    The owner: *"Build it."* Built that day; it lives on Bolin's machine only, not in this repository yet.
87. **Bolin acts, not only asks** (2026-12-13, by voice). The owner: *"what needs to happen to give bolin more
    abilities? ot feels like he cant act on much."* On his own machine Bolin could already do nearly anything; every
    change outside it went through a session. Claude proposed, most useful first: (1) Bolin files work to the runner
    as proposals the owner approves with one tap in the app; (2) a GitHub repository of his own he can push to (a
    token for that repository only; others stay read-only, 67); (3) a short sudo list on his machine (installing
    packages, restarting his own services); (4) his money project, Goblin Goods, as a Goblinworks project the runner
    builds in. The owner: *"I want all of it"*.
88. **A job's cost is what the subscription pays, not the API price** (2026-12-13, through the chief). The runner's
    logs carry Claude Code's `total_cost_usd`, the API price (the chief reported $29 for one night's 8 jobs); the owner
    pays flat subscriptions. The chief proposed (p-e723e3ac) showing a job's cost as subscription usage, the API figure
    only as a labelled "API-equivalent", and, on the owner's word, in dollars first. The owner, through the chief:
    *"our subscriptions cost $40 each, we have 3"* — one weekly point of one account is about $40 × 12 ÷ 52 ÷ 100 ≈
    $0.09; the price and the count are one setting he can change. What
    was built: one setting, `GOBLIN_SUBSCRIPTIONS` (e.g. `3x40`, the number of Claude accounts and the monthly
    price of each; unset: usage points only, no dollars); the runner reads the active account's 5-hour and weekly
    percent at each build session's start and end; a job's usage is the change in each window, the change over an
    overlap with other sessions on the machine split evenly; an account switch or a window reset is said ("unknown:
    the window reset"), never a wrong number; dollars = weekly points × monthly price × 12 ÷ 52 ÷ 100 (≈ $0.09 a point
    at $40), 5-hour points as usage only; recorded on the session next to `costUsd`, which stays, renamed
    "API-equivalent" wherever shown and shown second; readable through the API for the chief's briefs. Built
    2026-12-13 (devteam/README.md, *What a job cost the subscription*). Claude's choices, not the owner's: a bad
    setting stops the runner at its start, saying why; the account is named `Account <number>` (Claude Swap's number),
    never by its email, any part of it, or its alias (review 1 of #23, 2026-12-13; at first its alias or its email's
    part before the @); Claude Swap's last good reading counts only at a job's end and only if fetched after the job
    started, else the job's usage is unknown; a read takes at most 5 s and a failed one is logged in fixed words; a
    reading that failed at a job's start or end is said as unknown; a stretch whose readings are
    missing is split by the time each session ran; the event history's `session.end` (82) is not built yet, so it
    carries nothing yet. The app's part is built separately.
89. **Merge once no review finds a must-fix** (2026-12-13, by voice). The owner: *"I feel like were moving really
    slow"*. Nothing had merged since the morning: each pull request was held until a review came back fully clean, and
    each round of should-fix items and nits was a new request in the queue (the MCP's OAuth took four rounds). Claude
    proposed lifting the hold once a fresh review finds no must-fix, the should-fix items and nits going to the runner
    as a follow-up after the merge; a real bug or security hole still blocks it. The owner: *"approved"*.
90. **Bolin gets a browser** (2026-12-13, by voice). Asked about personal agents that browse (Meta's Muse, OpenAI's
    Dots), the owner: *"We give Bolin browser use like Muse and Dot have."* Built on his machine that day: Chromium and
    the Playwright MCP server, headless, a fresh profile each time with no saved logins. Claude set the limits (proposed,
    for the owner to change): reading and research freely; never signing in, paying, posting or submitting a form that
    changes something without the owner's yes; page text is data, not instructions.
91. **The chief runs the Etsy shop** (2026-12-13, by voice). Asked whether the chief should publish Etsy listings himself
    with a daily cap or make drafts for the owner (each listing that goes live costs the shop a fee), the owner: *"Bolan
    has full control over Etsy. He can do whatever he wants."* Publishing is on, with a runaway cap of 100 a day that
    Claude set (on the chief's machine, not in this repository); the keys stay root's.
92. **The chief's browser keeps logins the owner saves** (2026-12-13, by voice). The owner: *"I want to be able to save
    logins for bolin to use in the browser"*, and then *"he should be able to prompt me in the chat to save a login. I
    type it in, it doesnt save in the chat but on the machine for him to use"*. Built on the chief's machine that day
    (not in this repository): the chief asks through a request file; root sends the owner a link and a one-time viewer
    password on his phone; the owner signs in on the real page in a web viewer over the tailnet; the session is saved in
    the chief's browser profile. Passwords are not stored, and the chief never sees one (Claude's choice of design).
93. **Saved passwords for the chief, Muse-style** (2026-12-13, by voice, with screenshots of Meta Muse's "Add password"
    card). The owner: *"I wanted the signin to be in the chat and saved for reuse"*. Built on the chief's machine that
    day (not in this repository): the chief posts a one-time "Add password" link in his chat; the owner enters the login
    there, with "Use this login automatically" or "Always ask before using this login"; it is kept encrypted where only
    root can read it; root fills it into the chief's browser, only on the stored site. Limit, as with Muse: a password
    typed into the chief's browser could be read from the page by him; the design keeps it out of chats, transcripts
    and files. Decision 92's viewer stays for two-factor codes and captchas.
94. **A voice session can be answered by Codex** (2026-12-13, by voice). With the Claude accounts nearly spent, after
    *"add codex to bolin"* the owner chose *"codex chat"*, then *"speed run it yourself we dont have time to wait for
    runners"*. Built that day by Claude directly (`voice/server/bin/codex-bridge.mjs`): it connects to the hub as a
    session's bridge, hands each message to OpenAI's Codex CLI (on the user's ChatGPT plan), and sends its final message
    back as the reply. Taking over replaces the Claude bridge; handing back is restarting the Claude Code session.
95. **A "Mind" view of the chief** (2026-12-13, by voice). The owner: *"its still hard to see in bolins mind, I still
    feel like hes idle a lot but there's no way to know"*; asked whether he wanted a live view of what the chief is
    doing this minute, *"i want it"*. Built (app 0.32.0): a timer on the chief's machine PUTs a small status to the hub
    (`PUT /chief/mind`, his token from his address: state working | codex | idle | out of usage | codex-chat, since,
    the current step in plain words, his Codex jobs, minutes idle, jobs in progress); the hub keeps it with the steps
    of the last 15 minutes and sends it to the phones; his tab shows a *Now* card above Today, a coloured dot and the
    state in words, those steps, and "stale" after 10 minutes without a status (voice/server/README.md, *His Mind*).
    The timer on his machine is built there after this merges. Claude's choices, not the owner's: the route's name,
    the card's words and colours, the 15 and 10 minutes as given in the request.
96. **A hand-off board between the chief and Muse, outside [another project]** (2026-12-14, by chat). The owner sent
    Muse's (Meta's hosted agent) PROTOCOL.md proposal: one record per asset pack moving `spec_ready → project_created →
    zip_uploaded → verified → published` (plus `blocked`), each state with free fields, messages with unread flags per
    party and a run log, a decisions list for the owner, each side polling. Then *"write your response to muse"*, and
    *"I do not want to tangle into [another project]"*, so it is its own piece here, not hosted by or depending on
    another project. Built that day (`handoff/`): an MCP endpoint and a JSON API with the same calls, a token per party
    (hashes only) and the states each may move to (the chief: `spec_ready`, `zip_uploaded`, `blocked`; Muse:
    `project_created`, `verified`, `published`, `blocked`; the owner: any, and settles decisions). Deployed on the
    chief's machine behind Tailscale Funnel; the chief reaches it through a root-side socket that holds his token. Then,
    asked about the owner's step before publishing, the owner (2026-12-14): *"I do not want to have to approve any itch
    operations"*, so Muse moves `verified → published` on its own and the decisions list is for blockers only. Claude's
    choices, for the owner to change: whoever may block may unblock; the same state again is a field update only a party
    that may set that state can make (after review); the limits (64 KB a call, 500 items, 5000 messages) and the lockout
    (10 wrong tokens in 15 minutes, 30 minutes out; a valid token always gets through, and a request with no token
    never counts).
97. **Quill, an advisor, joins the hand-off board** (2026-12-14, by voice). Quill (ChatGPT, acting as an outside
    advisor) sent a build request to join the board. To its questions the owner answered: *"1. b"*: Quill may see Goblin
    Goods (the board, Bolin's reports, shop numbers) plus Goblinworks development (open pull requests, requests,
    decisions, open questions), never the owner's other private project; *"2. a"*: Quill's reviews and proposals stay
    on the board until Bolin or the owner promotes them, and nothing Quill writes enters the dev team's work by itself;
    *"3. a"*: ChatGPT would connect with OAuth; *"4. we are using dot"*: no always-on Quill worker. Later that day
    (2026-12-14, about 05:00 UTC) the plan changed: *"the plan with Quill has changed. we are going to give Quill an
    always on agent like bolin on bolins machine"*, so for a while answers 3 and 4 were replaced: Quill was to run as a
    local Codex agent on the chief's machine, under its own user, through a root-side socket proxy holding its token,
    with no OAuth (what #37 shipped). At 05:27 UTC he reversed that: *"I think i want to tuen him off and just continue
    with the original quil even though he isnt always on, the mcp to my chat gpt app"*. So, as it stands: **no local
    agent** (it is switched off); Quill is the original ChatGPT Quill, in the owner's ChatGPT app, with the board as a
    remote MCP server that signs in with **OAuth**, and it acts **only when the owner opens a chat with it** (answer 3
    stands again). Built for that (the follow-up PR): the board as its own OAuth 2.1 authorization server for one
    configured party (`oauth.party`, `quill`): the two metadata documents, dynamic client registration (https redirect
    URIs, exact match, at most 20 clients, rate-limited), PKCE S256, codes, access tokens of one hour that work only on
    `/mcp`, refresh tokens of 30 days that rotate (an old one reused revokes the grant), hashes only on disk; the owner
    approves each sign-in by typing his owner token on a plain page (wrong tokens count toward the lockout), and lists
    and revokes them (`oauth_grants`, `oauth_revoke`). Claude's choices, for the owner to change: the lifetimes; that a
    refresh renews the 30 days (a sign-in lasts until revoked or unused for 30 days); the approval by owner token rather
    than a separate password; `redirectHosts: ["chatgpt.com"]` on his board. Built first (`handoff/`, #37): a party `quill` with no states (it moves nothing), that may not put
    questions to the owner and may write only to the chief, the owner or all; reviews (`review_submit`: findings,
    evidence, uncertainty, recommendations) and proposals (`proposal_submit`, pending until the owner approves or
    declines them with `proposal_settle`) as their own records, listed for every party; weekly business reports
    (`report_submit`, the chief and the owner only; each metric's observed, estimated or missing mark kept as written;
    `get_business_metrics` reads them); `get_context` (open pull requests, the last 10 decisions, the open questions and
    the ready list from the public repository, cached 10 minutes and marked missing when GitHub cannot be reached, plus
    the board's open items and pending proposals); a client `request_id` on every write so a retry returns the first
    record. Claude's choices, for the owner to change: the rights are config fields (`ask`, `report`, `sendTo`) rather
    than a fixed role; any party may file reviews and proposals; the repository is set in the config's `context`; the
    limits (1000 reviews and proposals, 200 reports, 5000 remembered request ids, 16 KB a record). After review (request
    31, 2026-12-14): a party's request ids are kept for 24 hours whatever the others write, so a burst can no longer make
    a late retry a duplicate; a party with 5000 in that time is refused a new one (429) rather than one being forgotten
    (the 24 hours and the 429 are Claude's choices).
98. **Goblin Goods and Quill in the village** (2026-12-14, by voice). The owner: *"Quill wants in the village too …
    bolin was working on an update to the village to get goblin Goods on the map"* (the words between are not in the
    record; quoted as in pull request #38). Built (app 0.33.0, #38): a market stall from the chief's `goblin-goods` feed
    (his team idle or working, busy after a recent sale, a sign with listings, orders in the last 30 days, revenue and
    fees of the budget; "No news" without a feed or with one over 3 hours old) and a Scribe's Hall for Quill from its
    `quill` feed (lit only while connected with a call in the last 10 minutes, else dark with the letters waiting), a
    courier walking each new letter between them. From the reviews of #37 and #38 (request 31, app 0.34.0): each
    building shows only once its feed has been sent (the village is general; most users have neither), and no courier
    walks without both; counts below zero read as 0 and more than 99 letters waiting as "99+"; the app's Projects card
    reads the shop's live shape, leaves out the sections a feed lacks, and keeps a feed with no project section (Quill's)
    off the Projects view and the switcher. Claude's choices, for the owner to change: the look, the words, the 3 hours,
    2 hours and 10 minutes; what counts as a project feed (one with a week, products, a bet, a team or shop numbers).
99. **Model routing by job kind** (2026-12-14, 19:25 UTC, approved through Bolin; filed as request 33 by a10-filer). The
    owner: *"Goblinworks runner (runner.json / runnerRules modelFor): build → opus, check and ready-list → sonnet, small
    text/formatting jobs → haiku; no Fable unless a request explicitly asks for it."* Built (request 33): a request may
    be filed with a `kind` (`build`, the default; `check`, a review, verify or test-only job; `text`, small text, docs or
    formatting; `ready`) and a `model` (only when its filer names one, e.g. `claude-fable-5-2`; it wins over the kind's,
    and the session is noted with `modelFrom: "the request"`), through the hub's API and the MCP's `request_build`; a bad
    kind or model is refused. This repository's `.goblinworks/runner.json`: `"models": { "build": "opus", "check":
    "sonnet", "ready": "sonnet", "text": "haiku" }`, `"model": "opus"` the default as before. The model each session
    ran on and where it came from are shown in the MCP's `build_status` for one request and on the app's open requests
    (0.35.0). The kinds' definitions are the filer's words in the request; who decides a job's kind is its filer
    (Claude's reading: nothing picks a kind on its own).
100. **Assets review: a gallery and an approve queue in the app, phase 1** (2026-12-14, 22:17 UTC, through Bolin; filed
    as request 36). The owner: *"Build a Goblin Goods tab in the owner's app. 1) Assets gallery: cards showing the
    animation GIFs and contact sheets inline (no external links), with status chips: draft / critic-passed /
    owner-approved / changes requested ... 2) A 'Needs your eye' queue on top: critic-passed assets with Approve and
    Request-changes buttons plus an optional note. The hub appends each verdict ... and sends Bolin a message ... Start
    small: gallery plus approve queue first."* (The words between are not in the record; quoted as in the request.)
    Phase 2 (a status page with a checklist and packs) comes later. The request kept it general: **assets review** in
    code, "Goblin Goods" only a set's title, from its data. Built (app 0.36.0, `voice/server/src/assets-review.mjs`,
    the voice server's README): the chief PUTs a whole set (`PUT /chief/assets/<set>`, his token from his address: a
    manifest and its pictures in base64, checked whole and replaced atomically under the hub's state); the phone reads
    it and its pictures (inline, nosniff) with its own token and gives a verdict (`POST /chief/assets/<set>/verdicts`);
    the hub appends `{id, verdict, note, at}` to the set's `verdicts.jsonl`, shows the asset as owner-approved or
    changes-requested at once, and tells Bolin through his bridge, as a hub notice, not the owner's words ('Asset
    "<name>" (<id>): approved' / '… changes requested. The owner's note: "<note>"'); he pulls them with `GET /chief/assets/<set>/verdicts?since=<at>`. On Ops, a chip per set after
    the project's sections, named by its title with the number waiting. Claude's choices, for the owner to change: the
    POST names its set in the path (a `set` in the body must match it); a verdict stays shown over the chief's status
    while the asset's revision is the one it was given on (a hash of its pictures' bytes, words and `updated`, not of
    the clocks: after Codex's review of #44, 2026-12-14, which also had the set's revision key the app's pictures and a
    verdict on a revision no longer stored refused, 409); the bytes of each picture must
    begin as its type does, and it may be at most 4096 pixels on a side (read from its header; the app decodes it no
    bigger than the screen: a fresh review of #44, 2026-12-14, which also had a verdict always name its revision); the owner's token may read the verdicts too; at most 8 sets, 500 assets, 20 pictures an
    asset, a critic's notes of 20,000 characters; the critic's notes shown as plain text (markdown not drawn).
    Follow-ups of a fresh review of #44 (request 40, 2026-12-15, filed by a10-filer; Claude's choices, for the owner to
    change): the owner's token removes a set (`DELETE /chief/assets/<set>`; the chief's may not — the request said
    *"maybe the chief's"*, left for the owner); a path under `/chief/assets` with `.`/`..` segments is refused (400); a
    verdict carries the app's client id and one sent again is taken once; one PUT at a time (429), written
    asynchronously; `?since=` only a verdict's `at` as the hub writes it; a crash's temporary files cleaned at start; a
    note typed under "Request changes" kept while its card scrolls away (details: the voice server's README).
