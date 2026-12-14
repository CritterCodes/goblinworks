// Shared bits for the tests: a private temp folder, the itch-line parties with known tokens, a config file.
import { mkdtempSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { createHash } from 'node:crypto'

export const TOKENS = { bolin: 'hb_bolin-test-token-0123456789abcdef', muse: 'hb_muse-test-token-0123456789abcdef', owner: 'hb_owner-test-token-0123456789abcdef' }
const sha = (t) => createHash('sha256').update(t).digest('hex')

export const tmp = () => mkdtempSync(join(tmpdir(), 'handoff-test-'))

export function configObject() {
  return {
    parties: {
      bolin: { sha256: sha(TOKENS.bolin), states: ['spec_ready', 'zip_uploaded', 'blocked'] },
      muse: { sha256: sha(TOKENS.muse), states: ['project_created', 'verified', 'published', 'blocked'] },
      owner: { sha256: sha(TOKENS.owner), states: '*', settle: true, anyTransition: true },
    },
  }
}

export function writeConfig(dir, obj = configObject()) {
  const file = join(dir, 'handoff.json')
  writeFileSync(file, JSON.stringify(obj, null, 2), { mode: 0o600 })
  return file
}
