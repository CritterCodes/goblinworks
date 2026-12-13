// The MCP's only way in: the dev team hub's HTTP API (devteam/src/api.mjs). The MCP keeps nothing and decides nothing;
// every call carries the caller's own token, so who may do what is the hub's to say (its roles: owner, filer, runner).

export class HubError extends Error {
  constructor(status, message) { super(message); this.status = status }
}

/**
 * A client of the hub at `url` (http(s)://host:port, no path). `call(token, method, path, body?)` returns the hub's
 * JSON answer, or throws HubError with the hub's status and message (0: the hub could not be reached).
 */
export function hubClient({ url, fetch = globalThis.fetch, timeoutMs = 15_000 }) {
  let base
  try { base = new URL(url) } catch { throw new Error(`The hub's address is not a URL: ${url}`) }
  if (base.protocol !== 'http:' && base.protocol !== 'https:') throw new Error('The hub\'s address: http:// or https://.')
  const root = base.origin + base.pathname.replace(/\/+$/, '')

  async function call(token, method, path, body) {
    if (typeof token !== 'string' || !token) throw new HubError(401, 'No token.')
    let r
    try {
      r = await fetch(root + path, {
        method,
        headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(body === undefined ? {} : { 'content-type': 'application/json' }) },
        body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error',                       // the token goes to the hub and nowhere else
        signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (e) {
      throw new HubError(0, `The hub could not be reached (${e.cause?.code ?? e.name ?? 'error'}).`)
    }
    const data = await r.json().catch(() => null)
    if (!r.ok) throw new HubError(r.status, typeof data?.error === 'string' ? data.error : `The hub answered ${r.status}.`)
    if (!data || typeof data !== 'object') throw new HubError(502, 'The hub\'s answer was not JSON.')
    return data
  }
  /** A call with no token (the OAuth steps: their codes are the credential): { status, data } whatever the status;
   *  throws HubError 0 when the hub could not be reached. */
  async function open(method, path, body) {
    let r
    try {
      r = await fetch(root + path, {
        method, headers: { accept: 'application/json', 'content-type': 'application/json' }, body: body === undefined ? undefined : JSON.stringify(body),
        redirect: 'error', signal: AbortSignal.timeout(timeoutMs),
      })
    } catch (e) { throw new HubError(0, `The hub could not be reached (${e.cause?.code ?? e.name ?? 'error'}).`) }
    return { status: r.status, data: await r.json().catch(() => null) }
  }
  return { call, open, url: root }
}

export const HUB_BUSY = 'The hub can\'t serve just now; try again in a minute.'
export const RETRY_AFTER_S = 60

/**
 * What a caller is told when the hub said no: { status, message, headers }. The hub's own trouble (5xx, or not
 * reached) is logged and answered with HUB_BUSY: its messages can name its files. `signIn`: the check before anyone is
 * known, where a 404 means a hub without GET /projects.
 */
export function hubTrouble(e, { log = () => {}, signIn = false } = {}) {
  if (!(e instanceof HubError)) throw e
  if (e.status === 429) return { status: 429, message: 'Too many calls to the hub just now; wait a minute and try again.', headers: { 'retry-after': String(RETRY_AFTER_S) } }
  if (e.status === 0 || e.status >= 500) { log(`hub: ${e.status || 'unreachable'}: ${e.message}`); return { status: 503, message: HUB_BUSY } }
  if (signIn && e.status === 404) {
    log('hub: GET /projects answered 404')
    return { status: 503, message: 'The hub does not answer GET /projects: restart it (the route came with the MCP), or it does not have the dev team piece.' }
  }
  return { status: e.status, message: e.message }
}

/** A path piece, encoded: project names, question and answer ids, request numbers. */
export const seg = (s) => encodeURIComponent(String(s))
