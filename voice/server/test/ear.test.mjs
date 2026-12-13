// For the ear (2026-12-11): what the glasses say, shaped from what Claude wrote (src/ear.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { forEar, sentencesOf, siteName, REST_ON_PHONE } from '../src/ear.mjs'

test('markdown marks, headings, quotes and emoji are not read', () => {
  assert.equal(forEar('## Summary\n\n**Done.** The _build_ is ~~red~~ green ✅'), 'Done. The build is green.')
  assert.equal(forEar('> Tests pass 🎉'), 'Tests pass.')
  assert.equal(forEar('snake_case_name stays'), 'Snake_case_name stays.')
  // a heading alone is still said (nothing else to say)
  assert.equal(forEar('# Deployed'), 'Deployed.')
})

test('a soft-wrapped paragraph is one sentence, not one per line', () => {
  assert.equal(forEar('The hub restarted and\nthe phone reconnected.'), 'The hub restarted and the phone reconnected.')
})

test('code blocks are summarised, never read; short inline code is said, long inline code is not', () => {
  assert.equal(forEar('Here is the fix:\n```js\nconst x = await f(1)\n```\nRun it again.'),
    'Here is the fix. The code is on your phone. Run it again.')
  assert.equal(forEar('```\na\n```\n```\nb\n```'), 'The code is on your phone.')
  assert.equal(forEar('Run `npm test` now.'), 'Run npm test now.')
  assert.equal(forEar('It failed on `assert.deepEqual(r, { from: "claude", speak: x })` there.'), 'It failed on some code there.')
  // an unclosed fence (a cut-off answer) still hides the code
  assert.equal(forEar('Look:\n```\nrm -rf x'), 'Look. The code is on your phone.')
})

test('file paths are said as the file and where it is, never spelled out', () => {
  assert.equal(forEar('I changed voice/server/src/hub.mjs.'), 'I changed hub.mjs in voice server.')
  assert.equal(forEar('See `voice/server/src/hub.mjs:287`.'), 'See hub.mjs in voice server.')
  assert.equal(forEar('It reads ~/.config/goblinworks/env.json first.'), 'It reads env.json first.')
  assert.equal(forEar('Logs are in /var/log/goblin/'), 'Logs are in the goblin folder.')
  assert.equal(forEar('The tests in voice/server/test pass.'), 'The tests in voice server test pass.')
  // not paths
  assert.equal(forEar('Use and/or here, 24/7.'), 'Use and or here, 24/7.')
})

test('a link is its label; a bare URL is its site', () => {
  assert.equal(forEar('Opened [pull request 4](https://github.com/a/b/pull/4).'), 'Opened pull request 4.')
  assert.equal(forEar('It is at https://github.com/CritterCodes/goblinworks/pull/4.'), 'It is at GitHub.')
  assert.equal(forEar('Docs: <https://docs.anthropic.com/en/docs>'), 'Docs: Anthropic docs.')
  assert.equal(forEar('Open https://www.example.org/x?y=1 now'), 'Open example.org now.')
  assert.equal(forEar('Served on http://127.0.0.1:8790/ws'), 'Served on a local address.')
  assert.equal(siteName('https://stackoverflow.com/q/1'), 'Stack Overflow')
  assert.equal(siteName('https://raw.githubusercontent.com/x'), 'GitHub')
})

test('ids and hashes are not read out', () => {
  assert.equal(forEar('Pushed commit a001850 to the branch.'), 'Pushed commit to the branch.')
  assert.equal(forEar('Session 3f2b8c1e-12ab-4cde-9f00-0123456789ab is up.'), 'Session is up.')
  assert.equal(forEar('Fixed in a001850.'), 'Fixed in a commit.')
  assert.equal(forEar('See PR #12 and issue #7.'), 'See pull request 12 and issue 7.')
  // ordinary words and numbers stay
  assert.equal(forEar('It added 1234567 rows in decade 2020.'), 'It added 1234567 rows in decade 2020.')
  assert.equal(forEar('The facade is fine.'), 'The facade is fine.')
})

test('versions and numbers are said as numbers, not as sentences', () => {
  assert.equal(forEar('Bumped to 0.19.2.'), 'Bumped to 0 point 19 point 2.')
  assert.equal(forEar('v1.2 is out.'), 'Version 1 point 2 is out.')
  assert.equal(forEar('Version v2.0.1 shipped'), 'Version 2 point 0 point 1 shipped.')
  assert.equal(forEar('It takes 1.5 s and ~3 tries.'), 'It takes 1.5 s and about 3 tries.')
  assert.equal(forEar('Pages 1–3 and 5-7.'), 'Pages 1 to 3 and 5-7.')
})

test('abbreviations are said in words', () => {
  assert.equal(forEar('Small things, e.g. typos, i.e. nothing big, etc.'), 'Small things, for example typos, that is nothing big, and so on.')
  assert.equal(forEar('Tabs vs. spaces; w/ tests & w/o docs. I opened 2 PRs.'), 'Tabs versus spaces. With tests and without docs. I opened 2 pull requests.')
  assert.equal(forEar('Mic → hub → session'), 'Mic to hub to session.')
})

