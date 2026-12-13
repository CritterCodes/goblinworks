// The sessions' guard: the rules behind a PreToolUse hook on shell commands (the hook program is job 1b). Why it exists: two
// sessions working straight on main ran into each other, so each session works on its own branch, opens a pull request,
// and leaves the merge to the merge queue; and the owner's "yes" on a pull request is his alone. What is protected comes
// from the project's settings (config.mjs).
//
// It reads commands the way a cooperative but careless session writes them: through `cd x && …`, subshells, `env`,
// `sudo`, `timeout`, `xargs`, variable prefixes, `bash -c "…"`, `if …; then …`, `$(…)`, backticks, `2>&1`, and
// heredocs (their bodies are text unless a shell reads them as its script); in a command it does not know, every later
// word that would start a command (git, a shell, a wrapper) is read as one (expand). It is not a sandbox: a session set
// on getting round it can (a script file, `eval`, a git alias in another checkout's own config — one given in the command
// itself is refused, and one in this checkout's or the user's config is read as what it runs —, shell aliases (`shopt -s expand_aliases`), process substitution into a shell, positional parameters in a
// -c string, a variable holding a command, a body piped in with `--body-file -`, git under another name, a CDPATH set
// only in the user's profile, a command printed and piped to a shell — `echo "git push …" | sh`; README "Known
// limits"). A push whose destination is known only when it runs
// ("$BR", "$(…)") is refused from a protected branch, and from any branch when its text names a protected one.
import { posix } from 'node:path'
import { homedir } from 'node:os'
import { existsSync, realpathSync } from 'node:fs'

/** A shell command as its simple commands, each a list of words, what runs it peeled off (see expand). */
let DEPTH = 0
export const words = command => {
  if (DEPTH++ === 0) WORK = 0
  try { return rawWords(String(command)).flatMap(c => expand(c)) } finally { DEPTH-- }
}

/** The files a command's redirections name (> f, >> f, >| f, 2> f, &> f, < f …), as the shell reads them: not text
 *  in quotes or heredoc bodies (unless a shell reads those). */
let TARGETS = null
export function redirectTargets(command) {
  TARGETS = []
  try { words(String(command)); return TARGETS } finally { TARGETS = null }       // words(): opens bash -c strings too
}
/** The variables a command sets for what it runs (VAR=… before a command, env VAR=…), as NAME=value words. */
let ASSIGNS = null
export function assignments(command) {
  ASSIGNS = []
  try { words(String(command)); return ASSIGNS } finally { ASSIGNS = null }
}

/** The text of an ANSI-C quoted string ($'…') whose body starts at `k`: [its text, the index of its closing quote]. */
function ansiC(s, k) {
  const SIMPLE = { a: '\x07', b: '\b', e: '\x1b', E: '\x1b', f: '\f', n: '\n', r: '\r', t: '\t', v: '\v', '\\': '\\', "'": "'", '"': '"', '?': '?' }
  let out = ''
  for (let i = k; i < s.length; i++) {
    const ch = s[i]
    if (ch === "'") return [out, i]
    if (ch !== '\\' || i + 1 >= s.length) { out += ch; continue }
    const n = s[++i]
    let m
    if (n in SIMPLE) out += SIMPLE[n]
    else if ((m = /^[0-7]{1,3}/.exec(s.slice(i)))) { out += String.fromCharCode(parseInt(m[0], 8)); i += m[0].length - 1 }
    else if (n === 'x' && (m = /^[0-9a-fA-F]{1,2}/.exec(s.slice(i + 1)))) { out += String.fromCharCode(parseInt(m[0], 16)); i += m[0].length }
    else if ((n === 'u' || n === 'U') && (m = new RegExp(`^[0-9a-fA-F]{1,${n === 'u' ? 4 : 8}}`).exec(s.slice(i + 1)))) { out += String.fromCodePoint(parseInt(m[0], 16)); i += m[0].length }
    else if (n === 'c' && i + 1 < s.length) out += String.fromCharCode(s[++i].charCodeAt(0) & 31)
    else out += `\\${n}`
  }
  return [out, s.length]
}

const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh'])
const base = w => w.slice(w.lastIndexOf('/') + 1)

/** Where a $( … ) that opens just before `k` closes: the index of its ")" (or the end). Quotes, nested
 *  substitutions, backticks, comments and heredoc bodies inside it are stepped over, so their ( ) " ' do not count. */
function substitutionEnd(s, k) {
  let depth = 1
  for (let i = k; i < s.length; i++) {
    const ch = s[i]
    if (ch === '\\') { i++; continue }
    if (ch === "'") { const j = s.indexOf("'", i + 1); i = j < 0 ? s.length : j; continue }
    if (ch === '"') {
      for (i++; i < s.length && s[i] !== '"'; i++) {
        if (s[i] === '\\') i++
        else if (s[i] === '$' && s[i + 1] === '(') i = substitutionEnd(s, i + 2)
        else if (s[i] === '`') i = backtickEnd(s, i + 1)
      }
      continue
    }
    if (ch === '`') { i = backtickEnd(s, i + 1); continue }
    if (ch === '$' && s.startsWith('((', i + 1)) { const j = arithmeticEnd(s, i + 1); if (j >= 0) { i = j; continue } }
    if (ch === '#' && (i === k || /\s/.test(s[i - 1]))) { while (i + 1 < s.length && s[i + 1] !== '\n') i++; continue }
    if (ch === '<' && s[i + 1] === '<' && s[i + 2] !== '<') {
      const m = /^<<(-?)[ \t]*(?:'([^']*)'|"([^"]*)"|([^\s;&|<>()]+))/.exec(s.slice(i))
      if (m) {                                                           // skip to the end of the line, then the body
        const delim = m[2] ?? m[3] ?? m[4].replace(/\\/g, '')
        let at = s.indexOf('\n', i); if (at < 0) return s.length
        for (;;) {
          let nl = s.indexOf('\n', at + 1); if (nl < 0) nl = s.length
          const line = s.slice(at + 1, nl)
          if ((m[1] ? line.replace(/^\t+/, '') : line) === delim || nl >= s.length) { i = nl - 1; break }
          at = nl
        }
        continue
      }
    }
    if (ch === '(') depth++
    else if (ch === ')' && --depth === 0) return i
  }
  return s.length
}
/** The index of the backtick closing one that opens just before `k` (or the end). */
function backtickEnd(s, k) {
  for (let i = k; i < s.length; i++) { if (s[i] === '\\') i++; else if (s[i] === '`') return i }
  return s.length
}
/** For a $(( whose first "(" is at `i`: the index of its closing "))" when it is arithmetic, else -1 ($( ( … ) )).
 *  The parentheses are matched once per text (a stack, quotes ignored), so many $(( stay linear. */
const matchedCache = new Map()                                          // text -> its matches; a few kept (outer and inner texts alternate)
function arithmeticEnd(s, i) {
  let at = matchedCache.get(s)
  if (!at) {
    at = new Int32Array(s.length).fill(-1); const open = []
    for (let j = 0; j < s.length; j++) { if (s[j] === '(') open.push(j); else if (s[j] === ')' && open.length) at[open.pop()] = j }
    if (matchedCache.size >= 64) matchedCache.delete(matchedCache.keys().next().value)
    matchedCache.set(s, at)
  }
  const j = at[i]
  return j > 0 && at[i + 1] === j - 1 ? j : -1
}

/** The commands in the $( … ) and ` … ` of a text the shell expands without splitting it into words (an unquoted
 *  heredoc's body, the inside of $(( … ))); quotes do not hide them there. */
function subsIn(t) {
  const out = []
  for (let i = 0; i < t.length; i++) {
    if (t[i] === '\\') { i++; continue }
    if (t[i] === '$' && t[i + 1] === '(' && !(t[i + 2] === '(' && arithmeticEnd(t, i + 1) >= 0)) { const j = substitutionEnd(t, i + 2); out.push(...rawWords(t.slice(i + 2, j))); i = j }
    else if (t[i] === '`') { const j = backtickEnd(t, i + 1); out.push(...rawWords(t.slice(i + 1, j))); i = j }
  }
  return out
}

/** The shell's own split: quotes keep words together; ; & | newline ( ) and backticks end a command. A redirection
 *  (> >> < >& &> 2>&1 …) is dropped with its target, a file name. A lone { } or $ is dropped; $((…)) is one word;
 *  an unquoted # starting a word comments out the rest of the line. Backslash escapes outside single quotes.
 *  A heredoc's body (<<WORD … WORD) and a here-string's text (<<< text) are text, skipped, unless a shell reads them as
 *  its script (no -c, no script file): a shell in the command (bash <<EOF, ssh host bash -s <<EOF) or, for a heredoc,
 *  anywhere later on its line (cat <<EOF | bash). Commands inside "$( … )" and "` … `" are read as well as kept in the
 *  word, and so are those in $(( … )) and in a heredoc whose delimiter is not quoted (the shell runs them there too).
 *  Known limit: a `case` pattern's ")" inside "$( … )" ends the substitution early (rare in a session's commands). */
