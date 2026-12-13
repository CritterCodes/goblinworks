// Shared by the scripts: read and write the git-ignored .env.
import { readFileSync, writeFileSync, chmodSync } from 'node:fs'
import { DEFAULT_ENV_FILE, loadEnvFile, hookTarget } from '../src/config.mjs'

export const ENV_FILE = process.env.GOBLIN_VOICE_ENV || DEFAULT_ENV_FILE
export { loadEnvFile, hookTarget }

/**
 * A hook's post to the hub (src/config.mjs hookTarget): this machine's with GOBLIN_VOICE_TOKEN, or, with
 * GOBLIN_VOICE_HUB_URL set (the chief's machine, DECISIONS 74), that hub's with GOBLIN_CHIEF_TOKEN. Call after loadEnvFile.
 */
export function hubPost(path, body, ms = 2000) {
  const t = hookTarget()
  if (!t) return Promise.reject(new Error('GOBLIN_VOICE_HUB_URL is not a ws:// or wss:// address'))
  return fetch(`${t.base}${path}`, {
    method: 'POST',
    headers: { authorization: `Bearer ${t.token}`, 'content-type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(ms),
  })
}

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
