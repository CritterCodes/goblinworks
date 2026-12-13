// The storages the stores' tests run on (S1f): memory and files always; MongoDB only when GOBLIN_MONGO_TEST_URI names a
// database to test in, or GOBLIN_TEST_ENV_FILE a .env holding GOBLIN_MONGO_URI (read in code, never through a shell) —
// each run in its own collections, dropped after. Never the real database otherwise.
import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { randomBytes } from 'node:crypto'
import { openStorage } from '../src/storage/index.mjs'

const mongoUri = process.env.GOBLIN_MONGO_TEST_URI || (process.env.GOBLIN_TEST_ENV_FILE
  ? readFileSync(process.env.GOBLIN_TEST_ENV_FILE, 'utf8').split('\n').find((l) => l.startsWith('GOBLIN_MONGO_URI='))?.slice('GOBLIN_MONGO_URI='.length).trim() : null)

let n = 0
/** [[kind, open()]]: `open` gives a fresh storage (close it with { drop: true }); files in folders under `top`. */
export function storageKinds(top) {
  const kinds = [
    ['memory', () => openStorage({ kind: 'memory' })],
    ['files', () => openStorage({ kind: 'files', dir: join(top, `store-${process.pid}-${n++}`) })],
  ]
  if (mongoUri) kinds.push(['mongo', () => openStorage({ kind: 'mongo', uri: mongoUri, prefix: `test_${randomBytes(4).toString('hex')}_` })])
  return kinds
}
