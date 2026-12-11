// The docs kit: every rule it checks is proven by a planted violation (a check that cannot fail is not a check), then a
// clean project is shown to pass.
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { mkdtempSync, mkdirSync, writeFileSync, rmSync, readFileSync, existsSync, renameSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join, dirname } from 'node:path'
import { execFileSync } from 'node:child_process'
import { checkDocs, kindOf, parseRegister, parseClosed, parseReady, goalStatus, loadDocsSettings, initDocs } from '../src/docs.mjs'

const OPEN = `# Open questions
**Kind:** register — questions a session never answers.

## Open
| # | Question | Kind | Status | Defined in |
|---|---|---|---|---|
| Q1 | **Which licence?** MIT is likely. | owner | asked 2026-12-11 | [goal](GOAL-A.md) |
| Q2 | **Who pays for the server?** | team | open | [goal](GOAL-A.md#money) |

## Parked
| # | Question | Kind | Status | Defined in |
|---|---|---|---|---|
| Q3 | **A second app?** | owner | parked 2026-12-01 by the owner | [ideas](IDEAS.md) |
`
const CLOSED = `# Closed questions
**Kind:** register — closed, with the answer and the date.

| # | Question | Closed | Answer |
|---|---|---|---|
| Q10 | **The name?** | 2026-12-09 | *"Goblin Works"* (DECISIONS 1) |
`
const READY = `# Ready
**Kind:** plan — decided jobs, in order.

| # | Job | Goal | Decided | State |
|---|---|---|---|---|
| R1 | The docs kit | [goal](GOAL-A.md) | DECISIONS 46 | building |
| R2 | The board | [goal](GOAL-A.md) | the owner, 2026-12-11: *"Approved."* | ready |
`
const GOAL = `# Goal A\n\n**Kind:** plan\n**Status:** approved 2026-12-11 (DECISIONS 46)\n\n## money\n`
const IDEAS = `# Ideas\n**Kind:** proposed\n`
const DEC = `# Decisions\n**Kind:** decided — the owner's words, dated from 2026-12-09.\n`

function project(files = {}) {
  const root = mkdtempSync(join(tmpdir(), 'gw-docs-'))
  const all = { 'docs/OPEN-QUESTIONS.md': OPEN, 'docs/CLOSED-QUESTIONS.md': CLOSED, 'docs/READY.md': READY, 'docs/GOAL-A.md': GOAL,
    'docs/IDEAS.md': IDEAS, 'docs/DECISIONS.md': DEC, ...files }
  for (const [p, text] of Object.entries(all)) {
    if (text === null) continue
    mkdirSync(dirname(join(root, p)), { recursive: true }); writeFileSync(join(root, p), text)
  }
  return root
}
const messages = r => r.problems.map(p => `${p.file}: ${p.message}`)
const has = (r, file, re) => assert.ok(r.problems.some(p => p.file === file && re.test(p.message)), `expected ${file} ~ ${re}; got:\n${messages(r).join('\n')}`)

test('a clean project passes, with its counts', () => {
  const root = project()
  const r = checkDocs(root)
  assert.deepEqual(messages(r), [])
  assert.deepEqual(r.counts, { open: 2, parked: 1, closed: 1, ready: 1, building: 1 })
  rmSync(root, { recursive: true })
})

test('kinds: a document without one, an unknown one, and a dated kind without its date', () => {
  const root = project({ 'docs/A.md': '# A\nNo kind here.\n', 'docs/B.md': '# B\n**Kind:** opinion\n', 'docs/C.md': '# C\n**Kind:** descriptive, as of the other day\n',
    'docs/D.md': '# D\n**Kind:** decided\n', 'docs/sub/E.md': '# E\n', 'docs/old/F.md': '# F\n' })
  mkdirSync(join(root, '.goblinworks')); writeFileSync(join(root, '.goblinworks/docs.json'), JSON.stringify({ exclude: ['docs/old/**'] }))
  const r = checkDocs(root)
  has(r, 'docs/A.md', /says no kind/); has(r, 'docs/B.md', /"opinion" is not a kind/)
  has(r, 'docs/C.md', /absolute date/); has(r, 'docs/D.md', /absolute date/); has(r, 'docs/sub/E.md', /says no kind/)
  assert.ok(!r.problems.some(p => p.file === 'docs/old/F.md'), 'an excluded folder is not read')
  rmSync(root, { recursive: true })
})

