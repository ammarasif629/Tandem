// Stand-in for the Codex command line, as far as Tandem uses it.
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { line, log, sleep, store } from './fake.mjs'
const s = store('codex'), args = process.argv.slice(2), who = () => process.env.CODEX_API_KEY ? { email: `key:${process.env.CODEX_API_KEY}` } : s.get().account
if (args[0] === '--version') console.log('codex-cli 0.179.0')
else if (args[0] === 'login') { console.log(who() ? 'Logged in using ChatGPT' : 'Not logged in'); process.exit(who() ? 0 : 1) }
else if (args[0] === 'logout') { log({ program: 'codex', logout: s.get().account?.email ?? null }); if (s.get().refuseLogout) { console.log('disk error'); process.exit(1) } s.set({ account: null }) }
else if (args[0] === 'exec') {
  let prompt = ''; for await (const c of process.stdin) prompt += c
  const me = who(), resume = args[1] === 'resume' ? args.at(-2) : null; log({ program: 'codex', account: me?.email ?? null, resume, prompt })
  if (!me) { line({ type: 'turn.failed', error: { message: '401 Unauthorized' } }); process.exit(1) }
  if (resume && s.get().sessions[resume] !== me.email) { line({ type: 'error', message: 'no rollout found' }); process.exit(1) }
  const id = resume ?? randomUUID(); s.set({ sessions: { ...s.get().sessions, [id]: me.email } }); line({ type: 'thread.started', thread_id: id })
  if (/SLOW-PLAN/.test(prompt)) await sleep(4000)
  const said = prompt.match(/User's message:\n([\s\S]*?)(\n\nCONTEXT|$)/)?.[1].trim() ?? ''
  const reply = prompt.startsWith('TASK: REFINE') ? { action: 'forward', understanding: 'ok', prompt: `BRIEF ${said}`, assumptions: [], relevant_files: [], question: { text: '', options: [] }, direct_answer: '', title: 'Code word' }
    : { verdict: 'complete', category: 'none', reply: '', question: { text: '', options: [] }, completion_note: 'Done.', summary: 'The code word HERON was agreed.', context: { decisions: ['Money is stored in cents'], limitations: [], tasks_open: [], tasks_done: [], preferences: [] } }
  line({ type: 'item.completed', item: { type: 'agent_message', text: JSON.stringify(reply) } }); line({ type: 'turn.completed', usage: { input_tokens: 10, cached_input_tokens: 0, output_tokens: 5 } })
} else if (args[0] === 'app-server') createInterface({ input: process.stdin }).on('line', async l => {
  const { id, method, params } = JSON.parse(l), ok = result => line({ id, result }), a = s.get().account
  if (method === 'initialize') ok({})
  else if (method === 'account/read') ok({ account: a && { type: 'chatgpt', email: a.email, planType: 'plus', workspaceName: a.workspace ?? null }, requiresOpenaiAuth: true })
  else if (method === 'account/rateLimits/read') a ? ok({ rateLimits: { primary: { usedPercent: s.get().limitUntil > Date.now() ? 100 : 5, windowDurationMins: 300, resetsAt: (s.get().limitUntil ?? 0) / 1000 }, secondary: { usedPercent: 40, windowDurationMins: 10080, resetsAt: Date.now() / 1000 + 400_000 } } }) : line({ id, error: { code: 1, message: '401 Unauthorized' } })
  else if (method === 'model/list') ok({ data: [{ model: 'gpt-6.3-astra', displayName: 'Astra', description: '', isDefault: true, supportedReasoningEfforts: [] }], nextCursor: null })
  else if (method === 'thread/start' || method === 'thread/fork') { log({ program: 'codex', method, from: params.threadId ?? null }); ok({ thread: { id: randomUUID() } }) }
  else if (method === 'thread/resume') {
    log({ program: 'codex', method, from: params.threadId }); const locked = s.get().locked ?? 0 // how many more attempts find another program writing
    if (locked) { s.set({ locked: locked - 1 }); line({ id, error: { code: -32600, message: `thread ${params.threadId} already has an active writer` } }) } else ok({ thread: { id: params.threadId } })
  }
  else if (method === 'turn/start') {
    const { threadId } = params, item = { type: 'agentMessage', id: 'm', text: 'Done.' }; log({ program: 'codex', method, prompt: params.input[0].text }); ok({ turn: { id: 't' } })
    if (s.get().limitUntil > Date.now()) return line({ method: 'turn/completed', params: { threadId, turn: { id: 't', status: 'failed', error: { message: "You've hit your usage limit.", codexErrorInfo: 'usageLimitExceeded' } } } })
    line({ method: 'item/started', params: { threadId, item } }); line({ method: 'item/completed', params: { threadId, item } }); line({ method: 'turn/completed', params: { threadId, turn: { id: 't', status: 'completed' } } })
  }
  else if (method === 'account/login/start') { ok({ loginId: 'l', authUrl: 'https://auth.openai.com/fake' }); while (!s.get().next) await sleep(50); s.set({ account: s.get().next, next: null }); line({ method: 'account/login/completed', params: { success: true, error: null } }) }
  else if (id !== undefined) ok({})
})
