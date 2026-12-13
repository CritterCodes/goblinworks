// Pictures sent from the phone: saved in the session's own folder (owner-only), and named in the words Claude gets,
// which it opens with its Read tool (VisionClaude's way). The line can be taken back off for the phone's Chat.
import { mkdirSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { validName } from './sessions.mjs'

export const MAX_IMAGES = 6
export const MAX_BYTES = 10 * 1024 * 1024
const EXT = { 'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp', 'image/gif': 'gif' }
/** A saved picture's type, by its extension (served back with it). */
export const IMAGE_TYPES = Object.fromEntries(Object.entries(EXT).map(([type, ext]) => [ext, type]))
const LINE = /\n*\[Images attached — open them with the Read tool: ([^\]]+)\]\s*$/

export function saveImages(root, session, images) {
  if (!validName(session)) throw new Error('bad session')
  if (!Array.isArray(images) || images.length === 0) return []
  if (images.length > MAX_IMAGES) throw new Error(`at most ${MAX_IMAGES} pictures at a time`)
  const dir = join(root, session)
  mkdirSync(dir, { recursive: true, mode: 0o700 })
  const stamp = Date.now()
  return images.map((img, i) => {
    const ext = EXT[img?.mime]
    if (!ext || typeof img.data !== 'string') throw new Error('only pictures (JPEG, PNG, WebP, GIF) can be sent')
    const bytes = Buffer.from(img.data, 'base64')
    if (bytes.length > MAX_BYTES) throw new Error('a picture is too big (10 MB at most)')
    const path = join(dir, `${stamp}-${i}.${ext}`)
    writeFileSync(path, bytes, { mode: 0o600 })
    return path
  })
}

export function withAttachments(text, paths) {
  if (!paths?.length) return text
  const line = `[Images attached — open them with the Read tool: ${paths.join(', ')}]`
  return text ? `${text}\n\n${line}` : line
}

export function splitAttachments(text) {
  const m = String(text).match(LINE)
  if (!m) return { text: String(text), images: [] }
  return { text: String(text).replace(LINE, '').trim(), images: m[1].split(',').map(s => s.trim()).filter(Boolean) }
}