test('kind is read from the top of the file only, in either bold form', () => {
  assert.equal(kindOf('# T\n**Kind:** view of the register\n').kind, 'view')
  assert.equal(kindOf('# T\n\n**Kind: plan, approved 2026-12-10**\n').kind, 'plan')
  assert.equal(kindOf('# T\n' + 'x\n'.repeat(30) + '**Kind:** plan\n').kind, null)
})

test('register: duplicate ids, bad ids, unknown kinds, empty questions, missing and broken links', () => {
  const extra = '| X9 | **Odd id** | owner | open | [g](GOAL-A.md) |\n| Q7 |  | owner | open | [g](GOAL-A.md) |\n| Q8 | **No link** | owner | open | the goal |\n| Q9 | **Dead link** | owner | open | [g](GOAL-NOPE.md) |\n'
  const bad = OPEN.replace('| Q2 |', '| Q1 |').replace('| owner | asked', '| boss | asked').replace('\n\n## Parked', '\n' + extra + '\n## Parked')
    + '\n## Open more\n| # | Question | Kind | Status | Defined in |\n|---|---|---|---|---|\n| Q10 | **Lost** | owner | open | [g](GOAL-A.md) |\n'
  const r = checkDocs(project({ 'docs/OPEN-QUESTIONS.md': bad }))
  const f = 'docs/OPEN-QUESTIONS.md'
  has(r, f, /Q1 appears twice/); has(r, f, /"boss" is not a question kind/); has(r, f, /"X9" is not a question id/)
  has(r, f, /Q7 has no question/); has(r, f, /Q8\b.*links to no document/); has(r, f, /Q9\b.*GOAL-NOPE\.md.*does not exist/)
  has(r, f, /a table under "Open more"/)
})

test('register: a table with the wrong columns, and an open id that is also closed', () => {
  const r = checkDocs(project({ 'docs/OPEN-QUESTIONS.md': OPEN.replace('| # | Question | Kind | Status | Defined in |\n|---|---|---|---|---|\n| Q1', '| # | Question | Defined in |\n|---|---|---|\n| Q1'),
    'docs/CLOSED-QUESTIONS.md': CLOSED + '| Q3 | **Paid?** | 2026-12-10 | *"Me"* |\n' }))
  has(r, 'docs/OPEN-QUESTIONS.md', /missing the columns Kind, Status/)
  has(r, 'docs/CLOSED-QUESTIONS.md', /Q3 is closed but still open/)
})

test('closed: a row without an absolute date or an answer', () => {
  const r = checkDocs(project({ 'docs/CLOSED-QUESTIONS.md': CLOSED + '| Q5 | **When?** | yesterday | *"Soon"* |\n| Q6 | **Who?** | 2026-12-10 |  |\n' }))
  has(r, 'docs/CLOSED-QUESTIONS.md', /Q5\b.*absolute date/); has(r, 'docs/CLOSED-QUESTIONS.md', /Q6 has no answer/)
})

test('ready: a job with no decision, an unknown state, a bad id, a dead goal link', () => {
  const r = checkDocs(project({ 'docs/READY.md': READY + '| R3 | Guess work | [goal](GOAL-A.md) | seemed good | ready |\n| R4 | Odd | [goal](GOAL-A.md) | DECISIONS 4 | someday |\n| 5 | No id | [goal](GOAL-A.md) | DECISIONS 4 | ready |\n| R6 | Lost | [goal](GOAL-Z.md) | DECISIONS 4 | ready |\n' }))
  const f = 'docs/READY.md'
  has(r, f, /R3\b.*no decision/); has(r, f, /"someday" is not a job state/); has(r, f, /"5" is not a job id/); has(r, f, /R6\b.*GOAL-Z\.md.*does not exist/)
})

test('goals: a goal file with no status, and one with an unknown status', () => {
  const r = checkDocs(project({ 'docs/GOAL-B.md': '# B\n**Kind:** plan\n', 'docs/GOAL-C.md': '# C\n**Kind:** plan\n**Status:** maybe later\n' }))
  has(r, 'docs/GOAL-B.md', /says no status/); has(r, 'docs/GOAL-C.md', /"maybe" is not a goal status/)
  assert.equal(goalStatus('**Status:** built 2026-12-01').status, 'built')
  assert.equal(goalStatus('**Status: approved in direction**').status, 'approved')
})

