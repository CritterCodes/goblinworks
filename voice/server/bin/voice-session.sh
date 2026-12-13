#!/usr/bin/env bash
# One voice session: a tmux session gv-<name> running `claude` in the session's project folder, with Remote Control
# on, its bridge to the hub (the goblin-voice MCP server), and hooks that tell the hub when a turn starts and speak
# its answer when it ends. The hub (src/hubd.mjs) starts and stops sessions; you can too:
#   voice-session.sh start|stop|status|attach <name>
#   voice-session.sh list-conversations [folder]      the folder's conversations: id · last active · title
# `run <name>` is what tmux runs: claude in a loop, resuming the same conversation after a crash or restart.
# Settings: the repo's .env (see .env.example); the session's folder and state come from the hub.
set -euo pipefail

HERE="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SERVER_DIR="$(dirname "$HERE")"
REPO_DIR="$(cd "$SERVER_DIR/../.." && pwd)"
ENV_FILE="${GOBLIN_VOICE_ENV:-$REPO_DIR/.env}"

# Read only our own keys from .env, without running it as shell.
if [[ -f "$ENV_FILE" ]]; then
  while IFS='=' read -r key value; do
    [[ "$key" =~ ^GOBLIN_[A-Z_]+$ ]] || continue
    [[ -n "${!key:-}" ]] && continue
    value="${value%\"}"; value="${value#\"}"
    export "$key=$value"
  done < "$ENV_FILE"
fi

CMD="${1:-}"
NAME="${2:-${GOBLIN_VOICE_SESSION_NAME:-}}"
STATE_ROOT="${GOBLIN_VOICE_STATE_DIR:-${XDG_STATE_HOME:-$HOME/.local/state}/goblinworks-voice}"
TMUX_BIN="${GOBLIN_VOICE_TMUX:-$(command -v tmux || echo "$HOME/.local/bin/tmux")}"
NODE_BIN="${GOBLIN_VOICE_NODE:-$(command -v node)}"
CLAUDE_BIN="${GOBLIN_VOICE_CLAUDE:-$(command -v claude)}"
ALLOWED_TOOLS="${GOBLIN_VOICE_ALLOWED_TOOLS:-mcp__goblin-voice__reply,mcp__goblin-voice__tell_bolin,mcp__goblin-voice__ask_session,mcp__goblin-voice__propose_to_session,mcp__goblin-voice__sessions_now,mcp__goblin-voice__nudge_session,mcp__goblin-voice__note_day,mcp__goblin-voice__brief,mcp__goblin-voice__usage}"
EXTRA_ARGS="${GOBLIN_VOICE_CLAUDE_ARGS:-}"
DELIVERY="${GOBLIN_VOICE_DELIVERY:-channel}"
REMOTE_CONTROL="${GOBLIN_VOICE_REMOTE_CONTROL:-true}"

# Where Claude Code keeps a conversation's transcript: ~/.claude/projects/<folder with / and . as ->/<id>.jsonl
transcript_of() { echo "$HOME/.claude/projects/$(sed 's#[/.]#-#g' <<<"$1")/$2.jsonl"; }

session_vars() {
  [[ -n "$NAME" ]] || { echo "which session? ($0 $CMD <name>)" >&2; exit 2; }
  # A session's own folders come from its name. Settings for one session in the environment count only when they
  # name this session: a voice session that runs this launcher for another passes its own on by inheritance, and
  # taking them started a second Claude on the caller's conversation (2026-12-10, "Voice · wttest").
  if [[ "${GOBLIN_VOICE_SESSION_NAME:-}" != "$NAME" ]]; then
    unset GOBLIN_VOICE_SESSION_STATE GOBLIN_VOICE_PROJECT_DIR GOBLIN_VOICE_ORIGIN_DIR GOBLIN_VOICE_TMUX_SESSION
    export GOBLIN_VOICE_SESSION_NAME="$NAME"
  fi
  STATE_DIR="${GOBLIN_VOICE_SESSION_STATE:-$STATE_ROOT/sessions/$NAME}"
  TMUX_SESSION="gv-$NAME"
  # tmux matches a name by prefix when nothing matches exactly (gv-goblinworks would find gv-goblinworks-2):
  # "=" asks for this exact session, and ":" makes it a window/pane target too.
  TMUX_TARGET="=$TMUX_SESSION"
  PROJECT_DIR="${GOBLIN_VOICE_PROJECT_DIR:-}"
  if [[ -z "$PROJECT_DIR" && -f "$STATE_ROOT/sessions.json" ]]; then
    PROJECT_DIR="$("$NODE_BIN" -e 'const r=require(process.argv[1]);const s=(r.sessions||[]).find(x=>x.name===process.argv[2]);process.stdout.write(s?((s.worktree&&s.worktree.dir)||s.dir):"")' "$STATE_ROOT/sessions.json" "$NAME")"
    ORIGIN_DIR="${GOBLIN_VOICE_ORIGIN_DIR:-$("$NODE_BIN" -e 'const r=require(process.argv[1]);const s=(r.sessions||[]).find(x=>x.name===process.argv[2]);process.stdout.write(s?s.dir:"")' "$STATE_ROOT/sessions.json" "$NAME")}"
  fi
  ORIGIN_DIR="${ORIGIN_DIR:-${GOBLIN_VOICE_ORIGIN_DIR:-$PROJECT_DIR}}"   # the project itself, when the session has a worktree
  [[ -n "$PROJECT_DIR" ]] || { echo "no session called $NAME (the hub's list: $STATE_ROOT/sessions.json)" >&2; exit 1; }
}

