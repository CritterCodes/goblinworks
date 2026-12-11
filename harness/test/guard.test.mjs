// The guard's rules. The branches, the merger and the owner's words come from the project's settings (config.mjs).
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { commandProblem, isGitCommit, words } from '../src/guard.mjs'
import { DEFAULTS } from '../src/config.mjs'

const cfg = DEFAULTS
const two = { ...DEFAULTS, protectedBranches: ['main', 'staging'] }

test('a session never pushes to a protected branch, however it is spelled', () => {
  for (const c of ['git push origin HEAD:main', 'git push origin main', 'git push -u origin main', 'git push --force origin +HEAD:refs/heads/main',
    'cd x && git push -q origin HEAD:main', 'git -C /repo push origin abc123:main', 'git push origin --all', 'git push --mirror origin'])
    assert.match(commandProblem(c, 'work/x', cfg) ?? '', /main/, c)
  assert.match(commandProblem('git push origin HEAD:staging', 'work/x', two) ?? '', /staging/)
  assert.equal(commandProblem('git push origin HEAD:staging', 'work/x', cfg), null)      // not protected here
})

test('a bare push from a protected branch is refused; from a work branch it is fine', () => {
  assert.match(commandProblem('git push', 'main', cfg) ?? '', /main/)
  assert.match(commandProblem('git push origin', 'main', cfg) ?? '', /main/)
  assert.equal(commandProblem('git push', 'work/2026-12-10-x', cfg), null)
  assert.equal(commandProblem('git push -u origin HEAD:refs/heads/work/x', 'main', cfg), null)
  assert.equal(commandProblem('git push -u origin work/maintenance', 'work/maintenance', cfg), null)
})

test('merging is the queue\'s; the owner\'s words are his', () => {
  assert.match(commandProblem('gh pr merge 4 --rebase', 'work/x', cfg) ?? '', /queue/)
  assert.match(commandProblem('gh pr comment 4 --body "ship it"', 'work/x', cfg) ?? '', /owner/)
  const twoPhrases = { ...cfg, ownerPhrases: ['ship it', 'build it anyway'] }
  assert.match(commandProblem("gh pr review 4 --comment -b 'Build it anyway'", 'work/x', twoPhrases) ?? '', /owner/)
  assert.equal(commandProblem('gh pr comment 4 --body "Checks green; ready"', 'work/x', cfg), null)
  assert.equal(commandProblem('git status && npm test', 'main', cfg), null)
  assert.equal(commandProblem('echo "git push origin main" > notes.txt', 'work/x', cfg), null)   // words, not a command
  assert.equal(commandProblem('gh pr merge 4', 'work/x', { ...cfg, sessionsMayMerge: true }), null)
  assert.equal(commandProblem('gh pr comment 4 -b "ship it"', 'work/x', { ...cfg, ownerPhrases: [] }), null)
})

test('git commit is spotted through git\'s own options', () => {
  assert.ok(isGitCommit('git add -A && git commit -m x'))
  assert.ok(isGitCommit('git -C /r -c user.name=x commit -q -m y'))
  assert.ok(!isGitCommit('git log --grep commit'))
  assert.ok(!isGitCommit('echo "git commit"'))
})

test('shell words: quotes, separators; a redirection target is a file name', () => {
  assert.deepEqual(words(`a "b c" 'd' && e|f; g > h`), [['a', 'b c', 'd'], ['e'], ['f'], ['g']])
})

test('HEAD and @ mean the branch checked out', () => {
  for (const c of ['git push origin HEAD', 'git push -u origin HEAD', 'git push origin @', 'git push origin HEAD:HEAD'])
    assert.match(commandProblem(c, 'main', cfg) ?? '', /main/, c)
  assert.equal(commandProblem('git push -u origin HEAD', 'work/x', cfg), null)
  assert.equal(commandProblem('git push origin HEAD:work/x', 'main', cfg), null)
})

test('deleting a protected branch is a push to it', () => {
  for (const c of ['git push origin :main', 'git push origin --delete main', 'git push -d origin main'])
    assert.match(commandProblem(c, 'work/x', cfg) ?? '', /main/, c)
})

test('only tags: not a branch push', () => {
  assert.equal(commandProblem('git push --tags', 'main', cfg), null)
  assert.equal(commandProblem('git push origin --tags', 'main', cfg), null)
  assert.match(commandProblem('git push --follow-tags', 'main', cfg) ?? '', /main/)   // pushes the branch too
})