function rawWords(s) {
  const out = []; let cur = []; let word = ''; let q = null; let has = false
  let target = false                                                   // the next word is a redirection's file name
  let hereString = null                                                // { shell } while reading a <<< text
  const heredocs = []                                                  // waiting for the end of their line
  // a shell in the command that reads its script from stdin: bash, sudo bash, ssh host bash -s (not echo bash, bash -c …)
  const shellIn = cmd => cmd.some((w, k) => SHELLS.has(base(w)) && (k === 0 || !TEXT.has(base(cmd[0]))) && shellCall(cmd, k).stdin)
  const piped = from => out.slice(from + 1).some(shellIn)
  const hereStrings = []                                               // texts waiting for the end of their line
  const end = () => {
    if (has) {
      if (hereString) { if (hereString.shell) out.push(...rawWords(word)); else hereStrings.push({ text: word, from: out.length }); hereString = null }
      else if (target) { target = false; TARGETS?.push(word) }
      else if (!['{', '}', '$'].includes(word)) cur.push(word)
    }
    word = ''; has = false
  }
  const close = () => { end(); target = false; if (cur.length) out.push(cur); cur = [] }
  const redirect = n => { if (/^\d+$/.test(word)) { word = ''; has = false } end(); target = true; return n }
  for (let i = 0; i < s.length; i++) {
    const ch = s[i]
    if (q) {
      if (ch === q) q = null
      else if (q === '"' && ch === '\\' && i + 1 < s.length && '"\\$`'.includes(s[i + 1])) word += s[++i]
      else if (q === '"' && ch === '$' && s[i + 1] === '(' && !(s[i + 2] === '(' && arithmeticEnd(s, i + 1) >= 0)) {
        const j = substitutionEnd(s, i + 2)                              // "$( … )": its commands run too
        out.push(...rawWords(s.slice(i + 2, j))); word += s.slice(i, j + 1); i = j
      } else if (q === '"' && ch === '`') {
        const j = backtickEnd(s, i + 1)
        out.push(...rawWords(s.slice(i + 1, j))); word += s.slice(i, j + 1); i = j
      } else word += ch
      continue
    }
    if (ch === '\\' && i + 1 < s.length) { if (s[i + 1] !== '\n') { word += s[i + 1]; has = true } i++; continue }
    if (ch === '$' && s[i + 1] === "'") { const [text, j] = ansiC(s, i + 2); word += text; has = true; i = j; continue }   // $'…': its escapes decoded
    if (ch === '$' && s[i + 1] === '"') continue                        // $"…": a translated string, its text as written
    if (ch === '"' || ch === "'") { q = ch; has = true; continue }
    if (ch === '#' && !has) { while (i + 1 < s.length && s[i + 1] !== '\n') i++; continue }
    if (ch === '$' && s.startsWith('((', i + 1) && arithmeticEnd(s, i + 1) >= 0) {   // arithmetic: one word, its << a shift
      const j = arithmeticEnd(s, i + 1)
      word += s.slice(i, j + 1); has = true; out.push(...subsIn(s.slice(i + 3, j - 1))); i = j; continue   // its $( … ) run
    }
    if (ch === '<' && s.startsWith('<<<', i)) {                          // a here-string: its text is the next word
      if (/^\d+$/.test(word)) { word = ''; has = false }
      end(); hereString = { shell: shellIn(cur) }; i += 2; continue
    }
    if (ch === '<' && s[i + 1] === '<') {                                // a heredoc: <<WORD, <<-WORD, <<'WORD', <<"WORD"
      if (/^\d+$/.test(word)) { word = ''; has = false }
      const m = /^<<(-?)[ \t]*(?:'([^']*)'|"([^"]*)"|([^\s;&|<>()]+))/.exec(s.slice(i))
      if (m) {
        end()
        heredocs.push({ delim: m[2] ?? m[3] ?? m[4].replace(/\\/g, ''), strip: m[1] === '-', shell: shellIn(cur), from: out.length,
          quoted: m[4] === undefined || m[4].includes('\\') })
        i += m[0].length - 1
        continue
      }
    }
    if (ch === '\n') {
      close()
      const flushHereStrings = () => { for (const h of hereStrings.splice(0)) if (piped(h.from)) out.push(...rawWords(h.text)) }
      let at = i + 1
      for (const h of heredocs.splice(0)) {                            // each body, in order, up to its own line
        const body = []
        while (at <= s.length) {
          let nl = s.indexOf('\n', at); if (nl < 0) nl = s.length
          const line = s.slice(at, nl); at = nl + 1
          if ((h.strip ? line.replace(/^\t+/, '') : line) === h.delim) break
          body.push(line)
        }
        if (h.shell || piped(h.from)) out.push(...rawWords(body.join('\n')))
        else if (!h.quoted) out.push(...subsIn(body.join('\n')))       // <<EOF: its $( … ) and ` … ` run as it is read
      }
      flushHereStrings()
      i = at - 1
      continue
    }
    if (/\s/.test(ch)) { end(); continue }
    if (ch === '&' && s[i + 1] === '>') { i += redirect(s[i + 2] === '>' ? 2 : 1); continue }          // &> &>>
    if (ch === '>' || ch === '<') { i += redirect(['>', '&', '|'].includes(s[i + 1]) && !(ch === '<' && s[i + 1] === '>') ? 1 : 0); continue }
    if (ch === '$' && s[i + 1] === '(' || ch === '`') {                    // $( … ) and ` … ` unquoted: part of the word, and run
      const j = ch === '`' ? backtickEnd(s, i + 1) : substitutionEnd(s, i + 2)
      work(j - i)                                                          // many never closed: each scan to the end counts
      if (j < s.length) { out.push(...rawWords(s.slice(ch === '`' ? i + 1 : i + 2, j))); word += s.slice(i, j + 1); has = true; i = j; continue }
    }                                                                      // never closed: the shell refuses it; split as before
    if (';&|()'.includes(ch)) { close(); continue }
    word += ch; has = true
  }
  close()
  for (const h of hereStrings.splice(0)) if (piped(h.from)) out.push(...rawWords(h.text))
  return out
}

// Shell words that run the command after them (their - options skipped).
const KEYWORDS = new Set(['if', 'then', 'else', 'elif', 'do', 'while', 'until', '!', 'command', 'builtin', 'coproc'])
// Wrappers that run the command after their options, and those of their options that take a value. Options are read as
// getopt reads them: in a cluster of short options (-iC dir, -vCdir, -iS "cmd") one that takes a value ends it, its value
// the rest of the word or the next word; a long one takes =value or the next word, and may be any unique start of its
// name (--ch is --chdir). An option that takes a value only when written onto it (xargs -i, --replace) is not listed.
const VALUE_OPTS = {
  env: ['-u', '-C', '-S', '--unset', '--chdir', '--split-string'],
  sudo: ['-u', '-g', '-U', '-C', '-h', '-p', '-r', '-t', '-D', '-R', '-T', '--user', '--group', '--other-user', '--close-from', '--host', '--prompt', '--role', '--type', '--chdir', '--chroot', '--command-timeout'],
  doas: ['-u', '-C'],
  nice: ['-n', '--adjustment'],
  nohup: [],
  time: ['-o', '-f', '--output', '--format'],
  timeout: ['-s', '-k', '--signal', '--kill-after'],
  xargs: ['-n', '-I', '-L', '-P', '-d', '-E', '-s', '-a', '--max-args', '--max-procs', '--delimiter', '--max-chars', '--arg-file', '--process-slot-var'],
  setsid: [],
  stdbuf: ['-i', '-o', '-e', '--input', '--output', '--error'],
  ionice: ['-c', '-n', '-p', '-P', '-u', '--class', '--classdata', '--pid', '--pgid', '--uid'],
  flock: ['-w', '-E', '-c', '--timeout', '--wait', '--conflict-exit-code', '--command'],
  taskset: [],
  chrt: [],
  exec: ['-a'],
  watch: ['-n', '--interval', '-q', '--equexit'],
  busybox: [],                                                         // its next word is the program it runs
  ssh: ['-b', '-c', '-D', '-E', '-e', '-F', '-I', '-i', '-J', '-L', '-l', '-m', '-O', '-o', '-p', '-Q', '-R', '-S', '-W', '-w', '-B'],   // then a host, then a command line
}
const PLAIN_BEFORE = { timeout: 1, flock: 1, taskset: 1, chrt: 1 }   // the duration, the lock file, the mask, the priority
// Commands whose words are text, not a command they run: a "git" among them is not read as one (the scan below).
const TEXT = new Set(['echo', 'printf', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'cat', 'less', 'more', 'head', 'tail', 'sed', 'awk', 'man', 'info', 'which',
  'type', 'whatis', 'apropos', 'tldr', 'git', 'gh', 'jq', 'yq', 'wc', 'sort', 'uniq', 'tr', 'cut', 'tee', 'test', '[', '[[', 'export', 'declare', 'typeset',
  'local', 'readonly', 'alias', 'unalias', 'set', 'unset', 'read', 'cd', 'pushd', 'popd', 'ls', 'mkdir', 'touch', 'rm', 'cp', 'mv', 'ln', 'node', 'npm', 'npx', 'python', 'python3', 'diff', 'file', 'stat'])
// Words that start a command of their own when a wrapper the guard does not know runs them: read wherever they are.
const RUNS = new Set([...Object.keys(VALUE_OPTS), ...KEYWORDS, 'find', 'script', 'sg'])

/** How a shell called as w[k] (bash, sh, busybox sh …) runs: { cmd } — a -c string (after -c's other options and
 *  `--`); { stdin: true } — its script read from stdin (no -c and no script file, or -s); { script } — a file. */
export function shellCall(w, k = 0) {
  let c = false, s = false
  for (let j = k + 1; j < w.length; j++) {
    const a = w[j]
    if (a === '--' || a === '-') { const n = w[j + 1]; return c ? { cmd: n } : n === undefined || s ? { stdin: true } : { script: n } }
    if (a.startsWith('--')) { if (a === '--rcfile' || a === '--init-file') j++; continue }
    if ((a[0] === '-' || a[0] === '+') && a.length > 1) {
      for (const ch of a.slice(1)) { if (ch === 'c') c = true; else if (ch === 's') s = true; else if (ch === 'o' || ch === 'O') j++ }
      continue
    }
    return c ? { cmd: a } : s ? { stdin: true } : { script: a }
  }
  return c ? { cmd: undefined } : { stdin: true }
}

/** A wrapper's options read off the front of `w` (the words after it), as getopt reads them; what they said. */
function peel(h, w) {
  const spec = VALUE_OPTS[h], said = {}
  const take = (o, v) => {
    if (h === 'env' && (o === '-S' || o === '--split-string')) said.split = v ?? ''
    else if ((h === 'env' && (o === '-C' || o === '--chdir')) || (h === 'sudo' && (o === '-D' || o === '--chdir'))) said.chdir = said.chdir === undefined ? v : null
    else if (h === 'flock' && (o === '-c' || o === '--command')) said.shell = v ?? ''
  }
  while (w.length) {
    const a = w[0]
    if (h === 'env' && (/^[A-Za-z_]\w*=/.test(a) || a === '-')) { const x = w.shift(); if (x !== '-') ASSIGNS?.push(x); continue }
    if (a === '--') { w.shift(); break }
    if (!a.startsWith('-') || a === '-') break
    w.shift()
    if (a.startsWith('--')) {
      const eq = a.indexOf('='), name = eq < 0 ? a : a.slice(0, eq)
      const near = spec.filter(o => o.startsWith('--') && o.startsWith(name))
      const o = spec.includes(name) ? name : near.length === 1 && name.length > 2 ? near[0] : name
      take(o, eq >= 0 ? a.slice(eq + 1) : spec.includes(o) ? w.shift() : undefined)
      continue
    }
    for (let j = 1; j < a.length; j++) {
      const o = `-${a[j]}`
      if (spec.includes(o)) { take(o, j + 1 < a.length ? a.slice(j + 1) : w.shift()); break }
    }
  }
  return said
}

// Work done reading one command; a command that would take more (a long chain of words each starting a command of its
// own) is refused as too large to check in time.
const WORK_MAX = 4_000_000
let WORK = 0
const work = n => { if ((WORK += n) > WORK_MAX) throw Object.assign(new Error('the command is too large to check in time'), { code: 'GUARDLARGE' }) }

/** The commands git itself runs from a git command's words (rebase -x, bisect run, submodule foreach, filter-branch's
 *  filters): read as commands, in another folder when git runs them there. */
function gitRuns(w) {
  const i = gitSub(w); if (i < 0) return []
  const sub = w[i], args = w.slice(i + 1), cmds = []
  const away = w.slice(1, i).some(o => /^(-C|--git-dir|--work-tree)(=|$)/.test(o))
  if (sub === 'rebase') {
    for (let k = 0; k < args.length; k++) {
      const a = args[k]
      if (a === '--') break
      if (a.startsWith('--')) {
        const eq = a.indexOf('='), name = eq < 0 ? a : a.slice(0, eq)
        if (name.length >= 4 && '--exec'.startsWith(name)) cmds.push({ text: eq < 0 ? args[++k] : a.slice(eq + 1) })
        else if (eq < 0 && ['--onto', '--strategy', '--strategy-option'].includes(name)) k++
        continue
      }
      if (!a.startsWith('-')) continue
      for (let j = 1; j < a.length; j++) {
        if (!'xsXC'.includes(a[j])) continue
        const v = j + 1 < a.length ? a.slice(j + 1) : a[j] === 'C' ? '' : args[++k]
        if (a[j] === 'x') cmds.push({ text: v })
        break
      }
    }
  } else if (sub === 'bisect' && args[0] === 'run') cmds.push({ words: args.slice(1) })
  else if (sub === 'submodule' && args.includes('foreach')) {
    const rest = args.slice(args.indexOf('foreach') + 1); while (rest[0]?.startsWith('-')) rest.shift()
    cmds.push({ text: rest.join(' '), away: true })
  } else if (sub === 'filter-branch') {
    for (let k = 0; k < args.length; k++) {
      const m = /^--((env|tree|index|parent|msg|commit|tag-name)-filter|setup)(=(.*))?$/s.exec(args[k])
      if (m) cmds.push({ text: m[3] ? m[4] : args[++k], away: true })
    }
  }
  return cmds.flatMap(c => {
    const out = c.words ? expand(c.words) : words(c.text ?? '')
    if (c.away || away) for (const x of out) x.chdir = null
    return out
  })
}