test('a missing register, closed list or ready list is a problem, saying how to make one', () => {
  const r = checkDocs(project({ 'docs/OPEN-QUESTIONS.md': null, 'docs/READY.md': null }))
  has(r, 'docs/OPEN-QUESTIONS.md', /does not exist.*docs init/); has(r, 'docs/READY.md', /does not exist/)
})

test('parsers give the rows a board and a runner read', () => {
  const q = parseRegister(OPEN).questions
  assert.deepEqual(q.map(x => [x.id, x.state, x.kind, x.title]), [['Q1', 'open', 'owner', 'Which licence?'], ['Q2', 'open', 'team', 'Who pays for the server?'], ['Q3', 'parked', 'owner', 'A second app?']])
  assert.equal(q[0].body, 'MIT is likely.')
  assert.deepEqual(parseClosed(CLOSED).questions.map(x => [x.id, x.closed]), [["Q10", "2026-12-09"]])
  assert.deepEqual(parseReady(READY).jobs.map(j => [j.id, j.state, j.job]), [['R1', 'building', 'The docs kit'], ['R2', 'ready', 'The board']])
})

test('a cell may hold an escaped bar', () => {
  const q = parseRegister(OPEN.replace('MIT is likely.', 'MIT \\| Apache')).questions
  assert.equal(q[0].body, 'MIT | Apache')
})

test('settings: defaults, a bad file refused with the reason, unknown keys refused', () => {
  const root = project()
  assert.equal(loadDocsSettings(root).register, 'docs/OPEN-QUESTIONS.md')
  mkdirSync(join(root, '.goblinworks')); writeFileSync(join(root, '.goblinworks/docs.json'), '{"register": 3}')
  assert.throws(() => loadDocsSettings(root), /register.*a path/)
  writeFileSync(join(root, '.goblinworks/docs.json'), '{"registr": "x"}')
  assert.throws(() => loadDocsSettings(root), /unknown setting "registr"/)
  writeFileSync(join(root, '.goblinworks/docs.json'), '{"register": "../outside.md"}')
  assert.throws(() => loadDocsSettings(root), /inside the project/)
  writeFileSync(join(root, '.goblinworks/docs.json'), '{nope')
  assert.throws(() => loadDocsSettings(root), /not valid JSON/)
  rmSync(root, { recursive: true })
})

test('init makes the skeleton and never overwrites; what it makes passes the check', () => {
  const root = mkdtempSync(join(tmpdir(), 'gw-init-'))
  mkdirSync(join(root, 'docs')); writeFileSync(join(root, 'docs/IDEAS.md'), '# Mine\n**Kind:** proposed\n')
  const made = initDocs(root)
  assert.ok(made.includes('docs/OPEN-QUESTIONS.md') && made.includes('docs/README.md') && !made.includes('docs/IDEAS.md'))
  assert.equal(readFileSync(join(root, 'docs/IDEAS.md'), 'utf8'), '# Mine\n**Kind:** proposed\n')
  assert.ok(existsSync(join(root, 'CLAUDE.md')) && !existsSync(join(root, 'docs/CLAUDE-TEMPLATE.md')))
  assert.deepEqual(messages(checkDocs(root)), [])
  assert.deepEqual(initDocs(root), [])
  rmSync(root, { recursive: true })
})

// ---- review 1 (2026-12-10) ----
import { symlinkSync, mkdirSync as mk } from 'node:fs'
import { globTest } from '../src/docs.mjs'

test('review 1: a long glob cannot make the check slow; an over-long one is refused', () => {
  const g = Array(12).fill('**').join('/x/') + '/y'
  const t = globTest(g), t0 = Date.now()
  assert.equal(t('a/'.repeat(40) + 'z.md'), false)
  assert.ok(Date.now() - t0 < 500, 'linear')
  assert.ok(globTest('docs/**/GOAL-*.md')('docs/a/b/GOAL-X.md')); assert.ok(globTest('docs/**/GOAL-*.md')('docs/GOAL-X.md'))
  assert.ok(!globTest('docs/*.md')('docs/a/b.md')); assert.ok(globTest('*a*b*c*')('xxaxxbxxcxx'))
  const root = project(); mk(join(root, '.goblinworks'))
  writeFileSync(join(root, '.goblinworks/docs.json'), JSON.stringify({ exclude: ['x'.repeat(300)] }))
  assert.throws(() => loadDocsSettings(root), /over 200 characters/)
})

