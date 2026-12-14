// The token check. One shared secret, sent by the phone as "Authorization: Bearer <token>".
// Never in a URL, so it never lands in a log.
import { randomBytes, timingSafeEqual, createHash } from 'node:crypto'

const PLACEHOLDERS = /changeme|example|replace|your-token|xxxx/i

/** Throws unless the token is fit to guard the server. `setting`: the name said in the error (the chief's has its own). */
export function validateToken(token, setting = 'GOBLIN_VOICE_TOKEN') {
  if (!token) throw new Error(`${setting} is not set: run \`npm run new-token\` to make one in .env`)
  if (token.length < 32) throw new Error(`${setting} must be at least 32 characters`)
  if (PLACEHOLDERS.test(token)) throw new Error(`${setting} is still the example value: run \`npm run new-token\``)
  if (new Set(token).size < 8) throw new Error(`${setting} looks too simple: run \`npm run new-token\``)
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

/** This machine, as a socket's remote address: exactly these three (the rest of 127/8 is not counted, as before). */
export const LOOPBACK = ['127.0.0.1', '::1', '::ffff:127.0.0.1']

/**
 * One address, written one way: an IPv4 address as an IPv6 socket names it ("::ffff:100.64.0.9") → "100.64.0.9"; an
 * IPv6 address lowercased and compressed, as Node names a socket's ("FD7A:0:0::0001" → "fd7a::1"). Anything else as is.
 */
export function plainAddress(a) {
  const s = String(a ?? '').trim().replace(/^::ffff:(?=\d+\.\d+\.\d+\.\d+$)/i, '')
  if (!s.includes(':')) return s
  try { return new URL(`http://[${s}]/`).hostname.slice(1, -1) } catch { return s }
}

/**
 * Who may open a /bridge (DECISIONS 64, docs/GOAL-CHIEF-OF-STAFF.md job 1): 'local' — this machine, with the token, as
 * before; 'chief' — off this machine, only the chief (`chief`: {session, token, from}, src/config.mjs loadChief): from
 * a listed address (exact match), naming the chief's session, with the chief's own token; null — refused.
 */
export function bridgeAccess({ address, authorization, name }, { token, chief = null }) {
  if (LOOPBACK.includes(address)) return checkBearer(authorization, token) ? 'local' : null
  if (!chief?.session || !chief.token || !chief.from?.length) return null
  if (!chief.from.includes(plainAddress(address)) || name !== chief.session) return null
  return checkBearer(authorization, chief.token) ? 'chief' : null
}

/** The HTTP routes the chief's hooks use (bin/turn-start.mjs, activity.mjs, speak-turn.mjs): his token opens these only. */
/** His routes: his hooks' state (DECISIONS 74) and his status for the Mind view (DECISIONS 95, src/chief-mind.mjs). */
export const CHIEF_HTTP_ROUTES = ['POST /state', 'PUT /chief/mind']

/**
 * A picture's file name in a session's upload folder (src/uploads.mjs names them <stamp>-<n>.<ext>): letters, digits, -,
 * _ and dots, never starting with a dot (so never "." or ".."), at most 80. Anything else is no picture of ours.
 */
export const UPLOAD_FILE = /^[\w-][\w.-]{0,79}$/

/** The one other thing his token opens: GET /upload/<his session>/<file>, a picture delivered to him (2026-12-13). */
export function chiefUploadPath(method, path, session) {
  if (method !== 'GET' || !session || typeof path !== 'string') return false
  const prefix = `/upload/${session}/`
  return path.startsWith(prefix) && UPLOAD_FILE.test(path.slice(prefix.length))
}

/**
 * His project feeds (DECISIONS 87, src/chief-feeds.mjs): PUT /chief/feeds/<one path segment>; the name's own rule is
 * checked by the route (src/http.mjs), so a bad name is said (400), not taken for a bad sign-in.
 */
export function chiefFeedPath(method, path) {
  return method === 'PUT' && typeof path === 'string' && /^\/chief\/feeds\/[^/]+$/.test(path)
}

/**
 * Assets review (request 36, src/assets-review.mjs): PUT /chief/assets/<one segment> (a whole set) and GET
 * /chief/assets/<one segment>/verdicts (the owner's verdicts, which he pulls). The set's own rule is checked by the
 * route (src/http.mjs). The manifest, the pictures and giving a verdict are the phone's only.
 */
export function chiefAssetsPath(method, path) {
  if (typeof path !== 'string') return false
  return (method === 'PUT' && /^\/chief\/assets\/[^/]+$/.test(path)) || (method === 'GET' && /^\/chief\/assets\/[^/]+\/verdicts$/.test(path))
}

/**
 * The chief's hooks run on his machine (DECISIONS 74: his live line): true when this HTTP request may go on as theirs —
 * a chief is set, it comes from one of his listed addresses (never this machine), on a route in CHIEF_HTTP_ROUTES, a
 * picture of his own (chiefUploadPath) or one of his project feeds (chiefFeedPath), with his own token. The body must then name his own session (src/http.mjs); anything else stays 401.
 */
export function chiefHttpAccess({ address, authorization, method, path }, chief) {
  if (!chief?.session || !chief.token || !chief.from?.length) return false
  if (LOOPBACK.includes(address) || !chief.from.includes(plainAddress(address))) return false
  if (!CHIEF_HTTP_ROUTES.includes(`${method} ${path}`) && !chiefUploadPath(method, path, chief.session) && !chiefFeedPath(method, path) && !chiefAssetsPath(method, path)) return false
  return checkBearer(authorization, chief.token)
}
