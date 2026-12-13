// Settings come from the environment, filled from a git-ignored .env (the repo root's by default).
import { readFileSync } from 'node:fs'
import { execFileSync } from 'node:child_process'
import { homedir } from 'node:os'
import { join, dirname, resolve } from 'node:path'
import { fileURLToPath } from 'node:url'
import { isIP } from 'node:net'
import { validateToken, plainAddress } from './auth.mjs'
import { validName } from './sessions.mjs'
import { Backoff } from './backoff.mjs'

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
    chief: loadChief(env),
  }
}

const CHIEF_SETTINGS = ['GOBLIN_CHIEF_SESSION', 'GOBLIN_CHIEF_TOKEN', 'GOBLIN_CHIEF_FROM']
/** A remote bridge's idle limit: three of the hub's 20-second pings missed. */
export const REMOTE_IDLE_MS = 65_000

/**
 * The chief (Bolin, DECISIONS 64): one session whose bridge runs on another machine. null when none of its settings is
 * set; otherwise all three must be: his session's name, his own token (not the phones'), and the exact addresses his
 * bridge comes from (comma-separated; no ranges, no wildcards). Anything off is an error at start, never a guess.
 */
export function loadChief(env = process.env) {
  const v = Object.fromEntries(CHIEF_SETTINGS.map(k => [k, String(env[k] ?? '').trim()]))
  if (!CHIEF_SETTINGS.some(k => v[k])) return null
  const missing = CHIEF_SETTINGS.filter(k => !v[k])
  if (missing.length) throw new Error(`${CHIEF_SETTINGS.join(', ')} go together: ${missing.join(', ')} not set`)
  if (!validName(v.GOBLIN_CHIEF_SESSION)) throw new Error('GOBLIN_CHIEF_SESSION is a session name: 1–24 lowercase letters, digits or dashes')
  validateToken(v.GOBLIN_CHIEF_TOKEN, 'GOBLIN_CHIEF_TOKEN')
  if (v.GOBLIN_CHIEF_TOKEN === env.GOBLIN_VOICE_TOKEN) throw new Error('GOBLIN_CHIEF_TOKEN must be its own token, not GOBLIN_VOICE_TOKEN: run `npm run new-token`')
  const from = [...new Set(v.GOBLIN_CHIEF_FROM.split(',').map(s => plainAddress(s.trim())).filter(Boolean))]
  for (const a of from) {
    if (!isIP(a) || /^0\.0\.0\.0$|^::$/.test(a)) throw new Error(`GOBLIN_CHIEF_FROM: "${a}" is not one exact address (no ranges or wildcards)`)
  }
  if (!from.length) throw new Error('GOBLIN_CHIEF_FROM lists no address')
  return { session: v.GOBLIN_CHIEF_SESSION, token: v.GOBLIN_CHIEF_TOKEN, from }
}

/**
 * Where a session's hooks post (bin/turn-start.mjs, activity.mjs, speak-turn.mjs): the hub on this machine with
 * GOBLIN_VOICE_TOKEN; with GOBLIN_VOICE_HUB_URL (the chief's machine, DECISIONS 74), that hub's address over http(s)
 * with GOBLIN_CHIEF_TOKEN, and never the phones' token sent off this machine (review, 2026-12-13). `remote`: the hub is
 * elsewhere, so the hooks report state only (the hub takes his token on /state alone). null: refused (a hub URL that
 * can't be read, or no GOBLIN_CHIEF_TOKEN beside it); hookRefusal says why.
 */
export function hookTarget(env = process.env) {
  const hubUrl = String(env.GOBLIN_VOICE_HUB_URL ?? '').trim()
  if (!hubUrl) return { base: `http://127.0.0.1:${Number(env.GOBLIN_VOICE_PORT || 8790)}`, token: env.GOBLIN_VOICE_TOKEN, remote: false }
  let u
  try { u = new URL(hubUrl) } catch { return null }
  if (u.protocol !== 'ws:' && u.protocol !== 'wss:') return null
  if (!env.GOBLIN_CHIEF_TOKEN) return null
  return { base: `${u.protocol === 'wss:' ? 'https' : 'http'}://${u.host}`, token: env.GOBLIN_CHIEF_TOKEN, remote: true }
}

/** Why hookTarget refused (null when it didn't). */
export function hookRefusal(env = process.env) {
  if (hookTarget(env)) return null
  const hubUrl = String(env.GOBLIN_VOICE_HUB_URL ?? '').trim()
  return /^wss?:\/\//.test(hubUrl) && !env.GOBLIN_CHIEF_TOKEN
    ? 'GOBLIN_VOICE_HUB_URL is set but GOBLIN_CHIEF_TOKEN is not: the hooks post nothing (the phones\' token never leaves this machine)'
    : 'GOBLIN_VOICE_HUB_URL is not a ws:// or wss:// address: the hooks post nothing'
}

/**
 * A session bridge's settings (src/bridge.mjs). The hub on this machine by default; GOBLIN_VOICE_HUB_URL names another
 * (the chief's bridge, on his machine: ws://<the hub's Tailscale address>:8790/bridge), and then the bridge signs in with
 * GOBLIN_CHIEF_TOKEN when it is set, and reconnects at a remote link's pace. `tell`: the chief's name, when this session
 * may tell him things (tell_bolin): a chief is set and this is not him.
 */
export function bridgeSettings(env = process.env) {
  const name = env.GOBLIN_VOICE_SESSION_NAME || 'default'
  const hubUrl = String(env.GOBLIN_VOICE_HUB_URL ?? '').trim()
  if (hubUrl && !/^wss?:\/\/[^\s/]+\/\S*$/.test(hubUrl)) throw new Error('GOBLIN_VOICE_HUB_URL must be a ws:// or wss:// address, e.g. ws://<hub address>:8790/bridge')
  const chiefToken = hubUrl && env.GOBLIN_CHIEF_TOKEN
  const token = chiefToken || env.GOBLIN_VOICE_TOKEN
  validateToken(token, chiefToken ? 'GOBLIN_CHIEF_TOKEN' : 'GOBLIN_VOICE_TOKEN')
  const chief = String(env.GOBLIN_CHIEF_SESSION ?? '').trim()
  return {
    name, token,
    url: hubUrl || `ws://127.0.0.1:${Number(env.GOBLIN_VOICE_PORT || 8790)}/bridge`,
    backoff: hubUrl ? Backoff.REMOTE_HUB : Backoff.LOCAL_HUB,
    // a remote hub silent this long (it pings every bridge every 20 s) is a dead link: connect again (src/link.mjs)
    idleMs: hubUrl ? REMOTE_IDLE_MS : null,
    tell: chief && chief !== name ? chief : null,
    // this bridge is the chief's own: his instructions say what the lines from sessions and his watcher are
    isChief: !!chief && chief === name,
    // a hub on another machine: pictures delivered here are fetched from it (httpBase + /upload/…) into uploadsDir, a
    // private folder on this machine (src/chief-uploads.mjs, 2026-12-13); on the hub's machine its paths are used as they are
    httpBase: hubUrl ? hubUrl.replace(/^ws(s?):\/\/([^/]+)\/.*$/, 'http$1://$2') : null,
    uploadsDir: hubUrl ? join(env.GOBLIN_VOICE_STATE_DIR || join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'goblinworks-voice'), 'uploads') : null,
  }
}