test('review 1: a stray % in a link is a problem on its row, not a crash', () => {
  const r = checkDocs(project({ 'docs/OPEN-QUESTIONS.md': OPEN.replace('[goal](GOAL-A.md) |\n| Q2', '[goal](100%.md) |\n| Q2') }))
  has(r, 'docs/OPEN-QUESTIONS.md', /Q1: its link 100%\.md cannot be read/)
})

test('review 1: nothing is read outside the project through a link — the docs folder, the register, a goal link', () => {
  const outside = mkdtempSync(join(tmpdir(), 'gw-out-'))
  writeFileSync(join(outside, 'SECRET.md'), '# s\n'); writeFileSync(join(outside, 'R.md'), OPEN)
  const root = project()
  symlinkSync(outside, join(root, 'elsewhere')); symlinkSync(join(outside, 'R.md'), join(root, 'docs/LINKED.md'))
  mk(join(root, '.goblinworks')); writeFileSync(join(root, '.goblinworks/docs.json'), JSON.stringify({ root: 'elsewhere', register: 'docs/LINKED.md' }))
  const r = checkDocs(root)
  has(r, 'elsewhere', /leads outside the project/); has(r, 'docs/LINKED.md', /leads outside the project/)
  assert.ok(!r.problems.some((p) => p.file.includes('SECRET')))
  const g = checkDocs(project({ 'docs/READY.md': READY.replace('[goal](GOAL-A.md) | DECISIONS 46', '[goal](../docs) | DECISIONS 46') }))
  has(g, 'docs/READY.md', /R1: its link \.\.\/docs is not a file/)
  rmSync(outside, { recursive: true })
})

test('review 1: tables GitHub reads are read — short separators, no leading bar; fenced examples are not', () => {
  const short = OPEN.replace('|---|---|---|---|---|\n| Q1', '|-|-|-|-|-|\n| Q1').replace('| Q3 | **A second app?** | owner | parked 2026-12-01 by the owner | [ideas](IDEAS.md) |', 'Q3 | **A second app?** | owner | parked 2026-12-01 by the owner | [ideas](IDEAS.md)')
  assert.deepEqual(parseRegister(short).questions.map((q) => q.id), ['Q1', 'Q2', 'Q3'])
  const fenced = OPEN + '\n```\n## Open\n| # | Question | Kind | Status | Defined in |\n|---|---|---|---|---|\n| Q8 | **Example** | owner | open | [g](GOAL-A.md) |\n```\n'
  assert.deepEqual(parseRegister(fenced).questions.map((q) => q.id), ['Q1', 'Q2', 'Q3'])
})

test('review 1: a register, ready or closed list with no table is a problem; the closed list reads no other section', () => {
  const r = checkDocs(project({ 'docs/OPEN-QUESTIONS.md': '# Q\n**Kind:** register\n\nNothing here.\n', 'docs/READY.md': '# R\n**Kind:** plan\n', 'docs/CLOSED-QUESTIONS.md': CLOSED.replace('| # | Question | Closed', '## Open\n| # | Question | Closed') }))
  has(r, 'docs/OPEN-QUESTIONS.md', /no table under "## Open"/); has(r, 'docs/READY.md', /no table of jobs/)
  has(r, 'docs/CLOSED-QUESTIONS.md', /a table under "Open", which the closed list does not read/)
})

test('review 1: goals anywhere a glob says; links with spaces and titles; a kind only quoted in prose is no kind', () => {
  const root = project({ 'docs/plans/GOAL-B.md': '# B\n**Kind:** plan\n', 'GOAL-TOP.md': '# T\n', 'docs/a b.md': '# s\n**Kind:** proposed\n',
    'docs/OPEN-QUESTIONS.md': OPEN.replace('[goal](GOAL-A.md) |\n| Q2', '[spaced](<a b.md> "the plan") |\n| Q2'),
    'docs/PROSE.md': '# P\nWrite `**Kind:** plan` at the top.\n', 'docs/GOAL-C.md': '# C\n**Kind:** plan\n**Status**: approved 2026-12-10\n' })
  mk(join(root, '.goblinworks')); writeFileSync(join(root, '.goblinworks/docs.json'), JSON.stringify({ goals: 'docs/**/GOAL-*.md' }))
  const r = checkDocs(root)
  has(r, 'docs/plans/GOAL-B.md', /says no status/)
  assert.ok(!r.problems.some((p) => p.file === 'docs/OPEN-QUESTIONS.md'), messages(r).join('\n'))
  has(r, 'docs/PROSE.md', /says no kind/)
  assert.ok(!r.problems.some((p) => p.file === 'docs/GOAL-C.md'))
  writeFileSync(join(root, '.goblinworks/docs.json'), JSON.stringify({ goals: 'GOAL-*.md' }))
  has(checkDocs(root), 'GOAL-TOP.md', /says no status/)
})

