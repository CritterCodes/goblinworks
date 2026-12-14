#!/usr/bin/env node
// Makes a new token for a party, prints it once, and stores only its sha256 in the config.
//
//   handoff-token <name> [--config handoff.json] [--states a,b,c | --states '*'] [--settle] [--any-transition]
//
// With a config, the party is added, or its token replaced (its states and rights kept unless given). Without one,
// the token is printed, then its sha256 on a second line, for you to put in the config yourself.
import { existsSync, readFileSync, writeFileSync, renameSync, chmodSync, statSync, chownSync } from 'node:fs'
import { newToken, hashToken, loadConfig } from '../src/auth.mjs'

const args = process.argv.slice(2)
const name = args.find((a, i) => !a.startsWith('--') && !(i > 0 && args[i - 1].startsWith('--') && ['--config', '--states'].includes(args[i - 1])))
const opt = (k) => { const i = args.indexOf(k); return i >= 0 ? args[i + 1] : undefined }
if (!name || !/^[a-z][a-z0-9_-]{0,31}$/.test(name) || name === 'all') {
  console.error('Usage: handoff-token <name> [--config handoff.json] [--states a,b,c|*] [--settle] [--any-transition]\n  name: a-z, 0-9, _ and -, not "all".')
  process.exit(2)
}
const token = newToken()
const file = opt('--config')
if (!file) {
  process.stdout.write(`${token}\n${hashToken(token)}\n`)
  process.exit(0)
}
const cfg = existsSync(file) ? JSON.parse(readFileSync(file, 'utf8')) : { parties: {} }
cfg.parties ??= {}
const was = cfg.parties[name] ?? {}
const statesArg = opt('--states')
const states = statesArg === undefined ? was.states : statesArg === '*' ? '*' : statesArg.split(',').map((s) => s.trim()).filter(Boolean)
if (states === undefined) { console.error(`${name} is new: give --states (a,b,c or '*').`); process.exit(2) }
cfg.parties[name] = {
  ...was, sha256: hashToken(token), states,
  ...(args.includes('--settle') ? { settle: true } : {}),
  ...(args.includes('--any-transition') ? { anyTransition: true } : {}),
}
const old = existsSync(file) ? statSync(file) : null
const mode = old ? old.mode & 0o640 : 0o600
const tmp = `${file}.${process.pid}.tmp`
writeFileSync(tmp, JSON.stringify(cfg, null, 2) + '\n', { mode: 0o600 })
try { loadConfig(tmp) } catch (e) { console.error(`Not saved: ${e.message}`); try { (await import('node:fs')).rmSync(tmp) } catch {} process.exit(1) }
chmodSync(tmp, mode)
// keep the owner and group (root:handoff 0640): else the service cannot read it and the old token stays (review of #36)
if (old) chownSync(tmp, old.uid, old.gid)
renameSync(tmp, file)
process.stdout.write(`${token}\n`)