/** One simple command with what runs it peeled off (keywords, VAR=…, env, sudo, nice, time, nohup, timeout, xargs,
 *  setsid, stdbuf, ionice, flock, taskset, chrt, exec, watch, busybox, find -exec, script -c, sg), and the commands it
 *  runs: a shell's -c string, env -S, flock -c, watch's and sg's command, and what git runs itself (rebase -x …). A
 *  command run in another folder (env -C, sudo -D) carries it as `chdir` (null: not known). In a command that is not
 *  text (echo, grep …), every later word that is git, a shell or a wrapper is read as the command it would start too,
 *  as such a command marked `via`: that closes the class of wrappers not listed here (strace, /usr/bin/time -o git,
 *  systemd-run … sh -c) — the words they take for themselves cannot hide a push. */
function expand(orig, nested = false) {
  const w = [...orig]
  let out = null, chdir, fromStdin = false
  const moved = v => { chdir = chdir === undefined ? v : null }
  while (w.length) {
    const h = base(w[0])
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(w[0])) { const a = w.shift(); ASSIGNS?.push(a); continue }
    if (KEYWORDS.has(h)) { w.shift(); while (w[0]?.startsWith('-')) w.shift(); continue }
    if (h === 'ssh') {                                                   // ssh [opts] host cmd …: a command line, on another host
      w.shift(); peel(h, w); w.shift(); moved(null)
      out = w.length ? words(w.join(' ')) : []; break
    }
    if (Object.hasOwn(VALUE_OPTS, h)) {
      w.shift()
      if (h === 'xargs') fromStdin = true                                 // its command's last words come from its input
      const said = peel(h, w)
      if (said.chdir !== undefined) moved(said.chdir)
      if (said.split !== undefined) { out = words([said.split, ...w].join(' ')); break }   // env -S "cmd args": a command line
      for (let n = PLAIN_BEFORE[h] ?? 0; n > 0 && w.length; n--) w.shift()
      if (h === 'flock' && said.shell === undefined && w[0]?.startsWith('-')) Object.assign(said, peel(h, w))   // options after the file
      if (said.shell !== undefined) { out = words(said.shell); break }
      if (h === 'watch') { out = words(w.join(' ')); break }            // watch runs its words through sh -c
      continue
    }
    if (h === 'find') {                                                  // find … -exec cmd … ; (or +): each command it runs
      const runs = []
      for (let k = 1; k < w.length; k++) if (['-exec', '-execdir', '-ok', '-okdir'].includes(w[k])) {
        const e = w.slice(k + 1).findIndex(a => a === ';' || a === '+'); const cmd = e < 0 ? w.slice(k + 1) : w.slice(k + 1, k + 1 + e)
        runs.push(...expand(cmd, true)); k += cmd.length
      }
      if (runs.length) { out = [w.slice(0, 1), ...runs]; break }
      break
    }
    if (h === 'script') {                                                // script -c "cmd" [file]
      const k = w.findIndex((a, n) => n > 0 && (a === '-c' || a === '--command' || /^-[a-zA-Z]*c$/.test(a) || a.startsWith('--command=')))
      if (k > 0) { out = words(w[k].startsWith('--command=') ? w[k].slice(10) : w[k + 1] ?? ''); break }
    }
    if (h === 'sg') {                                                    // sg [-] group [-c] command: run by sh
      const a = w.slice(1); if (a[0] === '-') a.shift(); a.shift()
      out = words(a[0] === '-c' ? a[1] ?? '' : a.join(' ')); break
    }
    if (SHELLS.has(h)) { const c = shellCall(w); if (c.cmd !== undefined) { out = words(c.cmd); break } }
    break
  }
  if (out === null) {
    if (w.length && ['git', 'gh'].includes(base(w[0]))) w[0] = base(w[0])
    out = w.length ? [w, ...gitRuns(w)] : []
  }
  if (chdir !== undefined) for (const x of out) x.chdir = Object.hasOwn(x, 'chdir') ? null : chdir
  if (fromStdin) for (const x of out) x.stdinArgs = true
  if (nested) return out
  // a wrapper not listed above: every later word that would start a command is read as one (unless it is all text)
  const consumed = orig.length - w.length, head = w.length ? base(w[0]) : null
  const rest = out.length && out[0] === w && head && !TEXT.has(head) && !SHELLS.has(head)
  const end = rest ? orig.length : consumed
  for (let k = 1; k < end; k++) {
    if (k === consumed) continue                                         // the command's own first word: read above
    const b = base(orig[k])
    if (b === 'git' ? base(orig[k + 1] ?? '') === 'git' : !SHELLS.has(b) && !RUNS.has(b)) continue
    work(orig.length - k)
    for (const x of expand(orig.slice(k), true)) { x.via = 'scan'; out.push(x) }
  }
  return out
}

// git's own options that take the next word as their value.
// git 2.43's own options that take the next word (git(1); --exec-path alone prints a path and stops, so it takes none;
// --super-prefix is older gits')
const GIT_VALUE_OPTS = new Set(['-C', '-c', '--git-dir', '--work-tree', '--namespace', '--super-prefix', '--config-env', '--attr-source', '--shallow-file'])
/** The index of git's subcommand in a `git …` word list (its own options skipped), or -1. */
export function gitSub(w) {
  if (w[0] !== 'git') return -1
  let i = 1
  while (i < w.length && w[i].startsWith('-')) i += GIT_VALUE_OPTS.has(w[i]) ? 2 : 1
  return i < w.length ? i : -1
}

export const isGitCommit = command => words(command).some(w => { const i = gitSub(w); return !w.via && i > 0 && w[i] === 'commit' })

/** How a command commits: `here` — a real commit in the folder it starts in; `elsewhere` — one after a cd/pushd, with
 *  git -C/--git-dir/--work-tree, or with GIT_DIR/GIT_WORK_TREE or env -C anywhere in it (another repo, maybe). A dry
 *  run commits nothing. Both can be true. */
/**
 * The commits a command makes in this folder (not elsewhere, not dry runs), and the git adds before them: for each,
 * whether it takes every change (-a, --all, -am …; add -A, -u) and the paths it names (those files as they are now).
 */
export function commitsHere(command) {
  const VALUE = new Set(['-m', '--message', '-F', '--file', '-c', '-C', '--reuse-message', '--reedit-message', '--author', '--date', '--fixup', '--squash', '--cleanup', '-t', '--template', '--trailer', '-S', '--gpg-sign'])
  const out = []
  let moved = commitShape(command).elsewhere
  for (const w of words(command)) {
    if (['cd', 'pushd', 'popd'].includes(w[0])) { moved = true; continue }
    const i = gitSub(w)
    if (w.via || i <= 0 || !['commit', 'add', 'stage'].includes(w[i]) || w.includes('--dry-run') || w.includes('-n') && w[i] !== 'commit' || moved) continue
    if (w[i] !== 'commit') {
      // git add in the same command: what it stages goes into the commit that follows
      const args = w.slice(i + 1).filter(a => a !== '--')
      out.push({ add: true, all: args.some(a => ['-A', '--all', '-u', '--update', '--no-ignore-removal'].includes(a)), paths: args.filter(a => !a.startsWith('-')) })
      continue
    }
    const args = w.slice(i + 1), paths = []
    let all = false, rest = false, include = false
    for (let k = 0; k < args.length; k++) {
      const a = args[k]
      if (rest) { paths.push(a); continue }
      if (a === '--') { rest = true; continue }
      if (a === '--all') { all = true; continue }
      if (a.startsWith('--')) {
        const [name, value] = a.split(/=(.*)/s)
        if (name === '--include') include = true
        if (name === '--pathspec-from-file') paths.push(':/')                 // a list it cannot see: as if all
        else if ((name === '--include' || name === '--only') && value !== undefined) paths.push(value)
        else if (VALUE.has(name) && value === undefined) k++
        continue
      }
      if (/^-[A-Za-z]/.test(a)) {
        // a cluster of short flags: one that takes a value ends it (-am "x": -a, -m "x"; -ma: -m "a")
        for (let j = 1; j < a.length; j++) {
          if (a[j] === 'a') all = true
          if (a[j] === 'i') include = true
          if (VALUE.has(`-${a[j]}`)) { if (j === a.length - 1) k++; break }
        }
        continue
      }
      paths.push(a)
    }
    out.push({ all, include, paths })
  }
  return out
}

