// The Goblinworks MCP's tools (S1c, DECISIONS 45 and 49): one server for every project's questions board and build
// requests. Each tool is one or two calls to the hub's API with the caller's own token; the hub checks who may do what
// (answering is the owner's until OPEN-QUESTIONS Q5 is answered) and saves under the token's name.
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import { z } from 'zod'
import { hubTrouble, seg } from './hub.mjs'

export const STANCES = ['answer', 'agree', 'disagree', 'talk', 'note']   // devteam/src/answers.mjs

/** How to hold the conversation: the spoken rules, for every project (no project's names or rules here). */
export const INSTRUCTIONS = `This is the Goblinworks dev team: the open questions and build requests of the projects the person you are talking with works on. What they answer or ask for is saved under their own name.

How to hold the conversation, especially by voice:
- If you do not know which project, call list_projects; when there is only one, use it without asking.
- Go through one question at a time. Start with list_questions (what is open), then read_question for the one you are on.
- Say each question briefly in plain language first; give the detail only when asked. Never read ids, links or formatting aloud unless asked.
- Let them talk it through. You may explain and lay out the trade-offs, but the answer is theirs: never suggest what they "probably" think, and never record anything they did not say.
- When they have answered, read your wording back to them and get a clear yes before you call record_answer. Record it in their own words, as close to what they said as you can, not a tidy summary.
- An answer is a stance (answer, agree, disagree, talk: "let's talk about it", or note) plus their words. If they are unsure, "talk" with what they are unsure about is a fine answer. Skipping a question is fine too.
- After saving, say it is saved and move to the next. If they change their mind, take_back_answer removes it (until it has been written into the project's documents); then record the new one.
- A saved answer is not yet a decision: it waits on the hub until a session writes it into the project's documents. Never say a question is decided because an answer was saved.
- request_build files something to build, in their words. Ask what you need to understand it, read it back, and file it on a yes. Filing only starts a build; nothing ships without the owner's word.
- build_status says where requests stand: give a short spoken summary, and the detail when asked.
- When a tool says something is not for this person's token, say so plainly; do not look for another way round.`

const PROJECT = z.string().regex(/^[a-z0-9][a-z0-9-]{0,47}$/).describe('The project\'s name, as list_projects gives it.')
const QID = z.string().regex(/^Q[1-9]\d{0,8}$/).describe('The question\'s id, such as Q5.')

const ok = (value) => ({ content: [{ type: 'text', text: JSON.stringify(value, null, 1) }] })
const failed = (message) => ({ isError: true, content: [{ type: 'text', text: message }] })

const answerOut = (a) => ({ id: a.id, stance: a.stance, words: a.words, by: a.byName, at: a.at, inTheDocs: !!a.recorded, ...(a.flag ? { flag: a.flag } : {}) })
const questionOut = (q, { full = false } = {}) => ({
  id: q.id, title: q.title, state: q.state, kind: q.kind, status: q.status,
  ...(full ? { body: q.body, definedIn: q.definedIn, ...(q.state === 'closed' ? { closed: q.closed, answer: q.answer } : {}), answers: (q.answers ?? []).map(answerOut) } : {}),
})
const lastWord = (r) => r.updates?.at(-1)?.words ?? null
// DECISIONS 99: which model each session ran on, and where that came from (the request, or runner.json for its kind)
const sessionOut = (s) => ({ model: s.model ?? null, modelFrom: s.modelFrom ?? null, kind: s.kind ?? null, started: s.startedAt ?? null, ended: s.endedAt ?? null, ...(s.fallbackFrom ? { fallbackFrom: s.fallbackFrom } : {}) })
const requestOut = (r, { full = false } = {}) => ({
  n: r.n, state: r.state, words: r.words, by: r.byName, filed: r.createdAt, updated: r.updatedAt,
  ...(r.kind ? { kind: r.kind } : {}), ...(r.model ? { model: r.model } : {}),
  ...(full ? { updates: (r.updates ?? []).map((u) => ({ at: u.at, state: u.state, words: u.words })), commit: r.commit, stop: r.stop, sessions: (r.sessions ?? []).map(sessionOut) } : { last: lastWord(r) }),
})

/**
 * An McpServer for one caller: `hub` (hub.mjs), `token` (theirs, sent with every call), `via` (how answers and
 * requests came, e.g. mcp:<app>), `log`.
 */
