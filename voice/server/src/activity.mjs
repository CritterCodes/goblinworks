// What a session is doing, from Claude Code's own hooks, for Bolin (docs/BOLIN.md, DECISIONS 32: "driven by actual
// session events, not arbitrary timers"). PreToolUse says which tool runs; Notification says Claude needs the owner;
// PreCompact and PostCompact bracket a compaction (item 9, 2026-12-11); PermissionRequest says a permission dialog (or
// one of Claude's questions) opened, and what it is about (src/approvals.mjs, DECISIONS 56).
import { readFileSync, writeFileSync, unlinkSync } from 'node:fs'
import { since } from './clock.mjs'

/** PostCompact: the compaction is over, so "compacting" goes (the next tool says what follows). */
export const clearsActivity = h => h?.hook_event_name === 'PostCompact'

/** The same activity is posted again only after this long (the hub clears it at a turn's end). */
export const REPOST_MS = 20_000

/**
 * Whether the activity hook should tell the hub (item 8, 2026-12-11): only when the activity changed, or the last
 * post is older than REPOST_MS. `file` keeps the last post ("activity ms"); written here when the answer is yes.
 */
/** A turn ended (the hub cleared the activity): the next one is posted whatever it is (review 1, 2026-12-11). */
export function forgetPosted(file) { try { unlinkSync(file) } catch {} }

export function shouldPost(file, activity, now = Date.now()) {
  let last = null
  try { last = readFileSync(file, 'utf8').trim().split(' ') } catch {}
  if (last && last[0] === String(activity) && since(now, Number(last[1])) < REPOST_MS) return false
  try { writeFileSync(file, `${activity} ${now}\n`) } catch {}
  return true
}

export const ACTIVITIES = ['working', 'coding', 'reading', 'searching', 'terminal', 'git_commit', 'git_merge', 'testing',
  'agent_spawn', 'needs_approval', 'needs_input', 'compacting']

const TOOLS = {
  Edit: 'coding', Write: 'coding', MultiEdit: 'coding', NotebookEdit: 'coding',
  Read: 'reading', WebFetch: 'reading',
  Grep: 'searching', Glob: 'searching', WebSearch: 'searching',
  Task: 'agent_spawn', Agent: 'agent_spawn',
}
const TEST = /(^|[\s;&|(])(npm (run )?test|pnpm (run )?test|yarn test|node --test|vitest|jest|pytest|go test|cargo test|\S*gradlew\S* \S*test\S*|mvn test)\b/

/** A hook's input → an activity in ACTIVITIES, or null (nothing to show). */
export function activityOf(h) {
  if (!h || typeof h !== 'object') return null
  if (h.hook_event_name === 'Notification') {
    const t = String(h.notification_type || ''), m = String(h.message || '')
    if (t === 'permission_prompt' || /permission/i.test(m)) return 'needs_approval'
    return 'needs_input'
  }
  // The dialog opening (src/approvals.mjs reads what it is about): a question of Claude's, else a permission.
  if (h.hook_event_name === 'PermissionRequest') return h.tool_name === 'AskUserQuestion' ? 'needs_input' : 'needs_approval'
  if (h.hook_event_name === 'PreCompact') return 'compacting'
  if (h.hook_event_name !== 'PreToolUse') return null
  const name = String(h.tool_name || '')
  if (['mcp__goblin-voice__reply', 'mcp__goblin-voice__tell_bolin', 'mcp__goblin-voice__ask_session', 'mcp__goblin-voice__note_day', 'mcp__goblin-voice__brief', 'mcp__goblin-voice__usage'].includes(name)) return null
  if (name === 'Bash') {
    const c = String(h.tool_input?.command || '')
    if (/\bgh pr merge\b|\bgit merge\b/.test(c)) return 'git_merge'
    if (/\bgit commit\b/.test(c)) return 'git_commit'
    if (TEST.test(c)) return 'testing'
    return 'terminal'
  }
  return TOOLS[name] || 'working'
}
