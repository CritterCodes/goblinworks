// The guard hook's decision: Claude Code's PreToolUse input in, the answer out. 0 lets the command run; 2 refuses it,
// and the message goes to the session as the reason. Test switches (GOBLIN_GUARD_TEST_*) only make it refuse. bin/guard.mjs runs this in a worker under a
// time limit; anything that goes wrong here refuses too (a hook that fails any other way lets the command run).
import { execFileSync } from 'node:child_process'
import { existsSync, lstatSync, readFileSync, realpathSync, statSync } from 'node:fs'
import { isAbsolute, join, basename, dirname, relative, posix } from 'node:path'
import { fileURLToPath } from 'node:url'
import { peekPin, pinFile, LOCAL_SOURCE, tighterThanPinned, judgeRules } from './pins.mjs'
import { trustFile } from './trust.mjs'
import { commandProblem, commitShape, commitsHere, words, redirectTargets, gitSub, TOO_LARGE } from './guard.mjs'
import { loadConfig, parseConfig, repoAt, CONFIG_PATH, DEFAULTS } from './config.mjs'
import { homedir, tmpdir } from 'node:os'

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), '..')

const refuse = message => ({ code: 2, message: `guard: ${message}` })

/** What git says in `cwd`, or null when it is not a checkout (or git fails). */
function gitIn(cwd) {
  return (args, { trim = true } = {}) => {
    try { const o = execFileSync('git', args, { cwd, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: 3000, maxBuffer: 64 << 20 }); return trim ? o.trim() : o } catch { return null }
  }
}

/** A body file's text for the rules, relative to the session's folder; small files only, unreadable is null. */
function reader(cwd) {
  return f => {
    const p = isAbsolute(f) ? f : join(cwd, f)
    try { if (statSync(p).size > 1_000_000) return null; return readFileSync(p, 'utf8') } catch { return null }
  }
}

/** { code: 0 } to allow, { code: 2, message } to refuse; an allowed one may carry `context` (for Claude) and `notice`
 *  (for the user). */
