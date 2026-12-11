#!/usr/bin/env node
// Speak to the phone from any script on this machine, without going through Claude:
//   node bin/notify.mjs "The build finished." ["full text for the screen"]
import { loadEnvFile } from './env.mjs'

loadEnvFile()
const [speak, text] = process.argv.slice(2)
if (!speak) { console.error('usage: notify.mjs "what to say" ["full text"]'); process.exit(2) }
const res = await fetch(`http://127.0.0.1:${process.env.GOBLIN_VOICE_PORT || 8790}/notify`, {
  method: 'POST',
  headers: { authorization: `Bearer ${process.env.GOBLIN_VOICE_TOKEN}`, 'content-type': 'application/json' },
  body: JSON.stringify({ speak, text }),
}).catch(e => { console.error(`voice server not reachable: ${e.message}`); process.exit(1) })
const body = await res.json()
if (!res.ok) { console.error(body.error); process.exit(1) }
console.log(`queued #${body.message.seq}`)
