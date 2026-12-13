# Decisions — the owner's words, with dates

**Kind:** decided — the owner's rulings, his words and dates, from 2026-12-09. The rules every document here keeps: [README](README.md).

All from a Claude Code session in the owner's other project, 2026-12-09, unless marked.

0. **This is a CritterCodes open-source project, not part of the owner's other project** (2026-12-09, correcting Claude, who had
   named it after that project): *"What we're building right now is outside of [another project] … for all my development outside,
   [another project] included, but this is not a [another project] project … something that we can release open source on GitHub for
   other people to use: from the glasses to the dev team workers … all of it optional … it needs to be separated, with it not related
   to [another project] at all. This would be like a Critter Codes project, so yeah, open source."* The project's name: **Goblinworks** — *"I like Goblin Works. Let's do that."* (2026-12-09; free on GitHub as CritterCodes/goblinworks and on npm that day). Item 1 below is about
   the owner's other project, which may later use this; kept for the record.
1. **(The owner's other project) A product name there.** About the other project's own use of the glasses; not a Goblinworks
   decision, kept so the numbering holds.
2. **(As first said) Start fresh, outside the other project.** *"I basically want to start over … The reason I never used the Barf
   app was because it just didn't work right so I almost think that starting fresh would be a good idea … maybe we could work on this
   outside of the whole [another project] system …"*
3. **Not urgent, but wanted now for himself.** *"I'd like to start using my glasses to manage this conversation."*
4. **Camera (v2) is optional.** *"I'm really not even worried about the version 2 stuff. I guess we can have it anyways but it's not
   super super important to me. I guess just keep it."*
5. **How a turn starts: the tap he remembers.** *"I tap on my glasses and reply. It was also like a phone call, like it was always open.
   It seemed to drain my battery fast but it did work."* — that is Glasses Claude v3 (the review). Claude proposed: the glasses' tap as
   the main way, a wake word as an option later.
6. **It was the glasses' battery, not the phone's.** *"To be clear it wasn't draining my phone battery. It was draining my glasses
   battery."*
7. **Claude must always be able to speak to him.** *"I just want to make sure that Claude reading responses back works even with the
   battery fixes … that Claude can still reach me and tell me something or respond to me even after, if we're not having that active
   phone call type style."*
8. **Go.** *"Okay this all sounds good. I think I want to get started on it in a new conversation."*

## Voice, after first use (2026-12-09, in the build session's chat)

9. **The app is the management point; the conversations live in Claude (Remote Control).** *"I think that the app
   should be the management point … Since we're having the conversations in Claude, trying not to reinvent the wheel,
   we're working hand in hand with Remote Control."* He questioned whether the app needs the conversation at all
   (*"Do we even really need the conversation in the Goblin Works app or should it be mainly focused around"*):
   connecting to the server; managing sessions; creating new sessions; switching between sessions with the glasses;
   voice switching; notifications so you don't miss responses.
10. **Several sessions, and an easy jump to the one that answered.** *"I'm really interested in how exactly, if you have
    two sessions running and you're switching back and forth and one session replies but you're in a different
    session, it makes it easy to switch to that session."* How (Claude's proposal, **approved 2026-12-09**: *"I approve
    your double tap and triple tap."*): another session's answer plays a short chime and its name ("Demo has an
    answer"); a double tap on the glasses jumps to the session that last answered and plays it; a triple tap goes back;
    "switch to demo" by voice too.
11. **Beeps that say when it is listening, and a grace period.** *"I think there we need a beep to say whenever you can
    start talking … Part of it gets cut off because you don't know when it's listening. A beep whenever you stop
    talking and it stopped recording, and maybe a small grace period for when you stop talking to start talking again
    before it sends your response. I don't know, just thinking ahead."* The beeps are asked for; the grace period is
    a "maybe".
12. **Earlier the same evening:** the voice session is also a Remote Control session, and answers to typed turns are read
    in the glasses (*"I just wanted the responses to be read in my glasses when I'm working in sessions"*). Channels
    are on (*"Okay, channels is set up. I gave it permission."*).
13. **Claude Swap, as an option, working seamlessly; every session in the main account.** *"we need to make sure that we
    have all of this working seamlessly with Claude Swap … I want all my sessions to be in my main account … and I don't
    really want to manage stuff. I don't want to manage any remote control sessions through my other account … I should
    have all my sessions in my main account, my account one on Claude Swap, and then any other, like my other account,
    is just extra usage from that point on … If someone only has one account, so be it. They don't need Claude Swap."*
    The trouble that led to it: a Remote Control session was lost from the main account after Claude Swap switched
    accounts, and a new one had to be started in the backup account. He has a good session in the backup account he
    would like in the main one, *"Though it's probably getting lengthy and it's probably best that I start a new
    session"*. How it fits: a proposal (chat 2026-12-09), not decided.
14. **Order, recovering sessions, updates, look** (2026-12-09): *"Start on whatever makes the most sense to get working. I
    want to recover all my old sessions into goblin works so whatever makes the most sense do in that order. I also want
    auto updates for the phone app, I dont want to have to download it through tailscale everything it updates. I also
    think we should adopt the barf theme and ui/ux it was based off a vercel template"*.
15. **The app's UI, after first use of 0.4.0** (2026-12-09): *"We're moving in the right direction. The UI is not quite
    there yet … Settings is just the word Settings. You're not using a cog. You're not using icons and stuff. I feel like
    we probably need projects. Projects would own sessions … I feel like a sidebar that opens up as a drawer would be
    better for navigating in your sessions list … The new session thing would be in the sidebar with the projects, like
    a New Projects button. I'm pretty sure that Barf had all of this … The repository was called Barf-App."* Also:
    conversations all show "(no title)" (*"I can't tell which one is which"*); builder worktrees and their sessions
    should be hidden (*"I don't need to see any of those … We need some sort of filtering for that because eventually
    we're going to bring over the dev team into this repository as a feature for building. Maybe dive into [another project]
    and figure out a way to hide all of these extra conversations"*). Open to suggestions on what a session screen is for.
16. **Parity with BARF, taken seriously** (2026-12-09, after 0.5.0): *"Looking pretty good. I still don't think it quite
    exactly matches what we had in Barf and I don't think you're taking parody [parity] as seriously as I am."* So: the
    app matches BARF item by item, from BARF's real screens, with a written checklist, each item checked side by side.
17. **Navigation: projects own sessions in the sidebar; the bottom bar for overviews** (2026-12-09, confirming Claude's
    proposal): *"Yes, thats what im envisioning. We can keep the bottom nav for dashboard waiting and anything we add for
    the dev team features were planning on from [another project]. Im sure this will change a lot as we go."* The sidebar lists the
    projects, each with its sessions, "+ New session" under each project and "+ New project"; the bottom bar keeps
    Dashboard and Waiting (and later the dev team's pages). Chat shows the session's real conversation (Claude's
    record of it), not only what went through Goblinworks (owner's question: *"When i click on the chat I dont see that
    chats cono history so im not really sure what it is"*).
18. **Images, like the Claude app** (2026-12-09, after using 0.7.0): *"Goblinworks doesnt support images like claude app"*.
    Read as: attach photos in the app's composer and send them to the session, and show images in the conversation.
19. **Read the whole answer aloud, as a setting** (2026-12-09, by voice, answering Claude's offer): *"add the setting."*
    Read aloud: summary (as now) or the whole answer (code blocks and file paths left out of the speech).
20. **A conversation mode, like a phone call** (2026-12-09, by voice): *"I also want a conversation setting where we can
    talk conversationally like a phone call"*. How (Claude's proposal, not decided): after Claude answers, the mic opens
    again by itself for the reply, without a tap; it ends on "end the conversation", a tap, or silence. It keeps the
    glasses' call link busier, which is the battery cost decision 6 is about, so it is something he turns on.
21. **A thinking animation** (2026-12-09, by voice): *"let's also add animation to the thinking. claude has a cool rotating
    funny words that pretty much all mean thinking. it just helps with us knowing its not hung."*
22. **The glasses camera, for pictures to Claude** (2026-12-09, by voice): *"now that we have images I guess we can also use
    the glasses camera to take a picture for claude?"* (decision 4: the camera was "optional … I guess just keep it").
    To find out first: what Meta's toolkit allows on Android.
23. **Pause, resume and repeat long spoken messages; clickable links; a goblin mascot and logo** (2026-12-09, by voice):
    *"we need to be able to pause, resume, and repeat long messages. we need a goblin mascot and logo, maybe you can make
    one in blender?. like muse has the little pet. links need to be clickable."* How pause/resume works on the glasses
    (Claude's proposal): a tap while Claude talks pauses it and opens the mic; "continue" resumes, "repeat that" starts over.
    *Superseded by 55 (2026-12-11):* that tap opening the mic put whatever he said to stop Claude into the chat. Now a
    tap while Claude talks only stops the voice (its place and what waits are kept); the next tap talks.
24. **The mascot: the owner's own character sheet, made 3D with a free tool** (2026-12-09). He supplied a character sheet
    (`art/reference/goblin-character-sheet.png`: the goblin with goggles, ear rings, gear apron, five expressions, and the
    "GOBLIN WORKS" gear wordmark) in place of Claude's first Blender goblin. Asked how to bring it to life smoothly:
    *"I want it to be really smooth so I'm just trying to figure out the best path"*. Chosen path (Claude's proposal):
    image-to-3D once, then rig, animate and render looping clips in Blender. Higgsfield had no credits; he chose the
    free route, by voice: *"let's go with option 2 for free"*: Meshy's or Tripo's free tier, with pictures Claude
    prepares from the sheet.
25. **One working copy (git worktree) per session; clean up the duplicates** (2026-12-09): asked which Goblinworks
    session to keep: *"Goblinworks"*. Asked whether there can never be more than one session per project, and offered
    worktrees: *"Do what you need to do, archive, delete etc use worktrees per session"*. So: the voice session
    `goblinworks-2` is removed and this conversation's original (still open in the Claude app) is closed; every new
    voice session in a git project gets its own worktree on its own branch.
26. **A lime theme from the owner's mockup, and the goblin pet in the app** (2026-12-09). He sent a mockup of the Chat
    page (kept private): a lime accent (call, send, selected tab, the answer avatar's border,
    the caret), round outlined header buttons with the call button in the header, a one-line typing pill with a round
    + on the left and a round lime send button, "Ask GoblinWorks anything…". Corrected Claude, who first took it for
    the current app: *"No my first screenshot is very different"*. Asked whether to build it with the pet in the empty
    chat (concept C) and as the answer avatar (D), then the header companion (A, he peeks over the header's line):
    *"Yes to all that plus a once you have the animations done."* This replaces exact BARF parity (DECISIONS 13) for
    colour and layout. He also sent expressions to aim for (`art/reference/goblin-expressions-turnaround.png`:
    neutral, happy, wink, surprised, focused) and passed on, without ruling on it, ChatGPT's idea of the goblin
    living just above the input on the right: sitting there idle, tools out while working, thoughtful while
    processing, waving or celebrating when done, asleep after a long quiet, tap to hide.
27. **Every page in the new theme; projects made and imported in the app; a dashboard per project; the dev team and
    harness ported from the owner's other project** (2026-12-10). The owner, after 0.11.0: *"We also need to get all the pages updated to
    the new theme"* and *"Additional upgrades: Start a new project that doesnt exist. Import repo from github as a
    project. Look at how barf used to do this, it had both features. Starting a new project also made a git … We also
    need to port over the dev team and harness from [another project]. Dashboard is per project. Not for all sessions.
    Dashboard will fill out with things as we port over from [another project]. You'll likely need to add more pages as we
    port from [another project]."*
28. **The goblin's home is the header; his head, not his whole body, when small** (2026-12-10). After 0.11.0, with a
    screenshot of the tiny full-body goblin on the thinking line: *"He's too small as a little icon the head was
    better, his true home should be in the header I think thats the best place"*, and *"Dont stop working on the pet
    updates, do it all simultaneously."*
29. **A chat header made for the goblin, like Dot's and Muse's; keep working through everything** (2026-12-10).
    With screenshots of 0.12.0's header and of the Dot and Muse apps (a centred pet over the top of the page, its
    name in a pill below, round floating buttons either side): *"Its not quite working. We might need to adjust the
    chat page more to really accommodate him maybe move open claude to the three dot menu."* By voice: *"when usage
    comes back, continuously work on all the updates"*.
30. **No floating head; he waves when he needs you** (2026-12-10). After 0.15.0: *"He needs a name, he needs to be
    bigger, his name tag thin needs lower"*, then *"I dont like the floating head look either. We dont have to have
    his full body but id like the ability to have him wave when he needs something"*. A first wave, arm raised high,
    was refused: *"Your wave in those frames looks like a national salute"*; the wave now keeps his open hand beside
    his ear, out from his face. His name: open (the owner's to choose).
31. **The goblin's name is Bolin; the cartoon wave is accepted** (2026-12-10). After the stretchy wave with his palm to
    the camera: *"That'll work i guess"*, and *"His name is Bolin"*. (Before that: *"Make it more cartoony, like he leans
    way to the side and sticking his arm as high as he can with big dramatic waves. He feels like an animation right
    now"* and *"His palm isnt facing the camera the whole time"*.)
32. **Bolin's animation library: three layers, named Blender Actions exported as GLB clips, driven by real session
    events** (2026-12-10). The owner pasted a full library (core session states, task outcomes, facial animations, user
    interactions, voice and call, personality, app-specific), now in `docs/BOLIN.md`, with phases (Essential →
    Interactive → Personality) and: *"I'd have Claude store the animations as named Blender Actions and export them as
    named GLB animation clips"*; *"Bolin's functional animations should be driven by actual session events, not
    arbitrary timers. If Claude is working for 20 minutes without responding, Bolin should still be working. If the
    connection drops, his animation should reflect that. Bolin should be the living embodiment of whatever GoblinWorks
    is doing."*
33. **Port the dev team now; Bolin later** (2026-12-10). Asked whether to start the port in `docs/GOAL-DEVTEAM.md`
    (steps 1 and 2 first: the harness kit, then requests and the runner, Goblinworks as the first project): *"Start the
    dev team port right now and we'll come back to Bolin later."* The other project's own engine stays untouched (IDEAS 1).
34. **How the port is built: small jobs, each reviewed with fresh eyes until clean** (2026-12-10). Pausing the port:
    *"make sure that you are super thorough and careful … split this into smaller jobs and maybe pass off each job, as
    you complete it, to an agent to verify it with fresh context … to look it over and make sure that you're not
    missing anything. Then come back and just loop back and forth that way until you've got each piece built and
    integrated into Goblin Works."* The job list and each job's review outcome are in `docs/GOAL-DEVTEAM.md`.
35. **The harness's default owner phrase is just "ship it"** (2026-12-10). Asked which phrases a session may never write
    on a pull request or issue, by default, in the version others download — just "ship it", or also an override
    phrase the earlier system used: *"just ship it"*. A project lists its own in its settings (`ownerPhrases`).
36. **Commits keep the same author identity as the owner's other project** (2026-12-10). Asked whether, before the repo
    is public, commits should switch to a GitHub no-reply email: *"Keep it the way it is in [another project]."* Commits stay as the
    machine's CritterCodes identity with the email it already has; no history rewrite.
37. **The guard reads its rules from the last commit on main, not the working folder** (2026-12-10). Asked whether
    the guard should read `.goblinworks/harness.json` from the last commit on main rather than from the session's
    working folder (which a session can edit, switching its own guard off), with
    Claude's recommendation (yes: a session's edit does nothing until merged through a pull request; a project with
    no main yet uses the safe defaults): *"Yes."*
38. **A project's status command runs only once a person has trusted it on that machine** (2026-12-10). Asked
    whether to keep "trust it first" for the command a project names to run at every session start (it is code from
    the repo; in headless mode Claude Code trusts every folder), with three improvements — trust a project once, not
    each working copy (so the runner's builders get it); one trust command, no hand-edited file; the guard stops
    sessions writing the trust list — and Claude's recommendation (yes): *"Yes."* Trusting it trusts the project:
    its own code decides what the command does.
39. **In a project with no remote, a session may not commit a change to the harness settings on the branch the rules
    come from** (2026-12-10). Asked about projects with no remote, where "main" is the local main branch, so a session
    committing a settings change on main would change its own guard's rules at once. The options were A (the guard
    refuses such a commit; changing a project's rules stays a person's job, as with a remote) and B (leave it,
    written down as a known limit), with Claude's recommendation (A). The owner left it to Claude: *"you pick just go
    ahead and keep going"*. Claude picked A. Built as: the commit is refused when the guard can see it coming, and the
    settings main has are pinned on the machine, so a change by any other route (a merge, a script) stops the guard
    until a person confirms the new rules at a terminal. A change that only makes the rules stricter needs no confirmation;
    the project gaining a remote needs one. It stops careless sessions; it is not a lock (a session set on it runs as the
    same user and can get round it).
40. **Who may file build requests: the owner, his teammates, and automation** (2026-12-10). Asked by voice whether
    only he may file, or anyone holding a token he issues, the owner said: *"Yeah I guess we can support Teams"*, and
    of programs filing on their own (the night shift, failing checks): *"Yeah I feel like they should be able to file
    those … The automation is one of the best parts about this orchestrator framework."* He asked whether letting
    other machines hold tokens is insecure. Claude's proposal, not yet his ruling: every filer — a person or a program —
    holds its own token, which he issues and can withdraw; the hub records who filed each request; filing only starts
    a build, and shipping still waits on his "ship it" (DECISIONS: "ship it" is the owner's to say). Job 2c builds it.
41. **Build sessions run in the permission mode the project's user picks** (2026-12-10). Asked by voice whether runner
    sessions should run with every permission granted (as the system this generalises did, with the harness guard
    refusing pushes to main, merges and "ship it") or let each project choose, the owner said: *"Let the user pick what
    permission they want to run it in."* Built as (Claude's reading, job 2f): a project's runner settings name the
    mode; there is no silent default — a project that names none is not built until its user picks one.
42. **The model build sessions use is the project's user's choice too** (2026-12-10). Asked by voice whether each
    project picks the model or one is set for everything, the owner said: *"Full customizable settings. If they want
    the builders to build on Sonnet, it builds on Sonnet. If they want Opus, whatever they want."* Built as: `"model"`
    in the project's `.goblinworks/runner.json`, any model name or alias Claude Code takes; left out, Claude Code's own
    default.
43. **Where the runner keeps build logs and worktrees, and their disk budget** (2026-12-10). Claude proposed by voice:
    a folder per machine, `~/.local/state/goblinworks-runner`; when free disk drops below 20 GB, the oldest finished
    worktrees are removed first. The owner said: *"Go with your proposal."* (Job 2i builds the clean-up; a worktree with
    uncommitted changes or unpushed commits is never removed by it — Claude's reading of "finished".)
44. **The runner is kept alive by a systemd user service on each machine** (2026-12-10). Asked by voice — a systemd
    user service, as the voice hub runs, or a cron job — the owner said: *"Your recommendation"* (Claude recommended the
    service: restarted when it crashes or exits on a stall, started at boot). He also said to finish the runner before
    the app and Dashboard pages: *"Nope just continue on building the runner."*
45. **One Goblinworks MCP serves every project** (2026-12-10). On Claude's proposal of a questions board per project, the
    owner said by voice: *"I don't think we need a new MCP for every single project. We just need a Goblin Works MCP that
    works with all the projects."* Built as (Claude's reading): one MCP server; each tool names its project, or lists across
    the projects the person belongs to. Each project keeps its own board (its register lives in its own repo). The revised
    order in GOAL-DEVTEAM is still a proposal.
46. **The dev team is built in four sections, each usable to build the next** (2026-12-10). After the research into how the
    earlier system was built (docs/research/DEVTEAM-BACKBONE-2026-12-10.md: docs, the questions register and fail-first tests
    first, the runner two months later), the owner asked: *"Would you say your build order is optimized for the biggest use
    cases first? If you had to put it into sections that we had to get these built so that we can start using them to build
    the rest of it, is that your proposed order?"* Claude said no — that order copied the history — and proposed four
    sections: (1) the team can build itself: a minimal docs kit, the questions board, the Goblinworks MCP, the board on the
    phone, the runner ready; (2) safe while it builds itself: the checks kit and the merge queue; (3) steering: goals,
    milestone gates, Focus, Release; (4) the team improves itself: night shift, critics, proposals, several machines. The
    owner: *"Approved."* GOAL-DEVTEAM holds the sections; jobs are split from them.
47. **The hub keeps the dev team's data in a database: for Goblinworks, its own database on the owner's server**
    (2026-12-10). Claude had recommended keeping the hub's files and not using the server. The owner, by voice: *"There are
    multiple machines writing to this at the same time: there's the laptop, there's my runner, and I have a shop computer
    that I'm going to be linking into this … get in there, make yourself up a login just for Goblin Works. Create a Goblin
    Works database inside of that Mongo cluster and start building collections. Build this the right way so I don't have to
    build it twice."* He added that the server is his own and that what lives there now will move out of it later. Done
    2026-12-10: a database user `goblinworks` that can read and write only the `goblinworks` database (tried: it cannot
    see or read any other), reached over Tailscale; its address in the git-ignored `.env` as `GOBLIN_MONGO_URI`, never in
    the repo or in chat. How it is built (Claude's reading): machines never get database passwords. Every machine talks to
    the hub with its own token, and only the hub talks to the database.
48. **The storage is database-agnostic** (2026-12-10). The owner, by voice: *"When you write the code make it
    database-agnostic so people can choose to use whatever database they want. If they want to use MySQL or Maria or
    Postgres, whatever, make it agnostic."* Built as (Claude's proposal): the hub's stores sit on one small storage
    interface, with an adapter per database. The core never imports a driver; an adapter brings its own.
49. **The Goblinworks MCP is for AI apps and agents: the Claude app's live conversations, other AI apps, and the dev
    team's own agents** (2026-12-10). The owner, by voice: *"I'm going to answer questions through another AI, like the
    Claude app or … whatever, but eventually this will become a solid app. Right now I tried the phone call conversation
    and it was garbage … that's where I like to answer my question board questions (though sometimes I do answer them in
    chat as well). The MCP would be of use to you, right, and to any of the other agents that I decide to use."* So it
    needs a sign-in such apps can use (OAuth, as remote MCP connectors do; Claude's reading) and, for the apps, an address
    their servers can reach. Where that public address lives is not decided: asked before anything is exposed.
50. **The MCP's public address is either a server of one's own or none at all; for Goblinworks, Claude chooses**
    (2026-12-10). The owner, by voice: *"Dealer's choice. Maybe set it up for either/or because whenever we open source it,
    maybe they don't have a server. Maybe they don't want to pay somewhere to host their own MCP server for their app.
    Leave the option open because this is open sourced and we want it to be easy for other people to set up. That is a
    common theme throughout everything that you're planning. You should be thinking about somebody pulling this off of
    GitHub and using it."* So, as a rule for every piece: set-up for someone who pulls it from GitHub comes first. That
    means sensible defaults, no paid service needed, and each option said in the docs. Built as (Claude's proposal;
    superseded where it says the MCP serves from the hub, by the built-as line after it):
    the MCP serves from the hub, and a setting picks how apps reach it, either through a server one already has (a
    reverse proxy with HTTPS) or through a tunnel from the machine itself (such as Tailscale Funnel, free).
    Built as (Claude's choice, 2026-12-10, job R3): the MCP runs beside the hub as its own process (`mcp/`), a client of
    the hub's API, so the hub carries no MCP code or dependencies; both ways of reaching it are in `mcp/README.md`
    (a reverse proxy; a Cloudflare quick tunnel or Tailscale Funnel).
51. **MIT licence; the repository goes public on GitHub; documentation for people using it is kept up to date** (2026-12-10;
    closes Q1). The owner, by voice: *"we probably need to make sure we have documentation about how to use the app, a
    proper README, etc., and those need to be kept up to date as we develop. You can also go ahead and take the liberty of
    creating this with an open-source MIT license, whatever, and making it public on GitHub."* So a job is not done until
    the docs for its users are up to date. Before publishing (Claude's rule): a scan of every file and the whole history
    for anything private, and anything found goes to the owner first.
52. **Builds commit as each project needs, so its deploys accept them** (2026-12-10). The owner, by voice, on using
    GitHub's no-reply address: *"I think vercel requires my email address signed to merge … if we commit code to a project
    using vercel it needs that email to build or vercel denys"*, and then *"its not about goblin works being on vercel.
    its about the projects were build in goblin works that get pushed to vercel"*. So a runner commits in a project with
    the git identity that project is set up with (its own git config, the owner's email for his own projects), never a Goblinworks
    default that a host such as Vercel would refuse. Whether Goblinworks' own public history uses the no-reply address
    is still asked (2026-12-10). Built as (Claude's reading, job S1e, 2026-12-10): `"identity"` in the project's
    `.goblinworks/runner.json`; left out, the project's own git config on that machine, then the machine's; none at all
    stops the request and says so. It reaches the session as `GIT_AUTHOR_*`/`GIT_COMMITTER_*`, never the runner's own.
53. **Going public: clean the files, publish one fresh first commit, and use GitHub's no-reply address for this
    repository** (2026-12-10). The owner, by voice: *"approved"*, answering Claude's proposal after the privacy scan. The
    proposal: take the details of his other project and people's names out of the files; drop images that show them;
    publish one first commit, keeping the full history on BenchGoblin only; author this repository's commits as
    CritterCodes with GitHub's no-reply address. His other projects keep their own identities (decision 52). Where a
    quote of his named his other project, the public text puts "[another project]" in its place (Claude's editorial
    rule). The original wording stays in the private history.
54. **Creating a repository is a standard operation for a session** (2026-12-10). The owner, by voice, when the guard
    stopped Claude publishing Goblinworks: *"you need to do it yourself. goblin works creating repos is a standard
    operation"*. Then, to Claude's proposal, *"do it"*. The proposal: a session may push `main` only to a remote that has
    no branches at all (a brand-new, empty repository; nothing can be overwritten), and adding a remote needs no
    confirmation at a terminal when the rules it would read are the same as those pinned on the machine (or stricter:
    the pin stays as a floor, and a remote's rules looser than it need a person). Built after a review found holes in the
    first version: only a plain `git push <remote> <spec>` with no force, the remote's one address asked. Pushing to a
    main that exists, merging, and changing the rules stay as they were.
55. **The focus moves to the voice piece: the glasses and the chat, day-to-day quality first** (2026-12-11). The owner,
    by voice, after pausing the work the night before: *"I think I don't need to rebuild right now. I don't need to move
    [another project] over … This app was primarily created at first just to get you access to my glasses. We're going
    to shift your focus. You can save all that work, put it on a branch … and we'll come back to it at a certain point.
    For now we need to focus on making the glasses integration in this app better … general quality-of-life things: any
    small bugs."* What he named: *"The natural phone call thing is super whack"*; *"there's no do-not-disturb mode"*; a
    tap to stop Claude talking *"gets them to stop talking but it turns on the mic. Whatever I'm saying to them gets put
    into the chat log"*; *"I think I'm still getting double messages in the chat log"*; anything that makes the chat
    better with the database. How: *"Maybe run a critic team, kind of like how we have it set up in [another project],
    where we have the night shift. Let's do the same thing on this app."* Priorities: *"I'm not worried about security as
    much as I am worried about day-to-day features, UI, all that stuff. I want to get all that built as fast as
    possible."* On the review rounds: *"it seems to take a long time. Whatever we can do to speed that up but not
    sacrifice too much would be great."* So the dev team work (storage, the MCP, the Questions page, the runner, the
    guard) is parked on its pushed `work/2026-12-10-*` branches and pull request 1, unmerged; and (Claude's way of
    doing it, not his ruling) each voice fix gets one fresh review, a second only when the first finds a real bug,
    with tests first only for bugs.
56. **Claude decides the open voice questions by its best judgment; the owner changes what he doesn't like by using it**
    (2026-12-11). The owner, by voice, asked five questions: *"Just answer all these questions for me. I don't really
    have time to be answering this right now. Just go with your best judgment and maybe leave the questions there or
    document them later if we want to make changes. If I bring up 'I don't like how it works,' then we can go off of
    that."* Claude's choices under that ruling (each is Claude's, open to change when he says so):
    - **Quiet mode:** turned on and off by a Quiet button (notification and app), by voice ("go quiet" / "quiet mode" / "do not disturb", and "I'm back"; changed
      from a lone "quiet" on 2026-12-11, Claude's call, so a "quiet" answering Claude's own question doesn't trigger it), and
      automatically during any phone or video call that isn't ours; no glasses tap pattern (taps are taken). Held
      answers tick once each; leaving quiet says how many wait, and a tap plays them.
    - **Call mode:** one call link held for the whole call, answers played over it (phone-call audio quality), ended
      by voice ("hang up", "that's all", "goodbye", "bye"), the notification's End call, or two empty turns.
    - **Permission prompts:** said and shown ("demo needs your OK") with Approve / Deny buttons in the app; never
      approved by voice, where a misheard word could approve. Built 2026-12-11 (app 0.19.0; Claude's choices): the
      chat card, the Waiting screen and a notification carry the buttons; the notification's buttons need the phone
      unlocked; Claude's questions with one choice get a button per option; the hub presses the key only while the
      session's window still shows that prompt (`voice/server/src/approvals.mjs`).
    - **Tapping a notification** opens Goblinworks on that session; an "Open in Claude" action stays beside it.
    - **Chat history in the storage layer** (files by default, the database when one is set): one list keyed by
      stable ids, full scroll-back, search later; built after the id fixes. Tool activity shows as one folded line
      per turn. Built 2026-12-11 (app 0.19.0, `voice/server/src/chat.mjs`), with Claude's choices: the voice piece's
      own small store (files, or MongoDB when `GOBLIN_MONGO_URI` is set), not the dev team's storage, so the voice
      piece stays usable alone; search came with it; a tool line expands on a tap; "read up to here" is kept per phone.
    - **A call that feels like a conversation** (2026-12-11, after he tried call mode: *"it still just feels like … if
      I were to tap and send a message and then wait for you to respond"*; *"whenever I say something to you it takes
      you a long time to say something back and then the interrupting … it doesn't let me interrupt you right now"*;
      the beeps are fine). Claude's choices: one soft tick, the same as the working ticks,
      the moment the hub has his words (a hummed "mm-hm" was tried first: the owner, trying it live the same day,
      found it *"terrible"*); each text block Claude writes spoken as it lands, the
      session told it is a call (`call="1"`) and asked to say one short sentence before long work; talking over Claude
      stops it and his words are the next turn, with the rest of that answer dropped (it is in the chat) and other
      lines held; the recognizer listens while Claude talks, with a level detector as the fallback where it can't;
      on by default (Settings → Interrupt by talking), only over the held call link; no "Queued for …" in a call.
      Round 2 (2026-12-11, after a critic's list; Claude's choices): "stop", "wait", "hold on", "hang on", "shut up"
      and "enough" interrupt on their own, and said alone only stop Claude (never sent); he can talk while Claude
      works silently between blocks (the recognizer listens the whole live turn in a call, never the level
      detector); no chime or wait before a block that continues a turn, nor over the held call link.
    - **Simpler settings and words, round 3** (2026-12-11, Claude's choices after a critic's list): one switch,
      *Interrupt by talking*, which also holds the call link for the call (off: the link opens each turn; the
      fallbacks cover a lost or deaf link), replacing *Hold the call link*; *Tick for waiting answers* sits beside a
      Quiet switch in its own card; the battery test shows on a long press of the version line; the quiet pill under
      the session's name is gone (the moon icon stays); it is called "Call" everywhere (the button, the status, Settings,
      and the spoken "Call started." / "Call ended."). In a call the screen's mic button cancels only that turn and the
      phone button ends the call; starting a call leaves quiet; a search result in another session opens its chat for
      reading ("Viewing demo · Switch"), the voice staying put; while a prompt waits nothing listens over Claude, no
      ticks play, and his words wait on the hub until the buttons answer it. The "Bolin" name tag stays where
      DECISIONS 30 put it.
    - **Answers shaped for the ear** (2026-12-11, app 0.21.1; Claude's choices): every spoken answer is shaped on the
      hub, the one place all three sources meet (`voice/server/src/ear.mjs`): code and tables are "on your phone",
      a path is the file and where it is, a URL its site, ids and hashes are left out, versions and abbreviations are
      said in words, short lists as one sentence; an answer without its own speak (the Stop hook, a call's block) is
      its first two sentences (three in a call), then "The rest is on your phone." The session instructions ask for
      the outcome first in 1-2 plain sentences. Settings → Voice picks the phone's text-to-speech voice (best quality
      first) and its speed (0.7× to 1.6×, default 1.0×); pitch stays the engine's.
57. **Keep building the voice piece around the clock** (2026-12-11). The owner, by voice: *"I want to keep working
    tirelessly around the clock, generating new ideas, finding problems, etc. Don't stop for me. Just keep building.
    Run some … agents. Keep looking through those other two repositories [VisionClaude and VisionClaw] to see things
    that we can use to improve, checking what we have, finding bugs. Just keep going. Do not stop."* So a standing
    loop of critic rounds and builders runs on the voice piece; each builder's work gets one fresh review (a second
    only when the first finds a real bug) and goes live on the hub's branch; open questions get Claude's best judgment
    under decision 56, written here for him to change.
58. **Claude may restart the voice hub itself when an update is ready** (2026-12-11). The owner, by voice, asked
    whether Claude may restart it whenever an update is ready or should ask each time: *"yes restart when you need to"*.
59. **Claude usage on the dashboard, every Claude Swap account** (2026-12-11, app 0.22.0). The owner, by voice: *"a
    way for me to see my usage on both accounts in the Goblin Works dashboard … keep track of both my accounts and my
    daily, 5-hour, and weekly usage for all the accounts that I have inside of Claude Swap."* Claude's choices: an
    optional hub module (`voice/server/src/usage.mjs`), on when Claude Swap is on the machine or `GOBLIN_USAGE_CMD`
    names a command, off and silent otherwise; it reads `claude-swap list --json` every 5 minutes and when a phone asks
    (at most once a minute), without a shell. Claude has no daily limit, so **today** is derived: the rise in each
    account's weekly percentage since local midnight, counted from the reset when the week resets, from readings kept
    a week in the hub's state folder (which also gives a 7-day row; a gap in readings is shared over its days by time). A "Claude usage" card tops the Dashboard whatever
    the project: per account its name (alias, else the email before the @; never the email or organization on the
    wire), plan, an "active" badge, 5-hour, weekly and today bars, per-model limits, reset countdowns, a tick where
    the week's pace would be, and "At this pace runs out …" in amber (red inside a day) when Claude Swap projects the
    week will not last; a refresh button. No source: no card. No sidebar chip.
    **Review the same day (2026-12-11, app 0.22.4), Claude's choices:** "today" starts at the phone's midnight (the
    app sends its time zone; the hub keeps the rise by the hour); the account in use is outlined and badged "in use";
    a reading that failed or is old is dimmed with its age in amber, and the account's trouble said plainly
    ("Signed out: run claude-swap login 2", "Login expires tomorrow 9am" from `loginExpiresAt`); a window whose reset
    has passed shows "reset since this reading" instead of an old number; 99.6 % shows 99 %, a little use "<1%"; under
    the account in use, Claude Swap's auto-switch point ("Auto-switches away at 90%"). The hub reads every minute (was
    5): Claude Swap only calls Anthropic when its own store says a reading is due, and the Remote Control check shares
    the run.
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
    releases thing went in from Kuzu"*. Claude proposed a Ship section in Ops (each project's open pull requests, their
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
