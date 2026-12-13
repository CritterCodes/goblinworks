#!/usr/bin/env node
// The dev team's side of the hub, for a person at a terminal (job 2c):
//   node bin/hub.mjs project add <name> [<folder>]      a project takes requests (its address: /projects/<name>/)
//   node bin/hub.mjs project list
//   node bin/hub.mjs token issue <name> --filer [--project <p>]...           a teammate or a program that files
//   node bin/hub.mjs token issue <name> --runner <machine> [--project <p>]... one machine's runner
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
import { TokenBook, importTokens, importHoldFromEnv } from '../src/tokens.mjs'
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
const usage = () => fail('usage: hub.mjs project add <name> [<folder>] | project list | token issue <name> (--filer | --reader | --runner <machine> | --proposer) [--project <p>]... [--projects a,b] | token list | token withdraw <name>', 2)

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
    let role = null, machine = null; const projects = []
    for (let i = 0; i < flags.length; i++) {
      if (flags[i] === '--filer' && !role) role = 'filer'
      else if (flags[i] === '--proposer' && !role) role = 'proposer'
      else if (flags[i] === '--projects' && flags[i + 1]) {
        const named = flags[++i].split(',').map((p) => p.trim()).filter(Boolean)
        if (!named.length) fail(`--projects ${JSON.stringify(flags[i])} names no project (left out, a token is for every project).`) // never every project by mistake
        projects.push(...named)
      }
      else if (flags[i] === '--reader' && !role) role = 'reader'
      else if (flags[i] === '--runner' && !role && flags[i + 1]) { role = 'runner'; machine = flags[++i] }
      else if (flags[i] === '--project' && flags[i + 1]) projects.push(flags[++i])
      else usage()
    }
    if (!role) usage()
    const known = readProjects(f.projects).map((p) => p.name)
    for (const p of projects) if (!known.includes(p)) fail(`no project ${p} takes requests (hub.mjs project add ${p}).`)
    const { token } = await withBook((book) => book.issue({ name, role, machine, projects: projects.length ? projects : ['*'] }))
    say(`${name}: ${token}`)
    say('Shown once: keep it where that program or person loads its secrets (an .env), never in a repository.')
  } else if (what === 'token' && verb === 'list' && !rest.length) {
    const [ts, note] = await withBook(async (book) => [await book.list(), await book.importNote()])
    if (note) console.error(`hub: ${note}`)
    say(ts.length ? ts.map((t) => `${t.id}  ${t.name}  ${t.role ?? '(never copied)'}${t.machine ? ` on ${t.machine}` : ''}  ${t.projects.join(',')}  issued ${t.createdAt.slice(0, 10)}${t.revokedAt ? `  withdrawn ${t.revokedAt.slice(0, 10)}` : t.pending ? '  not in force (an import left it out: see the note)' : ''}`).join('\n') : 'No tokens issued.')
  } else if (what === 'token' && verb === 'withdraw' && rest.length === 1) {
    const t = await withBook((book) => book.revoke(rest[0]))
    say(`${t.name} is withdrawn; the hub refuses it from now.`)
  } else usage()
} catch (e) { fail(e.message) }
