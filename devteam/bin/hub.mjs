#!/usr/bin/env node
// The dev team's side of the hub, for a person at a terminal (job 2c):
//   node bin/hub.mjs project add <name> [<folder>]      a project takes requests (its address: /projects/<name>/)
//   node bin/hub.mjs project list
//   node bin/hub.mjs token issue <name> --filer [--project <p>]...           a teammate or a program that files
//   node bin/hub.mjs token issue <name> --runner <machine> [--project <p>]... one machine's runner
//   node bin/hub.mjs token issue <name> --app <app> [--host <host>] [--filer] [--project <p>]... an app's one-time
//                                     sign-in code for the Goblinworks MCP's OAuth page (R8): the owner's app, or with
//                                     --filer a teammate's; with --host, only for an app that sends access to that host
//   node bin/hub.mjs token issue <name> --proposer [--projects a,b]           one that only proposes (DECISIONS 87)
//   node bin/hub.mjs token issue <name> --reader [--project <p>]...           reads requests, board, ship list, events; writes nothing (DECISIONS 82)
//   (--projects a,b and --project a --project b are the same, for every role)
//   node bin/hub.mjs token list
//   node bin/hub.mjs token withdraw <name or id>
// A token is printed once; the hub keeps only its hash. Tokens are kept in the hub's storage (S1f), opened from the same
// settings as the hub's (its .env: GOBLIN_STORE, GOBLIN_MONGO_URI), so every hub sharing it sees a new or withdrawn token
// at once. With the plain-files storage one process holds the folder at a time: stop the hub to change tokens, or use a
// database.
import { readFileSync } from 'node:fs'
import { resolve, join, dirname } from 'node:path'
import { fileURLToPath } from 'node:url'
import { TokenBook, importTokens, importHoldFromEnv, hostOk } from '../src/tokens.mjs'
import { hubFiles, readProjects, addProject } from '../src/hubFiles.mjs'
import { openStorage, storageFromEnv } from '../src/storage/index.mjs'

