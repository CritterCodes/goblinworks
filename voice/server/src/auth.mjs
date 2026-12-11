// The token check. One shared secret, sent by the phone as "Authorization: Bearer <token>".
// Never in a URL, so it never lands in a log.
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto'

const PLACEHOLDERS = /changeme|example|replace|your-token|xxxx/i

/** Throws unless the token is fit to guard the server. */
export function validateToken(token) {
  if (!token) throw new Error('GOBLIN_VOICE_TOKEN is not set: run `npm run new-token` to make one in .env')
  if (token.length < 32) throw new Error('GOBLIN_VOICE_TOKEN must be at least 32 characters')
  if (PLACEHOLDERS.test(token)) throw new Error('GOBLIN_VOICE_TOKEN is still the example value: run `npm run new-token`')
  if (new Set(token).size < 8) throw new Error('GOBLIN_VOICE_TOKEN looks too simple: run `npm run new-token`')
  return true
}

export function newToken() {
  return randomBytes(32).toString('hex')
}

/** True only for "Bearer <token>" with exactly the server's token. Constant-time. */
export function checkBearer(header, token) {
  if (!token || typeof header !== 'string' || !header.startsWith('Bearer ')) return false
  // Hash both sides so the comparison is constant-time whatever the lengths.
  const a = createHash('sha256').update(header.slice(7)).digest()
  const b = createHash('sha256').update(token).digest()
  return timingSafeEqual(a, b)
}