export function commitShape(command) {
  // git pointed elsewhere by the environment, or env -C: every commit in the command may be in another repo
  let moved = /(^|[\s;&|(])(export\s+)?GIT_(DIR|WORK_TREE)=/.test(command) || /(^|[\s;&|(])env(\s[^;&|\n]*)?\s(-C|--chdir)\b/.test(command)
  let here = false, elsewhere = false
  for (const w of words(command)) {
    if (['cd', 'pushd', 'popd'].includes(w[0])) { moved = true; continue }
    const i = gitSub(w)
    if (!w.via && i > 0 && w[i] === 'commit' && !w.includes('--dry-run')) {      // a "git" a scan found (ssh host git …): not here
      if (moved || w.chdir !== undefined || w.slice(1, i).some(o => /^(-C|--git-dir|--work-tree)(=|$)/.test(o))) elsewhere = true; else here = true
    }
  }
  return { here, elsewhere }
}

const escape = s => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** A branch name or pattern (`release/*`) as a test. */
export const branchTest = p => { const r = new RegExp(`^${escape(p).replace(/\\\*/g, '.*')}$`); return b => r.test(b) }
/** An owner phrase as a test: whole words (its own punctuation allowed), any case, any run of spaces between words. */
const phraseTest = p => {
  const r = new RegExp(`(?<![\\w])${p.trim().split(/\s+/).map(escape).join('\\s+')}(?![\\w])`, 'i')
  return t => r.test(t)
}

// git push's options, as `git push -h` lists them (git 2.43): [name, its value ('req': the next word or =…; 'opt': only
// =…), the option it is another name for, not negatable]. Every long option also has a --no- form, unless marked.
const PUSH_OPTS = [['verbose'], ['quiet'], ['repo', 'req'], ['all'], ['branches', null, 'all'], ['mirror'], ['delete'], ['tags'],
  ['dry-run'], ['porcelain'], ['force'], ['force-with-lease', 'opt'], ['force-if-includes'], ['recurse-submodules', 'req'], ['thin'],
  ['receive-pack', 'req'], ['exec', 'req'], ['set-upstream'], ['progress'], ['prune'], ['no-verify'], ['follow-tags'], ['signed', 'opt'],
  ['atomic'], ['push-option', 'req'], ['ipv4', null, null, true], ['ipv6', null, null, true]]
const PUSH_SHORT = { v: 'verbose', q: 'quiet', d: 'delete', n: 'dry-run', f: 'force', u: 'set-upstream', o: 'push-option', 4: 'ipv4', 6: 'ipv6' }
// each spelling a long option has: --name, --no-name, and for "no-verify" also --verify (negated)
const PUSH_FORMS = PUSH_OPTS.flatMap(([name, value, alias, noneg]) => {
  const opt = { name: alias ?? name, value }
  return [{ form: name, opt, neg: false }, ...(noneg ? [] : [{ form: `no-${name}`, opt, neg: true }]),
    ...(name.startsWith('no-') ? [{ form: name.slice(3), opt, neg: true }] : [])]
})

/**
 * A push's arguments read the way git's parse-options reads them: a long option may be any unique start of its name
 * (--rep is --repo, --no-dr is --no-dry-run); a value option takes `=value` or the next word (-o's value may follow it
 * in the cluster: -ox, -uo x); `--` ends the options. Returns { pos, opts: [{ name, neg, value }] }, or { error } for
 * what git itself would refuse (an unknown or ambiguous option, a value missing or not allowed): nothing is pushed then.
 */
export function parsePush(args) {
  const pos = [], opts = []
  for (let k = 0; k < args.length; k++) {
    const a = args[k]
    if (a === '--' || a === '--end-of-options') { pos.push(...args.slice(k + 1)); break }
    if (a === '--help') return { pos, opts, help: true }                             // git shows the help and stops
    if (!a.startsWith('-') || a === '-') { pos.push(a); continue }
    if (a.startsWith('--')) {
      const eq = a.indexOf('='), name = eq < 0 ? a.slice(2) : a.slice(2, eq), given = eq < 0 ? undefined : a.slice(eq + 1)
      const exact = PUSH_FORMS.find(f => f.form === name)
      const near = exact ? [exact] : PUSH_FORMS.filter(f => f.form.startsWith(name))
      const one = [...new Map(near.map(f => [`${f.opt.name}/${f.neg}`, f])).values()]
      if (!name || one.length !== 1) return { error: a }                       // unknown, or ambiguous: git refuses it
      const { opt, neg } = one[0]
      let value
      if (given !== undefined && (neg || !opt.value)) return { error: a }      // "takes no value"
      if (!neg && opt.value === 'req') { value = given ?? args[++k]; if (value === undefined) return { error: a } }
      else value = given
      opts.push({ name: opt.name, neg, value })
      continue
    }
    for (let j = 1; j < a.length; j++) {                                       // a cluster of short options: -nu, -uo x, -ox
      if (a[j] === 'h') return { pos, opts, help: true }                       // -h: git prints the usage and stops
      const name = PUSH_SHORT[a[j]]
      if (!name) return { error: a }
      if (name === 'push-option') {
        const value = j + 1 < a.length ? a.slice(j + 1) : args[++k]
        if (value === undefined) return { error: a }
        opts.push({ name, neg: false, value }); break
      }
      opts.push({ name, neg: false })
    }
  }
  return { pos, opts }
}
/** Whether a push option is on when the push runs: the last of its spellings decides (--dry-run --no-dry-run: off). */
const lastSays = (opts, name) => { const o = opts.findLast(x => x.name === name); return !!o && !o.neg }

// Settings that can decide where a push goes, or bring in settings that do (include): a push without src:dst is not
// judged by its text when a command sets them.
// (push.autoSetupRemote and the like only add to a push that already goes where its text says: not among them, R7 review 6)
const PUSH_SETTING = { test: v => { const k = v.split('=')[0]; return /^(push|remote|branch|include|includeif)\./i.test(k)
  && !/^push\.(autosetupremote|followtags|gpgsign|negotiate|usebitmaps|pushoption|useforceifincludes)$/i.test(k) } }
// Settings and variables that make a push run a command of git's own choosing (R7 review 6): an ssh or proxy command, a
// receive-pack or upload-pack, the ext:: transport allowed, a credential helper, hooks from elsewhere; and the variables that
// do the same, or point git at config files the hook does not read (whose remote.<name>.receivepack would run).
const RUN_KEY = /^(core\.(sshcommand|gitproxy|hookspath|askpass|fsmonitor)|remote\..+\.(receivepack|uploadpack|vcs)|protocol\.(.+\.)?allow|credential\.(.+\.)?helper)$/i
const RUN_ENV = /^(GIT_SSH|GIT_SSH_COMMAND|GIT_PROXY_COMMAND|GIT_EXEC_PATH|GIT_ALLOW_PROTOCOL|GIT_ASKPASS|SSH_ASKPASS|GIT_CONFIG_GLOBAL|GIT_CONFIG_SYSTEM|GIT_CONFIG|HOME|XDG_CONFIG_HOME)$/
// The variables that point git at config files other than the ones the hook reads (an alias there is not seen)
const CONFIG_MOVED = /^(GIT_CONFIG_GLOBAL|GIT_CONFIG_SYSTEM|GIT_CONFIG|HOME|XDG_CONFIG_HOME)$/
/** Whether a push (git command w, its subcommand at i) runs a command given in the command's own text: git -c or
 *  --config-env of a RUN_KEY (or a key known only when it runs), a RUN_ENV variable set, GIT_CONFIG_KEY_n or
 *  GIT_CONFIG_PARAMETERS naming one, or a `git config` write of one beside the push (R7 review 6). */
function runsOwnCommand(A, w, i) {
  if (gitSettings(w, i).some(v => { const k = v.split('=')[0]; return RUN_KEY.test(k) || /[$`]/.test(k) })) return true
  A.runs ??= setsGitEnv(A, RUN_ENV) || [...A.assigns, ...A.parsed.filter(x => ['export', 'declare', 'typeset', 'readonly', 'local'].includes(x[0])).flatMap(x => x.slice(1))].some(a => {
    const e = a.indexOf('='), name = a.slice(0, e), value = a.slice(e + 1)
    if (/^GIT_CONFIG_KEY_\d+$/.test(name)) return RUN_KEY.test(value) || /[$`]/.test(value)
    if (name === 'GIT_CONFIG_PARAMETERS') return /receivepack|uploadpack|sshcommand|gitproxy|hookspath|askpass|fsmonitor|protocol|credential|\.vcs|[$`]/i.test(value)
    return false
  }) || A.parsed.some(x => {
    const g = gitSub(x); if (g <= 0 || x[g] !== 'config') return false
    const args = x.slice(g + 1)
    return !args.some(a => ['--get', '--get-all', '--get-regexp', '-l', '--list', '--show-origin', 'get', 'list'].includes(a)) && args.some(a => RUN_KEY.test(a))
  })
  return A.runs
}
/** Whether a command gives git settings for its push that the guard's look at the config files does not see: git -c or
 *  --config-env before `push`, git's config in the environment (GIT_CONFIG_*, or HOME/XDG_CONFIG_HOME moved), or a
 *  git config (or `git remote add --mirror`) write in the same command, or a redirect into a config file. */
function oneOffSettings(A, w, i) {
  if (gitSettings(w, i).some(v => PUSH_SETTING.test(v) || /[$`]/.test(v.split('=')[0]))) return true
  // what does not depend on the push: worked out once for the command (R7 review 3: a thousand pushes stay quick)
  A.wide ??= setsGitEnv(A, /^(GIT_CONFIG\w*|HOME|XDG_CONFIG_HOME)$/) || A.targets.some(namesGitConfig) || A.parsed.some(x => {
    const g = gitSub(x); if (g <= 0) return false
    const args = x.slice(g + 1)
    if (x[g] === 'remote') return args[0] === 'add' && args.some(a => a.startsWith('--mirror'))
    if (x[g] !== 'config') return false
    const reads = args.some(a => ['--get', '--get-all', '--get-regexp', '-l', '--list', '--show-origin', 'get', 'list'].includes(a))
    return !reads && args.some(a => PUSH_SETTING.test(a) || a === '-e' || a === '--edit' || a === 'edit')
  })
  if (A.wide) return true
  // another tool writing a git config file (tee, sed -i, cp …): any word naming one, or a redirect into one (R7 review 1)
  A.namers ??= A.parsed.filter(x => x.some(namesGitConfig))
  return A.namers.some(x => x !== w)
}

/** Where a push spec's src:dst colon is: the first one outside ${…}, $(…) and backticks (refs have none), or -1. */
function specColon(sp) {
  let depth = 0, tick = false
  for (let k = 0; k < sp.length; k++) {
    const c = sp[k]
    if (c === '`') tick = !tick
    else if (c === '$' && (sp[k + 1] === '{' || sp[k + 1] === '(')) { depth++; k++ }
    else if ((c === '}' || c === ')') && depth) depth--
    else if (c === ':' && !depth && !tick) return k
  }
  return -1
}
/** The settings git's own options give one git command (-c k=v, --config-env k=ENV), as written. */
function gitSettings(w, i) {
  const out = [], opts = w.slice(1, i)
  for (let k = 0; k < opts.length; k++) {
    const v = opts[k] === '-c' || opts[k] === '--config-env' ? opts[++k] : opts[k].startsWith('--config-env=') ? opts[k].slice(13) : null
    if (v != null) out.push(v)
  }
  return out
}
/** Whether a command sets (VAR=… before a command, env VAR=…, export/declare) a variable whose name matches `name`. */
function setsGitEnv(A, name) {
  const set = a => name.test(a.split('=')[0])
  return A.assigns.some(set) || A.parsed.some(x => ['export', 'declare', 'typeset', 'readonly', 'local'].includes(x[0]) && x.slice(1).some(set))
}
/** Whether a word names a git config file: a repository's (.git/config, a worktree's, $GIT_DIR/config, $(git rev-parse
 *  --git-dir)/config), config.worktree, or the user's (~/.gitconfig, ~/.config/git/config). */
const namesGitConfig = t => /(^|\/)\.git\/(worktrees\/[^/]+\/)?config$|(^|\/)config\.worktree$|(^|\/)\.gitconfig$|(^|\/)\.config\/git\/config$/.test(t)
  || (/\/config$/.test(t) && /GIT_DIR|GIT_COMMON_DIR|git-dir|git-common-dir/.test(t)) || /git-path\s+config/.test(t)

// gh's global options that take a value, before the command.
const GH_VALUE_OPTS = new Set(['-R', '--repo', '--hostname'])
const GH_BODY_FILE = new Set(['-F', '--body-file'])
// gh's own commands (gh 2.105); any other first word is an alias or an extension
const GH_COMMANDS = new Set(['accessibility', 'agent-task', 'alias', 'api', 'attestation', 'auth', 'browse', 'cache', 'codespace', 'completion', 'config', 'copilot',
  'extension', 'ext', 'extensions', 'gist', 'gpg-key', 'help', 'issue', 'label', 'org', 'pr', 'preview', 'project', 'release', 'repo', 'ruleset', 'run', 'search', 'secret',
  'ssh-key', 'status', 'variable', 'version', 'workflow', 'discussion', 'skill', 'event', 'licenses', 'actions', 'environment', 'exit-codes', 'formatting',
  'mintty', 'reference', 'telemetry'])
// gh pr/issue actions that write text (list, view, checks… only read; their words are never refused).
const WRITES = new Set(['create', 'edit', 'comment', 'review'])

/**
 * The protected branch a gh command writes to on GitHub, or null (R7 review 5): `gh api` with a write method naming one
 * in its path (git/refs/heads/main, branches/main/…) or in a field that picks a branch (base, branch, ref, default_branch;
 * not a pull request's base), a GraphQL mutation that moves refs or names one, and `gh repo sync` of one (or of the
 * default branch, when none is named). `w[k]` is gh's command.
 */
function ghWrites(w, k, sub, action, method, isProtected, anyProtected, readFile) {
  const branchIn = v => { v = String(v ?? '').replace(/^refs\/heads\//, ''); return isProtected(v) ? v : null }
  if (sub === 'repo' && action === 'sync') {
    let b
    for (let n = k + 2; n < w.length; n++) { const m = /^(?:-b|--branch)(?:=(.*))?$/.exec(w[n]); if (m) b = m[1] ?? w[++n] }
    return b === undefined ? anyProtected : branchIn(b)
  }
  if (sub !== 'api') return null
  const VALUE = new Set(['-X', '--method', '-H', '--header', '-f', '-F', '--field', '--raw-field', '--input', '-q', '--jq', '-t', '--template', '--cache', '-p', '--preview', '--hostname', '-R', '--repo'])
  const fields = [], pos = []; let input
  // -F key=@file reads the value from the file, as --input does (R7 review 6)
  const typed = v => { const e = v.indexOf('='); if (e < 0 || v[e + 1] !== '@' || !readFile || v.slice(e + 2) === '-') return v
    let t; try { t = readFile(v.slice(e + 2)) } catch { t = null } return `${v.slice(0, e)}=${t ?? ''}` }
  for (let n = k + 1; n < w.length; n++) {
    const a = w[n], m = /^(-f|-F|--field|--raw-field|--input)(?:=?(.+))?$/s.exec(a)
    if (m) { const v = m[2] ?? w[++n]; if (m[1] === '--input') input = v; else fields.push(m[1] === '-F' || m[1] === '--field' ? typed(v ?? '') : v ?? ''); continue }
    if (VALUE.has(a)) { n++; continue }
    if (a.startsWith('-') && a !== '-') continue
    pos.push(a)
  }
  const verb = method !== 'GET' ? method : fields.length || input !== undefined ? 'POST' : 'GET'
  if (verb === 'GET' || verb === 'HEAD') return null
  const endpoint = (pos[0] ?? '').replace(/[?#].*$/, '')
  const pr = /(^|\/)pulls(\/|$)/.test(endpoint)                                     // a pull request's base is not a write to it
  const pairs = fields.map(f => { const e = f.indexOf('='); return e < 0 ? [f, ''] : [f.slice(0, e), f.slice(e + 1)] })
  if (input !== undefined && readFile && input !== '-') {
    let body; try { body = JSON.parse(readFile(input) ?? 'null') } catch { body = null }
    if (body && typeof body === 'object') for (const [key, v] of Object.entries(body)) {
      if (typeof v === 'string') pairs.push([key, v])
      else if (key === 'variables' && v && typeof v === 'object') for (const [vk, vv] of Object.entries(v)) if (typeof vv === 'string') pairs.push([vk, vv])
    }
  }
  // GraphQL: a mutation that moves refs, or names a protected branch in its text or its variables ($b with -f b=main); a
  // pull request's baseRefName is not a write to it (R7 review 6)
  if (/(^|\/)graphql$/.test(endpoint)) {
    const query = pairs.filter(([key]) => key === 'query').map(([, v]) => v).join('\n')
    if (!/\bmutation\b/.test(query)) return null
    if (/\b(updateRefs?|deleteRef)\b/.test(query)) return 'a ref'
    const baseVars = new Set([...query.matchAll(/\bbaseRefName\s*:\s*\$(\w+)/g)].map(x => x[1]))
    const text = query.replace(/\bbaseRefName\s*:\s*("(?:[^"\\]|\\.)*"|\$\w+)/g, '')
    const named = [...text.matchAll(/"(?:refs\/heads\/)?([^"]+)"/g)].map(x => branchIn(x[1])).find(Boolean)
    if (named) return named
    for (const [key, v] of pairs) if (key !== 'query' && !baseVars.has(key)) { const b = branchIn(v); if (b) return b }
    return null
  }
  const m = /(?:^|\/)(?:heads|branches)\/(.+)$/.exec(endpoint)
  if (m) { const parts = m[1].split('/'); for (let n = 1; n <= parts.length; n++) { const b = branchIn(parts.slice(0, n).join('/')); if (b) return b } }
  // a workflow dispatch or a deployment names the ref it runs on, and writes nothing to it (R7 review 6)
  const runsOn = /\/(dispatches|deployments)(\/|$)/.test(endpoint)
  for (const [key, v] of pairs) {
    if (!pr && !runsOn && /^(base|branch|ref|default_branch)$/.test(key)) { const b = branchIn(v); if (b) return b }
  }
  // a file written or deleted through the contents API with no branch named goes to the default branch (R7 review 6)
  if (/(^|\/)contents(\/|$)/.test(endpoint) && (verb === 'PUT' || verb === 'DELETE') && !pairs.some(([key]) => key === 'branch')) return 'the default branch'
  return null
}

/**
 * Why a session may not run this command, or null. `branch` is the branch checked out where it runs; `cfg` the
 * project's settings; `readFile(path)` (optional) returns a file's text or null, for bodies given as files.
 */
/**
 * The guard reads its rules from main (DECISIONS 37): the remote's default branch or main, else the local main. A
 * session that moved those refs could loosen its own guard, so the commands that move them are refused. Inherent
 * limit: a session that can run git can still get round this (a script, a raw edit of .git); this stops the plain ways.
 */
function movesRulesRef(sub, args, isProtected, localRules) {
  const say = what => `This ${what} would move the refs the guard reads its rules from (the remote's main, or main itself). That is a person's to do, not a session's.`
  // the refs the rules come from: the remote's HEAD, main and master; and, with no remote, the local main and master
  const REMOTE = ['refs/remotes/origin/main', 'refs/remotes/origin/master', 'refs/remotes/origin/HEAD']
  const LOCAL = localRules ? ['refs/heads/main', 'refs/heads/master'] : []
  const rulesRef = r => REMOTE.includes(r) || LOCAL.includes(r) || /^refs\/remotes\/[^/]+\/HEAD$/.test(r) || (localRules && r.startsWith('refs/heads/') && isProtected(r.slice(11)))
  const full = d => d.startsWith('refs/') ? d : /^(remotes|heads|tags)\//.test(d) ? `refs/${d}` : `refs/heads/${d}`
  // a pattern (*) is a rules ref if it could name one; matched without a regex, so a long run of * costs nothing
  const glob = (pat, str) => {
    const parts = pat.split('*'), last = parts.length - 1
    if (!str.startsWith(parts[0]) || !str.endsWith(parts[last]) || str.length < parts[0].length + parts[last].length) return false
    let at = parts[0].length
    for (let k = 1; k < last; k++) { const f = str.indexOf(parts[k], at); if (f < 0 || f + parts[k].length > str.length - parts[last].length) return false; at = f + parts[k].length }
    return true
  }
  const hits = d => d.includes('*') ? [...REMOTE, ...LOCAL].some(r => glob(full(d), r)) : rulesRef(full(d))
  const pos = args.filter(a => !a.startsWith('-'))
  const flag = (...f) => args.some(a => f.includes(a) || (/^-[A-Za-z]{2,}$/.test(a) && f.some(x => /^-[A-Za-z]$/.test(x) && a.includes(x[1]))))   // -rd is -r -d
  const optValue = name => { for (let k = 0; k < args.length; k++) { const [n, v] = args[k].split(/=(.*)/s); if (n === name) return v ?? args[k + 1] } return undefined }
  const looksLocal = r => r === '.' || r === '..' || /[\/]/.test(r ?? '') || /^file:/.test(r ?? '') || r === '$(pwd)'
  const specHits = s => { s = s.replace(/^\+/, ''); const k = s.lastIndexOf(':'); return k >= 0 && s.slice(k + 1) !== '' && hits(s.slice(k + 1)) }
  if (sub === 'replace') return pos.length === 0 || flag('-l', '--list') ? null : say('`git replace`')
  if (sub === 'update-ref') return pos.some(r => rulesRef(full(r))) || flag('--stdin') ? say('`git update-ref`') : null
  if (sub === 'symbolic-ref') return (pos.length >= 2 || flag('-d', '--delete')) && pos.some(r => rulesRef(full(r))) ? say('`git symbolic-ref`') : null
  if (sub === 'remote') {
    const [verb, name] = pos
    if (verb === 'set-head') return flag('-a', '--auto') ? null : say('`git remote set-head`')
    if (['set-url', 'rename', 'remove', 'rm'].includes(verb) && name === 'origin') return say(`\`git remote ${verb} origin\``)
    return null                                                                 // set-branches writes same-name mappings only
  }
  if (sub === 'config') {
    const reads = flag('--get', '--get-all', '--get-regexp', '-l', '--list', '--show-origin', 'get', 'list')
    if (reads) return null
    const unsets = flag('--unset', '--unset-all', '--remove-section', '--rename-section', 'unset')
    const p = pos.filter(a => !['set', 'unset'].includes(a)), [key, value] = p
    if (!key || (value === undefined && !unsets && !flag('--add', '--replace-all'))) return null   // "git config <key>" reads it
    if (/^url\..*\.(push)?insteadof$/i.test(key)) return say('rewrite of remote addresses (insteadOf)')
    if (/^remote\.origin\.(url|pushurl)$/i.test(key) || (unsets && /^remote\.origin(\.|$)/i.test(key))) return say('change to the remote origin\'s address')
    if (/^remote\..*\.fetch$/i.test(key) && value) {
      const remoteName = key.split('.').slice(1, -1).join('.'), v = value.replace(/^\+/, ''), k = v.lastIndexOf(':')
      const [src, dst] = [v.slice(0, k), v.slice(k + 1)]
      const sameNames = src.replace(/^refs\/heads\//, '') === dst.replace(new RegExp(`^refs/remotes/${remoteName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`), '') && dst.startsWith(`refs/remotes/${remoteName}/`)
      if (!sameNames && specHits(value)) return say('fetch mapping into a rules ref')
    }
    return null
  }
  if (sub === 'fetch' || sub === 'pull' || sub === 'push') {
    const refmap = optValue('--refmap')
    if (refmap && specHits(refmap)) return say('fetch mapping (--refmap) into a rules ref')
    const asPush = sub === 'push' ? parsePush(args) : null                                         // option values are not the remote
    const posArgs = asPush && !asPush.error ? asPush.pos : args.filter((a, k) => !a.startsWith('-') && args[k - 1] !== '--refmap')
    const [remote, ...specs] = posArgs
    for (const spec of specs) {
      const s = spec.replace(/^\+/, ''); const k = s.lastIndexOf(':')
      const [src, dst] = k < 0 ? [s, sub === 'push' ? s : ''] : [s.slice(0, k), s.slice(k + 1)]
      if (!dst) continue
      if (sub === 'push') {
        // nobody pushes into a repo's remote-tracking refs; and into this repo (any path to it) a rules branch moves
        if (full(dst).startsWith('refs/remotes/') && hits(dst)) return say('push into remote-tracking refs')
        if (looksLocal(remote) && (hits(dst) || ['refs/heads/main', 'refs/heads/master'].includes(full(dst)))) return say('push into this repository')
        continue
      }
      // the remote's own branches into its own tracking refs, same names: that is fetching, not moving
      if (remote === 'origin' && src === 'refs/heads/*' && dst === 'refs/remotes/origin/*') continue
      if (remote === 'origin' && full(dst) === `refs/remotes/origin/${src.replace(/^refs\/heads\//, '')}`) continue
      if (!localRules && full(dst).startsWith('refs/heads/')) continue          // local branches are not the rules with a remote
      if (hits(dst)) return say(`\`git ${sub}\` into a rules ref`)
    }
    return null
  }
  if (sub === 'branch') {
    const remote = flag('-r', '--remotes')
    const changes = flag('-f', '--force', '-M', '-m', '-D', '-d', '--delete', '--move', '-C', '-c', '--copy')
    return changes && pos.some(b => rulesRef(remote ? `refs/remotes/${b}` : `refs/heads/${b}`)) ? say('`git branch` change to a rules branch') : null
  }
  if (sub === 'checkout' || sub === 'switch' || sub === 'worktree')
    return args.some((a, k) => ['-B', '-C', '--force-create'].includes(a) && args[k + 1] && rulesRef(`refs/heads/${args[k + 1]}`)) ? say(`\`git ${sub}\` that resets a rules branch`) : null
  return null
}

export const MAX_COMMAND = 200_000
/** A session fixing another's pull request (its runner set GOBLIN_GUARD_NO_FORCE=1): a forced push would overwrite whoever pushed there meanwhile. */
export const NO_FORCE = 'This session pushes onto a pull request others may push to, so it never forces or deletes (no --force, -f, --force-with-lease, +refspec, --delete or :branch): if the push is rejected, `git fetch` the branch, rebase or merge onto it, check again, and push again.'
const UNKNOWN = '\0unknown branch', HEAD_DST = '\0HEAD'
/** The branch a command leaves checked out, when it switches (git checkout/switch <branch>, -b/-c <new>, rebase <upstream>
 *  <branch>, branch -m <new>): the name, UNKNOWN when it cannot be told (-, --detach, gh pr checkout, a name known only when
 *  it runs, a remote-tracking ref), or undefined when it does not switch (checkout <tree> -- <paths>, a new branch elsewhere). */
function switchesTo(x, cur) {
  if (x[0] === 'gh') { const k = x.indexOf('pr'); return k > 0 && x[k + 1] === 'checkout' ? UNKNOWN : undefined }
  const i = gitSub(x); if (i < 0) return undefined
  if (x.chdir !== undefined || x.slice(1, i).some(o => /^(-C|--git-dir|--work-tree)(=|$)/.test(o))) return undefined   // another checkout's
  const sub = x[i], a = x.slice(i + 1)
  const name = n => n === undefined || n === 'HEAD' ? undefined : n === '-' || /[$`~^:@{\\*?[]/.test(n) || /^(refs\/remotes\/|remotes\/|origin\/)/.test(n) ? UNKNOWN : n.replace(/^refs\/heads\//, '')
  if (sub === 'checkout' || sub === 'switch') {
    const pos = []; let made, detach = false
    for (let k = 0; k < a.length; k++) {
      const o = a[k]
      if (o === '--') { if (sub === 'checkout') return undefined; pos.push(...a.slice(k + 1, k + 2)); break }   // checkout … -- paths
      if (['-b', '-B', '-c', '-C', '--orphan', '--create', '--force-create'].includes(o)) { made = a[++k]; continue }
      if (/^--(orphan|create|force-create)=/.test(o)) { made = o.slice(o.indexOf('=') + 1); continue }
      if (/^-[bBcC]./.test(o)) { made = o.slice(2); continue }
      if (o === '--detach' || (sub === 'switch' && o === '-d')) { detach = true; continue }
      if (o === '-p' || o === '--patch' || o.startsWith('--pathspec-from-file')) return undefined
      if (o === '--conflict') { k++; continue }
      if (o.startsWith('-') && o !== '-') continue
      pos.push(o)
    }
    if (made !== undefined) return name(made) ?? UNKNOWN
    if (detach) return UNKNOWN
    if (sub === 'checkout' && pos.length !== 1) return undefined                     // checkout <tree> <paths>: no switch
    return pos.length ? name(pos[0]) : undefined
  }
  if (sub === 'rebase') {
    if (a.some(o => ['--continue', '--abort', '--skip', '--quit', '--edit-todo', '--show-current-patch'].includes(o))) return undefined
    const pos = []; let rootOpt = false
    for (let k = 0; k < a.length; k++) {
      const o = a[k]
      if (o === '--') break
      if (['--onto', '-s', '--strategy', '-X', '--strategy-option', '-x', '--exec'].includes(o)) { k++; continue }
      if (o === '--root') rootOpt = true
      if (o.startsWith('-')) continue
      pos.push(o)
    }
    return name(rootOpt ? pos[0] : pos[1])
  }
  if (sub === 'branch' && a.some(o => o === '--move' || /^-[a-zA-Z]*[mM]$/.test(o))) {
    const pos = a.filter(o => !o.startsWith('-'))
    if (pos.length === 1) return name(pos[0]) ?? UNKNOWN
    if (pos.length === 2 && pos[0] === cur) return name(pos[1]) ?? UNKNOWN
  }
  return undefined
}

/** The command read once: its simple commands, the files its redirections name, the variables it sets. */
function analyse(command) {
  TARGETS = []; ASSIGNS = []
  try { return { parsed: words(command), targets: TARGETS, assigns: ASSIGNS } } finally { TARGETS = null; ASSIGNS = null }
}
export const TOO_LARGE = 'This command was too large to check in time: split it into smaller commands, or put it in a script file.'
export function commandProblem(command, branch, cfg, opts = {}) {
  try { return problemIn(command, branch, cfg, opts) } catch (e) {
    if (e instanceof RangeError) return 'This command is nested too deep for the guard to check: write it more simply, or put it in a script file.'
    if (e?.code === 'GUARDLARGE' || e?.code === 'GUARDLATE') return TOO_LARGE
    throw e
  }
}
function problemIn(command, branch, cfg, { readFile = null, remoteIsEmpty = null, pushMapped = null, unverifiedRemote = null, unverifiedNoMain = false, cwd = null, sameCheckoutAs = null, root = null, cdpath = process.env.CDPATH, deadline = null, gitAlias = null, gitCommand = null, pushRuns = null, ghAlias = null, aliasDepth = 0, stdinFrom = null } = {}) {
  if (String(command).length > MAX_COMMAND) return `This command is too long for the guard to check (over ${MAX_COMMAND} characters): put it in a script file, or split it.`
  const A = analyse(command), parsed = A.parsed
  // an alias run by xargs (echo origin HEAD:main | xargs git p): its commands take their last words from the outer
  // command's input (R7 review 6)
  if (stdinFrom != null) for (const x of parsed) x.stdinArgs = true
  const inputText = stdinFrom ?? command
  const prot = (cfg.protectedBranches || []).map(branchTest)
  const isProtected = b => b != null && prot.some(t => t(b))
  const refuse = b => `A session never pushes to ${b}: push your own branch and open a pull request with \`gh pr create\`; the merge queue merges it.`
  const phrases = (cfg.ownerPhrases || []).map(p => ({ p, test: phraseTest(p) }))
  // where each git command runs (R7 review 1, 2): the hook's folder, or another (cd, pushd/popd, git -C …); null when
  // unknown. Worked out only when the command pushes (the folders are asked of git).
  const START = cwd ?? '/.the-hooks-folder'
  const pushes = parsed.some(x => { const g = gitSub(x); return g > 0 && x[g] === 'push' })
  const cdpathSet = (cdpath != null && cdpath !== '') || setsGitEnv(A, /^CDPATH$/)
  const physical = p => { try { return realpathSync.native(p) } catch { return null } }   // native: links resolved before .., as the kernel does
  const at = (from, p, { raw = false } = {}) => {
    if (from === null || p === undefined || /[$\x60*?]/.test(p) || p === '-') return null
    p = p.replace(/^~(?=\/|$)/, homedir())
    if (raw) return physical(p.startsWith('/') ? p : `${from}/${p}`)            // git -C, cd -P: the kernel resolves links before ..
    return posix.resolve(from, p).replace(/\/+$/, '') || '/'                      // cd: the shell's logical path
  }
  const seenCheckout = new Map()
  const checkoutOf = d => {                                                     // 'same' | 'other' | 'none' | 'unknown'
    if (d === null) return 'unknown'
    if (d === START) return 'same'
    if (cwd == null || !sameCheckoutAs) return 'unknown'
    if (!seenCheckout.has(d)) { const v = sameCheckoutAs(d); seenCheckout.set(d, v === true ? 'same' : v === false ? 'other' : v) }
    return seenCheckout.get(d)
  }
  const TOPLEVEL = /^(?:\$\(|\x60)\s*git\s+rev-parse\s+--show-toplevel\s*(?:\)|\x60)(\/.*)?$/
  const hereAt = new Map(), cdTargets = []
  const nothingMakes = (x, name) => parsed.every(y => y === x || y.every(a => !a.includes(name) && !/[$`*?[]/.test(a))) && A.targets.every(t => !t.includes(name))
  if (pushes) {
    let here = START, prev = null; const stack = []
    const go = (cmd, args) => {
      const opts = [], k = args.findIndex(a => !(a.startsWith('-') && a !== '-' && a !== '--' && (opts.push(a), true)))
      const t = k < 0 ? undefined : args[k] === '--' ? args[k + 1] : args[k]
      if (t === undefined) return cmd === 'pushd' ? null : homedir()
      if (t === '-') return prev
      const top = TOPLEVEL.exec(t)                                                  // the top of the checkout it is in, and a folder in it
      if (top) return checkoutOf(here) === 'same' && root ? (top[1] ? at(root, `.${top[1]}`, { raw: opts.some(o => /^-[a-zA-Z@]*P/.test(o)) }) : root) : null
      if (cdpathSet && !t.startsWith('/') && !/^\.\.?(\/|$)/.test(t)) return null      // CDPATH may send a plain name anywhere
      return at(here, t, { raw: opts.some(o => /^-[a-zA-Z@]*P/.test(o)) })
    }
    for (const x of parsed) {
      hereAt.set(x, here)
      if (x[0] === 'cd' || x[0] === 'pushd') {
        // run in a folder of its own (env -C sh -c "cd …"): where it goes is not followed
        let next = /^[+-]\d+$/.test(x[1] ?? '') || x.chdir !== undefined ? null : go(x[0], x.slice(1))
        // a cd into a folder that is not there fails and leaves the shell where it was, when nothing else in the command
        // could make it (no other word names it, nor anything known only when it runs) (R7 review 5)
        if (next !== null && cwd != null && next !== here && !existsSync(next) && nothingMakes(x, posix.basename(next))) next = here
        if (x[0] === 'pushd') stack.push(here)
        prev = here; here = next; cdTargets.push(next)
      } else if (x[0] === 'popd') { prev = here; here = x.length > 1 ? null : stack.length ? stack.pop() : null }
    }
  }
  // the branch checked out where each command runs, followed through the command as the folder is (R7 review 4: checkout
  // main && merge && push); UNKNOWN when it cannot be told (checkout -, --detach, gh pr checkout, a name known only then)
  const branchAt = new Map()
  if (pushes) { let cur = branch; for (const x of parsed) { branchAt.set(x, cur); const next = switchesTo(x, cur); if (next !== undefined) cur = next } }
  // values the command gives its variables (B=main; export B=main): a destination that uses one is judged by them (R7 review 4)
  const vars = new Map()
  const setVar = a => { const k = a.indexOf('='); if (k > 0) vars.set(a.slice(0, k), [...(vars.get(a.slice(0, k)) ?? []), a.slice(k + 1)]) }
  A.assigns.forEach(setVar)
  for (const x of parsed) if (['export', 'declare', 'typeset', 'readonly', 'local'].includes(x[0])) x.slice(1).filter(a => /^[A-Za-z_]\w*=/.test(a)).forEach(setVar)
  // any cd in the command into another checkout (or somewhere unknown) makes every push in it "elsewhere": a function or a
  // loop may run a push after it (R7 review 2)
  let cdAway
  const cdElsewhere = () => (cdAway ??= cdTargets.some(t => ['other', 'unknown'].includes(checkoutOf(t))))
  // git's repository-location variables (R7 review 5: GIT_COMMON_DIR brings another config, and its remote.<name>.push)
  const gitMoves = setsGitEnv(A, /^GIT_(DIR|WORK_TREE|COMMON_DIR|OBJECT_DIRECTORY|ALTERNATE_OBJECT_DIRECTORIES|NAMESPACE|CEILING_DIRECTORIES|DISCOVERY_ACROSS_FILESYSTEM)$/)
  // a git alias given in the command itself could run a push the guard does not see as one (R7 review 1)
  const aliasInEnv = setsGitEnv(A, /^GIT_CONFIG\w*$/) && /alias\./i.test(command)
  // …or in config files the command points git at (GIT_CONFIG_GLOBAL=f, HOME=d …): a name git has no command for is refused
  // under them, since the alias it may be is not read (R7 review 6)
  const configMoved = setsGitEnv(A, CONFIG_MOVED)
  const ghConfigMoved = setsGitEnv(A, /^(GH_CONFIG_DIR|XDG_CONFIG_HOME|HOME|AppData)$/)
  const ghWords = parsed.filter(x => x[0] === 'gh').length
  // git commands run here: not a "git" word a scan found in another program's words (apt-get install git …, R7 review 3)
  const gitWords = parsed.filter(x => !x.via && gitSub(x) > 0).length
  const anyProtected = (cfg.protectedBranches || [])[0]
  const dstText = sp => sp.slice(specColon(sp) + 1)                                  // the whole spec when it has no colon
  /** A push spec's destination branch (HEAD_DST for HEAD or @), or a protected one when it is a pattern. */
  const dest = s => {
    let d = s.replace(/^\+/, ''); const k = specColon(d), mapped = k >= 0; if (mapped) d = d.slice(k + 1)
    if (mapped && d === '') return anyProtected                                     // ':' pushes every matching branch
    // a pattern, braces the shell expands, or a glob (? [ *) the shell may expand to a file named HEAD:main: a real ref
    // name never holds one (R7 review 5)
    // (a brace expands only with a comma or a .. in it, and not in quotes: 'HEAD:work/{x}' is a plain name, R7 review 6)
    if (/[*?[]/.test(d) || /\{[^}]*(,|\.\.)[^}]*\}/.test(d)) return anyProtected
    d = d.replace(/^refs\/heads\//, '').replace(/^heads\//, '')                    // git finds heads/main on the remote too
    return d === 'HEAD' || d === '@' ? HEAD_DST : d
  }
  const RECEIVE = 'This push runs a command of its own on the receiving side (--receive-pack, --exec, or remote.<name>.receivepack), which could do anything there: a session never does that. Push without it, e.g. `git push origin HEAD:work/<topic>`.'
  const runTimeMsg = what => `This ${what}'s destination is known only when it runs, so it cannot be checked: name your own branch, e.g. \`git push -u origin HEAD:work/<topic>\`.`
  const RUNS = 'This push would have git run a command of its own (an ssh or proxy command, a receive-pack or upload-pack, the ext:: transport, a credential helper or hooks given in the command, or git config moved by GIT_CONFIG_GLOBAL, HOME or the like, or set in this repository\'s config), which could do anything: a session never does that. Push plainly, e.g. `git push origin HEAD:work/<topic>`.'
  let mapped
  for (const w of parsed) {
    if (deadline != null && Date.now() > deadline) return TOO_LARGE
    if (['cd', 'pushd', 'popd'].includes(w[0])) continue
    const i = gitSub(w)
    const isPush = i > 0 && w[i] === 'push'                                        // its --help: read with its options, below
    if (!isPush && w.some((a, n) => a === '--help' && n > 0 && !w[n - 1].startsWith('-'))) continue   // help changes nothing (not another option's value)
    if (i > 0) {
      const alias = 'A git alias given in the command itself (git -c alias.…, --config-env, GIT_CONFIG_…, or `git config alias.…` beside another git command) could run a push the guard cannot see: set the alias in a command of its own, or run the git command itself.'
      if (gitSettings(w, i).some(v => /^alias\./i.test(v)) || aliasInEnv) return alias
      if (w[i] === 'config' && gitWords - (w.via ? 0 : 1) > 0 && w.slice(i + 1).some(a => /^alias\./i.test(a))) return alias
      if (configMoved && gitCommand && !gitCommand(w[i]))
        return `This command points git at config files of its own (GIT_CONFIG_GLOBAL, GIT_CONFIG_SYSTEM, HOME or XDG_CONFIG_HOME), where \`git ${w[i]}\` may be an alias the guard cannot read: run git's own command, or leave git's config where it is.`
      // a local branch made a symbolic ref to a protected one pushes to it under its own name (R7 review 1)
      if (w[i] === 'symbolic-ref') {
        const p = w.slice(i + 1).filter((a, k, all) => !a.startsWith('-') && all[k - 1] !== '-m')
        if (p.length >= 2 && /^refs\/heads\//.test(p[0]) && isProtected(p[1].replace(/^refs\/heads\//, '')))
          return `This makes ${p[0]} a symbolic ref to ${p[1]}, so a push of it would push to ${p[1].replace(/^refs\/heads\//, '')}: a session never does that.`
      }
    }
    // with a remote (the rules from origin), local branches are not the rules; unknown: as if no remote (strictest)
    const localRules = !(typeof cfg.source === 'string' && /^origin\//.test(cfg.source))
    if (i > 0) { const moved = movesRulesRef(w[i], w.slice(i + 1), isProtected, localRules); if (moved) return moved }
    // a git alias set by an earlier command (git config alias.p push; git p origin HEAD:main): what it runs is read as the
    // command (R7 review 5). Only a name git has no command for is an alias; the hook asks git (gitAlias).
    // A git word a scan found (./run.sh git p …) and one run by xargs are looked up too (R7 review 6).
    const again = { readFile, remoteIsEmpty: null, pushMapped, unverifiedRemote, unverifiedNoMain, cwd, sameCheckoutAs, root, cdpath, deadline, gitAlias, gitCommand, pushRuns, ghAlias, aliasDepth: aliasDepth + 1 }
    const quote = a => `'${a.replaceAll("'", "'\\''")}'`
    if (i > 0 && gitAlias && aliasDepth < 8) {
      const value = gitAlias(w[i])
      if (value != null) {
        const rest = w.slice(i + 1).map(quote).join(' ')
        const text = value.startsWith('!') ? `${value.slice(1)} ${rest}` : `${w.slice(0, i).map(quote).join(' ')} ${value} ${rest}`
        const inner = problemIn(text, branchAt.get(w) ?? branch, cfg, { ...again, stdinFrom: w.stdinArgs ? inputText : stdinFrom })
        if (inner) return `\`git ${w[i]}\` is an alias for \`${value}\`: ${inner}`
      }
    }
    // goblinworks review 2 of #18: no forced send-pack in a session that never forces
    if (i > 0 && w[i] === 'send-pack' && cfg.noForce && w.slice(i + 1).some(a => a === '--force' || a === '-f' || a.startsWith('+') || a.startsWith(':') || a === '--mirror')) return NO_FORCE
    // git send-pack and git subtree push send to a remote's refs as push does (R7 review 5)
    if (i > 0 && (w[i] === 'send-pack' || (w[i] === 'subtree' && w.slice(i + 1).includes('push'))) && prot.length) {
      if (runsOwnCommand(A, w, i)) return RUNS
      const cur = branchAt.get(w) ?? branch, a = w.slice(i + 1), pos = []
      let every = false
      for (let k = 0; k < a.length; k++) {
        const o = a[k]
        if (o === '--') { pos.push(...a.slice(k + 1)); break }
        if (!o.startsWith('-') || o === '-') { pos.push(o); continue }
        if (w[i] === 'send-pack') {
          if (/^--(receive-pack|exec)(=|$)/.test(o)) return RECEIVE
          if (/^--(all|mirror|stdin)$/.test(o)) every = true                        // every branch, or refs from its input
        } else if (/^(-P|--prefix|-m|--message|-b|--branch|--onto|--annotate)$/.test(o)) k++
      }
      if (/receivepack/i.test(command)) return RECEIVE
      const specs = w[i] === 'send-pack' ? pos.slice(1) : pos.slice(pos.indexOf('push') + 2)   // after the remote
      if (every || specs.length === 0) return refuse(anyProtected)                    // matching or every ref: main too
      if (specs.some(sp => /[$`]/.test(sp))) return runTimeMsg(w[i] === 'send-pack' ? 'send-pack' : 'subtree push')
      const hit = specs.map(dest).map(x => x === HEAD_DST ? cur : x).find(x => x === UNKNOWN || isProtected(x))
      if (hit) return refuse(hit === UNKNOWN ? anyProtected : hit)
    }
    if (i > 0 && w[i] === 'push' && (prot.length || unverifiedRemote || cfg.noForce)) {
      const rest = w.slice(i + 1)
      // the options as git reads them (R7): unique starts of long options, values taken as git takes them
      const parsedPush = parsePush(rest)
      if (parsedPush.error) return `The guard reads a push's options as git does and cannot read \`${parsedPush.error}\` (unknown, ambiguous, or its value missing or not allowed; git would refuse it too): write the options out in full.`
      const { opts } = parsedPush
      if (parsedPush.help || lastSays(opts, 'dry-run')) continue                                          // changes nothing
      // a session fixing another's pull request never forces or deletes (goblinworks review 2 of #18): --force, -f,
      // --force-with-lease, a +refspec, --delete, :branch, --mirror, --prune
      if (cfg.noForce && (['force', 'force-with-lease', 'delete', 'mirror', 'prune'].some(n => lastSays(opts, n))
        || parsedPush.pos.slice(1).some(sp => sp.startsWith('+') || sp.startsWith(':')))) return NO_FORCE
      // a receive-pack of its own runs any command on the receiving side, whatever the destination (R7 review 5)
      if (opts.some(o => ['receive-pack', 'exec'].includes(o.name) && !o.neg) || /receivepack/i.test(command)) return RECEIVE
      // a command git runs for the push, given in its own text (an ssh command, ext::, config moved elsewhere …), or set
      // earlier in the repository's config (R7 review 6)
      if (runsOwnCommand(A, w, i) || /^ext::/i.test(parsePush(rest).pos[0] ?? '') || (pushRuns && pushRuns(parsePush(rest).pos[0] ?? null))) {
        const named = parsePush(rest).pos.slice(1).map(dest).find(isProtected)          // one that names main: said as such
        return named ? refuse(named) : RUNS
      }
      // those that push every branch are refused however written (--mirr, --al, --b, -c remote.<name>.mirror below)
      if (opts.some(o => ['all', 'mirror'].includes(o.name) && !o.neg)) return refuse((cfg.protectedBranches).join(' or ') || 'a protected branch')
      const pos = parsedPush.pos
      const specs = pos.slice(1)                                                       // after the remote
      const tagsOnly = lastSays(opts, 'tags') && specs.length === 0
      // run in another checkout (cd, pushd, git -C/--git-dir/--work-tree, GIT_DIR, env -C): its branch and config are not
      // the ones read here, so only src:dst specs with a destination that is not protected go (R7 review 1)
      let where = hereAt.has(w) ? hereAt.get(w) : START
      if (w.chdir !== undefined) where = w.chdir === null ? null : at(where, w.chdir, { raw: true })   // env -C, sudo -D: this command only
      for (let k = 1; k < i; k++) if (w[k] === '-C') where = at(where, w[++k], { raw: true }); else if (GIT_VALUE_OPTS.has(w[k])) k++
      const elsewhere = gitMoves || w.slice(1, i).some(o => /^--(git-dir|work-tree)(=|$)/.test(o)) || checkoutOf(where) !== 'same' || cdElsewhere()
      // the branch checked out when this push runs (a checkout or switch earlier in the command moves it, R7 review 4)
      const cur = branchAt.has(w) ? branchAt.get(w) : branch, curUnknown = cur === UNKNOWN
      const curProtected = curUnknown || isProtected(cur)
      const named0 = specs.map(dest).find(isProtected)                                  // a protected destination: said as such
      if (elsewhere && named0) return refuse(named0)
      // HEAD, @ or nothing there: that checkout's branch, which the guard does not read (R7 review 4: said as such)
      if (elsewhere && !tagsOnly && (specs.length === 0 || specs.some(sp => specColon(sp) < 0 || /[$`]/.test(dstText(sp)) || dest(sp) === HEAD_DST)))
        return 'This push runs in another folder or checkout (cd, pushd, git -C, --git-dir, GIT_DIR, GIT_COMMON_DIR or env -C), whose branch and git config the guard does not read: name the destination, e.g. `git push origin HEAD:work/<topic>`, or run the push from the project\'s own folder.'
      const onWhat = curUnknown ? 'the branch checked out then is not known (a checkout or switch earlier in the command)' : `you are on ${cur}`
      // xargs adds its input to the push's words: its destination is known only when it runs (R7 review 4)
      const runTime = sp => /[$`]/.test(dstText(sp))
      const fromInput = w.stdinArgs && !named0                                         // one that names main is refused as such below
      if (curProtected && (specs.some(runTime) || fromInput))
        return `This push's destination is known only when it runs, so it cannot be checked, and ${onWhat}: name your own branch, e.g. \`git push -u origin HEAD:work/<topic>\`.`
      // known only when it runs, but its text names a protected branch (HEAD:\${X:-main}): refused on any branch
      const named = sp => (cfg.protectedBranches || []).some(p => !p.includes('*') && new RegExp(`(^|[^\\w./])${escape(p)}($|[^\\w./-])`).test(dstText(sp).replace(/^refs\/heads\//, '')))
      if (specs.some(sp => /[$`]/.test(dstText(sp)) && named(sp)))
        return 'This push\'s destination is known only when it runs, and its text names a protected branch: name your own branch, e.g. `git push -u origin HEAD:work/<topic>`.'
      // …or a variable the command sets to one (B=main; git push origin HEAD:$B), or it reads the remote's default branch
      // ($(git symbolic-ref … origin/HEAD), git remote show), or xargs gives it words from a text naming one (R7 review 4)
      const usesProtected = sp => [...dstText(sp).matchAll(/\$\{?([A-Za-z_]\w*)/g)].some(m => (vars.get(m[1]) ?? []).some(v => {
        v = v.replace(/^["']|["']$/g, '').replace(/^refs\/heads\//, ''); return isProtected(v) || named(`x:${v}`) }))
      const DEFAULT = /origin\/HEAD|refs\/remotes\/[^\s/]+\/HEAD|symbolic-ref|remote\s+show|ls-remote\s+--symref|defaultBranch/
      if (specs.some(sp => runTime(sp) && (usesProtected(sp) || DEFAULT.test(dstText(sp)))) || (fromInput && named(`x:${inputText}`)))
        return 'This push\'s destination is known only when it runs, and the command gives it a protected branch (a variable set to one, the remote\'s default branch, or xargs\'s input naming one): name your own branch, e.g. `git push -u origin HEAD:work/<topic>`.'
      // the config may send a push elsewhere than its spec says (remote.<name>.push, push.default upstream): only a spec
      // that names its destination (src:dst) is judged by its text then. Settings the command gives itself (git -c,
      // GIT_CONFIG_*, a git config write beside the push) are not in the files the hook reads: the same (R7).
      if (!tagsOnly && (specs.length === 0 || specs.some(sp => specColon(sp) < 0))) {
        if (oneOffSettings(A, w, i))
          return 'This command gives git settings of its own (git -c, --config-env, GIT_CONFIG_…, HOME, or a `git config` change beside the push) that could decide where the push goes, and the guard cannot read them: name the destination, e.g. `git push origin HEAD:work/<topic>`, and make any git config change in a command of its own.'
        if (pushMapped && (mapped ??= pushMapped()))
          return 'This project\'s git config decides where a push goes (remote.<name>.push or .mirror, or push.default upstream, tracking or matching), so the guard cannot tell from the command: name the destination, e.g. `git push origin HEAD:work/<topic>`.'
      }
      const hit = specs.length === 0 ? (tagsOnly ? null : curProtected ? cur : null) : specs.map(dest).map(x => x === HEAD_DST ? cur : x).find(x => x === UNKNOWN || isProtected(x)) ?? null
      // origin added since the rules were pinned, its main not fetched here (DECISIONS 54): the rules it holds are not
      // known, and a push can reach it by another name or by its address, so every push waits (R7) — but the first push
      // to a new, empty repository, which overwrites nothing
      const held = !!unverifiedRemote
      // DECISIONS 54: the first push to a new, empty repository (no branches, no tags) overwrites nothing. Only a plain,
      // single `git push <remote> <spec>…` qualifies: no other command beside it (cd, a second push), no git options or
      // settings before `push`, no force of any kind, a configured remote by name; the hook asks that remote's one
      // address whether it is empty (remoteIsEmpty).
      const plain = parsed.length === 1 && /^git\s+push\s/.test(command.trim()) && w[0] === 'git' && i === 1 && pos.length >= 2   // no VAR=… before it
        && /^[A-Za-z0-9][\w.-]*$/.test(pos[0])
        && rest.every(a => !a.startsWith('-') || ['-u', '--set-upstream', '-q', '--quiet', '-v', '--verbose', '--no-verify'].includes(a))   // these options only
        && !specs.some(sp => sp.startsWith('+') || sp.startsWith(':'))
        && !rest.some(a => a.startsWith('--recurse-submodules'))
      let empty
      const firstPush = () => (empty ??= !!(plain && remoteIsEmpty?.(pos[0])))
      if (held && !firstPush()) {
        const fetch = `\`git fetch ${unverifiedRemote} && git remote set-head ${unverifiedRemote} -a\``
        // what this machine has of origin cannot say whether it has a main (a branch fetched by name is not all of it): say both
        return `${unverifiedRemote}'s main is not fetched here, so the guard does not know its rules yet: until it is, every push waits but a first push to a new, empty repository. `
          + `Fetch it first: \`git fetch ${unverifiedRemote}\`, then \`git remote set-head ${unverifiedRemote} -a\`. `
          + `If ${unverifiedRemote} has no main${unverifiedNoMain ? ' (a branch may have been pushed to it before main)' : ''}, that step fails and there are no rules to fetch; pushing main to a repository that already has branches is a person's (DECISIONS 54): ask a person to push main from a terminal (\`git push ${unverifiedRemote} main\`), then run ${fetch}.`
      }
      if (hit === UNKNOWN) return 'This push sends the current branch after a checkout or switch earlier in the command, and the branch checked out then is not known (checkout -, --detach, gh pr checkout, a name known only when it runs), so it counts as protected: name the destination, e.g. `git push origin HEAD:work/<topic>`.'
      if (hit && !firstPush()) return refuse(hit)
    }
    if (w[0] === 'gh') {
      let k = 1
      while (k < w.length && w[k].startsWith('-')) k += GH_VALUE_OPTS.has(w[k]) ? 2 : 1
      const [sub, action] = [w[k], w[k + 1]]
      // gh aliases (R7 review 6): set beside another gh command, or under gh config the command moves, are not read; one set
      // earlier is read as what it runs
      if (sub === 'alias' && ['set', 'import'].includes(action) && ghWords > 1)
        return 'A gh alias set in the command itself could run a write the guard cannot see: set the alias in a command of its own, or run the gh command itself.'
      if (sub && !GH_COMMANDS.has(sub) && !sub.startsWith('-')) {
        if (ghConfigMoved) return `This command points gh at config of its own (GH_CONFIG_DIR, XDG_CONFIG_HOME or HOME), where \`gh ${sub}\` may be an alias the guard cannot read: run gh's own command.`
        const value = ghAlias && aliasDepth < 8 ? ghAlias(sub) : null
        if (value != null) {
          const args = w.slice(k + 1); let body = value.startsWith('!') ? value.slice(1) : value; const extra = []
          args.forEach((a, n) => { if (body.includes('$')) body = body.replaceAll(`$${n + 1}`, quote(a)); else extra.push(quote(a)) })
          const text = value.startsWith('!') ? `${body} ${extra.join(' ')}` : `gh ${w.slice(1, k).map(quote).join(' ')} ${body} ${extra.join(' ')}`
          const inner = problemIn(text, branchAt.get(w) ?? branch, cfg, { ...again, stdinFrom: w.stdinArgs ? inputText : stdinFrom })
          if (inner) return `\`gh ${sub}\` is an alias for \`${value}\`: ${inner}`
        }
      }
      const method = (() => { for (let n = k; n < w.length; n++) {
        const m = /^(?:-X|--method)=?(.*)$/.exec(w[n]); if (m) return (m[1] || w[n + 1] || '').toUpperCase() } return 'GET' })()
      const merges = (sub === 'pr' && action === 'merge') ||
        (sub === 'api' && ((method === 'PUT' && w.some(a => /\/pulls\/[^/\s]+\/merge\b/.test(a))) || w.some(a => /\bmergePullRequest\b/.test(a))))
      if (merges && !cfg.sessionsMayMerge) return 'Merging is the merge queue\'s: open the pull request and leave it.'
      const written = prot.length ? ghWrites(w, k, sub, action, method, isProtected, anyProtected, readFile) : null
      if (written) return `This gh command writes to ${written} on GitHub (a ref, a merge, a file or a sync on it): a session never does that. Push your own branch and open a pull request with \`gh pr create\`.`
      if ((sub === 'pr' || sub === 'issue') && WRITES.has(action) && phrases.length) {
        const texts = [...w.slice(k + 2)]
        const read = f => { if (!readFile || f === '-') return; try { const t = readFile(f); if (t) texts.push(t) } catch { /* unreadable: not seen */ } }
        w.forEach((a, n) => { if (GH_BODY_FILE.has(a)) read(w[n + 1]); else if (/^--body-file=/.test(a)) read(a.slice(12)) })
        const said = phrases.find(({ test }) => texts.some(test))
        if (said) return `"${cfg.ownerPhrases.join('" and "')}" are the owner's words, never a session's (this command says "${said.p}").`
      }
    }
  }
  return null
}
