// What a session is doing, from Claude Code's own hooks, for Bolin (docs/BOLIN.md, DECISIONS 32: "driven by actual
// session events, not arbitrary timers"). PreToolUse says which tool runs; Notification says Claude needs the owner.

export const ACTIVITIES = ['working', 'coding', 'reading', 'searching', 'terminal', 'git_commit', 'git_merge', 'testing',
  'agent_spawn', 'needs_approval', 'needs_input']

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
  if (h.hook_event_name !== 'PreToolUse') return null
  const name = String(h.tool_name || '')
  if (name === 'mcp__goblin-voice__reply') return null
  if (name === 'Bash') {
    const c = String(h.tool_input?.command || '')
    if (/\bgh pr merge\b|\bgit merge\b/.test(c)) return 'git_merge'
    if (/\bgit commit\b/.test(c)) return 'git_commit'
    if (TEST.test(c)) return 'testing'
    return 'terminal'
  }
  return TOOLS[name] || 'working'
}