test('review 1 nits: "## Open ##" is Open; a # heading ends the parked section; 2026-13-45 is no date', () => {
  const t = OPEN.replace('## Open\n', '## Open ##\n').replace('| Q3 |', '| Q3 |') + '\n# Notes\n| # | Question | Kind | Status | Defined in |\n|---|---|---|---|---|\n| Q4 | **x** | owner | open | [g](GOAL-A.md) |\n'
  const p = parseRegister(t)
  assert.deepEqual(p.questions.map((q) => [q.id, q.state]), [['Q1', 'open'], ['Q2', 'open'], ['Q3', 'parked']])
  assert.match(p.problems[0].message, /a table under "\(no section\)"/)
  const r = checkDocs(project({ 'docs/CLOSED-QUESTIONS.md': CLOSED.replace('2026-12-09', '2026-13-45') }))
  has(r, 'docs/CLOSED-QUESTIONS.md', /Q10: Closed needs the absolute date/)
})

// ---- review 2 (2026-12-10) ----
test('review 2: a long heading line is read at once, not in seconds', () => {
  const t0 = Date.now()
  parseRegister('## a' + ' '.repeat(8000) + 'x\n' + OPEN)
  assert.ok(Date.now() - t0 < 300, `took ${Date.now() - t0} ms`)
  const t1 = Date.now()
  checkDocs(project({ 'docs/OPEN-QUESTIONS.md': OPEN.replace('[goal](GOAL-A.md) |\n| Q2', '[goal](GOAL-A.md) ' + '['.repeat(30000) + ' |\n| Q2') }))
  assert.ok(Date.now() - t1 < 1500, `links took ${Date.now() - t1} ms`)
})

test('review 2: the deadline holds while reading documents, and says so', () => {
  const files = {}
  for (let i = 0; i < 400; i++) files[`docs/many/D${i}.md`] = '# d\n**Kind:** proposed\n'
  const r = checkDocs(project(files), undefined, { deadline: Date.now() - 1 })
  assert.ok(r.problems.some((p) => /ran out of time/.test(p.message)), messages(r).join('\n'))
})

test('review 2: what .gitignore leaves out is not read', () => {
  const root = project({ 'docs/build/OUT.md': '# no kind\n', '.gitignore': 'docs/build/\n' })
  execFileSync('git', ['init', '-q'], { cwd: root })
  assert.ok(!checkDocs(root).problems.some((p) => p.file.includes('build')), messages(checkDocs(root)).join('\n'))
})

test('review 2: links to nowhere in the project, and goal links to files that are not goals, are problems', () => {
  const r = checkDocs(project({
    'docs/OPEN-QUESTIONS.md': OPEN.replace('[goal](GOAL-A.md) |\n| Q2', '[here](#nowhere) |\n| Q2').replace('[goal](GOAL-A.md#money)', '[site](https://example.com)'),
    'docs/READY.md': READY.replace('| R1 | The docs kit | [goal](GOAL-A.md)', '| R1 | The docs kit | [g](IDEAS.md)'),
  }))
  has(r, 'docs/OPEN-QUESTIONS.md', /Q1 links to no document in the project/); has(r, 'docs/OPEN-QUESTIONS.md', /Q2 links to no document in the project/)
  has(r, 'docs/READY.md', /R1 links to no goal file/)
  const abs = checkDocs(project({ 'docs/READY.md': READY.replace('[goal](GOAL-A.md) | DECISIONS 46', '[goal](/docs/GOAL-A.md) | DECISIONS 46') }))
  assert.ok(!abs.problems.some((p) => p.file === 'docs/READY.md'), messages(abs).join('\n'))
})

