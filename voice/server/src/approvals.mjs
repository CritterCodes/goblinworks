// Permission prompts and Claude's questions, shown on the phone and answered with its buttons (DECISIONS 56, 2026-12-11:
// "said and shown ('demo needs your OK') with Approve / Deny buttons in the app; never approved by voice").
//
// What a prompt says comes from Claude Code's PermissionRequest hook (the tool and its input, the moment the dialog
// opens; AskUserQuestion comes through it too). Its answer is keys in the session's tmux pane, sent only while the pane
// still shows that same dialog (checked against Claude Code 2.1.337's dialogs: test/fixtures/pane-*.txt):
//   a permission: "1" is Yes (once), Escape is No (Claude Code then ends the turn);
//   a question with one choice to make: its option's number picks it.

const MAX_DETAIL = 600
const MAX_OPTIONS = 8
/** A command's first line is matched whole, up to this long (review 1: "cd /project && …" alone matched others). */
const MAX_MATCH = 200
const clip = (s, n) => { const t = String(s ?? '').trim(); return t.length > n ? t.slice(0, n - 1) + '…' : t }
const base = p => String(p || '').split('/').filter(Boolean).pop() || ''

/** What the tool will do, in a line or two, for the banner. */
function detailOf(tool, input = {}) {
  if (tool === 'Bash') return String(input.command ?? '')
  if (['Write', 'Edit', 'MultiEdit', 'Read', 'NotebookEdit'].includes(tool)) return String(input.file_path ?? input.notebook_path ?? '')
  if (tool === 'WebFetch') return String(input.url ?? '')
  if (tool === 'WebSearch') return String(input.query ?? '')
  try { const j = JSON.stringify(input); return j === '{}' ? '' : j } catch { return '' }
}

/**
 * The text the dialog must show for this tool, so a key never answers another prompt: a command's start, a file's name.
 * null: the dialog's own markers only.
 */
function matchOf(tool, input = {}) {
  if (tool === 'Bash') return String(input.command ?? '').split('\n')[0].trim().slice(0, MAX_MATCH) || null
  if (['Write', 'Edit', 'MultiEdit', 'Read', 'NotebookEdit'].includes(tool)) return base(input.file_path ?? input.notebook_path) || null
  return null
}

/**
 * A PermissionRequest hook's input → the prompt the phone shows, or null.
 * {kind: "approval", tool, detail, match} or {kind: "question", question, options: [label], tool: "AskUserQuestion"}.
 * Options only when there is one question with one answer to pick (more questions, or several answers, have a Submit
 * step the phone does not drive): then options is empty and the phone opens the chat.
 */
export function promptOf(h) {
  if (!h || typeof h !== 'object' || h.hook_event_name !== 'PermissionRequest') return null
  const tool = String(h.tool_name || '')
  if (!tool) return null
  const input = h.tool_input && typeof h.tool_input === 'object' ? h.tool_input : {}
  if (tool === 'AskUserQuestion') {
    const qs = Array.isArray(input.questions) ? input.questions : []
    const q = qs[0] || {}
    const one = qs.length === 1 && q.multiSelect !== true && Array.isArray(q.options) && q.options.length > 0
    return sanitizePrompt({
      kind: 'question', tool,
      question: q.question || q.header || '',
      options: one ? q.options.map(o => (typeof o === 'string' ? o : o?.label)) : [],
    })
  }
  return sanitizePrompt({ kind: 'approval', tool, detail: detailOf(tool, input), match: matchOf(tool, input) })
}

/** A prompt from the hook (over /state) → only the known fields, as strings, capped; null when it isn't one. */
export function sanitizePrompt(p) {
  if (!p || typeof p !== 'object' || !['approval', 'question'].includes(p.kind)) return null
  const out = { kind: p.kind, tool: clip(p.tool, 80) || null }
  if (p.kind === 'approval') {
    out.detail = clip(p.detail, MAX_DETAIL) || null
    out.match = String(p.match ?? '').trim().slice(0, MAX_MATCH) || null   // cut, not clipped: it is compared
  } else {
    out.question = clip(p.question, 300) || null
    out.options = (Array.isArray(p.options) ? p.options : []).map(o => clip(o, 80)).filter(Boolean).slice(0, MAX_OPTIONS)
  }
  return out
}

/** The same prompt again (the hook's post repeated, or the Notification after it): not a new one. */
export const samePrompt = (a, b) => !!a && !!b && a.kind === b.kind && a.tool === b.tool &&
  (a.detail ?? null) === (b.detail ?? null) && (a.question ?? null) === (b.question ?? null)

/** What the phone gets: no match text (that is the hub's check). */
export const wirePrompt = p => p && {
  id: p.id, kind: p.kind, tool: p.tool ?? null,
  ...(p.kind === 'approval' ? { detail: p.detail ?? null } : { question: p.question ?? null, options: p.options ?? [] }),
}

