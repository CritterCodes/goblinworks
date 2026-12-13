#!/usr/bin/env node
// Show a QR code (and the link inside it) that sets up the phone app: the server's Tailscale address, the token, and a
// new key of the phone's own (DECISIONS 80: the phone-only actions — Approve / Deny, a prompt's answer, Merge, Close —
// take it; the hub keeps only its hash, in phone-keys.json in its state folder). Scan it with the phone's camera. Run it
// only where nobody else can see your screen.
//
// Issuing needs a terminal: a script or a Claude session (no terminal) gets nothing, so a session that runs it by
// mistake never mints itself a phone key (a guard against careless use, not a lock: DECISIONS 79).
//   --list            the phone keys the hub holds (id, name, when, how), never a key
//   --unpair <id>     remove one (that phone can no longer Approve or Merge; pair it again to give it a new one)
//   --unpair-all      remove every one
//   --label <name>    the name the new key is listed under (default "phone")
//   --show-link       print the link as text too (it holds the token and the new key)
import { join } from 'node:path'
import { loadEnvFile } from './env.mjs'
import { loadConfig } from '../src/config.mjs'
import { PhoneKeys } from '../src/phone-keys.mjs'

loadEnvFile()
const args = process.argv.slice(2)
const arg = name => { const i = args.indexOf(name); return i >= 0 ? args[i + 1] : undefined }
const fail = msg => { console.error(msg); process.exit(1) }

let c
try { c = loadConfig() } catch (e) { fail(e.message) }
const keys = new PhoneKeys({ file: join(c.stateDir, 'phone-keys.json') })

if (args.includes('--list')) {
  const list = keys.list()
  if (keys.broken) fail(keys.broken)
  if (!list.length) console.log('No phone keys: no phone can Approve or Merge yet. Pair one with npm run pair.')
  for (const k of list) console.log(`${k.id}  ${k.label}  made ${k.at} (${k.via === 'upgrade' ? "the app's upgrade" : 'pairing'})`)
  process.exit(0)
}
if (args.includes('--unpair-all')) {
  try { console.log(`Removed ${keys.revokeAll()} phone key(s). Restarting the hub is not needed.`) } catch (e) { fail(e.message) }
  process.exit(0)
}
if (args.includes('--unpair')) {
  const id = arg('--unpair')
  if (!id) fail('Which key? npm run pair -- --unpair <id> (npm run pair -- --list names them).')
  try { console.log(keys.revoke(id) ? `Removed ${id}.` : `No phone key ${id} (npm run pair -- --list names them).`) } catch (e) { fail(e.message) }
  process.exit(0)
}

if (!process.stdout.isTTY || !process.stdin.isTTY) {
  fail('npm run pair makes a phone key and shows it: run it yourself at a terminal (over ssh is fine), not from a script or a session.')
}
const host = c.hosts.find(h => h !== '127.0.0.1' && h !== 'localhost') || c.hosts[0]
let issued
try { issued = keys.issue({ label: arg('--label') || 'phone', via: 'pair' }) } catch (e) { fail(e.message) }
const link = `goblinvoice://pair?server=${encodeURIComponent(`ws://${host}:${c.port}/ws`)}&token=${c.token}&key=${issued.key}`
const { default: qrcode } = await import('qrcode-terminal')
qrcode.generate(link, { small: true }, q => console.log(q))
if (args.includes('--show-link')) console.log(link)
else console.log('Scan this with the phone camera; it opens Goblinworks Voice and saves the settings.\n(--show-link prints the link as text.)')
console.log(`This phone's key is ${issued.id} (npm run pair -- --list). A phone paired before keeps its own key until you remove it.`)