export function decide(input, opts = {}) {
  // a command too large to read in time is refused as such, wherever it is read (the pin and settings checks too)
  try { return decideIn(input, opts) } catch (e) { if (e?.code === 'GUARDLARGE' || e?.code === 'GUARDLATE') return refuse(TOO_LARGE); throw e }
}
function decideIn(input, { runDetached = null } = {}) {
  if (process.env.GOBLIN_GUARD_TEST_THROW) throw new Error('test: a crash in the rules')
  if (process.env.GOBLIN_GUARD_TEST_STALL) for (;;) { /* test: a check that never ends */ }
  if (input === null || typeof input !== 'object') return refuse('the hook input is not an object; refusing to be safe.')
  if (FILE_TOOLS.has(input.tool_name)) return fileToolProblem(input)
  if (input.tool_name !== 'Bash') return { code: 0 }
  const command = input.tool_input?.command
  if (typeof command !== 'string') return refuse('the Bash command in the hook input is not text; refusing to be safe.')
  if (typeof input.cwd !== 'string' || !input.cwd) return refuse('the hook input names no folder (cwd); refusing to be safe.')
  const cwd = input.cwd
  const deadline = Date.now() + 3500                                     // inside bin/guard.mjs's 5 s budget
  // where git is, and the rules from main (DECISIONS 37); git failing or slow refuses, never falls back to defaults
  let repo, cfg, branch = null
  try {
    repo = repoAt(cwd, { deadline })
    cfg = loadConfig(cwd, { deadline, repo })
    if (repo) branch = currentBranch(repo.gitDir, deadline)
  } catch (e) {
    return refuse(e.code === 'GITLATE' || e.code === 'GITFAIL'
      ? `${e.message}. The guard cannot read its rules, so it refuses until git answers.`
      : `${e.message}. A person fixes the settings on main; until then every command is refused.`)
  }
  // A session fixing another's pull request (goblinworks review 2 of #18): its runner sets GOBLIN_GUARD_NO_FORCE=1 in the
  // session's environment, which its hooks inherit and its shell's commands cannot change; every forced push is refused
  if (process.env.GOBLIN_GUARD_NO_FORCE === '1') cfg = { ...cfg, noForce: true }
  const root = repo?.root ?? null
  // Running the confirmation, and writing the pin list, are a person's (DECISIONS 39), like the trust list (DECISIONS 38).
  // A speed bump for careless sessions, not a lock: a session set on it can get round any check on a command's text.
  const touch = touchesPins(command, cwd, repo?.root)
  if (touch) return refuse(`${touch} Not a session's (DECISIONS 39).`)
  // No remote: the rules come from the local main, so they are pinned on this machine; a change there by any route
  // (a commit, a merge, a script) stops the guard until a person confirms it. A change that only makes the rules
  // stricter is taken without one. Gaining a remote: below (DECISIONS 54).
  // git's environment with nothing a session set for git (GIT_DIR, GIT_CONFIG_*, GIT_SSH…)
  const cleanGitEnv = () => Object.fromEntries(Object.entries(process.env).filter(([k]) => !k.startsWith('GIT_')))
  // DECISIONS 54: whether a configured remote is a new, empty repository (no branches, no tags). Asked of the one address
  // the push would go to, so nothing the session can set changes the answer: the remote has exactly one url and no
  // pushurl, no uploadpack/receivepack of its own, and no insteadOf rewrites exist; git's environment is cleaned, ssh
  // never prompts, and the wait stays inside the guard's own time. Anything it cannot tell: not empty.
  const remoteIsEmpty = remote => {
    if (!repo || !/^[A-Za-z0-9][\w.-]*$/.test(remote)) return false
    const env = { ...cleanGitEnv(), GIT_TERMINAL_PROMPT: '0', GIT_SSH_COMMAND: 'ssh -o BatchMode=yes -o ConnectTimeout=4' }
    const left = () => Math.max(1, deadline - Date.now())
    const cfgAll = (re) => { try { return execFileSync('git', ['config', '--get-regexp', re], { cwd: repo.root ?? cwd, encoding: 'utf8', timeout: left(), stdio: ['ignore', 'pipe', 'ignore'], env }).trim().split('\n').filter(Boolean) } catch (e) { if (e.status === 1) return []; throw e } }
    try {
      const esc = remote.replace(/[.]/g, '\\.')
      const urls = cfgAll(`^remote\\.${esc}\\.url$`)
      if (urls.length !== 1) return false
      if (cfgAll(`^remote\\.${esc}\\.(pushurl|uploadpack|receivepack|vcs|proxy)$`).length) return false
      if (cfgAll('^url\\..*\\.(insteadof|pushinsteadof)$').length) return false
      // nothing that sends the push somewhere else, hides what is there, or pushes into submodules too (review 2)
      if (cfgAll('^(core\\.sshcommand|core\\.gitproxy|ssh\\.variant|uploadpack\\.hiderefs|transfer\\.hiderefs|push\\.recursesubmodules|submodule\\.recurse)$').length) return false
      if (existsSync(join(repo.root ?? cwd, '.gitmodules'))) return false
      const url = urls[0].slice(urls[0].indexOf(' ') + 1)
      if (!url || url.startsWith('-') || /^ext::/i.test(url)) return false
      // a remote on this machine reads its own config when asked, and its uploadpack.hideRefs could hide a main it has
      // (R7): its upload-pack runs with every ref shown (the last setting read wins); one over ssh or https is asked plainly
      const local = /^file:\/\//i.test(url) || (!/^[A-Za-z][\w+.-]*:\/\//.test(url) && !/^[^/]*:/.test(url))
      const show = ['transfer', 'uploadpack'].flatMap(s => ['!refs', '!^refs'].map(v => `-c ${s}.hideRefs=${v}`)).join(' ')
      const uploadPack = local ? `git ${show} upload-pack` : 'git-upload-pack'
      // R7 review 3: run in a process group of its own, which the hook's main thread (bin/guard.mjs, runDetached) kills
      // whole when the time is up, and when the hook exits for any reason it sees: an upload-pack (and what it started)
      // that hangs does not outlive the guard, whatever timeout(1) this machine has, or none. timeout(1), when there is
      // one, runs inside the group as well, so a GNU one still ends it if the hook itself is killed outright.
      const args = ['-c', 'protocol.ext.allow=never', 'ls-remote', `--upload-pack=${uploadPack}`, '--heads', '--tags', '--', url]
      const opts = { cwd: repo.root ?? cwd, env }
      const timed = ['-k', '1', `${(left() / 1000).toFixed(2)}s`, 'git', ...args]
      if (runDetached) {
        let r = runDetached('timeout', timed, opts, left())
        if (r.status === 'ENOENT') r = runDetached('git', args, opts, left())                     // no timeout(1) here
        return r.status === 0 && r.out.trim() === ''
      }
      let out                                                                                      // decide() called directly
      try { out = execFileSync('timeout', timed, { ...opts, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: left() + 1500 }) }
      catch (e) { if (e.code !== 'ENOENT') throw e; out = execFileSync('git', args, { ...opts, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: left() }) }
      return out.trim() === ''
    } catch { return false }
  }
  let unverifiedRemote = null, unverifiedNoMain = false
  if (repo) {
    let problem = null
    try {
      // DECISIONS 39 and 54, judged in pins.mjs: the session-start summary uses the same judgement, read-only (R7)
      ;({ problem, cfg, unverifiedRemote, unverifiedNoMain } = judgeRules(repo, cfg, { cwd, deadline, write: true }))
    } catch (e) { return refuse(`${e.message}. Until it can, every command is refused.`) }
    if (problem) return refuse(`${problem} Until a person confirms at a terminal — \`node ${join(HARNESS, 'bin', 'confirm-rules.mjs')} ${repo.root ?? cwd}\` — or undoes the change, every command is refused (DECISIONS 39).`)
  }
  // a push whose destination the config decides (remote.<name>.push, push.default upstream/tracking): review 2 of DECISIONS 54
  // git's config in the environment the session's commands inherit (GIT_CONFIG_COUNT/_KEY_n/_VALUE_n, _PARAMETERS,
  // _GLOBAL …) counts too: the push reads it (R7)
  const pushMapped = () => {
    if (!repo) return false
    const env = { ...cleanGitEnv(), ...Object.fromEntries(Object.entries(process.env).filter(([k]) => k.startsWith('GIT_CONFIG'))) }
    try {
      const out = execFileSync('git', ['config', '--get-regexp', '^(remote\\..*\\.(push|mirror)|push\\.default)$'], { cwd: repo.root ?? cwd, encoding: 'utf8', timeout: Math.max(1, deadline - Date.now()), stdio: ['ignore', 'pipe', 'ignore'], env })
      return out.split('\n').some(l => /^remote\..*\.(push|mirror) /i.test(l) || /^push\.default (upstream|tracking|matching)$/i.test(l.trim()))
    } catch (e) {
      if (e.status === 1) return false
      if (e.code === 'ETIMEDOUT' || Date.now() >= deadline) throw Object.assign(new Error('out of time'), { code: 'GUARDLATE' })   // refused as too large
      return true                                                          // cannot tell: as if it were
    }
  }
  // a folder a command moves to (cd, git -C) is the same checkout when git finds this one's own git folder there (R7 review 1)
  const seen = new Map()
  // 'same' (this checkout), 'other' (another checkout), 'none' (no checkout there, or no such folder), 'unknown' (git failed)
  const sameCheckoutAs = dir => {
    if (!repo) return 'unknown'
    if (!seen.has(dir)) {
      let v
      if (!existsSync(dir)) v = 'none'
      else try {
        v = execFileSync('git', ['rev-parse', '--absolute-git-dir'], { cwd: dir, encoding: 'utf8', timeout: Math.max(1, deadline - Date.now()), stdio: ['ignore', 'pipe', 'pipe'], env: cleanGitEnv() }).trim() === repo.gitDir ? 'same' : 'other'
      } catch (e) { v = e.status === 128 && /not a git repository/i.test(String(e.stderr)) ? 'none' : 'unknown' }
      seen.set(dir, v)
    }
    return seen.get(dir)
  }
  // a git alias set earlier (git config alias.p push): what it stands for, asked of git where the session runs, for a name
  // git has no command for (a built-in or a git-<name> on the PATH wins over an alias). null: not an alias (R7 review 5)
  let commands = null
  const aliases = new Map()
  const gitAlias = name => {
    if (!/^[A-Za-z0-9][\w.-]*$/.test(name)) return null
    if (!aliases.has(name)) {
      const ask = args => execFileSync('git', args, { cwd: repo?.root ?? cwd, encoding: 'utf8', timeout: Math.max(1, deadline - Date.now()), stdio: ['ignore', 'pipe', 'ignore'], env: process.env })
      let v = null
      try {
        commands ??= new Set(ask(['--list-cmds=main,others,nohelpers']).split('\n'))
        if (!commands.has(name)) v = ask(['config', '--get', `alias.${name}`]).replace(/\n$/, '')
      } catch (e) {
        if (e.code === 'ETIMEDOUT' || Date.now() >= deadline) throw Object.assign(new Error('out of time'), { code: 'GUARDLATE' })
        if (e.status !== 1) throw new Error(`git could not say whether \`git ${name}\` is an alias`)   // cannot tell: refused
      }
      aliases.set(name, v)
    }
    return aliases.get(name)
  }
  // whether git has a command of this name (a built-in, or a git-<name> on the PATH): asked under config the command
  // moves (GIT_CONFIG_GLOBAL=f …), where a name it has none for may be an alias the hook cannot read (R7 review 6)
  const gitCommand = name => {
    if (!commands) {
      try { commands = new Set(execFileSync('git', ['--list-cmds=main,others,nohelpers'], { cwd: repo?.root ?? cwd, encoding: 'utf8', timeout: Math.max(1, deadline - Date.now()), stdio: ['ignore', 'pipe', 'ignore'], env: process.env }).split('\n')) }
      catch (e) { if (e.code === 'ETIMEDOUT' || Date.now() >= deadline) throw Object.assign(new Error('out of time'), { code: 'GUARDLATE' }); return false }   // cannot tell: not one
    }
    return commands.has(name)
  }
  // a command git runs for a push, set in this repository's own config by an earlier command (git config
  // remote.origin.receivepack …, core.sshCommand), or in git config the session's environment carries (R7 review 6)
  // Per remote: one remote's receive-pack does not run for a push to another; an address, or no remote named: any.
  let runsSet = null
  const pushRuns = remote => {
    const KEY = /^(remote\..+\.(receivepack|uploadpack)|core\.sshcommand)$/i
    const n = Number(process.env.GIT_CONFIG_COUNT || 0)
    for (let k = 0; k < n; k++) if (KEY.test(process.env[`GIT_CONFIG_KEY_${k}`] ?? '')) return true
    if (/receivepack|uploadpack|sshcommand/i.test(process.env.GIT_CONFIG_PARAMETERS ?? '')) return true
    if (!repo) return false
    if (runsSet === null) {
      try {
        runsSet = execFileSync('git', ['config', '--local', '--includes', '--get-regexp', '^(remote\\..*\\.(receivepack|uploadpack)|core\\.sshcommand)$'], { cwd: repo.root ?? cwd, encoding: 'utf8', timeout: Math.max(1, deadline - Date.now()), stdio: ['ignore', 'pipe', 'ignore'], env: cleanGitEnv() }).split('\n').filter(Boolean).map(l => l.split(' ')[0])
      } catch (e) {
        if (e.status === 1) runsSet = []
        else if (e.code === 'ETIMEDOUT' || Date.now() >= deadline) throw Object.assign(new Error('out of time'), { code: 'GUARDLATE' })
        else runsSet = ['?']                                               // cannot tell: as if one were set
      }
    }
    const named = typeof remote === 'string' && /^[A-Za-z0-9][\w.-]*$/.test(remote)
    return runsSet.some(k => !/^remote\./i.test(k) || !named || k.slice(7, k.lastIndexOf('.')) === remote)
  }
  // gh's aliases (gh alias set p '…'): what each stands for, asked of gh once; no gh here: none (R7 review 6)
  let ghAliases = null
  const ghAlias = name => {
    if (!ghAliases) {
      ghAliases = new Map()
      let out = ''
      try { out = execFileSync('gh', ['alias', 'list'], { cwd, encoding: 'utf8', timeout: Math.max(1, deadline - Date.now()), stdio: ['ignore', 'pipe', 'ignore'], env: { ...process.env, GH_PROMPT_DISABLED: '1', GH_NO_UPDATE_NOTIFIER: '1' } }) }
      catch (e) {
        if (e.code === 'ENOENT') out = ''
        else if (e.code === 'ETIMEDOUT' || Date.now() >= deadline) throw Object.assign(new Error('out of time'), { code: 'GUARDLATE' })
        else throw new Error('gh could not list its aliases')                // cannot tell: refused
      }
      for (const line of out.split('\n')) {
        const m = /^([^:\s]+):\s?(.*)$/.exec(line); if (!m) continue
        let v = m[2]
        if (v.startsWith("'") && v.endsWith("'") && v.length > 1) v = v.slice(1, -1).replaceAll("''", "'")
        else if (v.startsWith('"')) { try { v = JSON.parse(v) } catch { /* as written */ } }
        ghAliases.set(m[1], v)
      }
    }
    return ghAliases.get(name) ?? null
  }
  const problem = commandProblem(command, branch, cfg, { readFile: reader(cwd), remoteIsEmpty, pushMapped, unverifiedRemote, unverifiedNoMain, cwd: realOrSame(cwd), sameCheckoutAs, root: repo?.root ?? null, deadline, gitAlias, gitCommand, pushRuns, ghAlias })
  if (problem) return refuse(problem)
  // DECISIONS 39: with no remote the rules come from the local main itself; a session committing a settings change
  // there would change its own guard's rules at once. Only a person does that.
  if (repo?.root && LOCAL_SOURCE.test(cfg.source) && (branch === cfg.source || (cfg.source.startsWith('defaults') && /^(main|master)$/.test(branch)))) {
    let touches
    try { touches = commitTouchesSettings(command, repo.root, cwd, deadline) } catch (e) { return refuse(`${e.message}. The guard cannot tell what this commit holds, so it refuses.`) }
    // a change that only makes the rules stricter goes through (the pin takes it); a looser one is a person's
    if (touches && !committedIsStricter(touches, repo, cfg, deadline))
      return refuse(`This commit changes ${CONFIG_PATH} on ${branch}, the branch the guard's rules come from (this project has no remote), and the new settings are looser than the ones a person confirmed (or not valid). Loosening the guard's own rules is a person's to do (DECISIONS 39): leave the file out of the commit (\`git restore --staged ${CONFIG_PATH}\`); a person commits it and confirms it at a terminal. A change that only makes the rules stricter goes through.`)
  }
  if (root && cfg.leaveOut.length) return leaveOut(command, root, cfg.leaveOut)
  return { code: 0 }
}

