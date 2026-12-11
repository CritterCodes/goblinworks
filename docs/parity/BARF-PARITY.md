# Parity: the Goblinworks app against BARF

**Kind:** descriptive — the app against BARF, as of 2026-12-09.

The owner, 2026-12-09: *"I still don't think it quite exactly matches what we had in Barf and I don't think you're
taking parody [parity] as seriously as I am."* (DECISIONS 16.)

**The reference** is `CritterCodes/barf-app` (main, 2026-07-17; its whole history is the same shell), run locally on
2026-12-09 against a throwaway database with test messages and captured at a phone's size (Pixel 7) in dark and
light: [`barf/`](barf/). Sizes are read from its source (Tailwind classes; 1 rem = 16 px → dp). The native BARF Android
app (`CritterCodes/barf-voice`) adds the sessions list in the drawer; it is the second reference where noted.

**The method:** one row per thing BARF has. Each row says what BARF does, what Goblinworks does in its place, and
whether it is checked side by side on the emulator (✅ checked · ⬜ not yet · ➖ not applicable, with why).
A difference is allowed only with a reason written in the row.

## Mapping BARF's pages to Goblinworks

| BARF | Goblinworks | Why |
|---|---|---|
| PM Chat — the conversation with the PM | **Chat** — the active voice session as a conversation | Same role: the one you talk to. |
| Dashboard — stat tiles, applications, active tasks, live activity | **Dashboard** — tiles (sessions, working, new answers, projects), sessions, recent answers | Same role: the overview. |
| Work — active tasks | **Sessions** — every voice session, by project | What is running. |
| Review | **Projects** — the folders, new project, new session | Where new work starts. |
| Waiting for You | **Waiting for You** — sessions with an answer you haven't heard, or asking for you | Same role. |
| Ecosystem switcher | **Project switcher** | A project = a folder; it owns sessions. |
| Features, Codebase, Usage, Decisions, Search | not now | No counterpart yet; Usage could show Claude Swap's accounts later. |

## Changed by the owner after parity (2026-12-09, DECISIONS 17, app 0.7.0)

