import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'
import { MessageStore } from '../src/store.mjs'
import { createHub } from '../src/hub.mjs'
import { Registry } from '../src/sessions.mjs'
import { startHttp } from '../src/http.mjs'
import { closeAfter } from './support.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'

test('the app update: latest needs the token, the APK downloads and matches its sha256', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'app-'))
  const apk = Buffer.from('not really an apk')
  const sha256 = createHash('sha256').update(apk).digest('hex')
  writeFileSync(join(dir, 'goblinworks-voice-0.3.0-debug.apk'), apk)
  writeFileSync(join(dir, 'app.json'), JSON.stringify({ versionCode: 42, versionName: '0.3.0', sha256, file: 'goblinworks-voice-0.3.0-debug.apk' }))
  const store = new MessageStore()
  const srv = closeAfter(await startHttp({ hub: createHub({ store, registry: new Registry(join(dir, 's.json')) }), store, token: TOKEN, hosts: ['127.0.0.1'], port: 0, appDir: dir }))
  const base = `http://127.0.0.1:${srv.port}`
  const auth = { authorization: `Bearer ${TOKEN}` }
  assert.equal((await fetch(`${base}/app/latest`)).status, 401)
  assert.equal((await fetch(`${base}/app/apk`)).status, 401)
  const latest = await (await fetch(`${base}/app/latest`, { headers: auth })).json()
  assert.deepEqual(latest, { versionCode: 42, versionName: '0.3.0', sha256, size: apk.length })
  const got = Buffer.from(await (await fetch(`${base}/app/apk`, { headers: auth })).arrayBuffer())
  assert.equal(createHash('sha256').update(got).digest('hex'), sha256)
  await srv.close()
})

test('no release, or a broken app.json: 404, never a crash', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'app-'))
  writeFileSync(join(dir, 'app.json'), '{"versionCode":"x"}')
  const store = new MessageStore()
  const srv = closeAfter(await startHttp({ hub: createHub({ store, registry: new Registry(join(dir, 's.json')) }), store, token: TOKEN, hosts: ['127.0.0.1'], port: 0, appDir: dir }))
  assert.equal((await fetch(`http://127.0.0.1:${srv.port}/app/latest`, { headers: { authorization: `Bearer ${TOKEN}` } })).status, 404)
  await srv.close()
})
