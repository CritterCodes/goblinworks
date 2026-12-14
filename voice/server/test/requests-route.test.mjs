// The hub hands /projects/… to the dev team's request API, before its own token check (that API has its own tokens).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createHttpHandler } from '../src/http.mjs'

const fakeRes = () => { const r = { status: null, body: '', headersSent: false, writeHead(s) { r.status = s; r.headersSent = true }, end(b) { r.body = b ?? '' } }; return r }

test('/projects/… goes to the request API; everything else keeps the hub token', async () => {
  const seen = []
  const requestsApi = async (req, res, url) => { seen.push(url.pathname); res.writeHead(200); res.end('{}'); return true }
  const h = createHttpHandler({ hub: {}, store: {}, token: 'x'.repeat(40), requestsApi })
  const a = fakeRes(); await h({ url: '/projects/demo/requests', headers: {}, method: 'GET' }, a)
  assert.equal(a.status, 200); assert.deepEqual(seen, ['/projects/demo/requests'])
  const p = fakeRes(); await h({ url: '/projects', headers: {}, method: 'GET' }, p)   // the list of projects (S1c, the MCP)
  assert.equal(p.status, 200); assert.deepEqual(seen, ['/projects/demo/requests', '/projects'])
  const q = fakeRes(); await h({ url: '/projectsx', headers: {}, method: 'GET' }, q)
  assert.equal(q.status, 401)
  const b = fakeRes(); await h({ url: '/messages', headers: {}, method: 'GET' }, b)
  assert.equal(b.status, 401)
  const none = createHttpHandler({ hub: {}, store: {}, token: 'x'.repeat(40) }) // no dev team here: the hub's own rules
  const c = fakeRes(); await none({ url: '/projects/demo/requests', headers: {}, method: 'GET' }, c)
  assert.equal(c.status, 401)
})

test('S1d: /projects itself (the list of projects, for the app\'s Questions page) goes to the request API too', async () => {
  const seen = []
  const requestsApi = async (req, res, url) => { seen.push(url.pathname); res.writeHead(200); res.end('{}'); return true }
  const h = createHttpHandler({ hub: {}, store: {}, token: 'x'.repeat(40), requestsApi })
  const a = fakeRes(); await h({ url: '/projects', headers: {}, method: 'GET' }, a)
  assert.equal(a.status, 200); assert.deepEqual(seen, ['/projects'])
  const b = fakeRes(); await h({ url: '/projectsx', headers: {}, method: 'GET' }, b)
  assert.equal(b.status, 401); assert.deepEqual(seen, ['/projects'])
})

test('R8: /oauth/… (an app\'s sign-in for the MCP) goes to the request API, before the hub token; /oauthx does not', async () => {
  const seen = []
  const requestsApi = async (req, res, url) => { if (!url.pathname.startsWith('/oauth/') && !url.pathname.startsWith('/projects')) return false; seen.push(url.pathname); res.writeHead(200); res.end('{}'); return true }
  const h = createHttpHandler({ hub: {}, store: {}, token: 'x'.repeat(40), requestsApi })
  const a = fakeRes(); await h({ url: '/oauth/token', headers: {}, method: 'POST' }, a)
  assert.equal(a.status, 200); assert.deepEqual(seen, ['/oauth/token'])
  const b = fakeRes(); await h({ url: '/oauthx', headers: {}, method: 'POST' }, b)
  assert.equal(b.status, 401); assert.deepEqual(seen, ['/oauth/token'])
})
