// Pictures for a session whose bridge runs on another machine than the hub (Bolin's, DECISIONS 64; the owner,
// 2026-12-13: "I need … a way to send him pictures"). The hub keeps them in its own folder; the paths it names are no use
// here. So each one is fetched from the hub (GET /upload/<session>/<file>, with this bridge's own token) into a private
// folder on this machine, and the words Claude gets name those copies. One that could not be fetched is said in the
// words, never dropped silently.
import { mkdirSync, chmodSync, writeFileSync, rmSync } from 'node:fs'
import { join, basename } from 'node:path'
import { UPLOAD_FILE } from './auth.mjs'
import { MAX_BYTES, IMAGE_TYPES, splitAttachments, withAttachments, isPicture } from './uploads.mjs'
import { validName } from './sessions.mjs'

const TYPES = new Set(Object.values(IMAGE_TYPES))

/** One picture from the hub, as bytes; throws with a short reason. */
async function fetchOne(url, token, timeoutMs, picture = true) {
  let res
  try {
    res = await fetch(url, { headers: { authorization: `Bearer ${token}` }, redirect: 'error', signal: AbortSignal.timeout(timeoutMs) })
  } catch (e) {
    throw new Error(e?.name === 'TimeoutError' ? 'timed out' : 'hub not reachable')
  }
  const drop = reason => { res.body?.cancel().catch(() => {}); throw new Error(reason) }
  if (res.status !== 200) drop(String(res.status))
  const type = String(res.headers.get('content-type') ?? '').split(';')[0].trim()
  if (picture ? !TYPES.has(type) : type !== 'application/octet-stream') drop(picture ? 'not a picture' : 'not a file')
  if (Number(res.headers.get('content-length') ?? 0) > MAX_BYTES) drop('too big')
  const parts = []
  let size = 0
  for await (const chunk of res.body) {
    size += chunk.length
    if (size > MAX_BYTES) drop('too big')
    parts.push(chunk)
  }
  return Buffer.concat(parts)
}

/**
 * `msg` as the hub delivered it ({id, text, files?, …}), with its pictures fetched into <dir>/<session>/ (0700, each
 * 0600) and its attachment line naming them there; the ones that failed are named in a line of their own. A message
 * without pictures is returned as it is.
 */
export async function fetchAttachments(msg, { base, token, session, dir, timeoutMs = 20_000, log = () => {} }) {
  if (!msg?.files?.length) return msg
  if (!validName(session)) throw new Error('bad session')
  const folder = join(dir, session)
  mkdirSync(folder, { recursive: true, mode: 0o700 })
  chmodSync(folder, 0o700)
  const local = [], failed = []
  for (const hubPath of msg.files) {
    const name = basename(String(hubPath))
    if (!UPLOAD_FILE.test(name)) { failed.push(`${name} (bad name)`); continue }
    try {
      const bytes = await fetchOne(`${base}/upload/${session}/${name}`, token, timeoutMs, isPicture(name))
      const path = join(folder, name)
      rmSync(path, { force: true })                       // review 1: a file or link already there is not written through
      writeFileSync(path, bytes, { mode: 0o600, flag: 'wx' })
      local.push(path)
    } catch (e) {
      log(`picture ${name} not fetched: ${e.message}`)
      failed.push(`${name} (${e.message})`)
    }
  }
  const { text } = splitAttachments(msg.text ?? '')
  let out = withAttachments(text, local)
  if (failed.length) {
    const line = `[${failed.length} picture${failed.length === 1 ? '' : 's'} could not be fetched from the hub: ${failed.join(', ')}]`
    out = out ? `${out}\n${line}` : line
  }
  return { ...msg, text: out, files: local }
}
