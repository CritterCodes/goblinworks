# Goblinworks

**An open-source development system built around Claude Code, in optional pieces.** Talk to a live Claude Code session
through smart glasses. Hold every session to the same rules and docs. Run a dev team of sessions that build around the
clock while you answer their questions from your phone.

Each piece works alone. Take only the voice piece, only the harness, or all of it.

> **Status: early, and in daily use by its author.** Goblinworks is built by Claude Code sessions working under these
> same rules. Expect it to change quickly. [docs/READY.md](docs/READY.md) lists what is being built next.

## The pieces

| Piece | What it does | Needs | Start here |
|---|---|---|---|
| **Voice** | Tap your glasses (or any Bluetooth headset), say something, and a live Claude Code session answers in your ears, with the full answer on your phone. It runs several sessions at once, and Claude can speak first. | A Linux or macOS machine with Node 20+, Claude Code, tmux and Tailscale; an Android phone | [voice/server](voice/server/README.md) · [voice/android](voice/android/README.md) |
| **Harness** | The rules a session works under, as Claude Code hooks: no pushing to main, no merging its own pull requests, one heavy job at a time, and a summary of where it stands when each session starts. It includes the **docs kit**: documents that say what kind they are, a numbered register of open questions, and a list of jobs ready to build, all checked automatically. | Node 20+, git, Claude Code | [harness](harness/README.md) |
| **Dev team** | A hub that takes build requests and serves a **questions board**: your projects' open questions, which you answer from your phone or an AI app, and which a session then writes into the docs. Runners on any of your machines build what is ready. | Node 20+; a database is optional (MongoDB today; plain files work too) | [devteam](devteam/README.md) |
| **MCP** | One MCP server for every project on the hub, for AI apps and agents: go through the open questions one at a time and save your answers in your own words, file "build this", and ask how builds stand. Sign-in with the hub's tokens today; OAuth for the Claude app's custom connectors is next. | Node 20+, a running hub; for apps, an HTTPS address (your own reverse proxy, or a free tunnel) | [mcp](mcp/README.md) |

How the pieces fit together: the voice piece is how you talk to the sessions; the MCP is how an AI app talks to the hub; the harness is how every session behaves;
the dev team decides which session builds what, and keeps the questions only you can answer in one place.

## Quick start (voice)

```sh
git clone https://github.com/CritterCodes/goblinworks && cd goblinworks
cp .env.example .env                       # settings; .env is git-ignored
cd voice/server && npm install && npm run new-token
npm start                                  # the hub; see voice/server/README.md to run it as a service
```

Then build the Android app ([voice/android](voice/android/README.md)), pair it with the hub, and tap.

## Settings and secrets

All settings live in a git-ignored `.env` at the repository's root. [`.env.example`](.env.example) lists every setting
with a comment. Tokens are made by the tools (`npm run new-token`, `node devteam/bin/hub.mjs token issue …`) and never
committed.

## How this project is run

Goblinworks keeps its own decisions the way it asks you to keep yours:

- [docs/DECISIONS.md](docs/DECISIONS.md): each decision with its date and the owner's own words.
- [docs/OPEN-QUESTIONS.md](docs/OPEN-QUESTIONS.md): the questions still open.
- [docs/READY.md](docs/READY.md): the jobs that are decided and ready to build.
- [docs/README.md](docs/README.md): the rules the docs keep.

Every job is reviewed by a fresh Claude Code session before it counts as done, and its user docs are updated in the
same piece of work.

## Licence

[MIT](LICENSE). The app's font, Geist, is under the SIL Open Font License ([its licence](voice/android/third_party/Geist-OFL.txt)).
The voice hub's channel-server idea comes from [VisionClaude](https://github.com/mrdulasolutions/visionclaude) (MIT).

Art: 3D models generated with Meshy (meshy.ai) on its free tier (`art/models/*.glb`, `art/rig/*`,
`voice/android/app/src/main/assets/bolin.glb`), then rigged and animated in Blender. The images in `art/reference/` are
AI-generated concept art.
