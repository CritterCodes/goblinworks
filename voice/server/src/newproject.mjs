// Projects made and brought in from the app (DECISIONS 27), as BARF did (barf-app's "Add app": "New repo on GitHub"
// / "Existing repo"; its runner made the folder, git, README, .gitignore, a first commit and a private GitHub repo,
// or cloned). Unlike BARF, every failure comes back to the phone, and a failed start leaves nothing half-made.
// Commands run without a shell (execFile), on names and addresses checked first.
import { execFile } from 'node:child_process'
import { existsSync, mkdirSync, writeFileSync, rmSync } from 'node:fs'
import { join } from 'node:path'
import { NAME } from './sessions.mjs'

const run = (cmd, args, opts) => new Promise((resolve, reject) => execFile(cmd, args, { timeout: 120000, ...opts },
  (err, out, errOut) => err ? reject(new Error(String(errOut || err.message).trim().split('\n').slice(-3).join(' '))) : resolve(String(out).trim())))

/** A project's folder name: letters, digits, . _ - ; not starting with . or -; at most 64. */
export function projectName(raw) {
  const name = String(raw ?? '').trim()
  if (!/^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/.test(name) || name.includes('..'))
    throw new Error('A project name is letters, digits, dots, dashes or underscores (up to 64), starting with a letter or digit')
  return name
}

/** git@github.com:o/r(.git), https://github.com/o/r(.git) or o/r → { owner, repo, url (ssh) }. */
export function parseRepoUrl(raw) {
  const s = String(raw ?? '').trim()
  const m = s.match(/^(?:git@github\.com:|https:\/\/github\.com\/)?([A-Za-z0-9][A-Za-z0-9-]{0,38})\/([A-Za-z0-9._-]{1,100}?)(?:\.git)?\/?$/)
  if (!m || m[2].startsWith('.') || m[2].startsWith('-')) throw new Error('That is not a GitHub repo: use owner/repo or its GitHub address')
  return { owner: m[1], repo: m[2], url: `git@github.com:${m[1]}/${m[2]}.git` }
}

/** A voice session name for a project: lowercase, dashes, ≤ 24, not one of `taken`. */
export function sessionNameFor(project, taken) {
  const base = String(project).toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 24) || 'project'
  if (!taken.includes(base)) return base
  for (let i = 2; ; i++) {
    const n = `${base.slice(0, 24 - String(i).length - 1)}-${i}`
    if (!taken.includes(n) && NAME.test(n)) return n
  }
}

/**
 * Start a project: <root>/<name> with git, a README, a .gitignore and a first commit; with `github`, also a private
 * repo of that name under the signed-in GitHub account (`gh`), pushed. Returns { dir, github: url | null }.
 */
export async function makeProject({ name, root, github = true, env = process.env, gh = 'gh' }) {
  name = projectName(name)
  const dir = join(root, name)
  if (existsSync(dir)) throw new Error(`There is already a folder called ${name}`)
  mkdirSync(dir, { recursive: true })
  try {
    await run('git', ['init', '-q', '-b', 'main'], { cwd: dir, env })
    writeFileSync(join(dir, 'README.md'), `# ${name}\n`)
    writeFileSync(join(dir, '.gitignore'), 'node_modules/\n.next/\ndist/\n.env*\n!.env.example\n')
    await run('git', ['add', '-A'], { cwd: dir, env })
    await run('git', ['commit', '-q', '-m', `Start ${name}`], { cwd: dir, env })
    let url = null
    if (github) {
      try { url = await run(gh, ['repo', 'create', name, '--private', '--source=.', '--remote=origin', '--push'], { cwd: dir, env }) }
      catch (e) { throw new Error(`The folder is made, but GitHub said no: ${e.message}`) }
      url = (url.match(/https:\/\/github\.com\/\S+/) || [null])[0]
    }
    return { dir, github: url }
  } catch (e) {
    if (!/GitHub said no/.test(e.message)) rmSync(dir, { recursive: true, force: true })   // nothing half-made
    throw e
  }
}

/** Bring a GitHub repo in: clone it to <root>/<repo>. `cloneFrom` replaces the address (tests). */
export async function importRepo({ url, root, env = process.env, cloneFrom = null }) {
  const r = parseRepoUrl(url)
  const dir = join(root, r.repo)
  if (existsSync(dir)) throw new Error(`There is already a folder called ${r.repo}`)
  try { await run('git', ['clone', '-q', '--', cloneFrom || r.url, dir], { env }) }
  catch (e) {
    rmSync(dir, { recursive: true, force: true })
    throw new Error(`Couldn't clone ${r.owner}/${r.repo}: ${e.message}`)
  }
  return { dir, github: `https://github.com/${r.owner}/${r.repo}` }
}
