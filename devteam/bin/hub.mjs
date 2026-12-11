#!/usr/bin/env node
// The dev team's side of the hub, for a person at a terminal (job 2c):
//   node bin/hub.mjs project add <name> [<folder>]      a project takes requests (its address: /projects/<name>/)
//   node bin/hub.mjs project list
//   node bin/hub.mjs token issue <name> --filer [--project <p>]...           a teammate or a program that files
//   node bin/hub.mjs token issue <name> --runner <machine> [--project <p>]... one machine's runner
//   node bin/hub.mjs token list
//   node bin/hub.mjs token withdraw <name>
// A token is printed once; the hub keeps only its hash. A running hub sees a new or withdrawn token at once.
import { resolve } from 'node:path'
import { TokenBook } from '../src/tokens.mjs'
import { hubFiles, readProjects, addProject } from '../src/hubFiles.mjs'

const f = hubFiles()
const [what, verb, ...rest] = process.argv.slice(2)
const say = (s) => console.log(s)
const fail = (s, code = 1) => { console.error(`hub: ${s}`); process.exit(code) }
const usage = () => fail('usage: hub.mjs project add <name> [<folder>] | project list | token issue <name> (--filer | --runner <machine>) [--project <p>]... | token list | token withdraw <name>', 2)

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
      else if (flags[i] === '--runner' && !role && flags[i + 1]) { role = 'runner'; machine = flags[++i] }
      else if (flags[i] === '--project' && flags[i + 1]) projects.push(flags[++i])
      else usage()
    }
    if (!role) usage()
    const known = readProjects(f.projects).map((p) => p.name)
    for (const p of projects) if (!known.includes(p)) fail(`no project ${p} takes requests (hub.mjs project add ${p}).`)
    const { token } = new TokenBook({ file: f.tokens }).issue({ name, role, machine, projects: projects.length ? projects : ['*'] })
    say(`${name}: ${token}`)
    say('Shown once: keep it where that program or person loads its secrets (an .env), never in a repository.')
  } else if (what === 'token' && verb === 'list' && !rest.length) {
    const ts = new TokenBook({ file: f.tokens }).list()
    say(ts.length ? ts.map((t) => `${t.name}  ${t.role}${t.machine ? ` on ${t.machine}` : ''}  ${t.projects.join(',')}  issued ${t.createdAt.slice(0, 10)}${t.revokedAt ? `  withdrawn ${t.revokedAt.slice(0, 10)}` : ''}`).join('\n') : 'No tokens issued.')
  } else if (what === 'token' && verb === 'withdraw' && rest.length === 1) {
    const t = new TokenBook({ file: f.tokens }).revoke(rest[0])
    say(`${t.name} is withdrawn; the hub refuses it from now.`)
  } else usage()
} catch (e) { fail(e.message) }