# Claude Code asks once per start to confirm loading a development channel (the bridge, local code). Nobody is at
# the terminal for an unattended start, so answer it: "I am using this for local development".
confirm_dev_channel() {
  for _ in $(seq 1 60); do
    sleep 1
    local pane; pane="$("$TMUX_BIN" capture-pane -p -t "$TMUX_TARGET:" 2>/dev/null || true)"
    if grep -q 'Loading development channels' <<<"$pane" && grep -q 'I am using this for local development' <<<"$pane"; then
      "$TMUX_BIN" send-keys -t "$TMUX_TARGET:" Enter
      return
    fi
  done
}

# Claude Swap: wait until the session has registered with Remote Control (a new bridge-session row in its
# transcript, or 45 s), then switch back to the account that was signed in (bin/home-account.mjs).
restore_after_registration() {
  local id="$1" home="$3" previous="$4" t; t="$(transcript_of "$PROJECT_DIR" "$id")"
  local before; before="$(grep -c '"type":"bridge-session"' "$t" 2>/dev/null || true)"
  for _ in $(seq 1 45); do
    sleep 1
    local now; now="$(grep -c '"type":"bridge-session"' "$t" 2>/dev/null || true)"
    [[ "${now:-0}" -gt "${before:-0}" ]] && { sleep 3; break; }
  done
  "$NODE_BIN" "$HERE/home-account.mjs" restore "$home" "$previous"
}