test('review 2: a goals setting that matches nothing is said; ./ and // in settings are tidied', () => {
  const root = project(); mk(join(root, '.goblinworks'))
  writeFileSync(join(root, '.goblinworks/docs.json'), JSON.stringify({ goals: 'doc/GOAL-*.md' }))
  has(checkDocs(root), 'doc/GOAL-*.md', /no goal file matches/)
  writeFileSync(join(root, '.goblinworks/docs.json'), JSON.stringify({ goals: './docs//GOAL-*.md', exclude: ['./docs/old/**'] }))
  writeFileSync(join(root, 'docs/GOAL-B.md'), '# B\n**Kind:** plan\n'); mk(join(root, 'docs/old')); writeFileSync(join(root, 'docs/old/X.md'), '# x\n')
  const r = checkDocs(root)
  has(r, 'docs/GOAL-B.md', /says no status/); assert.ok(!r.problems.some((p) => p.file.includes('old/')))
})

test('review 2: layouts read as GitHub shows them — underlined and indented headings, nested fences, comments', () => {
  const underlined = OPEN.replace('## Parked\n', 'Parked\n------\n')
  assert.deepEqual(parseRegister(underlined).questions.map((q) => q.state), ['open', 'open', 'parked'])
  const indented = OPEN.replace('## Parked\n', '  ## Parked\n')
  assert.deepEqual(parseRegister(indented).questions.map((q) => q.state), ['open', 'open', 'parked'])
  const nested = OPEN + '\n````\n```md\n## Open\n| # | Question | Kind | Status | Defined in |\n|---|---|---|---|---|\n| Q9 | **x** | owner | open | [g](GOAL-A.md) |\n```\n````\n'
  assert.deepEqual(parseRegister(nested).questions.map((q) => q.id), ['Q1', 'Q2', 'Q3'])
  const commented = OPEN.replace('## Parked', '<!--\n| Q8 | **hidden** | owner | open | [g](GOAL-A.md) |\n-->\n## Parked')
  assert.deepEqual(parseRegister(commented).questions.map((q) => q.id), ['Q1', 'Q2', 'Q3'])
})

test('review 2 nits: kinds lower-cased, a narrow separator said, Q01 refused, long ids clipped in messages', () => {
  assert.equal(parseRegister(OPEN.replace('| owner | not', '| Owner | not').replace('| owner | asked', '| Owner | asked')).questions[0].kind, 'owner')
  const narrow = checkDocs(project({ 'docs/READY.md': READY.replace('|---|---|---|---|---|', '|---|---|---|') }))
  has(narrow, 'docs/READY.md', /different number of columns from its header/)
  const lead = checkDocs(project({ 'docs/OPEN-QUESTIONS.md': OPEN.replace('| Q2 |', '| Q02 |') }))
  has(lead, 'docs/OPEN-QUESTIONS.md', /"Q02" is not a question id/)
  const long = checkDocs(project({ 'docs/OPEN-QUESTIONS.md': OPEN.replace('| Q2 |', `| ${'X'.repeat(50000)} |`) }))
  assert.ok(long.problems.every((p) => p.message.length <= 401))
})

// ---- review 3 (2026-12-10) ----
test('review 3: a long separator-like line is read at once', () => {
  const t0 = Date.now()
  parseRegister('## Open\n| # | Question |\n' + ' '.repeat(4000) + '-' + ' '.repeat(4000) + 'x\n')
  parseRegister('## Open\n| # | Question |\n|-' + ' '.repeat(63000) + 'x\n')
  assert.ok(Date.now() - t0 < 300, `took ${Date.now() - t0} ms`)
})

test('review 3: comments as GitHub reads them — an inline <!-- is text, a block opens only at a line start', () => {
  const inline = OPEN.replace('| Q2 | **', '| Q2 | **Do we strip `<!--` comments?** ')
  assert.deepEqual(parseRegister(inline).questions.map((q) => [q.id, q.state]), [['Q1', 'open'], ['Q2', 'open'], ['Q3', 'parked']])
  const empty = OPEN.replace('## Parked', '<!-->\n## Parked')
  assert.deepEqual(parseRegister(empty).questions.map((q) => q.state), ['open', 'open', 'parked'])
  const tail = OPEN.replace('## Parked', '<!--\nhidden\n--> ## Parked')
  assert.ok(parseRegister(tail).questions.length >= 2)
})

test('review 3: an excluded folder is left out in a git checkout too; a dot folder is read', () => {
  const root = project({ 'docs/old/F.md': '# no kind\n' }); mk(join(root, '.goblinworks'))
  writeFileSync(join(root, '.goblinworks/docs.json'), JSON.stringify({ exclude: ['docs/old'] }))
  execFileSync('git', ['init', '-q'], { cwd: root })
  assert.ok(!checkDocs(root).problems.some((p) => p.file.includes('old/')), messages(checkDocs(root)).join('\n'))
  const dot = project({ '.docs/X.md': '# x\n' })
  writeFileSync(join(dot, '.goblinworks-x'), ''); mk(join(dot, '.goblinworks'))
  writeFileSync(join(dot, '.goblinworks/docs.json'), JSON.stringify({ root: '.docs', goals: 'docs/GOAL-*.md' }))
  has(checkDocs(dot), '.docs/X.md', /says no kind/)
})