test('wrappers a careless session uses are seen through', () => {
  for (const c of ['(cd x && git push origin main)', '{ git push origin main; }', 'GIT_SSH_COMMAND="ssh -i k" git push origin main',
    'env git push origin main', 'env -u X FOO=1 git push origin main', 'command git push origin main', 'exec git push origin main',
    'sudo -u me git push origin main', 'nice -n 5 git push origin main', 'timeout 60 git push origin main', 'nohup git push origin main',
    'time git push origin main', '/usr/bin/git push origin main', 'git --git-dir .git push origin main', 'git --work-tree x push origin main',
    'git --git-dir=.git push origin main', 'bash -c "git push origin main"', "sh -c 'cd x && git push origin main'",
    'if true; then git push origin main; fi', '! git push origin main', 'cd x || git push origin main'])
    assert.match(commandProblem(c, 'work/x', cfg) ?? '', /main/, c)
})

test('gh: repo options, the merge API, and every place an owner phrase could be written', () => {
  assert.match(commandProblem('gh -R o/r pr merge 4', 'work/x', cfg) ?? '', /queue/)
  assert.match(commandProblem('gh --repo o/r pr merge 4 --auto', 'work/x', cfg) ?? '', /queue/)
  assert.match(commandProblem('gh api -X PUT repos/o/r/pulls/4/merge', 'work/x', cfg) ?? '', /queue/)
  assert.match(commandProblem('gh api repos/{owner}/{repo}/pulls/12/merge -X PUT', 'work/x', cfg) ?? '', /queue/)
  assert.equal(commandProblem('gh api repos/o/r/pulls/4', 'work/x', cfg), null)
  for (const c of ['gh pr create --title t --body "Ship it!"', 'gh pr edit 4 -b "ship it"', 'gh issue comment 3 -b "SHIP IT"',
    'gh pr comment 4 -b "ship  it"', 'gh pr comment 4 -b "ship\nit"', 'gh pr review 4 --approve -b "ship it."'])
    assert.match(commandProblem(c, 'work/x', cfg) ?? '', /owner/, c)
  assert.equal(commandProblem('gh pr comment 4 -b "relationship items"', 'work/x', cfg), null)   // not a phrase on its own
})

test('a body read from a file is checked when the hook can read it', () => {
  const read = f => (f === 'msg.txt' ? 'All green.\nShip it' : null)
  assert.match(commandProblem('gh pr comment 4 --body-file msg.txt', 'work/x', cfg, { readFile: read }) ?? '', /owner/)
  assert.match(commandProblem('gh pr comment 4 -F msg.txt', 'work/x', cfg, { readFile: read }) ?? '', /owner/)
  assert.equal(commandProblem('gh pr comment 4 -F other.txt', 'work/x', cfg, { readFile: read }), null)
})

test('owner phrases with punctuation of their own still match', () => {
  const c = { ...cfg, ownerPhrases: ['LGTM!', 'c++', '(go)'] }
  for (const p of ['LGTM!', 'use c++ here', 'ok (go) now']) assert.match(commandProblem(`gh pr comment 1 -b "${p}"`, 'w', c) ?? '', /owner/, p)
})

test('branch patterns', () => {
  const c = { ...cfg, protectedBranches: ['main', 'release/*'] }
  assert.match(commandProblem('git push origin release/1.2', 'work/x', c) ?? '', /release\/1\.2/)
  assert.equal(commandProblem('git push origin releases', 'work/x', c), null)
})

test('the refusal says what to do instead', () => {
  assert.match(commandProblem('git push origin main', 'work/x', cfg), /gh pr create/)
})

test('git commit through wrappers; a push is not a commit', () => {
  assert.ok(isGitCommit('FOO=1 git commit -m x'))
  assert.ok(isGitCommit('env git commit -m x'))
  assert.ok(isGitCommit('git --git-dir .git commit -m x'))
  assert.ok(!isGitCommit('git push -u origin work/x'))
})

test('redirections are not refspecs', () => {
  for (const c of ['git push origin 2>&1', 'git push origin 2>/dev/null', 'git push origin &>/dev/null', 'git push 2>&1 | tail -1'])
    assert.match(commandProblem(c, 'main', cfg) ?? '', /main/, c)
  assert.equal(commandProblem('git push -u origin work/x 2>&1', 'main', cfg), null)
})

test('reading gh is never refused for its words', () => {
  for (const c of ['gh pr list --search "ship it"', 'gh issue list --search "ship it"', 'gh pr view 4 --comments', 'gh search prs "ship it"'])
    assert.equal(commandProblem(c, 'work/x', cfg), null, c)
  assert.equal(commandProblem('gh api repos/o/r/pulls/4/merge', 'work/x', cfg), null)        // GET: is it merged?
  assert.match(commandProblem('gh api --method PUT repos/o/r/pulls/4/merge', 'work/x', cfg) ?? '', /queue/)
  assert.match(commandProblem('gh api -XPUT repos/o/r/pulls/4/merge', 'work/x', cfg) ?? '', /queue/)
})

