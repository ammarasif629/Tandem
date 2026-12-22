import { query, type CanUseTool, type SDKMessage, type SDKUserMessage } from '@anthropic-ai/claude-agent-sdk'
import { capture, cleanEnv, isWin, keySession, locate, type ProgramStatus, type ProviderSession } from './process.ts'
import { claudeReadDenyRules } from '../context/secrets.ts'
import { coderNote } from '../prompts.ts'
import { integrations, olderThan } from '../integrations.ts'
import { getKey } from '../keys.ts'
import type { Settings } from '../../shared/types.ts'

/**
 * Claude Code through Anthropic's Agent SDK, pointed at the installed `claude` program and its saved sign-in.
 * Permission checks stay on: whatever Claude Code would normally prompt for arrives in `canUseTool`.
 */
export type ClaudeEvent =
  | { type: 'init'; sessionId: string; model: string }
  | { type: 'text_start' } | { type: 'text_delta'; text: string } | { type: 'text_end' }
  | { type: 'tool_start'; id: string; name: string; input: Record<string, any>; nested: boolean }
  | { type: 'tool_end'; id: string; output: string; isError: boolean }
  | { type: 'notice'; text: string }
  | { type: 'rate_limit'; windows: { name: string; utilization: number; resetsAt: number }[] }
  | { type: 'tasks'; tasks: { type: string; description: string }[] }
  | { type: 'activity' }
  | { type: 'result'; sessionCost: number; ok: boolean; text: string; error: string; stopReason: string | null; usage: ClaudeUsage; turns: number; ms: number; limit?: UsageLimit }
  | { type: 'closed'; error: string | null }

/** The account's usage is used up. `resetsAt` is in milliseconds, or null when the program didn't say. */
export interface UsageLimit { resetsAt: number | null }
export interface ClaudeUsage { input: number; cacheRead: number; cacheWrite: number; output: number }
export interface ClaudeSession { send(text: string): void; interrupt(): Promise<void>; close(): void }

const tools = ['Bash', 'PowerShell', 'Read', 'Write', 'Edit', 'Glob', 'Grep', 'NotebookEdit', 'AskUserQuestion', 'WebSearch', 'WebFetch', 'Task', 'TaskStop', 'Skill'].filter(t => isWin || t !== 'PowerShell')

export type OpenCoder = (o: {
  cwd: string; sessionId: string | null; trusted: boolean; grants: string[]; settings: Settings; canUseTool: CanUseTool; onEvent: (e: ClaudeEvent) => void
}) => ClaudeSession