// the hub's settings: the same git-ignored .env the voice hub reads (GOBLIN_VOICE_ENV, else the repo root's); KEY=VALUE
// lines, never through a shell, never overriding what is already set
const envFile = process.env.GOBLIN_VOICE_ENV || resolve(dirname(fileURLToPath(import.meta.url)), '../../.env')
try {
  for (const line of readFileSync(envFile, 'utf8').split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (m && process.env[m[1]] === undefined) process.env[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
} catch { /* no .env: the defaults */ }

const f = hubFiles()
const [what, verb, ...rest] = process.argv.slice(2)
const say = (s) => console.log(s)
const fail = (s, code = 1) => { console.error(`hub: ${s}`); process.exit(code) }
const usage = () => fail('usage: hub.mjs project add <name> [<folder>] | project list | token issue <name> (--filer | --reader | --runner <machine> | --proposer | --app <app> [--host <host>] [--filer]) [--project <p>]... [--projects a,b] | token list | token withdraw <name>', 2)

// the token book on the hub's storage, the old token file imported first if it is still there
async function withBook(fn) {
  // the token commands' setting, checked first: a bad one stops here, said, never later as something else
  let importHoldMs
  try { importHoldMs = importHoldFromEnv(process.env) } catch (e) { fail(e.message) }
  let storage
  try { storage = await openStorage(storageFromEnv(process.env, join(f.dir, 'store'))) } catch (e) {
    if (e.code === 'locked') fail(`another process has the plain-files storage open (one at a time): ${e.message} If it is the hub, stop it, run this, start it again — or give the hub a database (GOBLIN_MONGO_URI).`)
    throw e
  }
  try {
    const imp = await importTokens({ storage, file: f.tokens, importHoldMs })
    if (imp?.imported) say(`(${imp.imported} token(s) moved from the old token file into the storage.)`)
    if (imp?.skipped) console.error(`hub: the old token file was not imported: ${imp.skipped}`)
    return await fn(new TokenBook({ storage }))
  } finally { await storage.close() }
}

try {
  if (what === 'project' && verb === 'add' && rest[0] && rest.length <= 2) {
    say(addProject(f.projects, { name: rest[0], dir: rest[1] ? resolve(rest[1]) : null }) ? `${rest[0]} takes requests now.` : `${rest[0]} already takes requests.`)
  } else if (what === 'project' && verb === 'list' && !rest.length) {
    const ps = readProjects(f.projects)
    say(ps.length ? ps.map((p) => `${p.name}${p.dir ? `  ${p.dir}` : ''}`).join('\n') : 'No project takes requests yet.')
  } else if (what === 'token' && verb === 'issue' && rest[0]) {
    const [name, ...flags] = rest
    let role = null, machine = null, app = null, host = null, filer = false; const projects = []
    for (let i = 0; i < flags.length; i++) {
      if (flags[i] === '--filer' && !filer && (role === null || role === 'app')) filer = true
      else if (flags[i] === '--proposer' && !role && !filer) role = 'proposer'
      else if (flags[i] === '--reader' && !role && !filer) role = 'reader'
      else if (flags[i] === '--projects' && flags[i + 1]) {
        const named = flags[++i].split(',').map((p) => p.trim()).filter(Boolean)
        if (!named.length) fail(`--projects ${JSON.stringify(flags[i])} names no project (left out, a token is for every project).`) // never every project by mistake
        projects.push(...named)
      }
      else if (flags[i] === '--runner' && !role && !filer && flags[i + 1]) { role = 'runner'; machine = flags[++i] }
      else if (flags[i] === '--app' && !role && flags[i + 1]) { role = 'app'; app = flags[++i] }
      else if (flags[i] === '--host' && host === null && flags[i + 1]) host = flags[++i]
      else if (flags[i] === '--project' && flags[i + 1]) projects.push(flags[++i])
      else usage()
    }
    if (filer) role = role === 'app' ? 'filer' : role ?? 'filer'   // --app with --filer: a teammate's app, a filer
    if (!role) usage()
    if (host !== null && (!app || !hostOk(host))) fail(app ? `--host: the host the app sends access to (claude.ai), not an address: ${host}` : '--host goes with --app.', 2)
    const known = readProjects(f.projects).map((p) => p.name)
    for (const p of projects) if (!known.includes(p)) fail(`no project ${p} takes requests (hub.mjs project add ${p}).`)
    const out = await withBook((book) => book.issue({ name, role, machine, app, ...(host !== null ? { host } : {}), projects: projects.length ? projects : ['*'] }))
    if (app) {
      say(`${name} (${app}): sign-in code ${out.code}`)
      say(`Type it into the sign-in page ${app} opens (the MCP's /authorize) within ten minutes; it works once. ${role === 'app' ? 'The app may read the boards, answer, take back and file — never "ship it".' : 'A teammate\'s app: it reads the boards and files, as a filer.'} Withdraw it with: hub.mjs token withdraw '${name}'.`)
      say(host !== null
        ? `It works only for an app that sends access to ${out.entry.host}: the page refuses it for any other.`
        : 'The page says "Signing in sends access to <host>": type the code only if that host is your app\'s (an app\'s name is its own to choose). --host <host> makes the code work for that host only.')
    } else {
      say(`${name}: ${out.token}`)
      say('Shown once: keep it where that program or person loads its secrets (an .env), never in a repository.')
    }
  } else if (what === 'token' && verb === 'list' && !rest.length) {
    const [ts, note] = await withBook(async (book) => [await book.list(), await book.importNote()])
    if (note) console.error(`hub: ${note}`)
    say(ts.length ? ts.map((t) => `${t.id}  ${t.name}  ${t.role ?? '(never copied)'}${t.machine ? ` on ${t.machine}` : ''}${t.app ? ` app ${t.app}` : ''}  ${t.projects.join(',')}  issued ${t.createdAt.slice(0, 10)}${t.revokedAt ? `  withdrawn ${t.revokedAt.slice(0, 10)}` : t.pending ? '  not in force (an import left it out: see the note)' : t.signIn ? `  ${t.signIn}${t.host ? `, for ${t.host}` : ''}` : ''}`).join('\n') : 'No tokens issued.')
  } else if (what === 'token' && verb === 'withdraw' && rest.length === 1) {
    const t = await withBook((book) => book.revoke(rest[0]))
    say(`${t.name} is withdrawn; the hub refuses it from now.`)
  } else usage()
} catch (e) { fail(e.message) }
