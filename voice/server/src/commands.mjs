// Voice commands the hub answers itself (no Claude usage): switch, jump to the session that answered, go back, list;
// and "Bolin, …", which sends the words to the chief (DECISIONS 66).
// Only a short utterance that is clearly a command counts; "switch to the dev branch" is for Claude unless a
// session is called that.

const norm = s => String(s).toLowerCase().replace(/['’]/g, '').replace(/[^a-z0-9 ]+/g, ' ').replace(/\s+/g, ' ').trim()

function distance(a, b) {
  const d = Array.from({ length: a.length + 1 }, (_, i) => [i, ...Array(b.length).fill(0)])
  for (let j = 1; j <= b.length; j++) d[0][j] = j
  for (let i = 1; i <= a.length; i++) for (let j = 1; j <= b.length; j++)
    d[i][j] = Math.min(d[i - 1][j] + 1, d[i][j - 1] + 1, d[i - 1][j - 1] + (a[i - 1] === b[j - 1] ? 0 : 1))
  return d[a.length][b.length]
}

/** The session a spoken name means ("dimo" → "demo"), or null. */
export function matchSession(spoken, names) {
  const s = norm(spoken).replace(/^(the )/, '').replace(/ (session|one|project)$/, '')
  if (!s) return null
  const plain = n => norm(n.replace(/-/g, ' '))
  const exact = names.find(n => plain(n) === s || plain(n).replace(/ /g, '') === s.replace(/ /g, ''))
  if (exact) return exact
  const starts = names.filter(n => plain(n).startsWith(s) || s.startsWith(plain(n)))
  if (starts.length === 1) return starts[0]
  const close = names.map(n => [n, distance(plain(n), s)]).filter(([n, d]) => d <= Math.max(1, Math.floor(plain(n).length / 3)))
    .sort((a, b) => a[1] - b[1])
  return close.length && (close.length === 1 || close[0][1] < close[1][1]) ? close[0][0] : null
}

/** After his name, words that make a sentence about him, not to him ("Bolin is wrong", "Bolin said …"). */
const ABOUT_HIM = new Set(['s', 'is', 'was', 'were', 'has', 'had', 'hasnt', 'isnt', 'wasnt', 'said', 'says', 'told', 'thinks',
  'thought', 'seems', 'seemed', 'keeps', 'kept', 'wants', 'wanted', 'needs', 'needed', 'did', 'does', 'doesnt', 'didnt',
  'and', 'or', 'flagged', 'found', 'got', 'reported', 'sent', 'asked', 'just', 'already', 'also'])

/**
 * Words for the chief (DECISIONS 66, "voice to Bolin"): "Bolin, …", "tell Bolin …" or "hey Bolin …" at the very start of
 * what he said, in any session. After "tell" or "hey" a near miss of the name counts (one letter off, same first letter:
 * "Bolan", "Bolen"); his name alone at the start counts unless it is plainly a sentence about him ("Bolin is …", "Bolin
 * said …"; with a comma after the name it always counts). A mention later in a sentence never does. The words go to
 * him as said.
 */
function forChief(text, chief) {
  if (!chief) return null
  const name = norm(chief.replace(/-/g, ' ')).split(' ')
  const words = norm(text).split(' ').filter(Boolean)
  const k = name.length
  const exact = ws => ws.length >= k && ws.slice(0, k).join(' ') === name.join(' ')
  const near = ws => exact(ws) || (k === 1 && name[0].length >= 4 && !!ws[0] && ws[0][0] === name[0][0] && distance(ws[0], name[0]) <= 1)
  const said = { cmd: 'chief', text: String(text).trim() }
  if ((words[0] === 'hey' || words[0] === 'tell') && near(words.slice(1))) return said
  if (!exact(words)) return null
  const comma = new RegExp(`^\\W*${chief.replace(/-/g, '[\\s-]')}\\s*[,:;.!?]`, 'i').test(String(text))
  return comma || !ABOUT_HIM.has(words[k]) ? said : null
}

/** `chief`: the chief's name, when the hub has one: "Bolin, …" goes to him ({cmd: 'chief', text}). */
export function parseCommand(text, names, { chief = null } = {}) {
  const t = norm(text)
  const toChief = forChief(text, chief)
  if (toChief) return toChief
  if (t.split(' ').length > 8) return null
  if (/^(go there|take me there|jump|jump there|go to it|switch there|switch to it)$/.test(t)) return { cmd: 'jump' }
  if (/^(go back|back|switch back|previous session|last session)$/.test(t)) return { cmd: 'back' }
  if (/^(lets talk|start (a |the )?(conversation|call)|conversation (mode )?on|talk to me|call mode)$/.test(t)) return { cmd: 'conversation', on: true }
  if (/^(end (the )?(conversation|call)|stop (the )?conversation|conversation (mode )?off|thats all|hang up|end call|goodbye)$/.test(t)) return { cmd: 'conversation', on: false }
  if (/^(which|what|list|list the|list my|show) (sessions|session)( are there| do i have| are open)?$/.test(t) ||
      /^(which|what) sessions (are there|do i have|are open)$/.test(t)) return { cmd: 'list' }
  const m = t.match(/^(switch|go|change|move|jump)( over)? to (.+)$/)
  if (m) {
    const name = matchSession(m[3], names)
    return name ? { cmd: 'switch', session: name } : null
  }
  return null
}
