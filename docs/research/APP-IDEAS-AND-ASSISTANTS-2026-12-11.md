# App ideas for every day, and what a "true assistant" Bolin would take

**Kind:** proposed (research), as of 2026-12-11. **By:** Claude, in the cheap ideas run the owner asked for in
[DECISIONS 61](../DECISIONS.md). Nothing here is decided: every idea, design and size is Claude's proposal. Facts about
this repo name a path; facts about other products name a public source, and say when only press coverage backs them.

**Why this exists.** The owner, 2026-12-11, by voice (DECISIONS 61): *"Some cheap stuff that would make the app more
useful, surrounding my development: not the glasses but the general app uses, the chat, and the dashboard"*, and: *"I'm
also curious to know more about how Muse, Dot, Duet, and Grok bots all work and if we could ever build our own that works
on our Claude subscription … If Bolin was a true assistant … always doing something, making calls, and running the Goblin
Works … managing usage … what actually goes into having something like that."*

---

## Part 1 — Cheap ideas for the app, day to day

**What is there today** (read 2026-12-11 from `voice/android/README.md`, `voice/server/README.md` and
`voice/android/.../MainActivity.kt`): three tabs (Chat, Dashboard, Waiting); a sidebar of sessions grouped by project;
one chat list per session kept by the hub, with search across sessions, a "New" line, day dividers, folded tool lines,
code blocks, Stop, held typed words, and up to 6 pictures picked from the gallery (`voice/server/src/uploads.mjs`);
three fixed starter chips shown only on an empty chat (`Suggestions()`); permission and question cards with buttons;
answers as `MessagingStyle` notifications with inline Reply; a Dashboard with the Claude usage card, four tiles
(Sessions, Working, New answers, Uncommitted), the branch and last commits, the sessions and six recent answers.
IDEAS 5–11 (glasses state, photos, hold-to-call, notifications, wake word, reconnect, usage shares) are not repeated.

**Ranked** by value to someone running several Claude Code sessions from a phone all day. Size: S ≈ an evening,
M ≈ a day or two, L ≈ several days. "Today's hub" means it needs no runner or dev team (both parked).