run() {
  mkdir -p "$STATE_DIR"
  # Hooks and the bridge find their session by these.
  export GOBLIN_VOICE_SESSION_NAME="$NAME" GOBLIN_VOICE_TMUX_SESSION="$TMUX_SESSION"
  local mcp settings="$STATE_DIR/claude-settings.json"
  mcp=$(printf '{"mcpServers":{"goblin-voice":{"command":"%s","args":["%s/src/bridge.mjs"],"env":{"GOBLIN_VOICE_ENV":"%s","GOBLIN_VOICE_SESSION_NAME":"%s","GOBLIN_VOICE_TMUX":"%s","GOBLIN_VOICE_TMUX_SESSION":"%s","GOBLIN_VOICE_DELIVERY":"%s"}}}}' \
    "$NODE_BIN" "$SERVER_DIR" "$ENV_FILE" "$NAME" "$TMUX_BIN" "$TMUX_SESSION" "$DELIVERY")
  # This session only: Remote Control on at startup (it shows in the Claude app); a turn's start marks it working,
  # its end speaks the answer in the glasses (bin/speak-turn.mjs).
  # Each tool call, each "needs you" notification and each compaction tells the hub what it's doing, for Bolin
  # (bin/activity.mjs). Async hooks (Claude Code runs them in the background): a tool call never waits on the hub
  # (item 8, 2026-12-11). A permission dialog opening (PermissionRequest) tells it what the dialog asks, for the phone's
  # Approve / Deny (src/approvals.mjs, DECISIONS 56).
  local act="{\"hooks\":[{\"type\":\"command\",\"command\":\"$NODE_BIN $SERVER_DIR/bin/activity.mjs\",\"timeout\":3,\"async\":true}]}"
  printf '{"remoteControlAtStartup":%s,"hooks":{"UserPromptSubmit":[{"hooks":[{"type":"command","command":"%s %s/bin/turn-start.mjs","timeout":5}]}],"Stop":[{"hooks":[{"type":"command","command":"%s %s/bin/speak-turn.mjs","timeout":10}]},%s],"PreToolUse":[%s],"PermissionRequest":[%s],"Notification":[%s],"PreCompact":[%s],"PostCompact":[%s]}}\n' \
    "$REMOTE_CONTROL" "$NODE_BIN" "$SERVER_DIR" "$NODE_BIN" "$SERVER_DIR" "$act" "$act" "$act" "$act" "$act" "$act" > "$settings"
  # A session with its own worktree is told so (hubd.mjs writes the note).
  local note_args=()
  [[ -s "$STATE_DIR/system-note" ]] && note_args=(--append-system-prompt "$(cat "$STATE_DIR/system-note")")
  local channel_args=()
  [[ "$DELIVERY" == channel ]] && channel_args=(--dangerously-load-development-channels server:goblin-voice)
  local id_file="$STATE_DIR/session-id" fork_file="$STATE_DIR/fork-from"
  while true; do
    local session_args
    if [[ -s "$fork_file" && -s "$id_file" && ! -s "$(transcript_of "$PROJECT_DIR" "$(cat "$id_file")")" ]]; then
      # A conversation brought in: copy its whole history into this session's id (the original is left alone).
      # Claude finds it by folder, so a session in its own worktree first gets a copy of the file there.
      local src; src="$(transcript_of "${ORIGIN_DIR:-$PROJECT_DIR}" "$(cat "$fork_file")")"
      local here; here="$(transcript_of "$PROJECT_DIR" "$(cat "$fork_file")")"
      if [[ -s "$src" && ! -s "$here" ]]; then mkdir -p "$(dirname "$here")"; cp "$src" "$here"; fi
      session_args=(--resume "$(cat "$fork_file")" --fork-session --session-id "$(cat "$id_file")")
    elif [[ -s "$id_file" ]]; then
      session_args=(--resume "$(cat "$id_file")")
    else
      local id; id="$(cat /proc/sys/kernel/random/uuid)"; echo "$id" > "$id_file"
      session_args=(--session-id "$id")
    fi
    # One conversation, one Claude: if Claude Code already runs this conversation (another tmux, a terminal), a second
    # copy would write into the same transcript and fight over its name and its Remote Control link.
    local live; live="$("$NODE_BIN" --input-type=module -e 'const { pathToFileURL } = await import("node:url"); const { liveSession } = await import(pathToFileURL(process.argv[1]).href); const s = liveSession(process.argv[2]); if (s) process.stdout.write(String(s.pid))' "$SERVER_DIR/src/rclink.mjs" "$(cat "$id_file")")" || live=""
    if [[ -n "$live" ]]; then
      blocked=$(( ${blocked:-0} + 1 ))
      echo "[goblin-voice $NAME] conversation $(cat "$id_file") is already running in Claude Code (pid $live); not starting a second copy. Checking again in 60 s." >&2
      # Said once, after a few minutes: nobody watches this pane.
      (( blocked == 3 )) && "$NODE_BIN" "$HERE/notify.mjs" "The voice session $NAME cannot start: its conversation is already open somewhere else." \
        "Voice session $NAME: its conversation $(cat "$id_file") is already running in Claude Code (pid $live), so the launcher does not start a second copy. Close the other one, or stop the voice session." >/dev/null 2>&1 || true
      sleep 60; continue
    fi
    blocked=0
    [[ "$DELIVERY" == channel ]] && confirm_dev_channel &
    local home_switch; home_switch="$("$NODE_BIN" "$HERE/home-account.mjs" start 2>/dev/null || echo none)"
    if [[ "$home_switch" == switched* ]]; then
      restore_after_registration "$(cat "$id_file")" $home_switch &
    fi
    local started=$SECONDS
    # shellcheck disable=SC2086
    "$CLAUDE_BIN" "${session_args[@]}" \
      --mcp-config "$mcp" \
      --settings "$settings" \
      --name "Voice · $NAME" \
      "${channel_args[@]}" \
      "${note_args[@]}" \
      --allowedTools "$ALLOWED_TOOLS" \
      $EXTRA_ARGS || true
    # A resume that fails at once (the conversation is gone) starts a fresh one next time.
    if [[ "${session_args[0]}" == --resume && ! -s "$fork_file" ]] && (( SECONDS - started < 20 )); then rm -f "$id_file"; fi
    [[ -s "$fork_file" && -s "$(transcript_of "$PROJECT_DIR" "$(cat "$id_file")")" ]] && rm -f "$fork_file"
    echo "[goblin-voice $NAME] claude exited; restarting in 10 s (Ctrl-C to stop)" >&2
    sleep 10
  done
}

