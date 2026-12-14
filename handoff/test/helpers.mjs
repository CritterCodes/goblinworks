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

// Quill (DECISIONS 97): an advisor with no states, who may not ask the owner and writes only to bolin, owner or all;
// Bolin and the owner may post reports.
export const QUILL_TOKEN = 'hb_quill-test-token-0123456789abcdef'

export function quillConfigObject() {
  const o = configObject()
  o.parties.bolin.report = true
  o.parties.quill = { sha256: sha(QUILL_TOKEN), states: [], ask: false, sendTo: ['bolin', 'owner', 'all'] }
  o.context = { repo: 'CritterCodes/goblinworks', branch: 'main' }
  return o
}
