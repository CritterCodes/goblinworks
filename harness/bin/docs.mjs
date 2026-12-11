#!/usr/bin/env node
// The docs kit's command (src/docs.mjs).
//   docs.mjs check [project]   — every rule the docs keep; exit 1 with each problem, file:line, when one is broken
//   docs.mjs init [project]    — makes the docs skeleton from the templates; never overwrites a file
import { checkDocs, initDocs } from '../src/docs.mjs'
import { resolve } from 'node:path'

const [cmd, dir = '.'] = process.argv.slice(2)
const root = resolve(dir)
try {
  if (cmd === 'check') {
    const { problems, counts } = checkDocs(root)
    for (const p of problems) console.log(`${p.file}:${p.line}: ${p.message}`)
    console.log(`${problems.length ? `${problems.length} problem${problems.length > 1 ? 's' : ''}` : 'The docs keep their rules'}. Questions: ${counts.open} open, ${counts.parked} parked, ${counts.closed} closed. Jobs: ${counts.ready} ready, ${counts.building} building.`)
    process.exit(problems.length ? 1 : 0)
  } else if (cmd === 'init') {
    const made = initDocs(root)
    console.log(made.length ? `Made:\n${made.map(f => `  ${f}`).join('\n')}` : 'Nothing to make: every file is already there.')
  } else {
    console.error('Use: docs.mjs check [project] | docs.mjs init [project]')
    process.exit(2)
  }
} catch (e) { console.error(`docs: ${e.message}`); process.exit(2) }
