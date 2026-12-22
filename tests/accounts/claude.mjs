// Stand-in for Claude Code, speaking the Agent SDK's line protocol as far as Tandem uses it.
import { createInterface } from 'node:readline'
import { randomUUID } from 'node:crypto'
import { line, log, sleep, store } from './fake.mjs'
const s = store('claude'), args = process.argv.slice(2), me = process.env.ANTHROPIC_API_KEY ? { email: `key:${process.env.ANTHROPIC_API_KEY}` } : s.get().account
if (args[0] === '--version') console.log('2.1.355 (Claude Code)')
else if (args[0] === 'auth' && args[1] === 'status') { console.log(JSON.stringify(me ? { loggedIn: true, authMethod: 'claude.ai', email: me.email, orgId: `org-${me.email}`, orgName: `${me.email}'s Organization`, subscriptionType: 'pro', storedClaudeAiLogin: true } : { loggedIn: false })); process.exit(me ? 0 : 1) }
else if (args[0] === 'auth' && args[1] === 'logout') { log({ program: 'claude', logout: me?.email ?? null }); s.set({ account: null }) }
else if (!args.length) s.set({ account: s.get().next, next: null }) // its own window, where a person signs in
else {
  const at = args.indexOf('--resume'), resume = at < 0 ? args.find(a => a.startsWith('--resume='))?.slice(9) ?? null : args[at + 1], sid = resume ?? randomUUID(); let stopped = false
  createInterface({ input: process.stdin }).on('line', async l => {
    const m = JSON.parse(l)
    if (m.type === 'control_request') {
      if (m.request.subtype === 'interrupt') stopped = true
      return line({ type: 'control_response', response: { subtype: 'success', request_id: m.request_id, response: m.request.subtype === 'initialize' ? { commands: [], agents: [], models: ['claude-opus-5-5', 'claude-haiku-5-5'].map(v => ({ value: v, resolvedModel: v, displayName: v, description: '' })), account: {}, output_style: 'default', available_output_styles: [], settings_applied: true } : {} } })
    }
    if (m.type !== 'user') return
    const prompt = typeof m.message.content === 'string' ? m.message.content : m.message.content.map(c => c.text).join(''); log({ program: 'claude', account: me?.email ?? null, resume, prompt })
    if (resume && s.get().sessions[resume] !== me?.email) { console.error(`No conversation found with session ID: ${resume}`); process.exit(1) }
    const limit = s.get().limitUntil ?? 0
    if (limit > Date.now()) { // what Claude Code sends when the plan's usage is used up
      const said = s.get().spend ? "You've hit your monthly spend limit" : "You've hit your session limit"; line({ type: 'system', subtype: 'init', session_id: sid, model: 'claude-opus-5-5', tools: [], uuid: randomUUID() }); s.set({ sessions: { ...s.get().sessions, [sid]: me?.email } })
      if (!s.get().spend) line({ type: 'rate_limit_event', rate_limit_info: { status: 'rejected', resetsAt: limit / 1000, rateLimitType: 'five_hour' }, session_id: sid, uuid: randomUUID() })
      line({ type: 'assistant', error: 'rate_limit', message: { role: 'assistant', content: [{ type: 'text', text: said }] }, parent_tool_use_id: null, session_id: sid, uuid: randomUUID() })
      return line({ type: 'result', subtype: 'success', is_error: true, result: said, session_id: sid, total_cost_usd: 0, num_turns: 1, duration_ms: 1, duration_api_ms: 1, stop_reason: null, usage: { input_tokens: 0, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 0 }, modelUsage: {}, permission_denials: [], uuid: randomUUID() })
    }
    s.set({ sessions: { ...s.get().sessions, [sid]: me?.email } }); line({ type: 'system', subtype: 'init', session_id: sid, model: 'claude-opus-5-5', tools: [], uuid: randomUUID() })
    if (/SLOW/.test(prompt.split('What to do now:').at(-1))) for (let i = 0; i < 40 && !stopped; i++) await sleep(100)
    const text = stopped ? '' : `Answer from ${me?.email}. ${/HERON/.test(prompt) ? 'I can see HERON.' : ''}`, usage = { input_tokens: 1, cache_read_input_tokens: 0, cache_creation_input_tokens: 0, output_tokens: 1 }
    const ev = event => line({ type: 'stream_event', event, session_id: sid, parent_tool_use_id: null, uuid: randomUUID() })
    if (text) { ev({ type: 'content_block_start', index: 0, content_block: { type: 'text', text: '' } }); ev({ type: 'content_block_delta', index: 0, delta: { type: 'text_delta', text } }); ev({ type: 'content_block_stop', index: 0 }) }
    line({ type: 'result', subtype: stopped ? 'error_during_execution' : 'success', is_error: stopped, errors: stopped ? ['stopped'] : [], result: text, session_id: sid, total_cost_usd: 0, num_turns: 1, duration_ms: 1, duration_api_ms: 1, stop_reason: 'end_turn', usage, modelUsage: {}, permission_denials: [], uuid: randomUUID() }); stopped = false
  }).on('close', () => process.exit(0))
}
