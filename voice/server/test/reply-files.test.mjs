// Sessions send files to the owner (the owner, 2026-12-14): `reply` takes `files`, paths on the session's machine; the
// bridge reads them (src/reply-files.mjs) and sends their bytes as `attachments`; the hub keeps them in the session's
// upload folder and lists them on the reply's chat item as `images` (hub addresses), as the owner's own are.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import WebSocket from 'ws'
import { mkdtempSync, writeFileSync, appendFileSync, symlinkSync, readdirSync, readFileSync, truncateSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { readReplyFiles } from '../src/reply-files.mjs'
import { MAX_BYTES } from '../src/uploads.mjs'
import { MessageStore } from '../src/store.mjs'
import { Registry } from '../src/sessions.mjs'
import { createHub } from '../src/hub.mjs'
import { startHttp } from '../src/http.mjs'
import { ChatLog } from '../src/chat.mjs'
import { memoryAdapter } from '../src/chat-files.mjs'
import { closeAfter, until } from './support.mjs'
import { toolsFor } from '../src/bridge-tools.mjs'

const TOKEN = 'f00dfeed0123456789abcdef0123456789abcdef'

test('the bridge turns paths into attachments: names and bytes, `files` dropped', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rf-'))
  writeFileSync(join(dir, 'plan.md'), '# plan')
  writeFileSync(join(dir, 'shot.png'), Buffer.from([0x89, 0x50, 0x4e, 0x47]))
  const out = readReplyFiles({ speak: 'here', files: [join(dir, 'plan.md'), join(dir, 'shot.png')] })
  assert.equal(out.files, undefined)
  assert.equal(out.speak, 'here')
  assert.deepEqual(out.attachments.map(a => a.name), ['plan.md', 'shot.png'])
  assert.equal(Buffer.from(out.attachments[0].data, 'base64').toString(), '# plan')
  // no files: the args as they were
  assert.deepEqual(readReplyFiles({ speak: 'hi' }), { speak: 'hi' })
  assert.deepEqual(readReplyFiles({ speak: 'hi', files: [] }), { speak: 'hi' })
})

test('the bridge refuses a link, a missing file, a folder, a relative path, too many and too big, saying which', () => {
  const dir = mkdtempSync(join(tmpdir(), 'rf-'))
  writeFileSync(join(dir, 'real.md'), 'x')
  symlinkSync(join(dir, 'real.md'), join(dir, 'link.md'))
  assert.throws(() => readReplyFiles({ speak: 's', files: [join(dir, 'link.md')] }), /link\.md.*link/)
  assert.throws(() => readReplyFiles({ speak: 's', files: [join(dir, 'nope.md')] }), /nope\.md.*(not found|no such)/i)
  assert.throws(() => readReplyFiles({ speak: 's', files: [dir] }), /not a regular file/)
  assert.throws(() => readReplyFiles({ speak: 's', files: ['real.md'] }), /absolute/)
  assert.throws(() => readReplyFiles({ speak: 's', files: 'x' }), /list/)
  assert.throws(() => readReplyFiles({ speak: 's', files: Array(7).fill(join(dir, 'real.md')) }), /at most 6/)
  const big = join(dir, 'big.bin')
  writeFileSync(big, ''); truncateSync(big, MAX_BYTES + 1)
  assert.throws(() => readReplyFiles({ speak: 's', files: [big] }), /big\.bin.*10 MB/)
})

test('the reply tool offers files, shown on his phone', () => {
  const reply = toolsFor({}).find(t => t.name === 'reply')
  assert.equal(reply.inputSchema.properties.files.type, 'array')
  assert.match(reply.inputSchema.properties.files.description, /phone/)
})

async function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'rfhub-'))
  const uploadsDir = join(dir, 'uploads')
  const store = new MessageStore()
  const registry = new Registry(join(dir, 'sessions.json'))
  registry.add({ name: 'demo', dir })
  let hub = null
  const chat = new ChatLog({ adapter: memoryAdapter(), sessions: () => registry.names, onChange: (s, items) => hub?.publishChat(s, items) })
  hub = createHub({ store, registry, chat, uploadsDir })
  const srv = closeAfter(await startHttp({ hub, store, token: TOKEN, hosts: ['127.0.0.1'], port: 0, uploadsDir }))
  return { hub, store, chat, uploadsDir, base: `127.0.0.1:${srv.port}` }
}

const attachments = [
  { name: 'notes.md', data: Buffer.from('# notes').toString('base64') },
  { name: 'pic.png', data: Buffer.from('png').toString('base64') },
]