list_conversations() {
  local dir="${1:-$PWD}"; dir="$(cd "$dir" && pwd)"
  local folder; folder="$(dirname "$(transcript_of "$dir" x)")"
  [[ -d "$folder" ]] || { echo "no conversations for $dir" >&2; exit 1; }
  echo "Conversations in $dir (newest first): id · last active · title"
  ls -t "$folder"/*.jsonl 2>/dev/null | head -"${2:-15}" | while read -r f; do
    local title; title="$(grep -o '"aiTitle":"[^"]*"\|"customTitle":"[^"]*"' "$f" | tail -1 | cut -d'"' -f4 || true)"
    echo "$(basename "$f" .jsonl) · $(date -r "$f" '+%Y-%m-%d %H:%M') · ${title:-(no title)}"
  done
}

case "$CMD" in
  start)
    session_vars
    if "$TMUX_BIN" has-session -t "$TMUX_TARGET" 2>/dev/null; then echo "already running ($TMUX_SESSION)"; exit 0; fi
    [[ -d "$PROJECT_DIR" ]] || { echo "project folder not found: $PROJECT_DIR" >&2; exit 1; }
    # tmux runs the session with its server's environment, not ours: hand over our own settings.
    pass_env=()
    while read -r v; do
      case "$v" in GOBLIN_VOICE_SESSION_NAME|GOBLIN_VOICE_TMUX_SESSION|GOBLIN_VOICE_SESSION_STATE|GOBLIN_VOICE_PROJECT_DIR|GOBLIN_VOICE_ORIGIN_DIR) continue ;; esac
      [[ "$v" == GOBLIN_* ]] && pass_env+=(-e "$v=${!v}")
    done < <(compgen -e)
    # The first new-session also starts the tmux server, which keeps this environment as every later session's
    # default: so no one session's identity in it, and none of the caller's own Claude Code settings.
    unset_env=(-u GOBLIN_VOICE_SESSION_NAME -u GOBLIN_VOICE_TMUX_SESSION -u GOBLIN_VOICE_SESSION_STATE -u GOBLIN_VOICE_PROJECT_DIR -u GOBLIN_VOICE_ORIGIN_DIR)
    while read -r v; do [[ "$v" == CLAUDE* && "$v" != CLAUDE_CONFIG_DIR ]] && unset_env+=(-u "$v"); done < <(compgen -e)   # where Claude Code keeps its files is the machine's
    env "${unset_env[@]}" "$TMUX_BIN" new-session -d -s "$TMUX_SESSION" -x 200 -y 50 -c "$PROJECT_DIR" "${pass_env[@]}" \
      -e GOBLIN_VOICE_SESSION_NAME="$NAME" -e GOBLIN_VOICE_PROJECT_DIR="$PROJECT_DIR" -e GOBLIN_VOICE_ORIGIN_DIR="$ORIGIN_DIR" -e GOBLIN_VOICE_SESSION_STATE="$STATE_DIR" \
      "$HERE/voice-session.sh run $NAME"
    echo "started $TMUX_SESSION in $PROJECT_DIR"
    ;;
  stop) session_vars; "$TMUX_BIN" kill-session -t "$TMUX_TARGET" 2>/dev/null && echo stopped || echo "not running" ;;
  status) session_vars; if "$TMUX_BIN" has-session -t "$TMUX_TARGET" 2>/dev/null; then echo "running ($TMUX_SESSION, $PROJECT_DIR)"; else echo "not running"; exit 3; fi ;;
  attach) session_vars; exec "$TMUX_BIN" attach -t "$TMUX_TARGET" ;;
  run) session_vars; run ;;
  list-conversations) list_conversations "${2:-}" "${3:-}" ;;
  *) echo "usage: $0 start|stop|status|attach <name> | list-conversations [folder]" >&2; exit 2 ;;
esac