*"Maybe took parity too far but its ok, it looks great, but its the bottom nav and sidebar that arent what i expected."*
Rows **S4, S7, S8, S9 and S11** no longer follow BARF on purpose: the sidebar lists the **projects, each with its
sessions** ("+" for a new session on each project, "New project"), not BARF's page list; the bottom bar keeps **Chat,
Dashboard and Waiting** (the dev team's pages join it later). The look rows (cards, chat, header, colours, type) stay.
Chat now shows the session's real conversation from Claude's transcript.

## Result, 2026-12-09 (app 0.6.0)

Checked side by side on the emulator against the captured BARF screens (BARF left, Goblinworks right in each pair; the
screenshots showed private session names, so they are kept off the public repository). Found and fixed while checking: Dashboard bounced straight back to Chat (a row's tap action had
landed in its drawing slot, so it ran on every redraw — and sent switch commands; the row's parameters are now ordered
so that can't compile); bullets too tight; Material's panel icon mirrored the wrong way; light mode hid the status bar.
One deliberate difference: muted text is a little lighter than BARF's (#9A9A9A for 0.6 → #808080) because the owner
found 0.3.0 hard to read.

## The rows

### Shell

| # | BARF | Goblinworks | Status |
|---|---|---|---|
| S1 | Header: 56 dp, the panel icon (Lucide `PanelLeft`, 36 dp touch) at left, the page title (14 sp, medium, 80 % foreground) with an optional subtitle (muted); no other buttons | Same; the Chat header shows the session's name and project | ✅ — plus an "Open in Claude" icon on the Chat header (the conversation lives in the Claude app) |
| S2 | The sidebar opens as a **bottom sheet** on a phone, with a grab handle | Same | ✅ |
| S3 | Sidebar header: the Layers icon + "BARF" (semibold) + the panel icon at right, a divider under | Layers + "Goblinworks" + panel icon | ✅ — plus a connection dot |
| S4 | Ecosystem switcher: a 36 dp row, rounded 8, border, faint fill; Layers icon, name, `ChevronsUpDown`; a menu "Ecosystems" with a check on the current | Project switcher, the same, menu "Projects" + "New project" | ✅ |
| S5 | Group labels: small capitals, spaced ("OPERATE", "TOOLS"), muted | Same ("OPERATE", "SESSIONS", "TOOLS") | ✅ |
| S6 | Items: 18 dp icon + label (14 sp medium), no fill; the current page highlighted | Same | ✅ |
| S7 | OPERATE: Dashboard, PM Chat, Work, Review, Waiting for You, Features | Dashboard, Chat, Sessions, Projects, Waiting for You | ✅ |
| S8 | (native BARF) the project's sessions listed in the drawer, "New chat" | SESSIONS: the project's voice sessions (status dot), "New session" | ✅ |
| S9 | TOOLS: Codebase, Usage, Decisions, Settings, Search (Ctrl K) | Settings | ➖ Search is a keyboard shortcut; no counterpart for the others yet |
| S10 | Footer, divided: Notifications (toggle), Light mode (toggle), Sign out | Notifications, Light/Dark mode, Disconnect | ✅ |
| S11 | Bottom tab bar on every page: 5 tabs, 20 dp icon + 10 sp label, active = foreground, others muted, top border, translucent background | Dashboard, Chat, Sessions, Projects, Waiting | ✅ — plus a dot on Waiting when an answer is unheard |
| S12 | Toasts at the top, card-coloured | Errors as a top toast, not a dialog | ⬜ built, not yet seen on screen |

### Chat (BARF's PM chat)

| # | BARF | Goblinworks | Status |
|---|---|---|---|
| C1 | Empty: centred "What can I help with?" (bold, ~24 sp) and a muted line under | "What can I help with?" + "Talk through your glasses or type — <session> answers." | ✅ |
| C2 | Suggestion chips above the composer: rounded 12, border, card fill, muted text, side by side, scroll | "What's the status?", "What changed today?", "What needs me?" | ✅ |
| C3 | The owner's message: right, fits its text up to 80 %, rounded 16 (bottom-right 8), thin border, gradient secondary → muted, 14 × 8 dp padding, 13 sp, line height 1.65 | Same, for what you said or typed | ✅ |
| C4 | The PM's message: left, a 28 dp avatar (rounded 8, muted fill, thin ring, a sparkle icon), then the text full width, markdown (bold, bullets, code) | Same, for Claude's answers (the full text; the spoken summary when there is no more) | ✅ (bullet spacing matched after a fix: Compose trimmed the line height) |
| C5 | Working: the avatar with a shimmer "thinking" line | "Working…" under the avatar while the session works | ⬜ built, not seen (no session was working during the check) |
| C6 | Composer: rounded 16, thin border, card at 70 %, at least 96 dp tall, "Ask anything…" (35 % muted), a row of buttons at the bottom (attach image, send) | "Ask anything…", the **mic** (talk, same as a tap) and **send** | ✅ — mic and send in place of attach-image and send |
| C7 | Messages fade in | Same | ⬜ not built yet |

### Cards and lists (Dashboard, Work, Settings)

| # | BARF | Goblinworks | Status |
|---|---|---|---|
| K1 | Card: rounded 12, border 60 %, card fill; a header strip (16 × 12 dp, title 14 sp medium, a count pill) with a divider under | Same | ✅ |
| K2 | Empty card body: centred muted text ("Nothing yet", "No active tasks") | Same | ✅ |
| K3 | Stat tiles: 2 × 2, rounded 12, a big number, a muted label; numbers coloured when they mean something (blue = in flight) | Sessions, Working (amber), New answers (blue), Projects | ✅ |
| K4 | Rows in a card: rounded 12, border, 12 × 10 dp, title + muted second line | Session rows: name, project · status | ✅ |
| K5 | Settings sections: card with a header strip; small-capital section labels ("EXECUTION", "LIMITS"); label + control rows; a full-width primary button (light on dark) | Updates, Listening, Server, Battery test | ✅ (inputs softly filled like BARF after a fix) |
| K6 | Page with nothing: one muted centred line ("Nothing needs your attention.") and a subtitle in the header ("Nothing blocked") | Waiting for You, the same words | ✅ |

### Look

| # | BARF | Goblinworks | Status |
|---|---|---|---|
| L1 | Colours: shadcn neutral, BARF's OKLCH values (background 0.195, card 0.225, border 0.27, muted text 0.6 in dark) | Same values, converted | ✅ (0.4.0) |
| L2 | Font: Geist | Geist | ✅ (0.4.0) |
| L3 | Light and dark, following the system, with a toggle | Same | ✅ (status-bar icons follow the app's choice after a fix) |
| L4 | Icons: Lucide, 16–20 dp, thin strokes | Material outlined (Android has no Lucide set); the closest shapes: `ViewSidebar` for `PanelLeft`, `AutoAwesome` for the sparkle, `GridView` for `LayoutDashboard` … | ✅ — `ViewSidebar` mirrored so the panel is on the left like `PanelLeft` |
