#!/usr/bin/env node
// Make a new token and write it into .env. The old one stops working at the next server start.
// The token is never printed: pair the phone with `npm run pair`.
import { newToken } from '../src/auth.mjs'
import { setEnvValue, ENV_FILE } from './env.mjs'

setEnvValue('GOBLIN_VOICE_TOKEN', newToken())
console.log(`A new token is in ${ENV_FILE}. Restart the voice session, then pair the phone again (npm run pair).`)
