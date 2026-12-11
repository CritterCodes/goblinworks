#!/usr/bin/env node
// Puts the harness into a project on this machine, or takes it out (job 1d):
//   node bin/install-hooks.mjs <project folder>              the guard and the session summary
//   node bin/install-hooks.mjs <project folder> --uninstall   only those, nothing else
//   node bin/install-hooks.mjs <project folder> --stable      from a copy of the harness's last commit on main
// --stable is for a project whose sessions edit this harness (Goblinworks itself): the hooks run a copy outside the
// working folder (~/.local/share/goblinworks/harness/<commit>, read-only), so a half-done edit, a rebase's conflict
// markers or a broken branch in harness/ cannot stop every command — the fix included. Install again to take a newer one.
// The hooks go into the project's .claude/settings.local.json: they name this machine's paths (node, this harness),
// so they are per machine and kept out of git (.git/info/exclude when nothing ignores the file yet). Merged with what
// is there; installing again never adds a second copy, and an install from another harness folder is replaced.
//
// The guard goes in with "onFailure": "block" (Claude Code 2.1.295 or later) and a time limit twice its own budget:
// without them, node missing, a start-up error or a timeout would let the command run. Node is named by its full path,
// in exec form (no shell). The summary never blocks a start, so it has a time limit only.
//
// A session may install the hooks; taking them out, or editing the settings that hold them, the guard leaves to a person.
import { readFileSync, rmSync, appendFileSync, mkdirSync, realpathSync, readlinkSync, existsSync, mkdtempSync, readdirSync, chmodSync, renameSync } from 'node:fs'
import { spawnSync } from 'node:child_process'
import { dirname, join, resolve, isAbsolute, relative, sep } from 'node:path'
import { homedir } from 'node:os'
import { fileURLToPath } from 'node:url'
import { repoAt } from '../src/config.mjs'
import { writeState } from '../src/state.mjs'

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), '..')
const GUARD = join(HARNESS, 'bin', 'guard.mjs'), SUMMARY = join(HARNESS, 'bin', 'session-start.mjs')
const TOOLS = 'Bash|Write|Edit|MultiEdit|NotebookEdit'
// A harness hook, from this copy or any other (of any folder name): marked with an argument the scripts ignore; the
// unmarked shape of the first installs (one argument, …/harness/bin/guard.mjs or session-start.mjs) too.
const MARK = '--goblinworks-harness'
const ours = h => h && Array.isArray(h.args) && (h.args.includes(MARK) ||
  (h.args.length === 1 && typeof h.args[0] === 'string' && /(^|\/)harness\/bin\/(guard|session-start)\.mjs$/.test(h.args[0])))

const fail = (msg, code = 1) => { console.error(`install-hooks: ${msg}`); process.exit(code) }
const [dirArg, ...flags] = process.argv.slice(2)
const unknown = flags.filter(f => f !== '--uninstall' && f !== '--stable')
if (!dirArg || unknown.length || (flags.includes('--uninstall') && flags.includes('--stable'))) fail('usage: install-hooks.mjs <project folder> [--uninstall | --stable]', 2)
const uninstall = flags.includes('--uninstall')
const stableBase = () => join(process.env.XDG_DATA_HOME || join(homedir(), '.local', 'share'), 'goblinworks', 'harness')
if (flags.includes('--stable')) {
  let copy
  try { copy = stableCopy() } catch (e) { fail(`--stable: ${e.message}`) }
  const r = spawnSync(process.execPath, [join(copy, 'bin', 'install-hooks.mjs'), dirArg], { stdio: 'inherit' })
  if (r.status === 0) console.log(`The hooks run the copy in ${copy}.`)
  process.exit(r.status ?? 1)
}

