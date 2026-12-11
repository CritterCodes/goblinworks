// DECISIONS 39, after the fact: in a project with no remote the guard's rules come from the local main itself, which a
// session can change by many routes (add && commit, merge, cherry-pick, a script). So the settings main has are pinned
// on this machine, outside the repo (GOBLIN_HARNESS_PIN_FILE, default ~/.config/goblinworks/rules-pins.json): a JSON
// object { "<the project's git folder>": "<the settings' blob id on main, or none>" }. The first check pins what is
// there; if main's settings later differ, the guard refuses every command until a person confirms them
// (bin/confirm-rules.mjs, at a terminal) or undoes the change. A change that only makes the rules stricter is taken
// without one; the project gaining a remote is taken when its rules are the same or stricter (DECISIONS 54, hook.mjs).
//
// Limits (written down, DECISIONS 39): this stops careless sessions, it is not a lock. A session set on it can get round
// any check on a command's text (a script, a glob, a fake terminal) — it runs as the same user. First use pins whatever
// main has, loosened or not (at install, or a copied repo). Two first pins at the same moment can lose one; it is pinned
// again on its next use.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { homedir } from 'node:os'
import { execFileSync } from 'node:child_process'
import { writeState } from './state.mjs'
import { DEFAULTS, parseConfig } from './config.mjs'

export const pinFile = () => process.env.GOBLIN_HARNESS_PIN_FILE || join(homedir(), '.config', 'goblinworks', 'rules-pins.json')

function readPins(file) {
  let text
  try { text = readFileSync(file, 'utf8') } catch (e) { if (e.code === 'ENOENT') return {}; throw new Error(`the rules pin file ${file} cannot be read (${e.code})`) }
  let pins
  try { pins = JSON.parse(text) } catch { throw new Error(`the rules pin file ${file} is not valid JSON; a person fixes or deletes it`) }
  if (!pins || typeof pins !== 'object' || Array.isArray(pins)) throw new Error(`the rules pin file ${file} must hold one object; a person fixes or deletes it`)
  return pins
}

/** Checks main's settings (blob id, or null for none) for the project whose git folder is `key`: { ok, pinned? }. Pins at first use. */
export function checkPin(key, blob, file = pinFile()) {
  const pins = readPins(file)
  const now = blob ?? 'none'
  if (!Object.hasOwn(pins, key)) { writeState(file, { ...pins, [key]: now }); return { ok: true, pinned: true } }
  return { ok: pins[key] === now, was: pins[key], now }
}

/** A person's confirmation: pin `blob` for `key`. */
export function setPin(key, blob, file = pinFile()) {
  writeState(file, { ...readPins(file), [key]: blob ?? 'none' })
}

/** The pin for `key` without ever writing: the pinned value, or undefined when none. Throws when the file is bad. */
export function peekPin(key, file = pinFile()) {
  const pins = readPins(file)
  return Object.hasOwn(pins, key) ? pins[key] : undefined
}

/** A person's confirmation that `key` now takes its rules from a remote: its pin is dropped. */
export function dropPin(key, file = pinFile()) {
  const pins = readPins(file)
  if (!Object.hasOwn(pins, key)) return
  delete pins[key]
  writeState(file, pins)
}

/**
 * Whether settings `now` are at least as strict as `was` (both full settings): every protected branch and owner phrase
 * kept, merging not newly allowed, the merge queue's files and the status command the same. Such a change needs no
 * person to confirm it (DECISIONS 39 is about a session loosening its own guard).
 */
export function stricter(was, now) {
  const keeps = (a, b) => a.every(x => b.includes(x))
  const KNOWN = {
    protectedBranches: () => keeps(was.protectedBranches, now.protectedBranches),
    ownerPhrases: () => keeps(was.ownerPhrases.map(p => p.toLowerCase()), now.ownerPhrases.map(p => p.toLowerCase())),
    sessionsMayMerge: () => was.sessionsMayMerge || !now.sessionsMayMerge,
    leaveOut: () => JSON.stringify([...was.leaveOut].sort()) === JSON.stringify([...now.leaveOut].sort()),
  }
  // every setting is compared: one this does not know (added later) must be unchanged
  const keys = new Set([...Object.keys(DEFAULTS), ...Object.keys(was), ...Object.keys(now)])
  return [...keys].every(k => KNOWN[k] ? KNOWN[k]() : JSON.stringify(was[k]) === JSON.stringify(now[k]))
}

/** Rules that come from this machine's own main (no remote): main or master, or the defaults while main has none. */
export const LOCAL_SOURCE = /^(main|master)$|^defaults \((no main yet|no settings on (main|master))\)$/

/** Whether settings `cfg` are at least as strict as the pinned ones (`was`: a blob id, or "none" for the defaults). */
export function tighterThanPinned(was, cfg, gitDir, deadline = Date.now() + 2000) {
  let old
  if (was === 'none') old = { ...DEFAULTS }
  else {
    try { old = parseConfig(execFileSync('git', ['--no-optional-locks', '--no-replace-objects', 'cat-file', 'blob', was], { cwd: gitDir, encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], timeout: Math.max(1, deadline - Date.now()) })) }
    catch { return false }                                               // the old settings cannot be read: a person decides
  }
  return stricter(old, cfg)
}