/** What is said when it comes: short, the session's name first. */
export const spokenPrompt = (name, p) => p.kind === 'question' ? `${name} is asking you something.` : `${name} needs your OK.`

// ---- the pane ----

const squash = s => String(s ?? '').replace(/\s+/g, '')
/** The pane's last lines (the dialog is at the bottom), and the last non-empty one. */
function tail(pane) {
  const lines = String(pane ?? '').split('\n').map(l => l.replace(/\s+$/, ''))
  while (lines.length && !lines[lines.length - 1]) lines.pop()
  return lines
}
/** The dialog: from the last full-width rule above the footer ("Esc to cancel …") to the footer. */
function dialog(pane) {
  const lines = tail(pane)
  if (!lines.length || !/Esc to cancel/.test(lines[lines.length - 1])) return null
  let start = lines.length - 1
  while (start > 0 && !/^─{20,}/.test(lines[start - 1].trim())) start--
  // A question has a rule inside it (above "Chat about this"): keep going up to the one above its first option.
  if (!lines.slice(start).some(l => /^\s*❯?\s*1\.\s/.test(l))) {
    let s = start - 1
    while (s > 0 && !/^─{20,}/.test(lines[s - 1].trim())) s--
    start = Math.max(0, s)
  }
  return lines.slice(start)
}

/**
 * An option line "  2. Green" (or "❯ 1. Red") in the dialog. A long label (clipped by the hub with "…", or wrapped on
 * screen) matches by its first 30 characters; a short one exactly.
 */
const PREFIX = 30
const optionLine = (lines, n, label) => lines.some(l => {
  const m = l.match(/^\s*(?:❯\s*)?(\d+)\.\s+(.*)$/)
  if (!m || Number(m[1]) !== n) return false
  if (label == null) return true
  const want = squash(label).replace(/…$/, ''), got = squash(m[2])
  return want.length < PREFIX ? got === want : got.startsWith(want.slice(0, PREFIX))
})

/**
 * Whether the pane shows this prompt's dialog now: its footer is the pane's last line, and it is the same kind of
 * dialog, about the same thing (a command's whole first line, a file's name). Keys are sent only when this says yes.
 * `strict: false`: a permission dialog of any kind (is one still open? — a long command may not show whole).
 */
export function paneShows(pane, p, { strict = true } = {}) {
  const d = dialog(pane)
  if (!d || !p) return false
  const text = squash(d.join('\n'))
  if (p.kind === 'approval') {
    if (!d.some(l => /Do you want to /.test(l)) || !optionLine(d, 1, 'Yes')) return false
    if (strict && p.match && !text.includes(squash(p.match))) return false
    return true
  }
  if (p.question && !text.includes(squash(p.question).slice(0, 40))) return false
  // a question's options are numbered from 1; a permission dialog's first is "Yes"
  if (optionLine(d, 1, 'Yes') && d.some(l => /Do you want to /.test(l))) return false
  return (p.options ?? []).every((o, i) => optionLine(d, i + 1, o))
}

/** The dialog on screen as text (the cursor left out), to tell one dialog from another; null when none is up. */
export function dialogText(pane) {
  const d = dialog(pane)
  return d ? squash(d.join('\n').replace(/❯/g, '')) : null
}

/**
 * A permission dialog read from the pane, when no hook said what it is (a session started before the hook was there):
 * {kind: "approval", tool: its title ("Bash command"), detail, match: its first line}, or null when the pane shows none.
 */
export function parsePane(pane) {
  const d = dialog(pane)
  if (!d || !d.some(l => /Do you want to /.test(l)) || !optionLine(d, 1, 'Yes')) return null
  const body = d.map(l => l.trim()).filter(l => l && !/^[╌─]+$/.test(l))
  const title = body[0] || null
  const ask = body.findIndex(l => /^Do you want to /.test(l))
  // the dashed box holds the command or the file; else the line under the title
  const boxed = []
  let inBox = false
  for (const l of d.map(x => x.trim())) {
    if (/^╌{10,}$/.test(l)) { if (inBox) break; inBox = true; continue }
    if (inBox && l) boxed.push(l)
  }
  const detail = boxed.length ? boxed.join('\n') : (ask > 1 ? body[1] : null)
  return sanitizePrompt({ kind: 'approval', tool: title, detail, match: detail ? detail.split('\n')[0] : null })
}

/**
 * The keys that answer a prompt: "approve" → 1 (Yes, once), "deny" → Escape, an option's number (1…) → that digit.
 * null: not an answer to this prompt.
 */
export function keysFor(p, choice) {
  if (!p) return null
  if (choice === 'deny') return ['Escape']
  if (p.kind === 'approval') return choice === 'approve' ? ['1'] : null
  const n = Number(choice)
  return Number.isInteger(n) && n >= 1 && n <= (p.options?.length ?? 0) && n <= 9 ? [String(n)] : null
}
