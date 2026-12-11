// The report command's arguments (job 2d), read into what the hub is sent. Pure.
const STATES = ['working', 'blocked', 'ready'] // a session's own: shipping and shipped are the owner's and the queue's
const ID = /^req_[0-9a-f]{12}$/
const SHA = /^[0-9a-f]{7,64}$/i

/** argv → { id, body: { state, words, commit?, stop? } } or { error }. `env.GOBLIN_REQUEST_ID`: the session's own request. */
export function parseArgs(argv, env = {}) {
  const args = [...argv]
  let waitingOn = null
  const w = args.findIndex((a) => a === '--waiting-on' || a.startsWith('--waiting-on='))
  if (w >= 0) {
    const a = args[w]
    waitingOn = a.includes('=') ? a.slice(a.indexOf('=') + 1) : args[w + 1]
    args.splice(w, a.includes('=') ? 1 : 2)
    if (!waitingOn) return { error: "--waiting-on needs a request number or a pull request: --waiting-on=12, or --waiting-on='#34' (unquoted, the shell reads # as a comment)." }
  }
  const unknown = args.find((a, i) => i !== 2 && /^--?[a-z][\w-]*(=\S*)?$/i.test(a)) // the words (third) may start with a dash
  if (unknown) return { error: `unknown option ${unknown}` }
  const [id, state, words, commit, ...more] = args
  if (more.length) return { error: `too many words: put the words in one pair of quotes (${more.length} more after the commit).` }
  if (!id || !ID.test(id)) return { error: 'the first word is the request id (req_ and twelve hex digits), as your prompt gives it.' }
  if (env.GOBLIN_REQUEST_ID && env.GOBLIN_REQUEST_ID !== id) return { error: `this session builds ${env.GOBLIN_REQUEST_ID}, not ${id}.` }
  if (!STATES.includes(state)) return { error: `the state is one of ${STATES.join(', ')}.` }
  if (typeof words !== 'string' || !words.trim()) return { error: 'say what was done, in quotes.' }
  if (commit !== undefined && state !== 'ready') return { error: 'only ready carries a commit: put the words in one pair of quotes.' }
  if (commit !== undefined && !SHA.test(commit)) return { error: `"${String(commit).slice(0, 40)}" is not a commit: words go in one pair of quotes, then the commit sha.` }
  if (state === 'ready' && !commit) return { error: 'ready carries the commit sha (git rev-parse HEAD).' }
  if (waitingOn !== null && state !== 'blocked') return { error: '--waiting-on goes with blocked.' }
  const body = { state, words: words.trim() }
  if (commit) body.commit = commit
  if (state === 'blocked') {
    if (waitingOn !== null) {
      const m = /^(#)?(\d{1,9})$/.exec(waitingOn.trim())
      if (!m || Number(m[2]) < 1) return { error: "--waiting-on takes a request number (--waiting-on=12) or a pull request (--waiting-on='#34')." }
      body.stop = m[1] ? { for: 'waiting', onPull: Number(m[2]) } : { for: 'waiting', onRequest: Number(m[2]) }
    } else body.stop = { for: 'owner' } // a session stops for an answer; the runner's own stops are the runner's to say
  }
  return { id, body }
}