/** A read-only copy of this harness as committed on its repository's main (else HEAD), made once per version of it. */
function stableCopy() {
  const top = repoAt(HARNESS)?.root
  if (!top) throw new Error('this harness is not in a git working folder, so there is no commit to copy; install without it.')
  const g = (...a) => spawnSync('git', a, { cwd: top, encoding: 'utf8', timeout: 20000 })
  const ref = ['main', 'master', 'HEAD'].find(r => g('rev-parse', '--verify', '-q', `${r}^{commit}`).status === 0)
  const sha = g('rev-parse', `${ref}^{commit}`).stdout.trim()
  const sub = relative(top, HARNESS).split(sep).join('/') || '.'
  if (g('cat-file', '-e', `${sha}:${sub}/bin/guard.mjs`).status !== 0) throw new Error(`${ref} (${sha.slice(0, 12)}) has no ${sub}/bin/guard.mjs.`)
  const tree = g('rev-parse', `${sha}:${sub}`).stdout.trim() // named for the harness's own files: a commit elsewhere makes no new copy
  const base = stableBase()
  const dest = join(base, tree.slice(0, 12))
  if (existsSync(join(dest, 'bin', 'guard.mjs'))) return dest
  mkdirSync(base, { recursive: true })
  const tmp = mkdtempSync(join(base, '.new-'))
  try {
    const archive = spawnSync('git', ['archive', '--format=tar', sha, `${sub}/`], { cwd: top, timeout: 60000, maxBuffer: 256 * 1024 * 1024 })
    if (archive.status !== 0) throw new Error(`git archive failed: ${String(archive.stderr).trim()}`)
    const x = spawnSync('tar', ['-x', '-C', tmp, ...(sub === '.' ? [] : [`--strip-components=${sub.split('/').length}`])], { input: archive.stdout, timeout: 60000 })
    if (x.status !== 0) throw new Error(`unpacking failed: ${String(x.stderr).trim()}`)
    const lock = p => { for (const f of readdirSync(p, { withFileTypes: true })) { const q = join(p, f.name); if (f.isDirectory()) lock(q); else chmodSync(q, 0o444) } chmodSync(p, 0o555) }
    lock(tmp)
    try { renameSync(tmp, dest) } catch (e) { if (!existsSync(join(dest, 'bin', 'guard.mjs'))) throw e }
  } finally { if (existsSync(tmp)) { spawnSync('chmod', ['-R', 'u+w', tmp]); rmSync(tmp, { recursive: true, force: true }) } }
  return dest
}

const repo = repoAt(resolve(dirArg))
if (!repo?.root) fail(`${dirArg} is not in a git working folder: the harness is for git projects.`)
// the harness's own project, installed from its working copy: one broken edit there would refuse every command, the fix
// included — so only from a stable copy (--stable, or the copy's own installer, which is in no git folder)
const own = repoAt(HARNESS)
if (!uninstall && own?.commonDir && own.commonDir === repo.commonDir)
  fail(`${repo.root} is the harness's own project: install with --stable, so the hooks run a read-only copy rather than the files its sessions edit.`)
const named = join(repo.root, '.claude', 'settings.local.json')
// a link (a dotfiles setup) is kept: what it points at is written
let file = named
try { file = realpathSync(named) } catch {
  try { const to = readlinkSync(named); file = isAbsolute(to) ? to : join(dirname(named), to) } catch { /* not there yet */ }   // a dangling link: its target is made
}
const git = (...a) => spawnSync('git', a, { cwd: repo.root, encoding: 'utf8', timeout: 10000 })
if (!uninstall && git('ls-files', '--error-unmatch', '--', '.claude/settings.local.json').status === 0)
  fail(`.claude/settings.local.json is tracked in git here, so the hooks (this machine's paths) would be committed. A person untracks it first (\`git rm --cached .claude/settings.local.json\`, then commit), and installs again.`)

let settings = {}, existed = true
try { settings = JSON.parse(readFileSync(file, 'utf8').replace(/^\uFEFF/, '')) } catch (e) {
  if (e.code === 'ENOENT') existed = false
  else fail(`${file} is ${e instanceof SyntaxError ? 'not valid JSON' : `not readable (${e.code})`}; it was left as it is. Fix it, then install again.`)
}
if (!settings || typeof settings !== 'object' || Array.isArray(settings)) fail(`${file} must hold one JSON object; it was left as it is.`)
if (settings.hooks !== undefined && (typeof settings.hooks !== 'object' || Array.isArray(settings.hooks))) fail(`${file}: "hooks" is not an object; it was left as it is.`)