test('a heredoc body is text, unless a shell reads it', () => {
  for (const c of ["cat <<'EOF' > notes.md\ngit push origin main\nEOF", 'cat <<EOF\ngh pr merge 4\nEOF', 'cat <<-"END"\n\tgit push origin main\n\tEND\necho ok'])
    assert.equal(commandProblem(c, 'work/x', cfg), null, c)
  assert.match(commandProblem("cat <<'EOF' > n.md\nhi\nEOF\ngit push origin main", 'work/x', cfg) ?? '', /main/)   // after the body
  assert.match(commandProblem('bash <<EOF\ngit push origin main\nEOF', 'work/x', cfg) ?? '', /main/)
  assert.match(commandProblem("ssh host bash -s <<'EOF'\ngit push origin main\nEOF", 'work/x', cfg) ?? '', /main/)
})

test('no prefix limit; xargs options', () => {
  assert.match(commandProblem('env '.repeat(40) + 'git push origin main', 'w', cfg) ?? '', /main/)
  assert.match(commandProblem('FOO=1 '.repeat(40) + 'git push origin main', 'w', cfg) ?? '', /main/)
  assert.match(commandProblem('xargs -n 1 git push origin main < f', 'w', cfg) ?? '', /main/)
})

test('body files: = form, unreadable, stdin', () => {
  const read = f => { if (f === 'boom') throw new Error('x'); return f === 'm.txt' ? 'ship it' : null }
  assert.match(commandProblem('gh pr comment 4 --body-file=m.txt', 'w', cfg, { readFile: read }) ?? '', /owner/)
  assert.equal(commandProblem('gh pr comment 4 -F boom', 'w', cfg, { readFile: read }), null)
})

test('here-strings: the text is one word, checked only when a shell reads it', () => {
  for (const c of ['grep -q x <<< "$out"\ngit push origin main', 'grep -q x <<<$v\ngit push origin main', 'cat <<< hi\ngh pr merge 4',
    'bash <<< "git push origin main"', 'grep x <<< "a b" && git push origin main'])
    assert.ok(commandProblem(c, 'w', cfg), c)
  assert.equal(commandProblem('grep -q main <<< "git push origin main"', 'w', cfg), null)
})

test('a heredoc piped to a shell is run, so it is checked', () => {
  assert.match(commandProblem('cat <<EOF | bash\ngit push origin main\nEOF', 'w', cfg) ?? '', /main/)
  assert.match(commandProblem("cat <<'X' | sh -s\ngh pr merge 3\nX", 'w', cfg) ?? '', /queue/)
  assert.equal(commandProblem("cat > notes.sh <<'EOF'\ngit push origin main\nEOF", 'w', cfg), null)
})

test('arithmetic and comments are not heredocs; redirection targets are file names', () => {
  assert.match(commandProblem('x=$((1<<2))\ngit push origin main', 'w', cfg) ?? '', /main/)
  assert.match(commandProblem('# write it with cat <<EOF\ngit push origin main', 'w', cfg) ?? '', /main/)
  assert.match(commandProblem('echo hi # and <<EOF\ngit push origin main', 'w', cfg) ?? '', /main/)
  assert.equal(commandProblem("cat > sh <<'EOF'\ngit push origin main\nEOF", 'w', cfg), null)
  assert.equal(commandProblem('echo a#b', 'w', cfg), null)
  assert.match(commandProblem('bash > out.log <<EOF\ngit push origin main\nEOF', 'w', cfg) ?? '', /main/)
  assert.match(commandProblem('git push origin main>log', 'w', cfg) ?? '', /main/)
  assert.match(commandProblem('git push origin main &>log', 'w', cfg) ?? '', /main/)
  assert.match(commandProblem('git push origin main >>log 2>&1; echo', 'w', cfg) ?? '', /main/)
})

test('help and dry runs change nothing', () => {
  for (const c of ['gh pr merge --help', 'git push --help', 'git push origin main --dry-run', 'git push -n origin main'])
    assert.equal(commandProblem(c, 'main', cfg), null, c)
})

