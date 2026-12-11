// What a new session is told when it starts (a Claude Code SessionStart hook, bin/session-start.mjs): where it
// stands — the project, its branch, what is uncommitted, its upstream, the last commits — the rules the guard holds
// it to, and the project's own status command's output. It reads only: git runs without optional locks, so a commit
// in the same checkout is never blocked. It never claims a state it could not read, and everything shares one
// deadline: what is not done by then is said, and the lines already made are kept.
//
// The status command comes from the project's settings and runs the project's own code, so it runs only once a person
// has trusted it on this machine (DECISIONS 38): a list outside the repo (~/.config/goblinworks/trusted-status.json,
// or GOBLIN_HARNESS_TRUST_FILE; src/trust.mjs) of { project, command }, keyed to the project's own git folder, so one
// trust covers its worktrees. The command's text must match, but its code lives in the repo, so trusting it trusts the
// project. A person adds it with bin/trust.mjs. It runs in the project root, without CLAUDE_ENV_FILE, in its own process group, which is killed when
// it ends or at the deadline (a child that leaves the group with setsid is not: a known limit); its output is cut,
// terminal codes removed and common credential shapes hidden (not every secret: a session can read the project anyway).
import { execFile, spawn } from 'node:child_process'
import { existsSync } from 'node:fs'
import { basename, dirname, join } from 'node:path'
import { loadConfig, parseConfig, readSmall, repoAt, CONFIG_PATH } from './config.mjs'
import { judgeRules } from './pins.mjs'
import { isTrusted } from './trust.mjs'
import { checkDocs, loadDocsSettings, localDate } from './docs.mjs'
import { fileURLToPath } from 'node:url'

const HARNESS = join(dirname(fileURLToPath(import.meta.url)), '..')
import { branchTest } from './guard.mjs'

const STATUS_MAX = 3000
const children = new Set()
/** Stops every status command still running (the hook calls this before it exits). */
export function stopChildren() { for (const pid of children) { try { process.kill(-pid, 'SIGKILL') } catch { /* gone */ } } children.clear() }

const today = () => localDate()                                     // the machine's own day: an evening is already tomorrow in UTC
/** Output fit to show: at most `max` characters, terminal codes removed, credentials hidden (a URL's user part,
 *  `?password=`-style values). Sliced first, so the patterns run on a few thousand characters, never megabytes. */
