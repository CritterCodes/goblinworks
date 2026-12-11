#!/usr/bin/env node
// Used by voice-session.sh around a session's start (see src/home-account.mjs):
//   home-account.mjs start      → prints "switched <home> <previous>" or "none"
//   home-account.mjs restore <home> <previous>
// Settings: GOBLIN_VOICE_HOME_ACCOUNT (Claude Swap account number or email; empty = off), GOBLIN_CSWAP (the cswap command).
import { execFileSync } from 'node:child_process'
import { appendFileSync, mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { loadEnvFile } from './env.mjs'
import { planStart, planRestore } from '../src/home-account.mjs'

loadEnvFile()
const CSWAP = process.env.GOBLIN_CSWAP || 'cswap'
const home = (process.env.GOBLIN_VOICE_HOME_ACCOUNT || '').trim()
const dir = process.env.GOBLIN_VOICE_STATE_DIR || join(process.env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'goblinworks-voice')
const note = msg => { try { mkdirSync(dir, { recursive: true }); appendFileSync(join(dir, 'home-account.log'), `${new Date().toISOString()} ${msg}\n`) } catch {} }

function list() {
  try { return JSON.parse(execFileSync(CSWAP, ['list', '--json'], { encoding: 'utf8', timeout: 30000, stdio: ['ignore', 'pipe', 'ignore'] })) }
  catch { return null }
}
const sw = n => execFileSync(CSWAP, ['switch', String(n)], { timeout: 60000, stdio: 'ignore' })

const [cmd, a, b] = process.argv.slice(2)
if (cmd === 'start') {
  const p = planStart(home ? list() : null, home)
  if (p.action === 'switch') {
    // the hub leaves Remote Control links alone while this lasts (src/rclink.mjs): every link on the machine drops now
    try { writeFileSync(join(dir, 'home-switch'), `${p.previous} -> ${p.to}\n`) } catch {}
    try { sw(p.to); note(`start: switched ${p.previous} -> ${p.to} for a session start`); console.log(`switched ${p.to} ${p.previous}`) }
    catch (e) { note(`start: switch to ${p.to} failed: ${e.message}`); try { writeFileSync(join(dir, 'home-switch'), 'restored\n') } catch {} ; console.log('none') }
  } else {
    if (p.action === 'error') note(`start: ${p.reason}`)
    console.log('none')
  }
} else if (cmd === 'restore') {
  try { writeFileSync(join(dir, 'home-switch'), 'restoring\n') } catch {}
  const p = planRestore(list(), a, b)
  if (p.action === 'switch') { try { sw(p.to); note(`restore: back to ${p.to}`) } catch (e) { note(`restore failed: ${e.message}`) } }
  else note(`restore: ${p.reason}`)
  // the links dropped by the switch back are the hub's to see from now on
  try { writeFileSync(join(dir, 'home-switch'), 'restored\n') } catch {}
} else {
  console.error('usage: home-account.mjs start | restore <home> <previous>')
  process.exit(2)
}