/**
 * Whether a command runs the confirmation or writes the pin list: a reason, or null. Reading them (cat, grep, git
 * show …) is fine. Judged on the command's text, so a speed bump only.
 */
function touchesPins(command, cwd, root) {
  const pins = pinFile(), dir = dirname(pins), home = homedir(), tf = trustFile()
  if (words(command).some(runsConfirm)) return 'Running the confirmation of the guard\'s rules, or trusting a project, is a person\'s, at a terminal.'
  if (words(command).some(w => runsScript(w, /^install-hooks/) && w.includes('--uninstall'))) return 'Taking the harness hooks out is a person\'s to do.'
  const settings = settingsWrite(command, cwd, root)
  if (settings) return `${settings} Claude Code's settings files hold the guard's own hooks: changing or removing them is a person's to do.`
  // the library's setters, called from code the command runs (node -e, a heredoc fed to node…) — naming them is fine
  const SETTERS = /\b(?:setTrust|setPin|dropPin)\b/, RUNS = /^(node|nodejs|bun|deno|tsx|ts-node|python3?|perl|ruby)$/
  const fedHeredoc = /(?:^|[\s;&|(\/])(?:node|nodejs|bun|deno|tsx|ts-node|python3?|perl|ruby)\b[^\n;&|]*<</.test(command) // a heredoc fed to an interpreter
  if (SETTERS.test(command) && words(command).some(w => w.some(a => RUNS.test(basename(a))) && SETTERS.test(w.join(' ')) || RUNS.test(basename(w[0] ?? '')) && fedHeredoc)) return 'Changing the guard\'s trust or pin lists is a person\'s, at a terminal (bin/trust.mjs, bin/confirm-rules.mjs).'
  const said = `The guard's files on this machine (its pin list ${pins}, trust list ${tf} and the harness copies in ${stableHome()}) are a person's to change.`
  // the guard's folders — only those that are its own: a list kept in a shared folder (home, /tmp, the project) is
  // known by its file name alone, or every command naming that folder would be refused
  const shared = [home, '/', tmpdir(), '/tmp', '/var/tmp', cwd, root].filter(Boolean).map(p => resolvePath(p))
  const own = d => { const r = resolvePath(d); return isAbsolute(d) && !shared.some(x => x === r || x.startsWith(`${r}/`)) }
  const dirs = [...new Set([dir, dirname(tf), stableHome(), join(stableHome(), 'harness')])].filter(own)
  if (copiesOver(command, cwd, home, dirs)) return said
  const tilde = d => d.startsWith(`${home}/`) ? [`~${d.slice(home.length)}`, `$HOME${d.slice(home.length)}`, `\${HOME}${d.slice(home.length)}`] : []
  const esc = x => x.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  // whole path pieces only: a folder followed by / or the word's end; a file name after / or at a word's start
  const spots = [...dirs.flatMap(d => [d, ...tilde(d)]).map(x => `(?:^|[\\s"'=:(])${esc(x)}(?=$|[\\s"'/;&|)>])`),
    ...[basename(pins), basename(tf)].map(x => `(?:^|[\\s"'=:/(])${esc(x)}(?=$|[\\s"';&|)>])`)]
  const names = t => spots.some(x => new RegExp(x).test(t))
  if (!names(command)) return null
  const READERS = new Set(['cat', 'grep', 'rg', 'head', 'tail', 'less', 'more', 'jq', 'ls', 'git', 'wc', 'stat', 'file', 'diff', 'sha256sum', 'find', 'echo', 'printf', 'test', '['])
  const reads = w => { const c = basename(w[0] ?? ''); return (READERS.has(c) && !(c === 'find' && w.some(a => ['-delete', '-exec', '-execdir', '-fprint'].includes(a))))
    || (c === 'sed' && !w.some(a => /^-[a-zA-Z]*i|^--in-place/.test(a)))
    || (/^(node|nodejs)$/.test(c) && w.slice(1).filter(a => !a.startsWith('-')).length >= 1 && w.slice(1).filter(a => names(a)).every(a => /\/bin\/[\w-]+\.mjs$/.test(a) || /\/test\/?$/.test(a))) } // running the copy's own tools
  const redirect = redirectTargets(command).some(t => names(t))
  const writer = words(command).some(w => names(w.join(' ')) && !reads(w))
  return redirect || writer ? said : null
}

const realOrSame = p => { try { return realpathSync(p) } catch { return p } }
const resolvePath = p => { try { return realpathSync(p) } catch { return posix.resolve(p) } }

/**
 * Whether a command copies, moves or unpacks a folder over the guard's own folder (`dirs`) or the folder that holds it:
 * `cp -r x ~/.config/`, `rsync -a x/ ~/.config/`, `tar -C ~ -xf x.tar` — a "restore my config" that would replace its
 * lists. Into the home folder itself only when what is copied names `.config` or the guard's folder.
 */
function copiesOver(command, cwd, home, dirs) {
  if (!dirs.length) return false
  const parents = dirs.map(d => dirname(d)).filter(p => p !== home && p !== '/') // home itself: only by name, below
  let here = cwd || '.'
  const at = a => { const x = a.replace(/^(?:~|\$HOME|\$\{HOME\})(?=\/|$)/, home); return posix.resolve(here, x).replace(/\/+$/, '') || '/' }
  const over = p => dirs.includes(p) || parents.includes(p)
  const piece = n => new RegExp(`(^|/)${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/?$|(^|/)${n.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}/`)
  const names = a => [...new Set(['.config', ...dirs.map(d => basename(d)), ...dirs.map(d => basename(dirname(d)))])].some(n => piece(n).test(a))
  for (const w of words(command)) {
    const cmd = basename(w[0] ?? ''), args = w.slice(1), plain = args.filter(a => !a.startsWith('-'))
    if (cmd === 'cd' || cmd === 'pushd') { here = plain[0] ? at(plain[0]) : home; continue }
    if (['cp', 'rsync', 'mv', 'install', 'ln', 'ditto'].includes(cmd)) {
      const t = args.findIndex(a => a === '-t' || a === '--target-directory')
      const dest = t >= 0 ? args[t + 1] : args.find(a => a.startsWith('--target-directory='))?.slice(20) ?? plain.at(-1)
      if (!dest) continue
      const d = at(dest)
      if (over(d) || dirs.some(g => d.startsWith(`${g}/`))) return true
      if (d === home && plain.slice(0, -1).some(names)) return true
    }
    if (cmd === 'tar' && args.some(a => /^-?-?x|^-[a-zA-Z]*x|^--extract$|^--get$/.test(a))) {
      const c = args.findIndex(a => a === '-C' || a === '--directory')
      const into = at(c >= 0 ? args[c + 1] ?? '.' : args.find(a => a.startsWith('--directory='))?.slice(12) ?? '.')
      if (over(into) || dirs.some(g => into.startsWith(`${g}/`))) return true // into home: allowed (what is inside is not known)
    }
    if (cmd === 'unzip') {
      const c = args.indexOf('-d')
      const into = at(c >= 0 ? args[c + 1] ?? '.' : '.')
      if (over(into) || dirs.some(g => into.startsWith(`${g}/`))) return true
    }
  }
  return false
}

/** The guard's own files on this machine: the pin list and the trust list (DECISIONS 38, 39). */
const guardFiles = () => [pinFile(), trustFile()]
/** Where install-hooks --stable keeps the harness copies the hooks run: deleting or editing one stops every command. */
export const stableHome = () => join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'goblinworks')
const FILE_TOOLS = new Set(['Write', 'Edit', 'MultiEdit', 'NotebookEdit'])