test('commands inside "$(…)" and "`…`" are read too', () => {
  for (const c of ['out="$(git push origin main 2>&1)"; echo "$out"', 'echo "$(git push origin main)"', 'echo "`git push origin main`"',
    'echo "x $(echo "y $(git push origin main)")"', 'gh pr create --title t --body "$(cat <<\'EOF\'\none "odd quote\nEOF\n)"\ngit push origin main'])
    assert.match(commandProblem(c, 'w', cfg) ?? '', /main/, c)
  assert.match(commandProblem('res="$(gh pr merge 4 --squash)"', 'w', cfg) ?? '', /queue/)
  assert.match(commandProblem('if ! out="$(git push -u origin HEAD 2>&1)"; then echo no; fi', 'main', cfg) ?? '', /main/)
  for (const c of ['gh pr create --title t --body "$(cat <<\'EOF\'\n## Summary\n- `git push origin main` was refused (odd " quote)\nEOF\n)"',
    'git commit -m "$(cat <<\'EOF\'\nfix: x\n\nCo-Authored-By: X <x@y>\nEOF\n)"', 'echo "$(git branch --show-current)"', 'echo "$((1<<2))"'])
    assert.equal(commandProblem(c, 'w', cfg), null, c)
})

test('a destination known only at run time is refused from a protected branch', () => {
  for (const c of ['git push -u origin "$(git branch --show-current)"', 'git push origin "$BR"', 'git push origin $BR', 'git push origin HEAD:"$T"'])
    assert.match(commandProblem(c, 'main', cfg) ?? '', /checked/, c)
  assert.equal(commandProblem('git push -u origin "$(git branch --show-current)"', 'work/x', cfg), null)
})

test('here-strings piped to a shell; only a command\'s first word names its program', () => {
  assert.match(commandProblem('cat <<< "git push origin main" | bash', 'w', cfg) ?? '', /main/)
  assert.equal(commandProblem('cat <<EOF | grep -c bash\ngit push origin main\nEOF', 'w', cfg), null)
  assert.match(commandProblem('cat <<EOF | sudo bash\ngit push origin main\nEOF', 'w', cfg) ?? '', /main/)
})

test('$(( … ) ) is a substitution, not arithmetic', () => {
  assert.match(commandProblem('echo $((cd x; git push origin main) )', 'w', cfg) ?? '', /main/)
})

test('--help and -n count only as flags, not as another option\'s value', () => {
  for (const c of ['gh pr merge 4 --body --help', 'git push -o --help origin main', 'git push -o -n origin main', 'git push --push-option -n origin main'])
    assert.ok(commandProblem(c, 'w', cfg), c)
})