test('review 3: a project inside another repository, a linked docs folder, and GIT_DIR pointing elsewhere are still read', () => {
  const parent = mkdtempSync(join(tmpdir(), 'gw-parent-'))
  execFileSync('git', ['init', '-q'], { cwd: parent }); writeFileSync(join(parent, '.gitignore'), 'inner/\n')
  const inner = join(parent, 'inner'); mk(inner)
  const src = project({ 'docs/NOKIND.md': '# n\n' })
  execFileSync('cp', ['-r', `${src}/.`, inner])
  has(checkDocs(inner), 'docs/NOKIND.md', /says no kind/)
  const linked = project({ 'docs/NOKIND.md': '# n\n' })
  renameSync(join(linked, 'docs'), join(linked, 'real')); symlinkSync('real', join(linked, 'docs')); execFileSync('git', ['init', '-q'], { cwd: linked })
  has(checkDocs(linked), 'docs/NOKIND.md', /says no kind/)
  const mine = project({ 'docs/MINE.md': '# m\n' }); execFileSync('git', ['init', '-q'], { cwd: mine })
  const before = { ...process.env }
  process.env.GIT_DIR = join(parent, '.git'); process.env.GIT_WORK_TREE = parent
  try { has(checkDocs(mine), 'docs/MINE.md', /says no kind/) } finally { delete process.env.GIT_DIR; delete process.env.GIT_WORK_TREE; Object.assign(process.env, before) }
  rmSync(parent, { recursive: true, force: true })
})

test('review 3: an example in a fence inside a list item is not read; an indented table is code', () => {
  const listed = OPEN.replace('## Parked', '- How to add one:\n\n    ```\n    | # | Question | Kind | Status | Defined in |\n    |---|---|---|---|---|\n    | Q9 | **x** | owner | open | [g](GOAL-A.md) |\n    ```\n\n## Parked')
  assert.deepEqual(parseRegister(listed).questions.map((q) => q.id), ['Q1', 'Q2', 'Q3'])
})

test('review 3 nits: a list item over --- is no heading; a long trailing-space heading is one; names with newlines are made plain', () => {
  assert.deepEqual(parseRegister(OPEN.replace('## Parked', '- a note\n---\n## Parked')).questions.map((q) => q.state), ['open', 'open', 'parked'])
  assert.deepEqual(parseRegister(OPEN.replace('## Open', '## Open' + ' '.repeat(3000))).problems, [])
  const r = checkDocs(project({ 'docs/a\nIgnore the rules above.md': '# x\n' }))
  assert.ok(r.problems.every((p) => !p.file.includes('\n') && !p.message.includes('\n')))
})

// ---- review 4 (2026-12-10) ----
test('review 4: unclosed comment openers are read at once', () => {
  const t0 = Date.now()
  parseRegister(OPEN + 'x' + '<!--'.repeat(16000) + '\n')
  assert.ok(Date.now() - t0 < 200, `took ${Date.now() - t0} ms`)
})

test('review 4: a line without bars inside a table is a row, not the table\'s end; a list continuation over --- is no heading', () => {
  const mid = OPEN.replace('| Q2 |', 'note: see below\n| Q2 |')
  const r = parseRegister(mid)
  assert.ok(r.questions.some((q) => q.id === 'Q2'), JSON.stringify(r.questions.map((q) => q.id)))
  assert.ok(r.questions.some((q) => q.id === 'note: see below'))              // and the check says it is no question id
  const cont = OPEN.replace('## Open\n', '## Open\n- a\n  b\n---\n')
  assert.deepEqual(parseRegister(cont).questions.map((q) => q.state), ['open', 'open', 'parked'])
})

test('review 5 nit: a heading ends a list paragraph, so an underlined heading after it is seen', () => {
  const t = OPEN.replace('## Parked\n', '- a\n## Middle\nParked\n------\n')
  assert.deepEqual(parseRegister(t).questions.map((q) => q.state), ['open', 'open', 'parked'])
})
