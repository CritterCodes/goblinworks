#!/usr/bin/env node
// A person trusts a project's status command on this machine (DECISIONS 38): shows the command main names, and on
// "yes" records it, for the project and all its working copies. Needs a person at a terminal: a session's shell has
// none, and the guard refuses a session running this.
//   node bin/trust.mjs <project folder>
import { createInterface } from 'node:readline/promises'
import { repoAt, loadConfig } from '../src/config.mjs'
import { setTrust, trustFile } from '../src/trust.mjs'

const dir = process.argv[2] || process.cwd()
if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('trust: this needs a person at a terminal (it is never a session\'s to run).')
  process.exit(2)
}
const repo = repoAt(dir)
if (!repo) { console.error(`trust: ${dir} is not in a git repository`); process.exit(1) }
const cfg = loadConfig(dir, { repo })
if (!cfg.statusCommand) { console.log(`The project's settings (${cfg.source}) name no status command: nothing to trust.`); process.exit(0) }
console.log(`Project: ${repo.root ?? repo.commonDir}`)
console.log(`Its status command (from ${cfg.source}), run at the start of every session in it:\n\n  ${cfg.statusCommand}\n`)
console.log('Trusting it runs the project\'s own code: its files decide what that command does.')
const rl = createInterface({ input: process.stdin, output: process.stdout })
const answer = (await rl.question('Trust it on this machine? Type yes: ')).trim().toLowerCase()
rl.close()
if (answer !== 'yes') { console.log('Not trusted; nothing changed.'); process.exit(1) }
try { setTrust(repo.commonDir, cfg.statusCommand) } catch (e) { console.error(`trust: ${e.message}`); process.exit(1) }
console.log(`Trusted. Recorded in ${trustFile()}.`)
