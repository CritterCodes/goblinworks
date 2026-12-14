// Files a session sends the owner with `reply` (the owner, 2026-12-14): `files` are absolute paths on the session's
// machine (the chief's is another machine, so the bridge reads them, not the hub). Each is read here, a regular file
// only, never through a link, and sent as `attachments: [{name, data (base64)}]`; the hub keeps them in the session's
// upload folder (src/hub.mjs reply). Anything wrong fails the reply with words Claude can act on.
import { openSync, fstatSync, readSync, closeSync, constants } from 'node:fs'
import { basename, isAbsolute } from 'node:path'
import { MAX_FILES, MAX_BYTES } from './uploads.mjs'

/** The reply's args with `files` read into `attachments` (none: the args without `files`). Throws, naming the file. */
export function readReplyFiles(args = {}) {
  const { files, ...rest } = args ?? {}
  if (files === undefined || files === null) return rest
  if (!Array.isArray(files)) throw new Error('files must be a list of absolute paths')
  if (files.length === 0) return rest
  if (files.length > MAX_FILES) throw new Error(`at most ${MAX_FILES} files in one reply`)
  return { ...rest, attachments: files.map(readOne) }
}

function readOne(path) {
  if (typeof path !== 'string' || !isAbsolute(path)) throw new Error(`files: ${JSON.stringify(path)} is not an absolute path`)
  let fd
  // O_NOFOLLOW: a link is refused when opened, not checked first and swapped after
  try { fd = openSync(path, constants.O_RDONLY | constants.O_NOFOLLOW | (constants.O_NONBLOCK ?? 0)) }
  catch (e) {
    if (e.code === 'ELOOP') throw new Error(`${path} is a link; send the file it points to`)
    if (e.code === 'ENOENT') throw new Error(`${path}: not found`)
    throw new Error(`${path}: cannot be read (${e.code || e.message})`)
  }
  try {
    const st = fstatSync(fd)
    if (!st.isFile()) throw new Error(`${path} is not a regular file`)
    if (st.size > MAX_BYTES) throw new Error(`${path} is too big (10 MB at most)`)
    const bytes = Buffer.alloc(st.size)
    let got = 0
    while (got < st.size) {
      const n = readSync(fd, bytes, got, st.size - got, got)
      if (n === 0) break
      got += n
    }
    return { name: basename(path), data: bytes.subarray(0, got).toString('base64') }
  } finally { closeSync(fd) }
}
