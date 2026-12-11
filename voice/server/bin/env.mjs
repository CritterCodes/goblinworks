// Shared by the scripts: read and write the git-ignored .env.
import { readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { DEFAULT_ENV_FILE, loadEnvFile } from '../src/config.mjs'

export const ENV_FILE = process.env.GOBLIN_VOICE_ENV || DEFAULT_ENV_FILE
export { loadEnvFile }

/** Set KEY=value in the .env, keeping every other line. The file stays readable by its owner only. */
export function setEnvValue(key, value, file = ENV_FILE) {
  let text = ''
  try { text = readFileSync(file, 'utf8') } catch {}
  const line = `${key}=${value}`
  const re = new RegExp(`^${key}=.*$`, 'm')
  text = re.test(text) ? text.replace(re, line) : `${text}${text && !text.endsWith('\n') ? '\n' : ''}${line}\n`
  writeFileSync(file, text, { mode: 0o600 })
  chmodSync(file, 0o600)
}
