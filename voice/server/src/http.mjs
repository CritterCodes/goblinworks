// HTTP + WebSocket, on the listed addresses only. Everything but /health needs the token.
import { ACTIVITIES } from './activity.mjs'
import { sanitizePrompt } from './approvals.mjs'
import http from 'node:http'
import { WebSocketServer } from 'ws'
import { checkBearer, bridgeAccess, chiefHttpAccess, UPLOAD_FILE } from './auth.mjs'
import { PHONE_KEY_HEADER } from './phone-keys.mjs'
import { releaseRoutes } from './app-release.mjs'
import { MIND_MAX_BYTES } from './chief-mind.mjs'
import { saveImages, saveFiles, MAX_BYTES, MAX_FILES, IMAGE_TYPES } from './uploads.mjs'
import { FEED_NAME, FEED_MAX_BYTES } from './chief-feeds.mjs'
import { ASSET_ID, BODY_MAX_BYTES as ASSETS_BODY_MAX, isSince } from './assets-review.mjs'
import { createReadStream, lstatSync } from 'node:fs'
import { join } from 'node:path'

const json = (res, code, obj) => {
  res.writeHead(code, { 'content-type': 'application/json' })
  res.end(JSON.stringify(obj))
}

function readJson(req, limit = 16_384) {
  return new Promise((resolve, reject) => {
    let body = ''
    req.on('data', c => { body += c; if (body.length > limit) { reject(new Error('too large')); req.destroy() } })
    req.on('end', () => { try { resolve(JSON.parse(body || '{}')) } catch { reject(new Error('not JSON')) } })
    req.on('error', reject)
  })
}

/** Past a body's limit, this much more is read and dropped (so a 413 still reaches the sender); past that, the stream is cut. */
export const DRAIN_MAX_BYTES = 1024 * 1024

/**
 * A body of at most `limit` bytes, as parsed JSON. Over it: an error with status 413, the rest read and dropped (so
 * the answer still reaches the sender) up to DRAIN_MAX_BYTES, past which the request is destroyed (one endless stream
 * no longer ties the hub up to its timeout: review 1 of #25, 2026-12-13); not JSON: status 400. Numbers too big for a
 * double parse as Infinity: the caller's checks refuse them.
 */
function readJsonBytes(req, limit) {
  return new Promise((resolve, reject) => {
    const parts = []
    let size = 0, dropped = 0, over = Number(req.headers['content-length'] ?? 0) > limit
    const tooLarge = () => Object.assign(new Error(`too large (at most ${limit} bytes)`), { status: 413 })
    req.on('data', c => {
      if (!over) { size += c.length; if (size <= limit) return parts.push(c); over = true; parts.length = 0; dropped = size - limit }
      else dropped += c.length
      if (dropped > DRAIN_MAX_BYTES) { reject(tooLarge()); req.destroy() }
    })
    req.on('end', () => {
      if (over) return reject(tooLarge())
      try { resolve(JSON.parse(Buffer.concat(parts).toString('utf8') || 'null')) }
      catch { reject(Object.assign(new Error('not JSON'), { status: 400 })) }
    })
    req.on('error', reject)
  })
}