| # | Idea (one line) | Why it helps him | Size | Needs |
|---|---|---|---|---|
| 1 | **Quick-reply chips under the last answer**: *Continue*, *Yes, do it*, *Run the tests*, *Commit and push*, *Shorter please*, plus his own saved prompts (Settings → Quick replies; long-press a sent message → *Save as quick reply*) | Most of his turns are one of a dozen phrases; typing them on a phone is the slowest part of the day. Today's chips only show on an empty chat | S | Today's hub (the chips call `sendText`) |
| 2 | **"What is each session doing" line** in the sidebar and the Dashboard's Sessions card: *Editing code · 4 min*, *Waiting on you (OK to run npm test) · 12 min*, *Idle since 10:41*, *Last: "Tests pass, pushed."* | He sees at a glance which session needs him and which is stuck, without opening each. The hub already knows the tool in use (PreToolUse hook), prompts and the last answer | S | Today's hub (data is there; a time-since and a last-line field) |
| 3 | **Share to Goblinworks** from any app (text, link, screenshot, up to 6 images): a sheet picks the session, adds his words, sends | A crash screenshot, a GitHub link, an error text from another app reach the right session in two taps. Uploads already exist; only the Android share target is missing | S–M | Today's hub |
| 4 | **"Changed in this turn" card** after each turn: files touched with +/− counts; tap for the diff, coloured, scrollable | He can review what Claude did from the phone instead of trusting a summary. The hub runs git already (`projectinfo.mjs`); diff the worktree at the turn's start and end (Stop hook) | M | Today's hub |
| 5 | **Needs-me filter and unread counts** in the sidebar: chips *Needs me · Working · Idle*, a count per session, *Mark all read* | With five sessions, the dot alone doesn't say how much is waiting or where | S | Today's hub |
| 6 | **Per-turn cost line** under each answer: *≈ 38k tokens · Opus · 5-hour +2 %* | He is near his weekly limit (DECISIONS 61); seeing which kind of turn is expensive teaches him where usage goes. Transcripts record each message's tokens; the usage readings give the % rise | M | Today's hub (transcript + `usage.mjs`) |
| 7 | **Notification groups and channels**: one group summary (*3 sessions answered*), and separate channels for answers, prompts and "turn finished" so he sets each one's sound in Android | Today every session is its own conversation; on a busy day the shade fills. Channels let Android's own settings do quiet hours per kind | S | App only |
| 8 | **Home-screen widget** (Glance): each session's state line and the in-use account's 5-hour and weekly bars; tap opens that chat | The state of the system without opening the app; usage he can watch all day | M | Today's hub |
| 9 | **Star a message**, and a *Starred* list across sessions (in search, a filter) | Decisions, commands and answers he will need again get lost in long chats | S–M | Today's hub (a star kept per item id) |
| 10 | **Voice note in the chat box**: hold the mic, speak, see the words, edit, send (Android's own recogniser; no glasses) | Talking is faster than typing on a phone even without glasses, and he can fix a mis-heard word before it goes | S–M | App only |
| 11 | **Command palette**: typing `/` lists the session's slash commands and skills (read by the hub from `.claude/commands`, skills, plugins); `/compact`, `/model`, `/cost` with one tap | Session housekeeping from the phone; `/compact` before a long job saves usage. `/clear` and similar get a confirm | M | Today's hub |
| 12 | **Message actions**: *Copy*, *Read aloud*, *Send to another session*, *Edit and resend* my last message | Moves context between sessions (a plan from one to a builder in another) without copy-paste | S | Today's hub |
| 13 | **"While you were away" digest** at the top of the Dashboard when he opens the app after an hour: per session, answers, commits, prompts that waited, usage used | One screen instead of scrolling five chats after a break. No model needed: the hub counts what it already logged | S–M | Today's hub |
| 14 | **Quick Settings tiles**: *Quiet* on/off and *Talk to <session>* | Quiet mode in one swipe from any app, e.g. walking into a meeting | S | App only |
| 15 | **Night-shift and queue cards** on the Dashboard (what ran, what waits for him, proposals) | The Dashboard was always meant to fill out as the dev team is ported (comment in `DashboardPage()`) | M | Runner / dev team (parked) |

**Claude's pick for a first small batch** (if the owner wants one when building resumes): 1, 2, 5 and 7 — all S,
together about two evenings, all on today's hub, and all aimed at "which session needs me and how do I answer fast".

---

## Part 2 — Companion assistants, and a "true assistant" Bolin

### 2.1 Which products the names mean

The names are ambiguous; this is Claude's reading of them, checked by search on 2026-12-11.

- **Dot** — two products. **Dot by New Computer** (the brief's): a companion app launched June 2024, **shut down on
  2025-10-05** ([TechCrunch, 2025-09-05](https://techcrunch.com/2025/09/05/personalized-ai-companion-app-dot-is-shutting-down)).
  **OpenAI's "Dots"**: an always-on personal agent in ChatGPT, reported as announced 2026-09-29 and spreading to Plus in
  December ([Android Headlines, 2026-12](https://androidheadlines.com/2026/12/openai-chatgpt-dots-plus-mobile-app-update.html)).
  Press now names "Dots, Muse and Duet" together, so the owner may have meant OpenAI's. Both are covered; OpenAI's
  only thinly — **no primary OpenAI page was found in this run**.
- **Muse** — **Meta Muse**, a personal AI agent launched 2026-09 ([Meta's announcement](https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/)).
  (A small Product Hunt startup also uses the name; not covered.)
- **Duet** — **Claude Duet**, Anthropic's proactive agent, research preview from 2026-10-21. Not Google's 2023
  "Duet AI" for Workspace. **Anthropic's own announcement page was not found in this run**; facts below come from
  press that quotes it ([9to5Mac](https://9to5mac.com/2026/10/21/anthropic-takes-on-chatgpt-dots-and-meta-muse-with-claude-duet/),
  [9to5Google](https://9to5google.com/2026/10/21/claude-duet-anthropic-ai-agent-waitlist)).
- **Grok companions** — xAI's animated characters in the Grok app (Ani, Rudy and others), from 2025-07.

### 2.2 How they work

| | Memory | Proactivity | Persona | Tools and actions | Voice | Price and model |
|---|---|---|---|---|---|---|
| **Dot (New Computer, closed)** | Long-term memory of everything said; learned preferences over time; memory rebuilt once before launch ([Fast Company](https://fastcompany.com/91142350/dot-an-ai-companion-app-designed-by-an-apple-alum-launches-in-the-app-store), [TechCrunch 2024](https://techcrunch.com/2024/06/21/dots-ai-really-really-wants-to-get-to-know-you)) | Occasional unprompted "gifts" after "thinking about you"; nudges toward next steps | A warm friend-like companion; the core of the product | Few: chat, reminders; routed questions to different models | Not central (text app) | Reported free with limits, $12/month unlimited (unverified); iPhone only; ~24.5k downloads reported at closing |
| **OpenAI Dots** | Not found in this run (ChatGPT's general memory exists: [OpenAI help](https://help.openai.com/en/articles/6825453-memory-in-chatgpt)) | "Always-on"; predecessor ChatGPT Pulse (2025) sent a daily briefing from past chats and connected apps ([Axios](https://www.axios.com/2025/09/25/chatgpt-prompts-you-pulse-openai)) | Not found | Builds on ChatGPT agent (its own computer, browser, connectors) | ChatGPT voice exists; Dots' use of it not verified | **Conflicting reports** ($20 Plus vs tiers up to $500); unverified |
| **Meta Muse** | Remembers "details that person only mentioned once"; you can tell it to forget; one secondary source says memory is visible as files like `MEMORY.md` ([Built In](https://builtin.com/articles/meta-muse)) — **not in Meta's own page** | Keeps working after the app closes in its own VM; "comes back when something changes or when it needs approval"; unprompted suggestions; reportedly reacts to schedules and events and decides whether a result deserves a notification | Not described | Sends email, books travel, browses, fills forms, negotiates; pays with one-time Link cards. A separate **Sentinel** agent must approve anything that reaches the internet; asks before sending or buying; audit trail | Messaging (app, WhatsApp); glasses "coming soon" | "Muse Spark" model; free for most use, paid plans (one secondary source: free / $20 / $100 by tokens per week, unverified) |
| **Claude Duet** | The same memories, skills and connectors as Claude; searches past chats; one main thread plus topic channels sharing memory | Each morning reviews email and calendar, picks what needs attention, starts drafts; follows up quiet threads; checks connected accounts **every few hours, not continuously** (one report) | "Message it like a person"; no separate persona | Connectors, a cloud browser, plugins; Tasks and Make tabs; Stripe invoices, Link / Shop Pay with approval. **Asks before sending, paying, signing or deleting**; only the user marks a task finished; trading and money transfers blocked | Type or record voice messages | Opus 5.5 (reported); Pro and Max, US, waitlist, no extra charge; **background work counts toward the plan's limits** and can reach them "sooner than with chat alone" |
| **Grok companions** | Press says they remember across chats ([Decrypt](https://decrypt.co/330097/artificial-gooning-intelligence-elon-musk-xai-waifu-companions-grok)); **xAI's own docs not found** | Not a proactive agent: they answer when spoken to (plus a relationship "level" in the app, per press) | The whole product: 3D animated characters with set personalities; pre-made animations chosen to fit the talk; adult modes drew safety criticism ([Engadget](https://www.engadget.com/ai/groks-ai-chatbot-now-includes-companions-for-you-to-romance-133017601.html)) | None beyond chat | Voice-first, expressive | SuperGrok $30/month at launch (2025-07); Heavy $300; current state not verified |

**What they share** (Claude's reading): (1) **memory as a curated store**, not the raw chat — facts, preferences and open
loops written down and searchable, which the user can see and correct; (2) **proactivity on a schedule plus triggers**:
a periodic check (morning, every few hours) and events from connected apps, with a judgement step that decides whether
something is worth a notification; (3) **a sandbox of their own** (a VM) so work continues with the app closed; (4)
**a permission tier**: read and draft alone, ask before anything that leaves the box or costs money, some things never;
(5) **background work costs the same usage** as chat. Grok's companions show the other side: persona, voice and
animation without agency — close to what Bolin the mascot is today (`docs/BOLIN.md`).

### 2.3 Using a Claude subscription for this: what Anthropic's terms say (read 2026-12-11)

From [Claude Code: Legal and compliance](https://code.claude.com/docs/en/legal-and-compliance) and the
[Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview):

- Pro, Max and Ultra use is under the [Consumer Terms](https://www.anthropic.com/legal/consumer-terms), and
  *"Advertised usage limits for Pro, Max, and Ultra plans assume ordinary, individual usage of Claude Code and the Agent
  SDK."*
- *"OAuth authentication is intended exclusively for purchasers of Claude … subscription plans and is designed to support
  ordinary use of Claude Code and other native Anthropic applications."*
- *"Developers building products or services … including those using the Agent SDK, should use API key authentication
  … Anthropic does not permit third-party developers to offer Claude.ai login into their own applications, or to route
  requests through Free, Pro, Max, or Ultra plan credentials on behalf of their users. Moreover, developers may not
  collect, store, or intermediate Claude.ai credentials or session tokens."* The Agent SDK page repeats: *"Unless
  previously approved, Anthropic does not allow third party developers to offer claude.ai login or rate limits for their
  products, including agents built on the Claude Agent SDK."*
- It does **not** prevent *"an end user from signing in to the unmodified Claude Code binary with their own Claude
  subscription"*.

**What that means here** (Claude's reading, not legal advice):

- **Clearly allowed:** the owner running the **unmodified `claude` CLI**, signed in with his own subscription, on his
  own machine, for his own work — interactive in tmux (as the hub does today) or headless (`claude -p`). Each
  Goblinworks user signs in to their own Claude Code themselves; Goblinworks never touches the login.
- **Not allowed:** Goblinworks offering a Claude.ai sign-in, or holding or passing subscription tokens for its users.
- **Unclear — ask Anthropic before relying on it:** (a) the owner's own Agent SDK program on his own subscription:
  the limits line names the Agent SDK under individual use, but the SDK pages say to use an API key; (b) whether an
  always-on, event-driven agent still counts as "ordinary, individual usage" (Anthropic's own Duet does this on the
  subscription, which suggests personal proactive use is in bounds, but that is their product); (c) Claude Swap moving
  one person's sessions between their own accounts — the rule against storing session tokens is aimed at developers
  serving users, and nothing found speaks to this case. **Safest design:** Bolin runs on the `claude` CLI (headless or
  tmux), never the Agent SDK on OAuth; an API key stays an option for anyone who wants the SDK.

### 2.4 The realistic design: Bolin, an always-on assistant on BenchGoblin

**What he would do:** watch the sessions, the usage (Claude Swap), the queues and the night shift; act alone within
written limits; reach the owner by voice or notification only when it matters; and remember.

**The one big idea (Claude's): most of "always on" needs no model.** A small deterministic watcher in the hub sees every
event and applies rules for free; the model is woken only when judgement or words are needed, and a big model only to
act. That is what keeps it cheap on a subscription that is already near its weekly limit.

```
 hub events ──► watcher (no model, every event, free)
                 │  rule hit, or "worth a look"
                 ▼
               triage: claude -p, small model, short memory, ~1 short turn
                 │  "act" / "tell him" / "note it" / "nothing"
                 ▼
               Bolin's session: claude, bigger model, tools, memory files
                 │
                 ├─► the app: a chat "Bolin", a notification, or a spoken line in the glasses
                 └─► actions on the allow-list (and asks for the rest)
```

**The pieces:**

1. **An event feed from the hub** (M). The hub already knows almost everything: session up/down and working/idle,
   the tool in use, prompts waiting, turn ends and errors (Stop hook), usage readings and pace, crash reports, the
   outbox. Write them as one append-only `events.jsonl` in the state folder (`{ts, kind, session, data}`), and offer
   them over the existing WebSocket. Later the runner and night shift post to the same feed.
2. **The watcher** (S–M): rules in code, e.g. *a prompt waiting > 10 min*, *weekly pace red*, *a session down that
   was working*, *a crash saved*, *night shift finished*, *five-hour window reset*. Each rule says: notify directly
   (no model), or wake triage. Quiet hours and the call state (DECISIONS 56) respected here, once.
3. **Heartbeat and schedule** (S): the watcher ticks every minute (no tokens). Model wakes: on rule hits, plus a
   morning and evening brief, plus at most one "look around" every few hours (Duet's reported cadence) — and a hard
   daily cap of wakes. A systemd timer or the hub's own timer starts them; no cloud scheduler is needed (Claude Code's
   cloud scheduled tasks run off the machine and can't see BenchGoblin).
4. **Long-running session vs headless runs** — Claude's recommendation: **both, by job.**
   - *Triage and briefs*: headless `claude -p --model <small> --output-format json` with a short prompt, the new
     events and `MEMORY.md`; no conversation kept. Cheap, can't drift, easy to cap.
   - *Bolin himself*: one Claude Code session named `bolin`, launched by the hub like any voice session, so the owner
     can talk to him in the app and the glasses for free with today's code. It is woken by a typed message from the
     watcher (`[event] …`). Its context is kept small by `/compact` or a fresh start every day, with the memory files
     carrying what matters.
   - *Agent SDK*: not needed, and its subscription status is unclear (2.3). Only if someone wants an API-key Bolin.
5. **Memory files** (S), in a git-ignored `bolin/` folder (Muse and Claude Code's auto-memory use the same shape):
   `MEMORY.md` (a short index, always loaded), `owner.md` (how he likes to be told things), `rules.md` (**what Bolin
   may do alone — written only from the owner's decisions**), `open-loops.md` (what he is watching and until when),
   `journal/2026-12-11.md` (what happened and what he did, one line each). Bolin writes the journal and loops; he
   proposes changes to `rules.md` but never writes it.
6. **Guardrails and the human in the loop** (Claude's proposal; every line is for the owner to decide):

   | Alone | Asks first (a card with Approve / Deny, never by voice — DECISIONS 56) | Never |
   |---|---|---|
   | Read anything in the projects, the feed, usage; write his journal and loops; summarise; notify; speak a line | Pause or resume a runner; switch the account in use; restart a hub or a session (checking `inCall` first); push, merge, open a PR; spend money; call anyone | Answer another session's permission prompt; touch secrets or `.env`; message or call anyone but the owner; change `rules.md`; work around a usage limit |

   Every action goes in the journal and in Bolin's chat; one switch in the app (and `bolin off` by voice) stops him.
   Two known traps: an assistant that "manages usage" must count **its own** usage first (it stops itself before
   anything else when pace is red), and an assistant that notifies too often is turned off — Duet's reviewers already
   say it "might misjudge what's urgent".
7. **"Making calls"** — two different things:
   - **Bolin calling the owner** (S–M, free): the app already has a call mode. A "call" can be a full-screen,
     ringing notification for the few things that are urgent (a red usage pace before a long night run, a hub down),
     answered into a voice call with Bolin. Nothing new to pay for, nothing public.
   - **Real phone calls** (L, optional): a telephony API such as Twilio — a number about $1.15/month, US outbound about
     $0.014/min, plus ConversationRelay (its speech-to-text and text-to-speech) about $0.07/min
     ([Twilio voice pricing](https://www.twilio.com/en-us/voice/pricing/us),
     [Conversations pricing](https://twilio.com/en-us/products/conversational-ai/pricing); search snippets, as of
     2026-10, not checked in full), so roughly **$0.09/min** before the model. Costs that matter more: a public
     webhook (BenchGoblin is reachable only over Tailscale — a tunnel would expose it), **latency** (a Claude Code turn
     takes seconds to minutes; a phone call needs an answer in about a second, so the live talk would need a faster
     model path than Claude Code), and **law and trust**: calling other people with an AI voice brings consent and
     disclosure rules (in the US the FCC ruled in 2024 that AI-generated voices fall under the TCPA's robocall rules;
     Claude's memory, not re-checked in this run), and a wrong call cannot be taken back. Claude's advice: calls to the
     owner only, through the app, until there is a real need.
8. **Usage cost** (Claude's estimates; to be measured, not trusted): the watcher is free; a small-model triage turn
   with a short prompt is a few thousand tokens; a brief with git logs, tens of thousands; an acting turn on a big model,
   like any session turn. With a cap of, say, 20 triages and 2 briefs a day, Bolin should be a small share of a Max
   week — but Duet's own warning (background work reaches the limits sooner) applies. Measure it the way IDEAS 11
   proposes (tokens per session from the transcripts) and show Bolin's own line on the usage card.

### 2.5 A phased path, smallest useful first

| Phase | What | Size | The owner decides |
|---|---|---|---|
| 0 | Whether Bolin-the-assistant is part of the voice piece or the dev-team piece, and whether it carries the mascot's name | — | Name and home; one question at a time |
| 1 | **Event feed + rule-only alerts** (no model): prompt waiting too long, pace red, session or hub down, crash, five-hour reset. Shown as a "Bolin" notification channel and a short spoken line | S–M | Which events, quiet hours, which may speak in the glasses |
| 2 | **Morning and evening brief**: one headless run, small model, from the feed and git; a chat item and one spoken sentence | S–M | Times, model, length; whether he wants it at all |
| 3 | **Bolin as a session with memory**: the `bolin` session, memory files, woken by triage; he can be asked "what happened overnight?" and keeps open loops | M | The memory layout; the daily cap of wakes |
| 4 | **Acting alone within `rules.md`**: e.g. pause the runner when pace is red, resume after the reset; restart a crashed session (with `inCall`) | M–L, **needs the runner** (parked) | The allow-list, line by line |
| 5 | **Ring the owner** through the app for urgent things | S–M | What counts as urgent |
| 6 | Real phone calls (optional) | L | Whether ever; a budget; to whom |

**Honest effort and risk** (Claude's): phases 1–2 are a few days on today's hub and low risk — rules and one headless
call. Phase 3 is where the design is proven or not: a session that runs for weeks drifts, and memory files go stale
unless something prunes them. Phase 4 is the real "assistant" and depends on the parked runner; it is also where a
mistake costs most, which is why every action starts on the "asks first" side. Before phase 3, the subscription
questions in 2.3 should be put to Anthropic.

---

## Sources

- This repo: `voice/android/README.md`, `voice/server/README.md`, `voice/android/app/src/main/java/dev/crittercodes/goblinworks/voice/MainActivity.kt`,
  `voice/server/src/uploads.mjs`, `docs/IDEAS.md`, `docs/BOLIN.md`, `docs/DECISIONS.md` 56, 59–61.
- Anthropic: [Claude Code legal and compliance](https://code.claude.com/docs/en/legal-and-compliance),
  [Agent SDK overview](https://code.claude.com/docs/en/agent-sdk/overview),
  [Consumer Terms](https://www.anthropic.com/legal/consumer-terms).
- Duet (press): [9to5Mac](https://9to5mac.com/2026/10/21/anthropic-takes-on-chatgpt-dots-and-meta-muse-with-claude-duet/),
  [9to5Google](https://9to5google.com/2026/10/21/claude-duet-anthropic-ai-agent-waitlist),
  [Android Central](https://www.androidcentral.com/apps-software/ai/anthropics-claude-duet-wants-to-do-your-job-while-youre-offline).
- Muse: [Meta](https://about.fb.com/news/2026/09/introducing-muse-personal-ai-agent/), [Built In](https://builtin.com/articles/meta-muse).
- Dot: [Fast Company](https://fastcompany.com/91142350/dot-an-ai-companion-app-designed-by-an-apple-alum-launches-in-the-app-store),
  [TechCrunch 2024](https://techcrunch.com/2024/06/21/dots-ai-really-really-wants-to-get-to-know-you),
  [TechCrunch 2025 (closing)](https://techcrunch.com/2025/09/05/personalized-ai-companion-app-dot-is-shutting-down).
- OpenAI: [Android Headlines on Dots](https://androidheadlines.com/2026/12/openai-chatgpt-dots-plus-mobile-app-update.html),
  [Axios on Pulse](https://www.axios.com/2025/09/25/chatgpt-prompts-you-pulse-openai).
- Grok: [Engadget](https://www.engadget.com/ai/groks-ai-chatbot-now-includes-companions-for-you-to-romance-133017601.html),
  [Decrypt](https://decrypt.co/330097/artificial-gooning-intelligence-elon-musk-xai-waifu-companions-grok).
- Twilio: [Voice pricing (US)](https://www.twilio.com/en-us/voice/pricing/us),
  [Conversations pricing](https://twilio.com/en-us/products/conversational-ai/pricing).