test('the hub keeps a reply\'s files in the session\'s folder and lists them on its chat item and message', async () => {
  const { hub, chat, uploadsDir } = await setup()
  const m = hub.reply('demo', { speak: 'Here you go.', text: 'The notes and a picture.', attachments }, 'toolu_1')
  assert.equal(m.attachments, undefined)
  assert.equal(m.files.length, 2)
  assert.match(m.files[0], /-f0-notes\.md$/)
  assert.equal(readFileSync(m.files[0], 'utf8'), '# notes')
  assert.equal(m.images.length, 2)
  assert.match(m.images[0], /^\/upload\/demo\/\d+-f0-notes\.md$/)
  assert.match(m.images[1], /^\/upload\/demo\/\d+-f1-pic\.png$/)
  assert.equal(readdirSync(join(uploadsDir, 'demo')).length, 2)
  await until(async () => (await chat.page('demo', {})).items.some(i => i.role === 'claude' && i.images?.length === 2), 'the chat item with its files')
  const item = (await chat.page('demo', {})).items.find(i => i.role === 'claude')
  assert.deepEqual(item.images, m.images)
})

test('a repeat replyId does not save its files twice', async () => {
  const { hub, uploadsDir } = await setup()
  const a = hub.reply('demo', { speak: 'Here.', attachments }, 'toolu_2')
  const b = hub.reply('demo', { speak: 'Here.', attachments }, 'toolu_2')
  assert.equal(a, b)
  assert.equal(readdirSync(join(uploadsDir, 'demo')).length, 2)
})

test('a reply without files is as before; files over the limit fail the reply and keep nothing', async () => {
  const { hub, uploadsDir } = await setup()
  const m = hub.reply('demo', { speak: 'Plain.' }, 'toolu_3')
  assert.equal(m.files, undefined); assert.equal(m.images, undefined)
  assert.throws(() => hub.reply('demo', { speak: 'Too many.', attachments: Array(7).fill(attachments[0]) }, 'toolu_4'), /at most 6/)
  assert.throws(() => readdirSync(join(uploadsDir, 'demo')))
})

test('a bridge may send a reply with files bigger than a phone frame (several MB) over its socket', async () => {
  const { base, uploadsDir } = await setup()
  const ws = new WebSocket(`ws://${base}/bridge`, { headers: { authorization: `Bearer ${TOKEN}`, 'x-goblin-session': 'demo' } })
  await new Promise((resolve, reject) => { ws.on('open', resolve); ws.on('error', reject) })
  const big = Buffer.alloc(3 * 1024 * 1024, 7).toString('base64')
  const answer = new Promise(resolve => ws.on('message', d => { const j = JSON.parse(d); if (j.type === 'replied') resolve(j) }))
  ws.send(JSON.stringify({ type: 'reply', call: 1, replyId: 'toolu_5', args: { speak: 'Big one.', attachments: [{ name: 'big.bin', data: big }] } }))
  const j = await answer
  ws.close()
  assert.equal(j.error, undefined)
  assert.equal(readdirSync(join(uploadsDir, 'demo')).length, 1)
})

test('the transcript\'s copy of a reply keeps its files, whichever comes first', async () => {
  const dir = mkdtempSync(join(tmpdir(), 'rfchat-'))
  const file = join(dir, 't.jsonl')
  const row = (id, text) => JSON.stringify({ type: 'assistant', uuid: `u-${id}`, timestamp: '2026-12-14T10:00:00.000Z',
    message: { content: [{ type: 'tool_use', id, name: 'mcp__goblin-voice__reply', input: { speak: text } }] } }) + '\n'
  writeFileSync(file, '')
  const chat = new ChatLog({ adapter: memoryAdapter(), transcriptOf: () => file })
  const images = ['/upload/demo/1-f0-a.md']
  await chat.page('demo', {})
  // the hub's copy first, the transcript's after: the files stay
  await chat.add('demo', { id: 'toolu_a', role: 'claude', text: 'The notes.', images })
  appendFileSync(file, row('toolu_a', 'The notes.'))
  // the transcript's first (read before the hub wrote), the hub's after: the files are added
  appendFileSync(file, row('toolu_b', 'More notes.'))
  await chat.page('demo', {})
  await chat.add('demo', { id: 'toolu_b', role: 'claude', text: 'More notes.', images })
  const items = (await chat.page('demo', {})).items
  assert.deepEqual(items.map(i => [i.text, i.images]), [['The notes.', images], ['More notes.', images]])
})
