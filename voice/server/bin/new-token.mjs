#!/usr/bin/env node
// Make a new token and write it into .env. The old one stops working at the next server start.
// The token is never printed: pair the phone with `npm run pair`.
// --chief: the chief's own token (GOBLIN_CHIEF_TOKEN, DECISIONS 64) instead; the phones' token is left as it is. Copy
// the line into the .env on the chief's machine too (by hand or scp, never through chat).
import { newToken } from '../src/auth.mjs'
import { setEnvValue, ENV_FILE } from './env.mjs'

if (process.argv.includes('--chief')) {
  setEnvValue('GOBLIN_CHIEF_TOKEN', newToken())
  console.log(`A new chief token is in ${ENV_FILE} (GOBLIN_CHIEF_TOKEN). Put the same line in the .env on the chief's machine, then restart the hub and his session.`)
} else {
  setEnvValue('GOBLIN_VOICE_TOKEN', newToken())
  console.log(`A new token is in ${ENV_FILE}. Restart the voice session, then pair the phone again (npm run pair).`)
}
