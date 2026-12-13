# Bolin the Goblin — the animation library

**Kind:** descriptive — the animation library as built, as of 2026-12-10 (its rules from DECISIONS 24, 31, 32).

Bolin is Goblinworks' mascot (DECISIONS 24, 31). The owner, 2026-12-10, gave this library (DECISIONS 32), in his words:
*"Bolin should be the living embodiment of whatever GoblinWorks is doing."* … *"Bolin's functional animations should be
driven by actual session events, not arbitrary timers. If Claude is working for 20 minutes without responding, Bolin
should still be working. If the connection drops, his animation should reflect that."*

## How he's built

- **Three layers** (owner): a **base state** (idle, working, sleeping, listening …), a **facial** layer (blink, smile,
  eye movement …) and **reactions** (wave, celebrate, adjust goggles …), so he can blink while working or wave while
  waiting without a clip for every combination.
- **Named Blender Actions, exported as named GLB animation clips** (owner). `art/rig/animate.py` holds each move as code;
  `art/rig/bake.py` bakes them into Actions and writes `art/rig/bolin.glb`. The app plays the GLB live in 3D, so layers
  can mix. (Until then, 0.10–0.15 play pre-rendered loops: fine for six moves, too heavy for a hundred.)
- **Driven by real events** (owner): each state comes from something the hub or the app knows, never a guess.

## Real events → Bolin (what drives each state)

| Event (where it comes from) | Bolin |
|---|---|
| Hub not reachable (app's connection) | disconnected → reconnecting while it retries; until those moves exist he dozes (the asleep clip and face, `core/Bolin.kt`, 2026-12-11), never the thinking clip, which would say Claude is working |
| Session's bridge not up (hub: `connected: false`) | connecting |
| Mic open (app: `listening`) | listening / voice_listening |
| Turn running (hub: UserPromptSubmit → Stop hooks) | working, refined by the tool in use ↓ |
| Tool in use (**new**: PreToolUse hook → hub) | Edit/Write: coding · Read: reading · Grep/Glob/WebSearch: searching · Bash: terminal; `git commit`: git_commit; `git merge`/`gh pr merge`: git_merge; a test command: testing · Task/Agent: agent_spawn · several at once: multitasking |
| Claude needs permission or input (**new**: Notification hook → hub) | needs_approval (raises his hand) / needs_input |
| Claude speaking (app: playback) | speaking |
| Turn ended with an answer | success; an answer you haven't heard: attention / wave |
| Turn ended in an error (Stop hook sees it) | error |
| On a call (app: conversation) | call_active |
| Nothing at all for a long while | sleeping (a real lack of events, not a timer over work) |
| You tap / pet him | tap_reaction / pet_reaction |

## What the current model can and can't do

The model is a Meshy mesh with a 19-bone rig and eyelids added (`art/rig/rig.py`).

- **Can:** body, head, ears, arms (one bone each for upper and lower arm), legs; eyelids (blink, wink, squint, sleepy,
  happy ^ ^); stretch (the wave). So: idle, listening, thinking (without a chin scratch), waiting, sleeping, waking,
  celebrate, failed, relieved-ish, greeting, goodbye, nod, head_shake, attention, peek, hide, emerge, hiccup, dance,
  trip, stretch, blink, double_blink, wink_left, wink_right, focused, ear_twitch.
- **Needs props** (modelled and attached to a hand): laptop, magnifying glass, book, notebook, hammer, gear, cable,
  phone, mug, gem, console.
- **Needs a hand rig** (the hand is one piece, no finger bones): thumbs-up, pointing, a raised index finger, scratching,
  holding props properly.
- **Needs face rework** (his eyes and mouth are painted on): mouth movement while speaking, smile/grin/laugh/frown,
  surprised mouth, eyebrows, eye glances (look_left …), eye roll. Real eyes and a mouth with shape keys mean rebuilding
  the head's front.

## Phases (the owner's order) and status

**Phase 1 — Essential:** idle ✓ · blink ✓ · thinking ✓ (no chin scratch yet: hand rig) · working (needs the laptop
prop) · listening · speaking (gestures now; the mouth needs face rework) · success (thumbs-up needs the hand rig; a
cheer meanwhile) · error · sleeping ✓ · greeting ✓ (the wave, DECISIONS 31).

**Phase 2 — Interactive:** peek · hide · attention · needs approval · disconnected · reconnecting · tap reaction ✓ (hop,
wink) · adjust goggles.

**Phase 3 — Personality:** coffee · dancing · yawning · juggling gears · pet reaction · random idle behaviours.

## The full library (the owner's list, 2026-12-10)

**Core session:** idle, listening, thinking, working, coding, searching, reading, writing, building, debugging,
speaking, waiting, loading, connecting, reconnecting, disconnected, sleeping, waking (once).

**Task outcomes:** success (thumbs-up), celebrate, victory_dance, task_complete (dusts off hands), error (startled),
failed (drops shoulders), confused, warning (index finger), needs_approval (raises hand), needs_input (shrug, palms
up), blocked (can't turn a gear), retrying (rolls up sleeves), cancelled (puts tools away), relieved (wipes brow).

**Facial (independent of the body):** blink, double_blink, wink_left, wink_right, smile, grin, laugh, surprised, sad,
angry, focused, skeptical, embarrassed, yawn, look_left, look_right, look_up, look_down, eye_roll, ear_twitch.

**User interactions:** greeting, goodbye, nod, head_shake, point_up / down / left / right, tap_reaction, pet_reaction,
tickle, drag_reaction, drop_reaction, peek, hide, emerge, knock, attention (waves both hands).

**Voice and call:** call_incoming, call_answer, call_active, call_end, voice_listening (hand cupped to ear),
voice_muted (covers mouth), voice_processing, voice_speaking.

**Personality / easter eggs (random in idle):** adjust_goggles, polish_goggles, drink_coffee, coffee_spill, stretch,
sneeze, hiccup, juggle_gears, inspect_gem, eat_snack, trip, sneak, dance, flex, meditate, daydream, bored, play_game,
self_repair, polish_screen.

**App-specific:** health_check, deploying, git_commit, git_merge, reviewing_pr, terminal, file_editing, downloading,
uploading, testing, tests_passed, tests_failed, server_down, server_restored, agent_spawn, multitasking.