// requestsApi: the dev team's request API (devteam/src/api.mjs), when that piece is installed: /projects, /projects/… and
// /events (its event history, DECISIONS 82) with its own tokens, and /oauth/… (an app's sign-in for the MCP, R8).
// chief: his settings (src/config.mjs loadChief), or null: his hooks may post his own state (chiefHttpAccess).
export function createHttpHandler({ hub, store, token, chief = null, appDir = null, sessions = null, uploadsDir = null, requestsApi = null, usage = null, crashes = null, watch = null }) {
  const app = appDir ? releaseRoutes(appDir) : null
  let assetsPutting = false   // a PUT /chief/assets/<set> being read or stored (request 40: one at a time)
  return async (req, res) => {
    const url = new URL(req.url, 'http://x')
    // inCall: a phone is in a call, so whoever restarts the hub can wait for it to end (round 3, 2026-12-11)
    if (url.pathname === '/health') return json(res, 200, { ok: true, inCall: !!hub.inCall })
    // Under /chief/assets the path as sent must be the path as read (request 40): access is decided on url.pathname
    // (".", ".." and %2e resolved) and the route on the path as sent; one with such segments is refused, so both are
    // the same string.
    const rawPath = req.url.split('?')[0]
    if ((rawPath.startsWith('/chief/assets') || url.pathname.startsWith('/chief/assets')) && rawPath !== url.pathname) {
      return json(res, 400, { error: 'a path without "." or ".." segments' })
    }
    if (requestsApi && (url.pathname === '/projects' || url.pathname.startsWith('/projects/') || url.pathname === '/events' || url.pathname === '/events/' || url.pathname.startsWith('/oauth/')) && await requestsApi(req, res, url)) return
    // The chief's hooks, from his machine (DECISIONS 74): his token on /state only, for his own session (below).
    const asChief = !checkBearer(req.headers.authorization, token)
    if (asChief && !chiefHttpAccess({ address: req.socket?.remoteAddress, authorization: req.headers.authorization, method: req.method, path: url.pathname }, chief)) {
      return json(res, 401, { error: 'unauthorized' })
    }
    try {
      if (url.pathname === '/messages' && req.method === 'GET') {
        return json(res, 200, { lastSeq: store.lastSeq, log: store.logId, state: hub.state, messages: store.since(url.searchParams.get('since')) })
      }
      if (app && url.pathname === '/app/latest' && req.method === 'GET') return app.latest(res)
      if (app && url.pathname === '/app/apk' && req.method === 'GET') return app.apk(res)
      if (url.pathname === '/say' && req.method === 'POST') {
        const b = await readJson(req)
        const text = typeof b.text === 'string' ? b.text.trim() : ''
        if (!text) return json(res, 400, { error: 'empty text' })
        return json(res, 200, { ok: true, message: hub.say(text, null) })
      }
      if (uploadsDir && url.pathname === '/upload' && req.method === 'POST') {
        const b = await readJson(req, 80 * 1024 * 1024)
        // `session`: the one the pictures are for (Bolin's tab sends his name, 2026-12-13); else the active, as before.
        // One that is not there takes nothing, so nothing is kept for it.
        const session = typeof b.session === 'string' && b.session ? b.session : hub.active
        if (!session) return json(res, 409, { error: 'no session to send to' })
        if (hub.known && !hub.known(session)) return json(res, 400, { error: `There's no session called ${session}.` })
        const paths = [...saveImages(uploadsDir, session, b.images), ...saveFiles(uploadsDir, session, b.docs)]
        const text = typeof b.text === 'string' ? b.text.trim() : ''
        if (!text && !paths.length) return json(res, 400, { error: 'nothing to send' })
        return json(res, 200, { ok: true, message: hub.say(text, typeof b.id === 'string' ? b.id : null, paths, b.session ? { session } : undefined) })
      }
      // A picture, for the phones' Chat and for the chief's bridge (his own session's only: src/auth.mjs chiefUploadPath).
      // Only a plain file directly in the session's folder, of a picture's name and size: no dot names, links or folders.
      const up = uploadsDir && req.method === 'GET' && url.pathname.match(/^\/upload\/([a-z0-9-]{1,24})\/([^/]+)$/)
      if (up) {
        if (asChief && up[1] !== chief.session) return json(res, 401, { error: 'unauthorized' })
        if (!UPLOAD_FILE.test(up[2])) return json(res, 404, { error: 'not found' })
        const file = join(uploadsDir, up[1], up[2])
        let st = null
        try { st = lstatSync(file) } catch {}
        if (!st?.isFile()) return json(res, 404, { error: 'not found' })
        if (st.size > MAX_BYTES) return json(res, 413, { error: 'too large' })
        const ext = file.split('.').pop()
        // own keys only: a file named a.toString or b.__proto__ is a file, not a picture (review of #34)
        const type = Object.hasOwn(IMAGE_TYPES, ext) ? IMAGE_TYPES[ext] : 'application/octet-stream'
        // a file that is not a picture is only ever downloaded, never shown as a page (2026-12-14)
        const disposition = type === 'application/octet-stream' ? { 'content-disposition': 'attachment' } : {}
        res.writeHead(200, { 'content-type': type, 'content-length': st.size, 'cache-control': 'private, max-age=86400', 'x-content-type-options': 'nosniff', ...disposition })
        return createReadStream(file).pipe(res)
      }
      if (url.pathname === '/state' && req.method === 'POST') {
        const b = await readJson(req)
        if (asChief && b.session !== chief.session) return json(res, 401, { error: 'unauthorized' })
        // his permission dialogs are on his machine: never shown on the phones with buttons that could not answer them
        if (asChief) delete b.prompt
        if (b.state !== undefined && !['idle', 'thinking'].includes(b.state)) return json(res, 400, { error: 'state is idle or thinking' })
        if (b.activity !== undefined && b.activity !== null && !ACTIVITIES.includes(b.activity)) return json(res, 400, { error: 'unknown activity' })
        // prompt: what a PermissionRequest hook read; at: when the hook ran (src/approvals.mjs)
        const prompt = b.prompt == null ? null : sanitizePrompt(b.prompt)
        if (b.prompt != null && (!prompt || !/^needs_/.test(b.activity || ''))) return json(res, 400, { error: 'bad prompt' })
        // a turn's end (the Stop hook) goes through the hub's own check: talked over, the next turn is already on
        if (b.state === 'idle' && hub.endTurn) hub.endTurn(b.session)
        else if (b.state) hub.setState(b.session, b.state)
        if (b.activity !== undefined) hub.setActivity(b.session, b.activity, { prompt, at: Number.isFinite(b.at) ? b.at : null })
        return json(res, 200, { ok: true })
      }
      if (url.pathname === '/sessions' && req.method === 'GET' && sessions) return json(res, 200, sessions())
      // Claude usage per account (src/usage.mjs); available:false when the hub has no source
      if (url.pathname === '/crashes' && req.method === 'GET') return json(res, 200, { crashes: crashes ? crashes.list() : [] })
      if (url.pathname === '/usage' && req.method === 'GET') return json(res, 200, usage ? await usage.ask() : { type: 'usage', available: false })
      // the project watcher (src/watch.mjs): each rule's state, last check and output; enabled:false with no config
      if (url.pathname === '/watch' && req.method === 'GET') return json(res, 200, watch ? watch.status() : { enabled: false, rules: [] })
      // The chief's status for the Mind view (DECISIONS 95, src/chief-mind.mjs): his machine PUTs (his token, from his
      // address: src/auth.mjs CHIEF_HTTP_ROUTES); the owner's token reads it. No chief on this hub: nothing to write.
      if (url.pathname === '/chief/mind') {
        const kept = hub.mind ?? null
        if (req.method === 'PUT') {
          if (!asChief) return json(res, 403, { error: 'only the chief writes his status' })
          if (!kept) return json(res, 404, { error: 'this hub keeps no status for the chief' })
          // too large by its own length: said (413) before reading, the connection then closed; one that lies is cut off
          if (Number(req.headers['content-length'] ?? 0) > MIND_MAX_BYTES) {
            res.setHeader('connection', 'close')
            return json(res, 413, { error: `too large (at most ${MIND_MAX_BYTES} bytes)` })
          }
          let body
          try { body = await readJson(req, MIND_MAX_BYTES) } catch (e) { return json(res, 400, { error: e.message }) }
          try { const m = hub.putMind(body); return json(res, 200, { ok: true, state: m.state, receivedAt: m.receivedAt }) }
          catch (e) { return json(res, e.status ?? 400, { error: e.message }) }
        }
        if (req.method === 'GET') return json(res, 200, { mind: kept ? kept.get() : null })
      }
      // The chief's project feeds (DECISIONS 87, src/chief-feeds.mjs): he PUTs (his token, from his address: src/auth.mjs
      // chiefFeedPath); the owner's token lists, reads and deletes. No chief on this hub: none, and nothing to write.
      const feed = url.pathname.match(/^\/chief\/feeds(?:\/([^/]+))?$/)
      if (feed) {
        const name = feed[1] ?? null
        const kept = hub.feeds ?? null
        if (req.method === 'PUT' && name) {
          if (!asChief) return json(res, 403, { error: 'only the chief writes his feeds' })
          if (!FEED_NAME.test(name)) return json(res, 400, { error: 'a feed\'s name is lowercase letters, digits and dashes (at most 40), starting with a letter or digit' })
          if (!kept) return json(res, 404, { error: 'this hub keeps no feeds for the chief' })
          let body
          try { body = await readJsonBytes(req, FEED_MAX_BYTES) } catch (e) { return json(res, e.status ?? 400, { error: e.message }) }
          try {
            const { feed: f, trimmed } = hub.putFeed(name, body)
            return json(res, 200, { ok: true, name: f.name, receivedAt: f.receivedAt, trimmed })
          } catch (e) { return json(res, e.status ?? 400, { error: e.message }) }
        }
        if (req.method === 'GET' && !name) return json(res, 200, { feeds: kept ? kept.list() : [] })
        if (req.method === 'GET') { const f = kept?.get(name); return f ? json(res, 200, { feed: f }) : json(res, 404, { error: 'not found' }) }
        if (req.method === 'DELETE' && name) return hub.removeFeed(name) ? json(res, 200, { ok: true }) : json(res, 404, { error: 'not found' })
      }
      // Assets review (request 36, src/assets-review.mjs): the chief PUTs a whole set and pulls the verdicts (his token,
      // from his address: src/auth.mjs chiefAssetsPath); the phone (the owner's token) lists the sets, reads a manifest
      // and its pictures, and gives each asset a verdict. No chief on this hub: none. The pictures' path is read from the
      // URL as sent, so a ".." in it is refused, never resolved (and it is url.pathname: above). The owner's token removes
      // a set (DELETE, request 40); only one PUT is read and stored at a time (429 while one is: about 300 MB each).
      const assets = rawPath === '/chief/assets' || rawPath.startsWith('/chief/assets/')
        ? rawPath.match(/^\/chief\/assets(?:\/([^/]+)(\/verdicts|\/files\/.+)?)?$/) : null
      if (assets) {
        const set = assets[1] ?? null, rest = assets[2] ?? ''
        const kept = hub.assets ?? null
        if (!set && req.method === 'GET') return json(res, 200, { sets: kept ? kept.list() : [] })
        if (set && !ASSET_ID.test(set)) return json(res, 400, { error: 'a set\'s name is lowercase letters, digits, _ and - (1 to 64)' })
        if (set && !rest && req.method === 'PUT') {
          if (!asChief) return json(res, 403, { error: 'only the chief sends his assets' })
          if (!kept) return json(res, 404, { error: 'this hub keeps no assets for the chief' })
          if (assetsPutting) {
            res.setHeader('retry-after', '5')
            return json(res, 429, { error: 'another set is being stored: send again in a moment' })
          }
          assetsPutting = true
          try {
            let body
            try { body = await readJsonBytes(req, ASSETS_BODY_MAX) } catch (e) { return json(res, e.status ?? 400, { error: e.message }) }
            try { return json(res, 200, { ok: true, ...(await hub.putAssets(set, body)) }) }
            catch (e) { return json(res, e.status ?? 400, { error: e.message }) }
          } finally { assetsPutting = false }
        }
        if (set && !rest && req.method === 'DELETE') {
          if (asChief) return json(res, 403, { error: 'only the owner removes a set' })
          return (await hub.removeAssets?.(set)) ? json(res, 200, { ok: true, set }) : json(res, 404, { error: 'not found' })
        }
        if (set && !rest && req.method === 'GET') {
          const m = kept?.get(set)
          return m ? json(res, 200, { set, manifest: m }) : json(res, 404, { error: 'not found' })
        }
        if (set && rest === '/verdicts' && req.method === 'GET') {
          const since = url.searchParams.get('since')
          if (since !== null && !isSince(since)) return json(res, 400, { error: 'since is a verdict\'s time as the hub writes it: 2026-12-15T10:00:00.000Z' })
          const list = kept?.verdicts(set, since)
          return list ? json(res, 200, { set, verdicts: list }) : json(res, 404, { error: 'not found' })
        }
        if (set && rest === '/verdicts' && req.method === 'POST') {
          if (!kept) return json(res, 404, { error: 'this hub keeps no assets for the chief' })
          let b
          try { b = await readJsonBytes(req, 16_384) } catch (e) { return json(res, e.status ?? 400, { error: e.message }) }
          if (!b || typeof b !== 'object' || Array.isArray(b)) return json(res, 400, { error: 'the body is {id, verdict, note?}' })
          if (b.set !== undefined && b.set !== set) return json(res, 400, { error: 'set is not the one in the path' })
          try { const r = hub.assetVerdict(set, b); return json(res, 200, { ok: true, entry: r.entry, asset: r.asset, repeat: !!r.repeat }) }
          catch (e) { return json(res, e.status ?? 400, { error: e.message }) }
        }
        if (set && rest.startsWith('/files/') && req.method === 'GET') {
          let path = null
          try { path = decodeURIComponent(rest.slice('/files/'.length)) } catch {}
          const f = path && kept?.file(set, path, url.searchParams.get('rev')) // ?rev=: only that revision's picture
          if (!f) return json(res, 404, { error: 'not found' })
          res.writeHead(200, { 'content-type': f.type, 'content-length': f.bytes.length, 'content-disposition': 'inline',
            'x-content-type-options': 'nosniff', 'cache-control': 'private, max-age=300' })
          return res.end(f.bytes)
        }
        return json(res, 404, { error: 'not found' })
      }
      if (url.pathname === '/notify' && req.method === 'POST') {
        const b = await readJson(req)
        return json(res, 200, { ok: true, message: hub.notice(b) })
      }
    } catch (e) {
      return json(res, 400, { error: e.message })
    }
    return json(res, 404, { error: 'not found' })
  }
}