const clean = (s, max = STATUS_MAX * 2) => s.slice(0, max)
  .replace(/\u001b\[[0-9;?]*[ -\/]*[@-~]/g, '').replace(/\u001b[@-_]/g, '')
  .replace(/\b([a-z][a-z0-9+.-]{0,31}:\/\/)[^\s@\/]{1,256}(?::[^\s@]{0,256})?@/gi, '$1[hidden]@')
  .replace(/(^|[^a-z0-9])([a-z0-9_]{0,40}(?:password|passwd|token|secret|api[_-]?key))=[^&\s]+/gim, '$1$2=[hidden]')
  .replace(/([?&;](?:pass|key)=)[^&\s]+/gi, '$1[hidden]')
  .replace(/\b(bearer|basic)\s+[a-z0-9._~+\/=-]{16,}/gi, '$1 [hidden]')
const cut = (s, total, truncated) => (s.length > STATUS_MAX || truncated ? `${s.slice(0, STATUS_MAX)}\n… (cut: ${total} characters in all)` : s)

/** git, read-only, as text; { ok, out } — `ok` false when it failed or timed out (never read as empty). */
function gitAsync(cwd, args, ms) {
  return new Promise(resolve => {
    if (ms <= 0) return resolve({ ok: false, out: '', late: true })
    execFile('git', ['--no-optional-locks', '-c', 'core.quotePath=false', ...args], { cwd, encoding: 'utf8', timeout: ms, maxBuffer: 16 << 20, env: { ...process.env, GIT_OPTIONAL_LOCKS: '0' } },
      (err, out) => resolve(err ? { ok: false, out: '', late: !!err.killed, code: err.code } : { ok: true, out: out.trimEnd() }))
  })
}


/** Runs the trusted status command in `root`, stopped at the deadline. */
function runStatus(command, root, ms) {
  return new Promise(resolve => {
    let out = '', total = 0, finished = false
    const shown = clean(command)                                       // its text, passwords hidden too
    const env = { ...process.env }; delete env.CLAUDE_ENV_FILE
    const child = spawn('sh', ['-c', command], { cwd: root, detached: true, stdio: ['ignore', 'pipe', 'pipe'], env })
    children.add(child.pid)
    const end = text => {
      if (finished) return
      finished = true; clearTimeout(timer)
      try { process.kill(-child.pid, 'SIGKILL') } catch { /* the group is gone */ }   // its background children too
      children.delete(child.pid); resolve(text)
    }
    const timer = setTimeout(() => {
      try { process.kill(-child.pid, 'SIGKILL') } catch { /* gone */ }
      end(`The project's status command (\`${shown}\`) took too long and was stopped.${out ? `\nIts output so far:\n${cut(clean(out), total, total > out.length)}` : ''}`)
    }, Math.max(ms, 1))
    const add = c => { total += c.length; if (out.length < STATUS_MAX * 2) out += c }
    child.stdout.setEncoding('utf8'); child.stderr.setEncoding('utf8')
    child.stdout.on('data', add); child.stderr.on('data', add)
    child.on('error', e => end(`The project's status command (\`${shown}\`) could not start: ${e.message}`))
    child.on('close', code => {
      const text = cut(clean(out).trim(), total, total > out.length)
      end(code === 0 ? `The project's status (\`${shown}\`):\n${text || '(no output)'}` : `The project's status command (\`${shown}\`) failed (exit ${code}).${text ? `\n${text}` : ''}`)
    })
  })
}

/** The rules the guard holds a session to (refused if broken), then advice. */
function rules(cfg, from) {
  const lines = ['The guard refuses a command that breaks these, saying why:']
  if (cfg.protectedBranches.length) lines.push(`- No push to ${cfg.protectedBranches.join(' or ')}: push your own branch and open a pull request (\`gh pr create\`).`)
  if (!cfg.sessionsMayMerge) lines.push('- No merging: the merge queue (or a person) merges; open the pull request and leave it.')
  if (cfg.ownerPhrases.length) lines.push(`- ${cfg.ownerPhrases.map(p => `"${p}"`).join(' and ')} ${cfg.ownerPhrases.length > 1 ? 'are' : 'is'} the owner's to say, never a session's.`)
  if (cfg.leaveOut.length) lines.push(`- The merge queue's files (${cfg.leaveOut.join(', ')}): your changes to them are undone before each commit, so don't edit them.`)
  if (cfg.protectedBranches.length) lines.push(`Advice: name branches work/<date>-<topic>, made from an up-to-date base (\`${from}\`).`)
  return lines
}

/** The docs kit's lines (S1a), for a project that keeps an open-questions register: its open questions — never a
 *  session's to answer — its ready jobs, and whether the docs keep their rules. Read from the working folder; nothing
 *  runs but the parser. */
function docsLines(root, deadline) {
  try { return docsLinesOf(root, deadline) } catch (e) { return [`Docs: the docs check failed (${e.message}).`] }
}
function docsLinesOf(root, deadline) {
  let s
  try { s = loadDocsSettings(root) } catch (e) { return [`Docs: the docs kit's settings are broken: ${e.message}.`] }
  if (!existsSync(join(root, s.register))) return []
  const { problems, counts } = checkDocs(root, s, { deadline: Math.min(deadline, Date.now() + 1500) })
  const plural = (n, w) => `${n} ${w}${n === 1 ? '' : 's'}`
  const out = [`Docs (the rules: ${s.root === '.' ? '' : `${s.root}/`}README.md): ${plural(counts.open, 'open question')}${counts.parked ? ` and ${counts.parked} parked` : ''} — never answer one yourself; a job that needs one stops, and its question goes on ${s.register}. ${counts.ready === 1 ? '1 job ready' : `${counts.ready} jobs ready`}${counts.building ? `, ${counts.building} building` : ''} (${s.ready}).`]
  if (problems.length) out.push(`The docs check finds ${plural(problems.length, 'problem')} (first: ${problems[0].file}:${problems[0].line} ${problems[0].message}): \`node ${join(HARNESS, 'bin', 'docs.mjs')} check ${root}\`.`)
  return out
}

/**
 * The summary for a session starting in `cwd`, written into `lines` as it goes (so a caller at the deadline keeps
 * what is done). `deadline` is a Date.now() time.
 */
export async function summary(cwd, lines, deadline) {
  const left = () => deadline - Date.now()
  const g = args => gitAsync(cwd, args, Math.min(4000, left()))
  // the repo found as the guard finds it (repoAt), so the summary never tells a different story from the guard
  let where
  try { where = repoAt(cwd, { deadline: Math.min(deadline, Date.now() + 2000) }) } catch (e) {
    lines.push(`Goblinworks harness: ${e.message}. While git cannot answer, the guard refuses commands; it may work again in a moment.`)
    return
  }
  if (!where) {
    lines.push(`Goblinworks harness: ${cwd} is not a git checkout.`)
    lines.push('The guard uses its default rules here:', ...rules(loadConfig(null), `git switch -c work/${today()}-<topic>`).slice(1))
    return
  }
  if (!where.root) {
    lines.push(`Goblinworks harness: ${cwd} is inside a git folder with no working tree (${where.gitDir}).`)
    try { lines.push(...rules(loadConfig(cwd, { repo: where, deadline: Math.min(deadline, Date.now() + 2500) }), `git switch -c work/${today()}-<topic>`)) }
    catch (e) { lines.push(`**The guard's rules could not be read: ${e.message}.** Until they can, it refuses every shell command.`) }
    return
  }
  const root = where.root
  const common = await g(['rev-parse', '--path-format=absolute', '--git-common-dir'])
  const project = common.ok && basename(common.out) === '.git' ? basename(dirname(common.out)) : basename(root)
  lines.push(`Goblinworks harness — project ${project} (${root}).`)
  let cfg = null
  try { cfg = loadConfig(root, { repo: where, deadline: Math.min(deadline, Date.now() + 2500) }) } catch (e) {
    if (e.code === 'GITLATE' || e.code === 'GITFAIL')
      lines.push(`**The guard's rules could not be read: ${e.message}.** While git cannot answer, the guard refuses commands; it may work again in a moment.`)
    else lines.push(`**The settings on main are broken: ${e.message}.** Until they are fixed, the guard refuses every shell command, so a session cannot fix them (no commit, push or pull request runs): a person fixes ${CONFIG_PATH} on main.`)
  }
  // DECISIONS 39 and 54: rules changed since a person confirmed them, and not only made stricter: the guard refuses
  // everything until they do. Judged by the guard's own check (pins.mjs judgeRules, R7), read only: the summary never
  // pins. The rules it then holds the session to are the guard's too (an unfetched origin: this machine's main's).
  if (cfg) {
    try {
      const j = judgeRules(where, cfg, { cwd: root, deadline: Math.min(deadline, Date.now() + 2500) })
      cfg = j.cfg
      if (j.problem)
        lines.push(`**${j.problem} So the guard refuses every shell command.** A person confirms them at a terminal: \`node ${join(HARNESS, 'bin', 'confirm-rules.mjs')} ${root}\` — or undoes the change.`)
    } catch (e) {
      lines.push(e.code === 'GITLATE' || e.code === 'GITFAIL'
        ? `**The guard's rules could not be read: ${e.message}.** While git cannot answer, the guard refuses commands; it may work again in a moment.`
        : `**The guard's pin list cannot be read: ${e.message}.** It refuses every shell command until a person fixes it.`)
    }
  }
  if (cfg) {
    let mine = null
    try { mine = readSmall(join(root, CONFIG_PATH), CONFIG_PATH) } catch { /* none, or not readable */ }
    const same = (a, b) => { try { return JSON.stringify(parseConfig(a)) === JSON.stringify(parseConfig(b)) } catch { return a?.replace(/\r\n/g, '\n') === b?.replace(/\r\n/g, '\n') } }
    if (mine !== null && !(cfg.text !== null && same(mine, cfg.text))) {
      lines.push(cfg.text === null
        ? `Settings: the guard uses its default rules (${cfg.source.replace(/^defaults \((.*)\)$/, '$1')}); your ${CONFIG_PATH} is not on main yet and counts only once merged through a pull request.`
        : `Settings: the guard uses ${CONFIG_PATH} as ${cfg.source} has it; your copy here differs and counts only once merged through a pull request.`)
    }
  }
  const base = cfg?.protectedBranches.find(p => !p.includes('*')) ?? 'main'
  const [branch, head, gitDir, remotes] = await Promise.all([g(['symbolic-ref', '--short', '-q', 'HEAD']), g(['rev-parse', '--verify', '-q', 'HEAD']),
    g(['rev-parse', '--absolute-git-dir']), g(['remote'])])
  const origin = remotes.ok && remotes.out.split('\n').includes('origin')
  const from = origin ? `git fetch && git switch -c work/${today()}-<topic> origin/${base}` : `git switch -c work/${today()}-<topic>`
  const KINDS = [['rebase-merge', 'rebase'], ['rebase-apply/applying', 'git am'], ['rebase-apply', 'rebase'], ['CHERRY_PICK_HEAD', 'cherry-pick'],
    ['REVERT_HEAD', 'revert'], ['MERGE_HEAD', 'merge'], ['BISECT_LOG', 'bisect'], ['sequencer', 'cherry-pick or revert']]
  const found = gitDir.ok ? KINDS.find(([f]) => existsSync(join(gitDir.out, f))) : null
  const midway = found?.[1] ?? null
  let onto = ''
  if (found?.[1] === 'rebase') { try { onto = readSmall(join(gitDir.out, found[0], 'head-name')).trim().replace(/^refs\/heads\//, '') } catch { /* unnamed */ } }
  const hasCommits = head.ok
  const fresh = !hasCommits && !head.late ? ' No commits yet.' : ''
  if (branch.ok && branch.out) {
    if (cfg?.protectedBranches.some(p => branchTest(p)(branch.out)))
      lines.push(`Branch: you are on ${branch.out}, which sessions never push to. Before you commit, make your own: \`${from}\`.${fresh}`)
    else lines.push(`Branch: ${branch.out}.${fresh}`)
  } else if (branch.late) lines.push('Branch: git did not answer in time.')
  else if (midway) lines.push(`Branch: none for now — a ${midway}${onto ? ` of ${onto}` : ''} is in progress here (see \`git status\`). Finish or abort it before anything else.`)
  else lines.push(`Branch: none (detached HEAD). Make a branch before committing: \`git switch -c work/${today()}-<topic>\`.${fresh}`)
  if (midway && branch.ok && branch.out) lines.push(`A ${midway} is in progress here (see \`git status\`).`)
  const status = await g(['status', '--porcelain=v1', '-uall'])
  if (!status.ok) lines.push(`Uncommitted changes: could not read them (git status ${status.late ? 'took too long' : 'failed'}).`)
  else {
    const changes = status.out.split('\n').filter(Boolean)
    if (changes.length) lines.push(`${changes.length} uncommitted change${changes.length === 1 ? '' : 's'}:`, ...changes.slice(0, 15).map(l => `  ${l}`), ...(changes.length > 15 ? [`  … and ${changes.length - 15} more`] : []))
    else lines.push('Nothing uncommitted.')
  }
  if (branch.ok && branch.out && hasCommits) {
    const up = await g(['for-each-ref', '--format=%(upstream:short)|%(upstream:track)', `refs/heads/${branch.out}`])
    if (up.ok) {
      const [name, track] = up.out.split('|')
      if (!name) lines.push('Upstream: none — not pushed yet.')
      else if (/gone/.test(track)) lines.push(`Upstream: ${name} is gone (deleted on the remote; merged, perhaps). Check before pushing more here.`)
      else {
        const lr = await g(['rev-list', '--left-right', '--count', '@{upstream}...HEAD'])
        if (lr.ok) { const [behind, ahead] = lr.out.split(/\s+/).map(Number); lines.push(`Upstream: ${name}, ${ahead} ahead, ${behind} behind.`) }
      }
    }
  }
  if (head.late) lines.push('Last commits: could not read them (git took too long).')
  if (hasCommits) {
    const log = await g(['log', '-5', '--format=  %h %s (%cs)'])
    lines.push(log.ok ? `Last commits:\n${log.out}` : `Last commits: could not read them (git log ${log.late ? 'took too long' : 'failed'}).`)
  }
  lines.push(...docsLines(root, deadline))
  if (!cfg) return
  lines.push(...rules(cfg, from))
  if (cfg.statusCommand) {
    const t = isTrusted(where.commonDir, cfg.statusCommand)
    if (t.trusted) lines.push(await runStatus(cfg.statusCommand, root, left()))
    else lines.push(`The project has a status command (\`${clean(cfg.statusCommand)}\`) that is not trusted on this machine, so it was not run.${t.problem ? ` ${t.problem}` : ''} Trusting it runs the project's own code at every session start, so it is for a person, never a session: at a terminal, \`node ${join(HARNESS, 'bin', 'trust.mjs')} ${root}\`.`)
  }
}