for (const event of ['PreToolUse', 'SessionStart'])
  if (settings.hooks && Object.hasOwn(settings.hooks, event) && !Array.isArray(settings.hooks[event])) fail(`${file}: "hooks.${event}" is not a list; it was left as it is.`)

// take out every harness hook (this install's, or one from another folder), dropping what that leaves empty
const hooks = { ...(settings.hooks ?? {}) }
let removed = 0
for (const event of Object.keys(hooks)) {
  if (!Array.isArray(hooks[event])) continue
  removed += hooks[event].reduce((k, e) => k + (e && Array.isArray(e.hooks) ? e.hooks.filter(ours).length : 0), 0)
  hooks[event] = hooks[event].map(e => e && Array.isArray(e.hooks) ? { ...e, hooks: e.hooks.filter(h => !ours(h)) } : e).filter(e => !(e && Array.isArray(e.hooks) && e.hooks.length === 0))
  if (hooks[event].length === 0) delete hooks[event]
}
if (!uninstall) {
  hooks.PreToolUse = [...(hooks.PreToolUse ?? []), { matcher: TOOLS, hooks: [{ type: 'command', command: process.execPath, args: [GUARD, MARK], timeout: 10, onFailure: 'block' }] }]
  hooks.SessionStart = [...(hooks.SessionStart ?? []), { hooks: [{ type: 'command', command: process.execPath, args: [SUMMARY, MARK], timeout: 10 }] }]
}
const next = { ...settings }
if (Object.keys(hooks).length) next.hooks = hooks; else delete next.hooks

if (uninstall && !removed) { console.log(`No harness hooks in ${named}: nothing to take out.`); process.exit(0) }
const tracked = git('ls-files', '--error-unmatch', '--', '.claude/settings.local.json').status === 0
if (uninstall && !Object.keys(next).length && file === named && !tracked) { if (existed) rmSync(file); console.log(`Harness hooks taken out of ${repo.root} (the settings file held nothing else, so it went too).`); process.exit(0) }
mkdirSync(dirname(file), { recursive: true })
writeState(file, next, 2)                                                // a link's target, so the link stays

// keep the per-machine file out of git (once: never twice, never on uninstall)
if (!uninstall && git('check-ignore', '-q', '.claude/settings.local.json').status !== 0) {
  const exclude = join(repo.commonDir, 'info', 'exclude')
  mkdirSync(dirname(exclude), { recursive: true })
  let had = ''; try { had = readFileSync(exclude, 'utf8') } catch { /* none yet */ }
  if (!had.split('\n').some(l => l.trim() === '.claude/settings.local.json'))
    appendFileSync(exclude, `${had && !had.endsWith('\n') ? '\n' : ''}# per-machine Claude Code settings (the Goblinworks harness hooks)\n.claude/settings.local.json\n`)
}
if (uninstall) console.log(`Harness hooks taken out of ${file}.`)
else {
  const v = spawnSync('claude', ['--version'], { encoding: 'utf8', timeout: 5000 }).stdout?.match(/(\d+)\.(\d+)\.(\d+)/)
  const old = v && (Number(v[1]) * 1e6 + Number(v[2]) * 1e3 + Number(v[3]) < 2 * 1e6 + 1 * 1e3 + 295)
  const notes = [`Harness hooks installed in ${named}${file !== named ? ` (written to ${file}, where it links)` : ''}.`]
  if (old) notes.push(`Warning: Claude Code ${v[0]} is older than 2.1.295: it ignores "onFailure" (a guard that fails to run would let the command through) and may not know the hooks' "args" form. Update Claude Code.`)
  if (/\/(\.nvm|\.volta|\.asdf|\.fnm|n\/versions)\//.test(process.execPath)) notes.push(`Note: node is named by its full path, ${process.execPath}. If that version is removed (an nvm upgrade), every command in this project is refused until a person installs the hooks again${HARNESS.startsWith(stableBase() + '/') ? ' (with --stable, from the harness\'s own folder)' : ''}.`)
  console.log(notes.join('\n'))
}