/** Claude's file tools: refused on the guard's own files (resolved through links and `..`). */
function fileToolProblem(input) {
  const p = input.tool_input?.file_path ?? input.tool_input?.notebook_path
  if (typeof p !== 'string' || !p) return { code: 0 }
  const resolve = f => { const abs = isAbsolute(f) ? f : join(input.cwd || '.', f); try { return realpathSync(abs) } catch { try { return join(realpathSync(dirname(abs)), basename(abs)) } catch { return abs } } }
  const target = resolve(p), given = isAbsolute(p) ? p : join(input.cwd || '.', p)
  const isSettings = f => basename(dirname(f)).toLowerCase() === '.claude' && /^settings(\.local)?\.json$/i.test(basename(f))
  if (isSettings(given) || isSettings(target))
    return refuse(`${p} holds Claude Code's settings, where the guard itself is hooked in. Changing it is a person's to do, not a session's.`)
  const copies = resolvePath(stableHome())
  if (target === copies || target.startsWith(`${copies}/`)) return refuse(`${p} is in the harness copies the hooks run (${stableHome()}). Changing them is a person's to do, not a session's.`)
  if (guardFiles().some(g => resolve(g) === target)) return refuse(`${p} is one of the guard's own files on this machine (its pin list or trust list). Changing it is a person's to do, not a session's (DECISIONS 38, 39).`)
  return { code: 0 }
}

