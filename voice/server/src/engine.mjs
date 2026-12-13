// Which engine answers a voice session (Codex chat, DECISIONS 94, 2026-12-13): Claude Code (the session's own bridge,
// src/bridge.mjs) or OpenAI's Codex CLI (bin/codex-bridge.mjs). A flag file on the bridge's machine,
// <state>/sessions/<name>/engine, holds "claude" or "codex"; missing or anything else is claude. Both bridges watch it
// through a gate: each stays connected to the hub only while its engine is chosen, so one bridge answers at a time.
// Should both be connected for a moment anyway, the hub keeps the newer process's bridge and closes the other with
// "replaced" (src/hub.mjs attachBridge); the gate brings that one back when its engine is chosen again.
import { readFileSync, writeFileSync, mkdirSync, renameSync } from 'node:fs'
import { dirname, join } from 'node:path'
import { homedir } from 'node:os'
import { sessionStateDir } from './sessions.mjs'

export const ENGINES = ['claude', 'codex']

/** The voice state folder: GOBLIN_VOICE_STATE_DIR, or ~/.local/state/goblinworks-voice. */
export const stateDirOf = (env = process.env) =>
  env.GOBLIN_VOICE_STATE_DIR || join(env.XDG_STATE_HOME || join(homedir(), '.local', 'state'), 'goblinworks-voice')

export const engineFile = (stateDir, name) => join(sessionStateDir(stateDir, name), 'engine')

/** "claude" unless the file says "codex". */
export function readEngine(file) {
  try { return readFileSync(file, 'utf8').trim() === 'codex' ? 'codex' : 'claude' } catch { return 'claude' }
}

export function writeEngine(file, engine) {
  if (!ENGINES.includes(engine)) throw new Error('the engine is claude or codex')
  mkdirSync(dirname(file), { recursive: true })
  writeFileSync(`${file}.tmp`, `${engine}\n`)
  renameSync(`${file}.tmp`, file)
}

/**
 * Keep `link` (src/link.mjs hubLink) connected only while `read()` says `want`: looked at once now and every
 * `intervalMs` after; resume() when it becomes chosen, pause() when it stops being.
 */
export function engineGate({ want, read, link, intervalMs = 2000, log = () => {} }) {
  let on = false
  const look = () => {
    let chosen = false
    try { chosen = read() === want } catch {}
    if (chosen && !on) { on = true; log(`${want} answers this session: connecting`); link.resume() }
    else if (!chosen && on) { on = false; log(`${want} no longer answers this session: leaving the hub`); link.pause() }
  }
  look()
  const timer = setInterval(look, intervalMs)
  timer.unref?.()
  return { stop: () => clearInterval(timer), get on() { return on } }
}