test('lists read naturally: short items as one sentence, long ones one by one', () => {
  assert.equal(forEar('Three things changed:\n- the hub\n- the app\n- the docs'), 'Three things changed: the hub, the app, and the docs.')
  assert.equal(forEar('- tests\n- docs'), 'Tests and docs.')
  assert.equal(forEar('Next:\n1. Restart the hub so it picks up the new code.\n2. Restart the voice session.\n3. Install the app from the link.'),
    'Next. First, restart the hub so it picks up the new code. Second, restart the voice session. Third, install the app from the link.')
  assert.equal(forEar('Done:\n* fixed the tap bug in the turn machine, which kept the mic open\n* added tests'),
    'Done. Fixed the tap bug in the turn machine, which kept the mic open. Added tests.')
  const many = forEar('Files:\n' + ['a', 'b', 'c', 'd', 'e', 'f', 'g', 'h', 'i'].map(x => `- ${x}`).join('\n'))
  assert.equal(many, 'Files: a, b, c, d, e, and 4 more.')
})

test('tables are not read cell by cell', () => {
  assert.equal(forEar('Results:\n\n| test | ok |\n|---|---|\n| a | yes |\n| b | no |\n\nAll good.'), 'Results. The table is on your phone. All good.')
})

test('very long sentences are split where a pause belongs', () => {
  const long = 'The hub follows the transcript while a call is on and speaks each block as it lands; ' +
    'the Stop hook then only ends the turn, because everything was already heard as Claude wrote it.'
  assert.deepEqual(sentencesOf(forEar(long)).length, 2)
})

test('capped: the first sentences, then "the rest is on your phone"', () => {
  const text = 'The build is green. All 214 tests ran. Here is the long story of how we got here. And more. And more again.'
  assert.equal(forEar(text, { cap: true }), `The build is green. All 214 tests ran. ${REST_ON_PHONE}`)
  // one short sentence left over is just said
  assert.equal(forEar('The build is green. 42 tests ran. Details follow.', { cap: true }), 'The build is green. 42 tests ran. Details follow.')
  // nothing left: no note
  assert.equal(forEar('Done. Tests pass.', { cap: true }), 'Done. Tests pass.')
  // a list after the outcome is left for the phone
  assert.equal(forEar('Deployed.\n\nChanges:\n- one long item about the hub and its restart\n- another long item about the app and its update\n- a third', { cap: true, sentences: 1 }),
    `Deployed. ${REST_ON_PHONE}`)
  // a huge first sentence is cut at a word, under the limit
  const huge = forEar('word '.repeat(200), { cap: true, max: 300 })
  assert.ok(huge.length <= 300 + REST_ON_PHONE.length + 1, huge.length)
  assert.ok(huge.endsWith(REST_ON_PHONE))
})

test('shaping twice changes nothing (the Stop hook shapes, then the hub)', () => {
  for (const t of ['Bumped to 0.19.2, e.g. in voice/server/src/hub.mjs. See https://github.com/x/y.',
    'Three things changed:\n- the hub\n- the app', 'A. B. C is long enough to need cutting off here. D. E. F.']) {
    const once = forEar(t, { cap: true })
    assert.equal(forEar(once), once, t)
  }
})

test('review: ordinary words, numbers and signs are never taken for paths, tags, versions or ids', () => {
  assert.equal(forEar('Pick red/green/blue/yellow'), 'Pick red green blue yellow.')
  assert.equal(forEar('Built with React/Next.js and Express/Node.js.'), 'Built with React Next.js and Express Node.js.')
  assert.equal(forEar('See docs/DECISIONS.md now.'), 'See DECISIONS.md in docs now.')
  assert.equal(forEar('If x<y and y>z then stop.'), 'If x<y and y>z then stop.')
  assert.equal(forEar('Line one<br>line two'), 'Line one line two.')
  assert.equal(forEar('The V8 engine is fast.'), 'The V8 engine is fast.')
  assert.equal(forEar('Meet on 12.11.2026 at 192.168.1.10.'), 'Meet on 12.11.2026 at 192.168.1.10.')
  assert.equal(forEar('Done (a001850, 3b2c1d0).'), 'Done.')
  assert.equal(forEar('The colour #ffaa0011 is set.'), 'The colour #ffaa0011 is set.')
  assert.equal(forEar('a <-> b'), 'A and b.')
})

test('empty or code-only text', () => {
  assert.equal(forEar(''), '')
  assert.equal(forEar('   \n  '), '')
  assert.equal(forEar('🎉'), '')
})

test('sentencesOf does not split numbers, versions or a lowercase run-on', () => {
  assert.deepEqual(sentencesOf('It took 1.5 s. Then 0.19.2 shipped! Did it? yes.'), ['It took 1.5 s.', 'Then 0.19.2 shipped!', 'Did it? yes.'])
})