export const openClaude: OpenCoder = o => {
  const program = locate('claude')
  if (!program) throw new Error('Claude Code was not found on this computer.')

  const inbox: SDKUserMessage[] = []; let wake: (() => void) | null = null, done = false, stderr = ''
  async function* input() {
    while (true) {
      while (inbox.length) yield inbox.shift()!
      if (done) return
      await new Promise<void>(r => { wake = r }); wake = null
    }
  }
  const abort = new AbortController()
  const q = query({
    prompt: input(),
    options: {
      cwd: o.cwd, pathToClaudeCodeExecutable: program.display, env: cleanEnv('claude'), abortController: abort,
      model: o.settings.coderModel, ...(o.settings.coderEffort !== 'default' && { effort: o.settings.coderEffort }),
      ...(o.sessionId && { resume: o.sessionId }),
      permissionMode: 'default', canUseTool: o.canUseTool, tools, allowedTools: o.grants,
      // Project settings can run hooks and pre-approve commands, so they load only for folders you marked as trusted.
      settingSources: o.trusted ? ['user', 'project', 'local'] : ['user'],
      settings: { permissions: { deny: claudeReadDenyRules, disableBypassPermissionsMode: 'disable' } }, settingsDelivery: 'initialize',
      strictMcpConfig: !o.settings.loadMcpServers,
      systemPrompt: { type: 'preset', preset: 'claude_code', append: coderNote(o.settings) },
      includePartialMessages: true, stderr: d => { stderr = (stderr + d).slice(-3000) },
    },
  })

  let closed = false, refused: UsageLimit | null = null, limitError = false
  const handle = (m: SDKMessage) => {
    const nested = 'parent_tool_use_id' in m && !!m.parent_tool_use_id
    if (m.type === 'stream_event') {
      const e = m.event
      if (nested) return o.onEvent({ type: 'activity' })
      if (e.type === 'content_block_start' && e.content_block.type === 'text') { textOpen = true; o.onEvent({ type: 'text_start' }) }
      else if (e.type === 'content_block_delta' && e.delta.type === 'text_delta') o.onEvent({ type: 'text_delta', text: e.delta.text })
      else if (e.type === 'content_block_stop' && textOpen) { textOpen = false; o.onEvent({ type: 'text_end' }) }
      else o.onEvent({ type: 'activity' })
    } else if (m.type === 'assistant') {
      if (m.error === 'rate_limit' && !nested) limitError = true
      for (const b of m.message.content) if (b.type === 'tool_use') o.onEvent({ type: 'tool_start', id: b.id, name: b.name, input: b.input as any, nested })
    } else if (m.type === 'user' && Array.isArray(m.message.content)) {
      for (const b of m.message.content) if (b.type === 'tool_result') {
        const output = typeof b.content === 'string' ? b.content : (b.content ?? []).map(c => c.type === 'text' ? c.text : `[${c.type}]`).join('\n')
        o.onEvent({ type: 'tool_end', id: b.tool_use_id, output: output.replace(/<\/?tool_use_error>/g, ''), isError: !!b.is_error })
      }
    } else if (m.type === 'system') {
      if (m.subtype === 'init') o.onEvent({ type: 'init', sessionId: m.session_id, model: m.model })
      else if (m.subtype === 'api_retry') o.onEvent({ type: 'notice', text: `Claude's service returned ${m.error_status ?? 'no response'}. Retrying (${m.attempt} of ${m.max_retries}).` })
      else if (m.subtype === 'compact_boundary') o.onEvent({ type: 'notice', text: 'Claude compacted its conversation to free up context.' })
      else if (m.subtype === 'background_tasks_changed') o.onEvent({ type: 'tasks', tasks: m.tasks.map(t => ({ type: t.task_type, description: t.description })) })
      else o.onEvent({ type: 'activity' })
    } else if (m.type === 'rate_limit_event') {
      const i = m.rate_limit_info; refused = i.status === 'rejected' ? { resetsAt: i.resetsAt ? i.resetsAt * 1000 : null } : null
      const w = (m.rate_limit_info as any).unifiedWindows ?? {}
      o.onEvent({ type: 'rate_limit', windows: Object.entries<any>(w).map(([name, v]) => ({ name, utilization: v.utilization, resetsAt: v.resetsAt })) })
    } else if (m.type === 'result') {
      const u = m.usage
      const ok = m.subtype === 'success' && !m.is_error, error = ok ? '' : m.subtype === 'success' ? m.result : (m.errors.join('\n') || m.subtype)
      // A short burst limit is also called "rate_limit", so the account's own refusal or the wording has to confirm it.
      // A spending limit without a reset time needs you, not a timer, so it stays an ordinary error.
      const said = /usage limit reached|hit your [\w' -]*limit/i.test(error) && (!!refused?.resetsAt || !/spend|monthly/i.test(error))
      const limit = !ok && (limitError && refused?.resetsAt || said) ? refused ?? { resetsAt: null } : undefined
      limitError = false
      o.onEvent({
        type: 'result', sessionCost: m.total_cost_usd, ok, text: m.subtype === 'success' ? m.result : '', stopReason: m.stop_reason, turns: m.num_turns, ms: m.duration_ms,
        error, limit,
        usage: { input: u.input_tokens, cacheRead: u.cache_read_input_tokens, cacheWrite: u.cache_creation_input_tokens, output: u.output_tokens },
      })
    } else o.onEvent({ type: 'activity' })
  }
  let textOpen = false
  ;(async () => {
    let error: string | null = null
    try { for await (const m of q) if (!closed) handle(m) }
    catch (e: any) { error = `${e?.message ?? e}${stderr ? `\n${stderr.trim()}` : ''}` }
    if (!closed) { closed = true; o.onEvent({ type: 'closed', error }) }
  })()

  return {
    send(text) { inbox.push({ type: 'user', message: { role: 'user', content: text }, parent_tool_use_id: null }); wake?.() },
    async interrupt() { await Promise.race([q.interrupt().catch(() => {}), new Promise(r => setTimeout(r, 4000))]) },
    close() {
      closed = true; done = true; wake?.()
      // Give Claude Code a moment to save its session before the process is ended.
      setTimeout(() => abort.abort(), 3000).unref()
    },
  }
}

/** The account Claude Code itself reports. */
export async function claudeSession(): Promise<ProviderSession | null> {
  const p = locate('claude'); if (!p) return null
  let a: any = {}; try { a = JSON.parse((await capture(p, ['auth', 'status'])).out) } catch { /* older versions print text */ }
  if (a.loggedIn !== true) return null
  const org = a.orgName && !(a.email && String(a.orgName).includes(a.email)) ? ` (${a.orgName})` : ''
  return {
    key: a.email ?? a.apiKeySource ?? null, workspace: a.orgId ?? null, plan: a.subscriptionType ?? null, stored: a.storedClaudeAiLogin === true || !!a.email,
    label: a.email ? `${a.email}${org}` : a.apiKeySource ? `API key from ${a.apiKeySource}` : 'an account Claude Code did not name', how: 'Uses Claude Code\'s own sign-in',
  }
}

export async function claudeStatus(settings: Settings): Promise<ProgramStatus> {
  const p = locate('claude')
  const base = { provider: 'claude' as const, label: 'Claude', executable: p?.display ?? null, source: p?.source ?? null, hasKey: !!getKey('claude'), model: settings.coderProvider === 'claude' ? settings.coderModel : settings.plannerProvider === 'claude' ? settings.plannerModel : '' }
  if (!p) return { ...base, installed: false, outdated: false, updateTo: null, version: null, session: null, problem: 'Claude Code, the program that connects to Claude, is not installed yet.' }
  const [v, session] = await Promise.all([capture(p, ['--version']), settings.claudeAuth === 'apikey' ? keySession('claude') : claudeSession()])
  const version = v.out.match(/\d+\.\d+\.\d+/)?.[0] ?? null, outdated = !!version && olderThan(version, integrations.claude.minimum)
  const problem = !version ? 'Claude Code is installed but does not start.' : outdated ? `Claude Code ${version} is too old for this version of Tandem.` : null
  return { ...base, installed: !!version, outdated, updateTo: p.source === 'tandem' && version !== integrations.claude.version ? integrations.claude.version : null, version, session, problem }
}
