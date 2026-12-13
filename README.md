# Goblinworks

**An open-source development system built around Claude Code, in optional pieces.** Talk to a live Claude Code session
through smart glasses or your phone. Hold every session to the same rules and docs. Run a dev team of sessions that
build while you answer their questions, and merge their pull requests, from your phone.

Each piece works alone. Take only the voice piece, only the harness, or all of it.

> **Status (2026-12-13): early, and in daily use by its author.** The voice piece and the app are used every day; the
> dev team's runner has built Goblinworks itself since 2026-12-13. Expect things to change quickly.
> [docs/READY.md](docs/READY.md) lists what is being built next.

## The pieces

| Piece | What it does today | Needs | Start here |
|---|---|---|---|
| **Voice** | Tap your glasses (or any Bluetooth headset), say something, and a live Claude Code session answers in your ears, with the full answer on your phone. Several sessions at once; Claude can speak first. The Android app is also the chat with every session, and home for the other pieces (below). | A Linux or macOS machine with Node 20+, Claude Code, tmux and Tailscale; an Android phone | [voice/server](voice/server/README.md) · [voice/android](voice/android/README.md) |
| **Harness** | The rules a session works under, as Claude Code hooks: no pushing to a protected branch, no merging its own pull requests, one heavy job at a time per machine, and a summary of where it stands when each session starts. It includes the **docs kit**: documents that say what kind they are, a numbered register of open questions, and a list of jobs ready to build, all checked automatically. | Node 20+, git, Claude Code | [harness](harness/README.md) |
| **Dev team** | A hub that takes build requests and serves a **questions board** (your projects' open questions, answered from your phone or an AI app). A **runner** on each building machine claims a request, builds it in its own worktree with a headless Claude Code session, and opens a pull request; it updates itself from a pinned copy of main. **Ship** shows each pull request with a plain "safe to merge" or what it waits on, and merges it from the app. | Node 20+, git, Claude Code, the GitHub CLI; a database is optional (MongoDB today; plain files work too) | [devteam](devteam/README.md) |
| **MCP** | One MCP server for every project on the hub, for AI apps and agents: go through the open questions one at a time and save your answers in your own words, file "build this", and ask how builds stand. Sign-in with the hub's tokens today; OAuth, for the Claude app's custom connectors, is being built. | Node 20+, a running hub; for apps, an HTTPS address (your own reverse proxy, or a free tunnel) | [mcp](mcp/README.md) |
| **The chief** (optional) | An always-on Claude Code session on a second machine, the owner's Chief of Staff (here called Bolin): alerts go to him first, sessions can tell him things, he writes a live line, a day log and morning and evening briefs, and he may ask sessions questions or put a plan in front of you to approve. | The voice hub, and a second machine that reaches it | [voice/server, *The chief*](voice/server/README.md#the-chief-optional-2026-12-12) · [the plan](docs/GOAL-CHIEF-OF-STAFF.md) |

How the pieces fit together: the voice piece is how you talk to the sessions; the MCP is how an AI app talks to the
hub; the harness is how every session behaves; the dev team decides which session builds what, keeps the questions
only you can answer in one place, and brings the pull requests to you to merge.

## What works, and what is beta

What the code does today (2026-12-13), each piece's README in full:

- **Voice and the app (0.29.2):** used daily by the author with Ray-Ban Meta glasses on Android. The app's home is a
  **world**: each project a room, each session a goblin coloured by what it is doing. Three buttons float over it:
  **Chat** (the selected session), **Bolin** (the chief: his chat, his day, his briefs) and **Ops** (what needs you
  across projects, then the project's Dashboard, Ship, Questions, Requests and Sessions). Swipe up on the bar for every
  project and session, Settings and Claude usage. Unsent words are kept per session; code blocks have a copy button.
  The phone has **its own key**: merging, approving and answering a session's permission prompt work only from it.
  *Beta:* Android only, side-loaded (you build the APK); the world's drawing is a placeholder; the glasses' battery
  test against the earlier app is not recorded.
- **Harness:** the guard's push rule was hardened over six reviews, each hole proven against a real remote. It is a
  seatbelt against a session in the same shell, **not a lock**: turn on branch protection for main on GitHub, as
  Goblinworks does.
- **Dev team:** requests, claims, worktrees, the usage pause, adoption after a restart, systemd's watchdog, the heavy
  turn, self-update with a way back, and a project's own settings in `.goblinworks/runner.json`. Live on Goblinworks
  since 2026-12-13: its requests 1 to 4 became pull requests 6, 8, 9 and 10. *Not built yet:* the merge queue, releases, the night shift and
  proposals ([GOAL-DEVTEAM](docs/GOAL-DEVTEAM.md)). Build sessions run as your own user, kept off your settings and
  secrets by a deny list and the guard; real sealing is a later job.
- **MCP:** seven tools over the hub's API, with the hub's tokens.
- **The chief:** the hub's side is here (his sign-in, tools and the app's tab). The glue on his own machine (his
  service, heartbeat and watcher) is not in the repository yet.

**Decided next** (in [docs/READY.md](docs/READY.md)): OAuth sign-in for the MCP and one event history on the hub
(DECISIONS 82), both being built by the runner; then the chief's goblin village as the app's world (DECISIONS 83).

## Try each piece alone

**Voice:**

```sh
git clone https://github.com/CritterCodes/goblinworks && cd goblinworks
cp .env.example .env                       # settings; .env is git-ignored
cd voice/server && npm install && npm run new-token
npm start                                  # the hub; see voice/server/README.md to run it as a service
```

Then build the Android app (`voice/android/build-apk.sh`, [voice/android](voice/android/README.md)), pair it with
`npm run pair`, and tap.

**Harness**, in any project: `node harness/bin/install-hooks.mjs <project folder>`; the docs kit alone:
`node harness/bin/docs.mjs init <project>` and `node harness/bin/docs.mjs check <project>`.

**Dev team:** the hub runs inside the voice hub today. Add a project and a runner, then file a request:
[devteam/README.md, *A new project, start to finish*](devteam/README.md#a-new-project-start-to-finish).

**MCP:** `cd mcp && npm install && npm start`, beside a running hub ([mcp/README.md](mcp/README.md)).

## Settings and secrets

All settings live in a git-ignored `.env` at the repository's root. [`.env.example`](.env.example) lists every setting
with a comment. Tokens are made by the tools (`npm run new-token`, `npm run pair`, `node devteam/bin/hub.mjs token
issue …`) and never committed.

## How this project is run

Goblinworks keeps its own decisions the way it asks you to keep yours:

- [docs/DECISIONS.md](docs/DECISIONS.md): each decision with its date and the owner's own words.
- [docs/OPEN-QUESTIONS.md](docs/OPEN-QUESTIONS.md): the questions still open.
- [docs/READY.md](docs/READY.md): the jobs that are decided and ready to build.
- [docs/README.md](docs/README.md): the rules the docs keep.

Every job is reviewed by a fresh Claude Code session before it counts as done, and its user docs are updated in the
same piece of work. Changes reach main only through pull requests (branch protection, DECISIONS 81).

## Licence

[MIT](LICENSE). The app's font, Geist, is under the SIL Open Font License ([its licence](voice/android/third_party/Geist-OFL.txt)).
The voice hub's channel-server idea comes from [VisionClaude](https://github.com/mrdulasolutions/visionclaude) (MIT).

Art: 3D models generated with Meshy (meshy.ai) on its free tier (`art/models/*.glb`, `art/rig/*`,
`voice/android/app/src/main/assets/bolin.glb`), then rigged and animated in Blender. The images in `art/reference/` are
AI-generated concept art.
