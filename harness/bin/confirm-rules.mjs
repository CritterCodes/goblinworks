#!/usr/bin/env node
// A person confirms the guard's rules for a project with no remote (DECISIONS 39): shows the settings main has now,
// and on "yes" pins them on this machine, so the guard works again. Needs a person at a terminal: a session's shell
// has none, and the guard refuses any command that names this one.
//   node bin/confirm-rules.mjs <project folder>
import { createInterface } from 'node:readline/promises'
import { repoAt, loadConfig, CONFIG_PATH } from '../src/config.mjs'
import { setPin, dropPin, pinFile, LOCAL_SOURCE } from '../src/pins.mjs'

const dir = process.argv[2] || process.cwd()
if (!process.stdin.isTTY || !process.stdout.isTTY) {
  console.error('confirm-rules: this needs a person at a terminal (it is never a session\'s to run).')
  process.exit(2)
}
const repo = repoAt(dir)
if (!repo) { console.error(`confirm-rules: ${dir} is not in a git repository`); process.exit(1) }
const cfg = loadConfig(dir, { repo })
console.log(`Project: ${repo.root ?? repo.commonDir}`)
console.log(`The guard's rules come from: ${cfg.source}`)
console.log(cfg.text === null ? `No ${CONFIG_PATH} there: the default rules.` : `${CONFIG_PATH} as it is there:\n\n${cfg.text}`)
console.log(`Settings in effect: ${JSON.stringify({ ...cfg })}`)
const rl = createInterface({ input: process.stdin, output: process.stdout })
const answer = (await rl.question('\nConfirm these as the guard\'s rules on this machine? Type yes: ')).trim().toLowerCase()
rl.close()
if (answer !== 'yes') { console.log('Not confirmed; nothing changed.'); process.exit(1) }
if (LOCAL_SOURCE.test(cfg.source)) { setPin(repo.commonDir, cfg.blob); console.log(`Confirmed. Pinned in ${pinFile()}.`) }
else { dropPin(repo.commonDir); console.log(`Confirmed: the rules now come from ${cfg.source}, so nothing is pinned for this project any more.`) }
