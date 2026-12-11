// Settings come from the environment, filled from a git-ignored .env (the repo root's by default).
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { validateToken } from './auth.mjs'

const HERE = dirname(fileURLToPath(import.meta.url))
export const DEFAULT_ENV_FILE = resolve(HERE, '../../../.env')

/** Parse KEY=VALUE lines (no shell, no expansion). Quotes around a value are dropped. */
export function parseEnv(text) {
  const out = {}
  for (const line of text.split(/\r?\n/)) {
    const m = line.match(/^\s*([A-Za-z_][A-Za-z0-9_]*)\s*=\s*(.*?)\s*$/)
    if (!m) continue
    out[m[1]] = m[2].replace(/^(['"])(.*)\1$/, '$2')
  }
  return out
}

/** Fill process.env from the file, never overriding what is already set. */
export function loadEnvFile(file = process.env.GOBLIN_VOICE_ENV || DEFAULT_ENV_FILE, env = process.env) {
  let text
  try { text = readFileSync(file, 'utf8') } catch { return false }
  for (const [k, v] of Object.entries(parseEnv(text))) if (env[k] === undefined) env[k] = v
  return true
}

const WILDCARD = new Set(['0.0.0.0', '::', '[::]', '*', ''])

export function tailscaleIp() {
  return execFileSync('tailscale', ['ip', '-4'], { encoding: 'utf8', timeout: 5000 }).trim().split('\n')[0]
}

/**
 * Where to listen. "tailscale" means this machine's Tailscale address. Never every interface:
 * the server must not be reachable from the internet or the local network, only from the tailnet.
 */
export function resolveHosts(spec = '127.0.0.1,tailscale', lookupTailscale = tailscaleIp) {
  const hosts = []
  for (const raw of spec.split(',').map(s => s.trim())) {
    if (WILDCARD.has(raw)) throw new Error(`refusing to listen on "${raw || '(empty)'}": list 127.0.0.1 and/or tailscale`)
    const host = raw === 'tailscale' ? lookupTailscale() : raw
    if (!host || WILDCARD.has(host)) throw new Error(`no address for "${raw}" (is Tailscale up?)`)
    if (!hosts.includes(host)) hosts.push(host)
  }
  return hosts
}

export function loadConfig(env = process.env, lookupTailscale = tailscaleIp) {
  const token = env.GOBLIN_VOICE_TOKEN
  validateToken(token)
  const stateHome = env.XDG_STATE_HOME || join(homedir(), '.local', 'state')
  return {
    token,
    port: Number(env.GOBLIN_VOICE_PORT || 8790),
    hosts: resolveHosts(env.GOBLIN_VOICE_HOSTS || '127.0.0.1,tailscale', lookupTailscale),
    stateDir: env.GOBLIN_VOICE_STATE_DIR || join(stateHome, 'goblinworks-voice'),
    // Where build-apk.sh puts the app and its app.json (the repo's out/ by default).
    appDir: env.GOBLIN_VOICE_APP_DIR || resolve(HERE, '../../../out'),
  }
}