export function buildServer({ hub, token, via = 'mcp', log = () => {} }) {
  const server = new McpServer({ name: 'goblinworks', version: '0.1.0' }, { instructions: INSTRUCTIONS })
  const call = (method, path, body) => hub.call(token, method, path, body)
  const tool = (name, config, fn) => server.registerTool(name, config, async (args) => {
    try { return ok(await fn(args)) } catch (e) {
      const t = hubTrouble(e, { log })
      return failed(t.status === 403 ? `Not for this token: ${t.message}` : t.message)
    }
  })

  tool('list_projects', {
    title: 'The projects',
    description: 'The projects this person may use here, each with whether it has a questions board, and who they are (their name and role on the hub).',
    inputSchema: {},
    annotations: { readOnlyHint: true },
  }, async () => call('GET', '/projects'))

  tool('list_questions', {
    title: 'Open questions',
    description: 'A project\'s open questions, oldest first: each one\'s id, title, kind and status, how many answers are waiting, and whether this person has answered it. Use read_question for one in full.',
    inputSchema: {
      project: PROJECT,
      include_parked: z.boolean().optional().describe('Also the parked questions (set aside by the owner). Default: no.'),
    },
    annotations: { readOnlyHint: true },
  }, async ({ project, include_parked = false }) => {
    const board = await call('GET', `/projects/${seg(project)}/questions`)
    // the hub's `yours`: the answer's stored caller is this one (never by display name: it changes, and two may share one)
    const qs = board.questions.filter((q) => include_parked || q.state === 'open').map((q) => ({
      ...questionOut(q), answers: q.answers.length, answeredByYou: q.answers.some((a) => a.yours === true),
    }))
    return { project, questions: qs, ...(board.problems?.length ? { registerProblems: board.problems.length } : {}), ...(board.flagged ? { flagged: board.flagged.map(answerOut) } : {}) }
  })

  tool('read_question', {
    title: 'One question',
    description: 'One question in full: what it asks, where it stands, and the answers given so far (each with its id, its stance, the words, who gave it, and whether it is in the project\'s documents yet).',
    inputSchema: { project: PROJECT, question_id: QID },
    annotations: { readOnlyHint: true },
  }, async ({ project, question_id }) => {
    const { question } = await call('GET', `/projects/${seg(project)}/questions/${seg(question_id)}`)
    return { project, question: questionOut(question, { full: true }) }
  })

  tool('record_answer', {
    title: 'Save an answer',
    description: 'Save this person\'s answer to a question, under their name. Only after reading your wording back to them and hearing a clear yes. On the hub, answering is the owner\'s for now; another token is refused.',
    inputSchema: {
      project: PROJECT,
      question_id: QID,
      stance: z.enum(STANCES).describe('answer: an answer in their words. agree: yes to what is proposed. disagree: no. talk: they want to talk it through. note: a thought that is neither.'),
      words: z.string().min(1).max(2000).describe('What they said, in their own words, as close to verbatim as you can (up to 2,000 characters).'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, async ({ project, question_id, stance, words }) => {
    const { answer } = await call('POST', `/projects/${seg(project)}/questions/${seg(question_id)}/answers`, { stance, words, via })
    return { saved: true, project, question: question_id, answer: answerOut(answer) }
  })

  tool('take_back_answer', {
    title: 'Take an answer back',
    description: 'Take back an answer this person gave, by its id (record_answer and read_question give it). Only their own, and only until it has been written into the project\'s documents; after that, record a new answer.',
    inputSchema: { project: PROJECT, answer_id: z.string().regex(/^ans_[0-9a-f]{12}$/).describe('The answer\'s id, such as ans_0123456789ab.') },
    annotations: { readOnlyHint: false, destructiveHint: true, idempotentHint: true },
  }, async ({ project, answer_id }) => {
    const { answer } = await call('POST', `/projects/${seg(project)}/answers/${seg(answer_id)}/take-back`, {})
    return { takenBack: true, project, answer: answerOut(answer) }
  })

  tool('request_build', {
    title: 'Build this',
    description: 'File a build request for a project, in this person\'s words, for a build session to build. Ask what you need to understand it, read it back and get a yes first. Filing only starts a build: nothing ships without the owner\'s word.',
    inputSchema: {
      project: PROJECT,
      words: z.string().min(1).max(4000).describe('The request in their words, with what you learned asking (up to 4,000 characters).'),
      kind: z.enum(['build', 'check', 'text', 'ready']).optional().describe('What kind of job, when they say: build (the default), check (review, verify or test only), text (small text, docs or formatting), ready (a ready-list job). Its model is the project\'s for that kind.'),
      model: z.string().regex(/^[A-Za-z0-9][\w.:@/\[\]-]{0,199}$/).optional().describe('A model to build it on, only when they name one (e.g. claude-fable-5-2); it wins over the kind\'s.'),
    },
    annotations: { readOnlyHint: false, destructiveHint: false, idempotentHint: false },
  }, async ({ project, words, kind, model }) => {
    const { request } = await call('POST', `/projects/${seg(project)}/requests`, { words, via, ...(kind ? { kind } : {}), ...(model ? { model } : {}) })
    return { filed: true, project, request: requestOut(request) }
  })

  tool('build_status', {
    title: 'Build status',
    description: 'Where a project\'s build requests stand: the open ones and the last few shipped, each with its state and the last word from its build; or one request in full, by its number.',
    inputSchema: { project: PROJECT, request: z.number().int().min(1).optional().describe('A request\'s number, for all of it.') },
    annotations: { readOnlyHint: true },
  }, async ({ project, request }) => {
    if (request !== undefined) return { project, request: requestOut((await call('GET', `/projects/${seg(project)}/requests/${request}`)).request, { full: true }) }
    return { project, requests: (await call('GET', `/projects/${seg(project)}/requests`)).requests.map((r) => requestOut(r)) }
  })

  return server
}