/** The largest frame a bridge may send: 6 files of 10 MB in base64, and room for the words. */
export const BRIDGE_MAX_PAYLOAD = Math.ceil(MAX_FILES * MAX_BYTES * 4 / 3) + 1024 * 1024

/** `chief`: the chief's settings (src/config.mjs loadChief), or null: his bridge alone may connect from off this machine. */
/** `phoneKeys`: the phones' own keys (src/phone-keys.mjs, DECISIONS 80); the hub's own when not given. */
export async function startHttp({ hub, store, token, chief = null, hosts, port, appDir = null, sessions = null, uploadsDir = null, requestsApi = null, usage = null, crashes = null, watch = null, phoneKeys = hub.phoneKeys ?? null, log = () => {} }) {
  const handler = createHttpHandler({ hub, store, token, chief, appDir, sessions, uploadsDir, requestsApi, usage, crashes, watch })
  const wss = new WebSocketServer({ noServer: true, maxPayload: 64 * 1024 })
  // a bridge's reply may carry files (2026-12-14): up to 6 of 10 MB, base64 (4/3), and the words around them
  const bridges = new WebSocketServer({ noServer: true, maxPayload: BRIDGE_MAX_PAYLOAD })
  const servers = []
  for (const host of hosts) {
    const server = http.createServer(handler)
    server.on('upgrade', (req, socket, head) => {
      const url = new URL(req.url, 'http://x')
      const name = String(req.headers['x-goblin-session'] || '')
      // /ws: phones, with the token. /bridge: a session's bridge naming its session: from this machine with the token,
      // or the chief's from his listed address with his own token (src/auth.mjs bridgeAccess, DECISIONS 64).
      const bridge = url.pathname === '/bridge'
        && bridgeAccess({ address: req.socket.remoteAddress, authorization: req.headers.authorization, name }, { token, chief })
      const phone = url.pathname === '/ws' && checkBearer(req.headers.authorization, token)
      if (!phone && !bridge) {
        socket.write('HTTP/1.1 401 Unauthorized\r\nConnection: close\r\n\r\n')
        return socket.destroy()
      }
      // x-goblin-receipts: a bridge that confirms each delivery (older bridges, still running in a session, do not)
      const withReceipts = req.headers['x-goblin-receipts'] === '1'
      // x-goblin-started: when the bridge's process started, so the newer of two bridges for one session is kept
      const started = Number(req.headers['x-goblin-started']) || 0
      // `access`: which sign-in it was ('local' or 'chief'): the chief's name opens on his own only (review, 2026-12-13)
      // a phone's own key (DECISIONS 80), beside the token: which key, if the hub holds it; `offered`: one was sent at all
      const offered = !bridge && typeof req.headers[PHONE_KEY_HEADER] === 'string' && req.headers[PHONE_KEY_HEADER] !== ''
      const keyed = offered ? phoneKeys?.check(req.headers[PHONE_KEY_HEADER]) ?? null : null
      const into = bridge ? bridges : wss
      into.handleUpgrade(req, socket, head, ws => (bridge ? hub.attachBridge(ws, name, { withReceipts, started, access: bridge }) : hub.attachPhone(ws, { phoneKey: keyed?.id ?? null, offered })))
    })
    await new Promise((resolve, reject) => { server.once('error', reject); server.listen(port, host, resolve) })
    servers.push(server)
    log(`listening on http://${host}:${server.address().port}`)
  }
  return {
    port: servers[0]?.address().port,
    close: () => Promise.all([
      ...[...wss.clients, ...bridges.clients].map(c => c.terminate()),
      ...servers.map(s => new Promise(r => { s.closeAllConnections?.(); s.close(r) })),
    ]),
  }
}
