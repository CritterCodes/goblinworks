#!/usr/bin/env node
// Show a QR code (and the link inside it) that sets up the phone app: the server's Tailscale address
// and the token. Scan it with the phone's camera. Run it only where nobody else can see your screen.
import qrcode from 'qrcode-terminal'
import { loadEnvFile } from './env.mjs'
import { loadConfig } from '../src/config.mjs'

loadEnvFile()
const c = loadConfig()
const host = c.hosts.find(h => h !== '127.0.0.1' && h !== 'localhost') || c.hosts[0]
const link = `goblinvoice://pair?server=${encodeURIComponent(`ws://${host}:${c.port}/ws`)}&token=${c.token}`
qrcode.generate(link, { small: true }, q => console.log(q))
if (process.argv.includes('--show-link')) console.log(link)
else console.log('Scan this with the phone camera; it opens Goblinworks Voice and saves the settings.\n(--show-link prints the link as text.)')
