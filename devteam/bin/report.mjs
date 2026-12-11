#!/usr/bin/env node
// How a build session reports (job 2d): one command, its words, sent to the hub.
//
//   report.mjs <request id> working|blocked|ready '<words>' [<commit sha, ready only>] [--waiting-on=<request number or '#pull'>]
//
// - working: picked up, or a word at each step.
// - blocked: it needs an answer (the owner's), or with --waiting-on, it waits on another job (not the owner's: it goes
//   back to be built when that one merges).
// - ready: the pull request is open; the commit goes with it.
// The hub is GOBLIN_HUB_URL (the project's own address on the hub, e.g. http://hub:8790/projects/goblinworks) with
// GOBLIN_HUB_TOKEN; the runner sets both, with GOBLIN_REQUEST_ID, in the session's environment (session.mjs).
// Exit codes: 0 said; 2 the command is wrong; 3 the hub refused it (the reason is printed — read it, it is for you);
// 4 the hub could not be reached after a few tries.
import { randomBytes } from 'node:crypto'
import { parseArgs } from '../src/reportArgs.mjs'

const USAGE = "usage: report.mjs <request id> working|blocked|ready '<words>' [<commit sha, ready only>] [--waiting-on=<request number or '#pull'>]"
const TRIES = Number(process.env.GOBLIN_REPORT_TRIES) || 4
const WAIT_MS = Number(process.env.GOBLIN_REPORT_WAIT_MS) || 2_000

const parsed = parseArgs(process.argv.slice(2), process.env)
if (parsed.error) { console.error(`report: ${parsed.error}\n${USAGE}`); process.exit(2) }
const hub = process.env.GOBLIN_HUB_URL, token = process.env.GOBLIN_HUB_TOKEN
if (!hub || !token) { console.error('report: GOBLIN_HUB_URL and GOBLIN_HUB_TOKEN are not set — the runner sets them for its sessions.'); process.exit(2) }
let where
try { where = new URL(hub) } catch { where = null }
if (!where || !/^https?:$/.test(where.protocol)) { console.error('report: GOBLIN_HUB_URL is not an http(s) address.'); process.exit(2) }
if (where.username || where.password) { console.error('report: GOBLIN_HUB_URL has a user or password in it; the token goes in GOBLIN_HUB_TOKEN.'); process.exit(2) }
const shown = where.href.replace(/\/+$/, '')
// one id for every try: a report the hub saved but whose answer was lost is not saved twice
const reportId = randomBytes(8).toString('hex')

const url = `${hub.replace(/\/+$/, '')}/requests/${encodeURIComponent(parsed.id)}/report`
let last = null
for (let i = 0; i < TRIES; i++) {
  if (i) await new Promise((r) => setTimeout(r, WAIT_MS * i))
  try {
    const res = await fetch(url, { method: 'POST', headers: { authorization: `Bearer ${token}`, 'content-type': 'application/json', 'x-report-id': reportId }, body: JSON.stringify(parsed.body), signal: AbortSignal.timeout(15_000) })
    const text = await res.text()
    let said = null
    try { said = JSON.parse(text) } catch { /* not JSON */ }
    if (res.ok) { console.log(`Reported: request ${said?.request?.n ?? parsed.id} is ${said?.request?.state ?? parsed.body.state}.`); process.exit(0) }
    if (res.status === 401 || res.status === 403) { console.error(`report: the hub did not take this session's token (${res.status}). Say so in your pull request; the runner's owner must look at it.`); process.exit(3) }
    if (res.status >= 400 && res.status < 500 && res.status !== 408 && res.status !== 429) { console.error(`report: the hub refused it (${res.status}): ${said?.error ?? text.slice(0, 500)}`); process.exit(3) }
    last = `the hub answered ${res.status}`
  } catch (e) { last = e.name === 'TimeoutError' ? 'no answer in 15 s' : e.cause?.code ?? e.message }
}
console.error(`report: could not reach the hub at ${shown} (${last}) after ${TRIES} tries. Say so in your pull request, or try again.`)
process.exit(4)
