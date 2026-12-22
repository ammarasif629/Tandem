import { query } from '@anthropic-ai/claude-agent-sdk'
import { AstraError, askAstra, astraStatus, codexSession, type AskPlanner } from './astra.ts'
import { askClaudePlanner } from './claude-planner.ts'
import { claudeSession, claudeStatus, openClaude, type OpenCoder } from './claude.ts'
import { openCodex } from './codex-coder.ts'
import { CodexRpc } from './codex-rpc.ts'
import { capture, cleanEnv, locate } from './process.ts'
import { getSettings } from '../config.ts'
import { checkKey, getKey } from '../keys.ts'
import { providerNames } from '../../shared/names.ts'
import type { ModelChoice, ProviderId, Settings } from '../../shared/types.ts'

/** The only place that knows which program fills which role. A new provider needs a status, a model list, and one or both of these. */
export const askPlanner: AskPlanner = async o => {
  const off = signedOut(o.settings.plannerProvider); if (off) throw new AstraError('unavailable', off)
  return o.settings.plannerProvider === 'claude' ? askClaudePlanner(o) : askAstra(o)
}
export const openCoder: OpenCoder = o => {
  const off = signedOut(o.settings.coderProvider); if (off) throw new Error(off)
  return o.settings.coderProvider === 'codex' ? openCodex(o) : openClaude(o)
}
/** After a sign-out in Tandem, a provider's program is not used, even if another app has signed it in again. */
const signedOut = (id: ProviderId) => getSettings()[id === 'codex' ? 'codexAuth' : 'claudeAuth'] === 'none' ? `Your ${providerNames[id]} account is disconnected.` : null
export const providerStatus = (id: ProviderId, s: Settings) => id === 'codex' ? astraStatus(s) : claudeStatus(s)

export const readSession = (id: ProviderId) => id === 'codex' ? codexSession() : claudeSession()

/** Signs out with the provider program's own command, which is what removes the saved sign-in. Tandem never touches those files. */
export async function logout(id: ProviderId): Promise<void> {
  const p = locate(id); if (!p) return
  const r = await capture(p, id === 'codex' ? ['logout'] : ['auth', 'logout'], 45_000)
  if (r.code !== 0) throw new Error(`${id === 'codex' ? 'Codex' : 'Claude Code'} could not sign out. ${r.out.slice(-300)}`)
}
/** Asks the provider itself whether the connection is accepted, where that is possible without using quota. */
export async function checkConnection(id: ProviderId): Promise<{ checked: boolean; problem: string | null }> {
  const key = getSettings()[id === 'codex' ? 'codexAuth' : 'claudeAuth'] === 'apikey' && getKey(id)
  if (key) return { checked: true, problem: await checkKey(id, key) }
  if (id !== 'codex') return { checked: false, problem: null }
  const rpc = await new CodexRpc().start()
  try { await rpc.call('account/rateLimits/read', undefined, 20_000); return { checked: true, problem: null } }
  catch (e) { const m = (e as Error).message; return { checked: false, problem: /401|403|unauthori[sz]ed|expired|revoked|sign in again/i.test(m) ? `OpenAI did not accept this sign-in. Sign out, then sign in again. (${m.slice(0, 200)})` : null } }
  finally { rpc.close() }
}

/** Models as the provider's own program lists them for the connected account. */
export async function listModels(id: ProviderId): Promise<ModelChoice[]> {
  const off = signedOut(id); if (off) throw new Error(off)
  if (id === 'codex') {
    const rpc = await new CodexRpc().start()
    try {
      const all: any[] = []; let cursor: string | null = null
      do { const r: any = await rpc.call('model/list', { cursor }); all.push(...r.data); cursor = r.nextCursor } while (cursor)
      return all.filter(m => !m.hidden).map(m => ({ id: m.model, name: m.displayName, description: m.description, recommended: m.isDefault, efforts: m.supportedReasoningEfforts.map((e: any) => e.reasoningEffort) }))
    } finally { rpc.close() }
  }
  const program = locate('claude'); if (!program) throw new Error('Claude Code is not installed yet.')
  const abort = new AbortController(), timer = setTimeout(() => abort.abort(), 45_000)
  async function* idle(): AsyncGenerator<never> { await new Promise(() => {}) }
  try {
    const q = query({ prompt: idle(), options: { pathToClaudeCodeExecutable: program.display, env: cleanEnv('claude'), settingSources: [], tools: [], strictMcpConfig: true, abortController: abort } })
    const list = await q.supportedModels(), seen = new Set<string>()
    const recommended = list.find(m => m.value === 'default')?.resolvedModel
    // "default" and "opus" are moving aliases. The exact model behind them is stored, so your choice doesn't change by itself.
    return list.map(m => ({ id: m.resolvedModel ?? m.value, name: m.value === 'default' ? '' : m.displayName, description: m.description, efforts: m.supportedEffortLevels ?? [] }))
      .filter(m => m.name && !seen.has(m.id) && seen.add(m.id)).map(m => ({ ...m, name: `Claude ${m.name}`.replace('Claude Claude', 'Claude'), recommended: m.id === recommended }))
  } finally { clearTimeout(timer); abort.abort() }
}