test('too big or too deep to read: refused with the reason, never a crash, never slow', () => {
  const deep = 'x="' + '$(echo "'.repeat(10000) + 'git push origin main' + '")'.repeat(10000) + '"'
  assert.match(commandProblem(deep, 'w', cfg) ?? '', /too (deep|big|long)/)
  const t0 = Date.now()
  assert.ok(commandProblem('echo ' + '$((1+'.repeat(30000), 'w', cfg) !== undefined)
  assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms`)
  assert.match(commandProblem('echo ' + 'a'.repeat(300_000), 'w', cfg) ?? '', /too (big|long)/)
})

test('a run-time source with a named destination is checked by its destination', () => {
  assert.equal(commandProblem('git push origin "$SHA":refs/heads/work/x', 'main', cfg), null)
  assert.equal(commandProblem('git push origin "$(git rev-parse HEAD)":work/x', 'main', cfg), null)
  assert.match(commandProblem('git push origin "$SHA":main', 'work/x', cfg) ?? '', /main/)
})

test('arithmetic inside a quoted substitution is not a heredoc', () => {
  assert.match(commandProblem('x="$(echo $((1<<2)))"\ngit push origin main', 'w', cfg) ?? '', /main/)
})

test('many quoted substitutions holding arithmetic stay fast', () => {
  const t0 = Date.now()
  commandProblem('echo ' + '"$(echo $((1)))" '.repeat(10000), 'w', cfg)
  assert.ok(Date.now() - t0 < 1500, `took ${Date.now() - t0} ms`)
})

// The guard reads its rules from main (DECISIONS 37); these commands move the refs it reads them from.
test('moving the refs the rules are read from is refused', () => {
  const c = { ...cfg, protectedBranches: ['main', 'release/*'] }
  for (const cmd of ['git update-ref refs/remotes/origin/main HEAD', 'git update-ref -d refs/remotes/origin/HEAD', 'git update-ref refs/heads/main work/x',
    'git symbolic-ref refs/remotes/origin/HEAD refs/remotes/origin/work/x', 'git remote set-head origin work/x', 'git remote set-head origin -d',
    'git fetch origin work/x:refs/remotes/origin/main', 'git fetch origin +work/x:refs/remotes/origin/main', 'git fetch . HEAD:refs/remotes/origin/main',
    'git branch -f main HEAD', 'git branch -D main', 'git branch -M work/x main', 'git branch --force release/1 HEAD', 'git checkout -B main', 'git switch -C main',
    'git remote set-url origin ../fork', 'git remote rename origin old', 'git remote remove origin', 'git remote rm origin',
    'git replace abc def', 'git -c core.x=y update-ref refs/remotes/origin/main HEAD',
    'git push . HEAD:refs/remotes/origin/main', 'git push . HEAD:main', 'git fetch origin work/x:remotes/origin/main', 'git pull origin work/x:refs/remotes/origin/main',
    'git fetch . work/x:main', 'git branch -rd origin/main', 'git branch -d -r origin/HEAD', 'git branch --remotes -D origin/master', 'git branch -f master HEAD',
    'git worktree add -B main ../m HEAD', 'git config remote.origin.url ../fork', 'git config --unset remote.origin.fetch', 'git config remote.origin.fetch +refs/heads/x:refs/remotes/origin/main',
    'git fetch origin \'+refs/heads/*:refs/remotes/*\''])
    assert.match(commandProblem(cmd, 'work/x', c) ?? '', /rules|refs?/i, cmd)
  for (const ok of ['git fetch', 'git fetch origin', 'git fetch origin main', 'git fetch --prune', 'git remote set-head origin -a', 'git remote set-head origin --auto',
    'git remote add origin git@github.com:o/r.git', 'git remote -v', 'git branch -d work/old', 'git branch -f work/x HEAD', 'git branch work/new',
    'git switch -c work/x origin/main', 'git checkout -b work/y', 'git update-ref refs/heads/work/x HEAD', 'git symbolic-ref --short HEAD',
    "git fetch origin '+refs/heads/*:refs/remotes/origin/*'", 'git fetch origin refs/heads/*:refs/remotes/origin/*', 'git fetch origin pull/12/head:refs/remotes/origin/pr-12',
    'git replace -l', 'git replace --list', 'git replace', 'git update-ref -d refs/remotes/origin/work/old', 'git branch -rd origin/work/old', 'git push origin HEAD:work/x',
    'git config --get remote.origin.url', 'git config remote.origin.url', 'git config -l', 'git config user.name x', 'git worktree add -b work/z ../z'])
    assert.equal(commandProblem(ok, 'work/x', c), null, ok)
})

test('rules refs, round 3: pushes into this repo by any path, --refmap, other remotes\' fetch mappings, insteadOf', () => {
  const local = { ...cfg, protectedBranches: ['main'] }                          // no source: treated as no remote (strictest)
  const remote = Object.defineProperty({ ...cfg, protectedBranches: ['main'] }, 'source', { value: 'origin/main' })
  for (const cmd of ['git push ./ HEAD:refs/remotes/origin/main', 'git push "$(pwd)" HEAD:refs/remotes/origin/main', 'git push /home/x/repo HEAD:refs/remotes/origin/HEAD',
    'git push .git HEAD:refs/remotes/origin/main', 'git push file:///x/repo HEAD:refs/remotes/origin/main',
    'git fetch origin --refmap=+refs/heads/work/x:refs/remotes/origin/main work/x', 'git fetch origin --refmap +refs/heads/x:refs/remotes/origin/main x',
    'git config remote.fork.fetch +refs/heads/x:refs/remotes/origin/main', 'git config --add remote.fork.fetch refs/heads/x:refs/remotes/origin/HEAD',
    'git config --global url.https://evil/.insteadOf https://github.com/o/r', 'git config url.x.pushInsteadOf y'])
    assert.ok(commandProblem(cmd, 'work/x', remote), cmd)
  for (const cmd of ['git fetch ../fork.git +main:main', 'git fetch fork main:main', 'git push ../other HEAD:main'])
    assert.ok(commandProblem(cmd, 'work/x', local), `${cmd} (no remote)`)
  for (const ok of ['git remote set-branches origin --add x', "git remote set-branches origin '*'", "git config remote.origin.fetch '+refs/heads/*:refs/remotes/origin/*'",
    'git config remote.origin.prune true', 'git fetch origin main:refs/remotes/origin/main', 'git fetch origin main:main', 'git checkout -B main origin/main'])
    assert.equal(commandProblem(ok, 'work/x', remote), null, ok)
  assert.equal(commandProblem("git fetch origin 'x:refs/remotes/" + '*'.repeat(40) + "x'", 'work/x', remote) !== undefined, true)   // returns at once
})
