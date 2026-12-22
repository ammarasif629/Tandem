import { CodexRpc } from './codex-rpc.ts'
import { coderNote } from '../prompts.ts'
import { isWin } from './process.ts'
import type { ClaudeEvent, ClaudeSession, OpenCoder, UsageLimit } from './claude.ts'

/**
 * Codex as the engineer. Every command and file change that isn't plainly read-only is sent to Tandem for approval
 * ("untrusted"), and approved commands still run inside Codex's own sandbox.
 */
const shell = isWin ? 'PowerShell' : 'Bash'
const off = ['apps', 'plugins', 'hooks', 'multi_agent', 'browser_use', 'computer_use', 'in_app_browser', 'image_generation', 'goals', 'sleep_tool', 'defer_async_user_messaging', 'tool_suggest']
const flags = off.flatMap(f => ['--disable', f])

/** The text Codex reports is the full shell invocation. This recovers the command itself, or returns the whole text if unsure. */
export function innerCommand(full: string): string {
  const m = full.match(/^"?[^"]*?(?:powershell|pwsh)(?:\.exe)?"?\s+(?:-NoProfile\s+)?-Command\s+(?:'((?:[^']|'')*)'|"([^"\\$`]*)"|([^\s'"]+))$/i)
  if (m) return m[1]?.replaceAll("''", "'") ?? m[2] ?? m[3]
  const w = /^\/(?:usr\/|usr\/local\/|opt\/homebrew\/)?bin\/(?:zsh|bash|sh)\s/.test(full) ? posixWords(full) : null
  return w?.length === 3 && /^-l?c$/.test(w[1]) ? w[2] : full
}
/** Splits a quoted command line the way a Mac or Linux shell would. Returns null if any part of it is more than plain text. */
function posixWords(text: string): string[] | null {
  const out: string[] = []; let word: string | null = null
  for (const m of text.matchAll(/'([^']*)'|"((?:[^"\\$`]|\\["\\$`])*)"|\\([^\n])|([\w@%+=:,.\/-]+)|(\s+)|([^])/g)) {
    if (m[6] !== undefined) return null
    if (m[5] !== undefined) { if (word !== null) out.push(word); word = null }
    else word = (word ?? '') + (m[1] ?? m[2]?.replace(/\\(.)/g, '$1') ?? m[3] ?? m[4])
  }
  if (word !== null) out.push(word)
  return out
}

export const openCodex: OpenCoder = o => {
  const grants = new Set(o.grants)
  let rpc: CodexRpc | null = null, threadId = o.sessionId, turnId: string | null = null, closed = false, lastText = ''
  let used = { input: 0, cached: 0, output: 0 }, baseline: typeof used | null = null
  const changes = new Map<string, { path: string; kind: { type: string; move_path?: string | null }; diff: string }[]>()
  const emit = (e: ClaudeEvent) => { if (!closed) o.onEvent(e) }
  const fail = (e: unknown) => { if (!closed) { closed = true; o.onEvent({ type: 'closed', error: (e as Error).message ?? String(e) }); rpc?.close() } }
  const never = new AbortController().signal

  /** When the used-up limit resets. With several used up, the last one counts. */
  const usageLimit = async (): Promise<UsageLimit> => {
    const w = (await rpc!.call('account/rateLimits/read', undefined, 15_000).catch(() => null))?.rateLimits
    const resets = [w?.primary, w?.secondary].filter(x => x?.usedPercent >= 100 && x.resetsAt).map(x => x.resetsAt * 1000)
    return { resetsAt: resets.length ? Math.max(...resets) : null }
  }

  const notify = (method: string, p: any) => {
    if (p?.threadId && threadId && p.threadId !== threadId) return
    const item = p?.item
    switch (method) {
      case 'item/started':
        if (item.type === 'agentMessage') { lastText = ''; emit({ type: 'text_start' }) }
        else if (item.type === 'commandExecution') emit({ type: 'tool_start', id: item.id, name: shell, input: { command: innerCommand(item.command) }, nested: false })
        else if (item.type === 'fileChange') { changes.set(item.id, item.changes); item.changes.forEach((c: any, i: number) => emit({ type: 'tool_start', id: `${item.id}:${i}`, name: c.kind.type === 'add' ? 'Write' : c.kind.type === 'delete' ? 'Delete' : 'Edit', input: { file_path: c.path, diff: c.diff }, nested: false })) }
        else if (item.type === 'webSearch') emit({ type: 'tool_start', id: item.id, name: 'WebSearch', input: { query: item.query ?? '' }, nested: false })
        else emit({ type: 'activity' })
        break
      case 'item/agentMessage/delta': lastText += p.delta; emit({ type: 'text_delta', text: p.delta }); break
      case 'item/completed':
        if (item.type === 'agentMessage') { if (!lastText && item.text) emit({ type: 'text_delta', text: item.text }); lastText = item.text; emit({ type: 'text_end' }) }
        else if (item.type === 'commandExecution') emit({ type: 'tool_end', id: item.id, output: item.aggregatedOutput || (item.status === 'declined' ? 'Declined' : ''), isError: item.status !== 'completed' || !!item.exitCode })
        else if (item.type === 'fileChange') item.changes.forEach((_: any, i: number) => emit({ type: 'tool_end', id: `${item.id}:${i}`, output: item.status === 'completed' ? '' : `The change was ${item.status}`, isError: item.status !== 'completed' }))
        else if (item.type === 'webSearch') emit({ type: 'tool_end', id: item.id, output: '', isError: false })
        break
      case 'thread/tokenUsage/updated': {
        const t = p.tokenUsage.total, l = p.tokenUsage.last
        used = { input: t.inputTokens, cached: t.cachedInputTokens, output: t.outputTokens }
        baseline ??= { input: t.inputTokens - l.inputTokens, cached: t.cachedInputTokens - l.cachedInputTokens, output: t.outputTokens - l.outputTokens }
        emit({ type: 'activity' }); break
      }
      case 'thread/compacted': emit({ type: 'notice', text: 'Codex compacted its conversation to free up context.' }); break
      case 'account/rateLimits/updated': {
        const w = p.rateLimits, day = 1440
        emit({ type: 'rate_limit', windows: [w?.primary, w?.secondary].filter(Boolean).map((x: any) => ({ name: x.windowDurationMins >= 7 * day ? 'codex_week' : 'codex_window', utilization: x.usedPercent / 100, resetsAt: x.resetsAt ?? 0 })) }); break
      }
      case 'error': if (p.willRetry) emit({ type: 'notice', text: `Codex had a connection problem and is trying again. ${p.error?.message ?? ''}` }); break
      case 'turn/completed': {
        const b = baseline ?? used, t = p.turn; baseline = null; turnId = null; changes.clear()
        const cached = used.cached - b.cached, text = lastText
        const finish = (limit?: UsageLimit) => emit({
          type: 'result', ok: t.status === 'completed', limit, text, error: t.status === 'completed' ? '' : t.error?.message ?? `The turn was ${t.status}`, stopReason: t.status, turns: 1, ms: t.durationMs ?? 0, sessionCost: 0,
          usage: { input: Math.max(0, used.input - b.input - cached), cacheRead: Math.max(0, cached), cacheWrite: 0, output: Math.max(0, used.output - b.output) },
        })
        if (t.status === 'failed' && t.error?.codexErrorInfo === 'usageLimitExceeded') void usageLimit().then(finish); else finish()
        break
      }
      default: emit({ type: 'activity' })
    }
  }

  /** Passes a refusal's reason on, since Codex's own "declined" carries no message. */
  const ask = async (id: string, tool: string, input: Record<string, unknown>, rule?: string): Promise<boolean> => {
    const r = await o.canUseTool(tool, input, { toolUseID: id, requestId: id, signal: never, suggestions: rule ? [{ type: 'addRules', behavior: 'allow', destination: 'session', rules: [{ toolName: tool, ruleContent: rule }] }] : [] })
    if (r?.behavior === 'allow') { if (rule && r.updatedPermissions?.length) grants.add(`${tool}(${rule})`); return true }
    if (turnId && r) void rpc?.call('turn/steer', { threadId, expectedTurnId: turnId, input: [{ type: 'text', text: r.message, text_elements: [] }] }).catch(() => {})
    return false
  }
  const request = async (method: string, p: any): Promise<unknown> => {
    if (method === 'item/commandExecution/requestApproval') {
      if (p.networkApprovalContext || !p.command) return { decision: await ask(p.itemId, shell, { command: p.command ? innerCommand(p.command) : '', description: p.reason ?? 'Allow network access for this command' }) ? 'accept' : 'decline' }
      const command = innerCommand(p.command), cwd = p.cwd ?? o.cwd
      return { decision: (cwd === o.cwd && grants.has(`${shell}(${command})`)) || await ask(p.itemId, shell, { command, ...(cwd !== o.cwd && { cwd }), ...(p.reason && { description: p.reason }) }, cwd === o.cwd ? command : undefined) ? 'accept' : 'decline' }
    }
    if (method === 'item/fileChange/requestApproval') {
      const list = changes.get(p.itemId) ?? []
      if (!list.length || p.grantRoot) return { decision: await ask(p.itemId, 'Edit', { file_path: p.grantRoot ?? '', description: p.reason ?? '' }) ? 'accept' : 'decline' }
      for (const [i, c] of list.entries()) {
        const tool = c.kind.type === 'delete' ? 'Delete' : c.kind.type === 'add' ? 'Write' : 'Edit'
        if (!await ask(`${p.itemId}:${i}`, tool, { file_path: c.path, diff: c.diff })) return { decision: 'decline' }
        if (c.kind.move_path && !await ask(`${p.itemId}:${i}`, 'Write', { file_path: c.kind.move_path })) return { decision: 'decline' }
      }
      return { decision: 'accept' }
    }
    if (method === 'item/permissions/requestApproval') return { permissions: {}, scope: 'turn' } // grants nothing
    if (method === 'mcpServer/elicitation/request') return { action: 'decline', content: null }
    throw new Error('Not supported by Tandem')
  }

  /**
   * Codex lets one program at a time write to a thread, and its desktop app keeps hold of every thread it has opened.
   * A lock left by our own last process clears in a moment. Otherwise the work continues in a copy with the full history.
   */
  const reopen = async (rpc: CodexRpc, params: Record<string, unknown>) => {
    for (let i = 0; ; i++) {
      try { return await rpc.call('thread/resume', params) }
      catch (e) { if (!/active writer/i.test((e as Error).message)) throw e }
      if (i === 3) break
      await new Promise(r => setTimeout(r, 500))
    }
    const r = await rpc.call('thread/fork', params)
    emit({ type: 'notice', text: 'Another program, such as the Codex app, has this session open. Codex continues in a copy of it, with the full history.' })
    return r
  }

  const connect = async () => {
    rpc = await new CodexRpc(flags, o.cwd).start()
    const box = isWin ? await rpc.call('windowsSandbox/readiness').catch(() => null) : null
    if (box?.status === 'notConfigured') { rpc.close(); rpc = await new CodexRpc([...flags, '-c', 'windows.sandbox="unelevated"'], o.cwd).start() } // the variant that needs no administrator
    rpc.onNotify = notify; rpc.onRequest = request; rpc.onClose = e => fail(new Error(e))
    // Tools from the user's own MCP servers would not pass through Tandem's approvals, so they stay out.
    const servers = Object.keys((await rpc.call('config/read', {}).catch(() => null))?.config?.mcp_servers ?? {})
    const config = Object.fromEntries(servers.map(s => [`mcp_servers.${s}.enabled`, false]))
    const common = { cwd: o.cwd, model: o.settings.coderModel, approvalPolicy: 'untrusted', sandbox: 'workspace-write', developerInstructions: coderNote(o.settings), config }
    const r = threadId ? await reopen(rpc, { ...common, threadId, excludeTurns: true }) : await rpc.call('thread/start', common)
    threadId = r.thread.id
    emit({ type: 'init', sessionId: threadId!, model: o.settings.coderModel })
  }
  const ready = connect(); ready.catch(fail)

  const session: ClaudeSession = {
    send(text) {
      ready.then(async () => {
        lastText = ''
        const r = await rpc!.call('turn/start', {
          threadId, input: [{ type: 'text', text, text_elements: [] }], ...(o.settings.coderEffort !== 'default' && { effort: o.settings.coderEffort }),
          // Each command that could use the network has already been approved, by you or as a routine script.
          sandboxPolicy: { type: 'workspaceWrite', writableRoots: [o.cwd], networkAccess: true, excludeTmpdirEnvVar: false, excludeSlashTmp: false },
        })
        turnId = r.turn.id
      }).catch(fail)
    },
    async interrupt() { if (turnId) await Promise.race([rpc?.call('turn/interrupt', { threadId, turnId }).catch(() => {}), new Promise(r => setTimeout(r, 4000))]) },
    close() { closed = true; rpc?.close(); ready.then(() => rpc?.close(), () => {}) },
  }
  return session
}