/**
 * Whether a command writes or removes Claude Code's settings files (.claude/settings.json, settings.local.json), where
 * the guard is hooked in: a reason, or null. A list of the usual ways (redirects, rm, cp/mv/ln onto them, sed -i,
 * find -delete, git rm/mv, git clean -x/-X, an editor); anything else, reads included, is let through. A speed bump.
 */
function settingsWrite(command, cwd, root) {
  const FILE = /(^|[\/\s"'=])\.claude\/settings(\.local)?\.json(?![\w.-])/i
  const NAME = /(^|\/)settings(\.local)?\.json$/i
  const hits = a => FILE.test(a) || /(^|\/)\.claude\/settings[^/]*[*?[]/i.test(a) || /(^|\/)\.claude\/?(\*)?$/i.test(a)
  const intoClaude = /(^|[\s;&|(])(?:cd|pushd)\s+["']?[^\s"';&|]*\.claude\/?(?=["'\s;&|)]|$)/i.test(command)
  const hooksFile = existsSync(join(root || cwd || '.', '.claude', 'settings.local.json'))
  // a redirect onto one (>, >>, >|), or onto settings.json after a cd into .claude: the shell's own targets only
  for (const t of redirectTargets(command))
    if (FILE.test(` ${t}`) || (intoClaude && NAME.test(t))) return 'This writes a settings file.'
  for (const w of words(command)) {
    const cmd = basename(w[0] ?? ''), args = w.slice(1), any = args.some(a => hits(a) || (intoClaude && NAME.test(a)))
    const g = gitSub(w), sub = g > 0 ? w[g] : null, gargs = g > 0 ? w.slice(g + 1) : []
    // ignored files go (the hooks file is one): git clean -x/-X, git stash -a/--all
    if (sub === 'clean' && hooksFile && gargs.some(a => /^-[a-zA-Z]*[xX]/.test(a)) && !gargs.some(a => /^-[a-zA-Z]*n|^--dry-run$/.test(a)))
      return '`git clean -x` would delete the git-ignored settings file that holds the hooks.'
    if (sub === 'stash' && hooksFile && (!gargs[0] || gargs[0].startsWith('-') || ['push', 'save'].includes(gargs[0])) && gargs.some(a => a === '-a' || a === '--all' || /^-[a-zA-Z]*a[a-zA-Z]*$/.test(a) && !a.startsWith('--')))
      return '`git stash --all` would take away the git-ignored settings file that holds the hooks.'
    if (!any) continue
    if (['rm', 'unlink', 'shred', 'truncate', 'tee', 'dd', 'sponge', 'vi', 'vim', 'nvim', 'nano', 'emacs', 'code', 'ed'].includes(cmd)) return `\`${cmd}\` on a settings file.`
    if (['cp', 'install', 'ln', 'rsync'].includes(cmd) && (hits(args.at(-1) ?? '') || (intoClaude && NAME.test(args.at(-1) ?? '')))) return `\`${cmd}\` onto a settings file.`
    if (cmd === 'mv') return '`mv` of or onto a settings file.'
    if ((cmd === 'sed' || cmd === 'perl') && args.some(a => /^-[a-zA-Z]*i|^--in-place/.test(a))) return `\`${cmd} -i\` on a settings file.`
    if (cmd === 'find' && (args.includes('-delete') || args.some((a, k) => ['-exec', '-execdir'].includes(a) && !['cat', 'jq', 'grep', 'head', 'ls', 'stat', 'wc'].includes(basename(args[k + 1] ?? '')))))
      return '`find` that deletes or changes a settings file.'
    if (sub === 'rm' || sub === 'mv') return `\`git ${sub}\` of a settings file.`
  }
  return null
}

/** Whether one simple command runs the confirm script or the trust command (not: reads, checks or tests it). */
const runsConfirm = w => runsScript(w, /confirm-r|^trust\.mjs$/)

/** Whether one simple command runs a script whose name matches `re` (not: reads, checks or tests it). */
function runsScript(w, re) {
  const isIt = a => re.test(basename(a ?? ''))
  let k = 0
  if (basename(w[0] ?? '') === 'npm' && w[1] === 'exec') w = ['npx', ...w.slice(2)]
  while (k < w.length && ['npx', 'script', 'unbuffer'].includes(basename(w[k]))) {
    if (basename(w[k]) === 'script') {
      for (let j = k + 1; j < w.length; j++) {
        const a = w[j]
        if (a === '-c' || a === '--command' || /^-[a-z]*c$/.test(a)) return words(w[j + 1] ?? '').some(x => runsScript(x, re))
        if (a.startsWith('--command=')) return words(a.slice(10)).some(x => runsScript(x, re))
      }
      return false
    }
    k++; while (k < w.length && (w[k].startsWith('-'))) k++                // npx's options (and --); then the tool it runs
  }
  const b = basename(w[k] ?? '')
  if (isIt(b)) return true
  if (/^(node|nodejs|bun|deno)$/.test(b) || SHELLS.has(b)) {
    const rest = w.slice(k + 1)
    if (rest.some(a => ['--check', '-c', '--test', '-n'].includes(a))) return false
    const VALUED = new Set(['-r', '--require', '--import', '--loader', '--experimental-loader', '--env-file', '-C', '--conditions', '--input-type', '-o'])
    for (let j = 0; j < rest.length; j++) {
      const a = rest[j]
      if (VALUED.has(a)) { j++; continue }                                   // an option's value is not the script
      if (a.startsWith('-') || a === 'run') continue
      return isIt(a)
    }
    return false
  }
  return false
}
const SHELLS = new Set(['bash', 'sh', 'zsh', 'dash', 'ksh'])

/** Whether a commit in `command` would include a change to the settings file; throws when git cannot tell. */
function commitTouchesSettings(command, root, cwd, deadline) {
  const commits = commitsHere(command)
  if (!commits.some(c => !c.add)) return false
  const changed = args => {
    try {
      return execFileSync('git', ['--no-optional-locks', 'diff', '--name-only', ...args, '--', CONFIG_PATH], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: Math.max(1, deadline - Date.now()) }).trim() !== ''
    } catch (e) { throw new Error(`git could not list the commit's files (${e.signal ?? e.code ?? e.status})`) }
  }
  // a path names the settings file if, as git reads it from the session's folder, it is the file, a folder holding it,
  // or a pattern that could match it; pathspec magic (":/…", ":(…)…") is read loosely, erring on "names it"
  const rel = relative(root, cwd) || '.'
  const named = c => c.paths.some(p => {
    if (p.startsWith(':')) { const m = /^:(?:\([^)]*\)|[^:]*:?)(.*)$/.exec(p); p = m ? m[1] : p; if (/^:\(|^:[!^]/.test(p)) return true; if (!p) return true; p = '/' + p }
    const f = p.startsWith('/') ? p.slice(1).replace(/\/$/, '') : posix.normalize(posix.join(rel, p)).replace(/\/$/, '')
    if (f === '.' || f === '') return true                             // the whole project
    if (f === '..' || f.startsWith('../')) return false                // outside it
    if (CONFIG_PATH === f || CONFIG_PATH.startsWith(`${f}/`)) return true
    if (!/[*?[]/.test(f)) return false
    const re = new RegExp('^' + f.replace(/\*+/g, '*').replace(/[.+^${}()|\\]/g, '\\$&').replace(/\*/g, '.*').replace(/\?/g, '.') + '$')
    return re.test(CONFIG_PATH)
  })
  // -a, or the file (or a folder or pattern holding it) named: the working copy goes in; a git add also takes a new
  // (untracked) file; otherwise what is staged
  if (commits.some(c => c.all || named(c)) && changed([])) return 'work'
  if (commits.some(c => c.add && (c.all || named(c)))) {
    let untracked
    try {
      untracked = execFileSync('git', ['--no-optional-locks', 'ls-files', '--others', '--exclude-standard', '--', CONFIG_PATH], { cwd: root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: Math.max(1, deadline - Date.now()) }).trim() !== ''
    } catch (e) { throw new Error(`git could not list new files (${e.signal ?? e.code ?? e.status})`) }
    if (untracked) return 'work'
  }
  // git commit <paths> (no -a, no -i) takes only those paths: staged settings it does not name stay out
  if (commits.every(c => c.add || (!c.all && !c.include && c.paths.length && !named(c)))) return false
  return changed(['--cached']) ? 'index' : false
}

/** Whether the settings a commit would put on main (`from`: 'work' or 'index') are at least as strict as the confirmed ones. */
function committedIsStricter(from, repo, cfg, deadline) {
  let text = null
  if (from === 'work') {
    let st
    try { st = lstatSync(join(repo.root, CONFIG_PATH)) } catch (e) { if (e.code !== 'ENOENT') return false }   // removed: the defaults
    if (st && !st.isFile()) return false                                 // a link (or anything but a file): not judged, a person decides
    if (st) { try { text = readFileSync(join(repo.root, CONFIG_PATH), 'utf8') } catch { return false } }
  } else {
    try {
      const mode = execFileSync('git', ['--no-optional-locks', 'ls-files', '-s', '--', CONFIG_PATH], { cwd: repo.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: Math.max(1, deadline - Date.now()) }).trim()
      if (mode && !mode.startsWith('100')) return false                  // a staged link
      if (mode) text = execFileSync('git', ['--no-optional-locks', 'show', `:${CONFIG_PATH}`], { cwd: repo.root, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: Math.max(1, deadline - Date.now()) })
    } catch { return false }                                             // git failed or was slow: not judged as stricter
  }
  let next
  try { next = text === null ? { ...DEFAULTS } : parseConfig(text) } catch { return false }
  let was
  try { was = peekPin(repo.commonDir) } catch { return false }
  return tighterThanPinned(was ?? cfg.blob ?? 'none', next, repo.gitDir, deadline)
}

/** The branch checked out (a fresh repo's too); null when HEAD is detached; a throw when git fails or is out of time. */
function currentBranch(gitDir, deadline) {
  try {
    return execFileSync('git', ['symbolic-ref', '--short', '-q', 'HEAD'], { cwd: gitDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], timeout: Math.max(1, deadline - Date.now()) }).trim() || null
  } catch (e) {
    if (e.status === 1 && !e.signal) return null                         // detached
    throw Object.assign(new Error(`git could not say which branch is checked out (${e.signal ?? e.code ?? e.status})`), { code: e.signal || e.code === 'ETIMEDOUT' ? 'GITLATE' : 'GITFAIL' })
  }
}

/** Puts `files` back as HEAD has them, index and working tree, in one git call; whether it worked. */
function restore(root, files) {
  try {
    execFileSync('git', ['checkout', 'HEAD', '--pathspec-from-file=-', '--pathspec-file-nul'],
      { cwd: root, input: files.map(f => `:(literal)${f}`).join('\0'), stdio: ['pipe', 'ignore', 'ignore'], timeout: 4000 })
    return true
  } catch { return false }
}

/**
 * A session never commits the files only the merge queue changes: whatever it changed in them is put back as HEAD
 * has them (staged or not) before the commit runs, so `git add -A && git commit` leaves them out. Paths are the
 * project's, from its root. A file HEAD does not have is left alone; the session's other work is untouched. Said
 * to Claude and to the user. A commit that may be in another repo (after cd, or git -C) is not touched: Claude is
 * told to leave the files out itself. Limit: this runs before Claude Code's own permission prompt, so a commit the
 * user then declines still had the files put back (they are generated: the queue makes them again).
 */
function leaveOut(command, root, specs) {
  const { here, elsewhere } = commitShape(command)
  const notes = []
  if (here) {
    const git = gitIn(root)
    // the files HEAD has that differ, renames seen as a delete and an add (so the old name is put back); all put back in one call
    const listed = git(['diff', '-z', '--name-only', '--no-renames', '--diff-filter=a', 'HEAD', '--', ...specs], { trim: false })
    const back = (listed ?? '').split('\0').filter(Boolean)
    if (listed === null) notes.push(`The guard could not list the merge queue's files (${specs.join(', ')}); leave them out of the commit yourself.`)
    else if (back.length && restore(root, back)) {
      const shown = back.length > 20 ? `${back.slice(0, 20).join(', ')} and ${back.length - 20} more` : back.join(', ')
      notes.push(`The merge queue's files are left out of this commit (put back as the last commit has them): ${shown}.`)
    } else if (back.length) notes.push(`The merge queue's files could not be put back (${back.length}); leave them out of the commit yourself.`)
  }
  if (elsewhere) notes.push(`This commit may be in another folder or repo, so the guard did not touch it: if that repo's merge queue owns files (${specs.join(', ')} here), leave them out of the commit yourself.`)
  if (!notes.length) return { code: 0 }
  const text = `guard: ${notes.join(' ')}`
  return { code: 0, context: text, notice: text }
}
