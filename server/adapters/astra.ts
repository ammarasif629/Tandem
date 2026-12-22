import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { dataDir } from '../config.ts'
import { capture, cleanEnv, keySession, killTree, locate, type ProgramStatus, type ProviderSession } from './process.ts'
import { CodexRpc } from './codex-rpc.ts'
import { instructionsFor, schemas, type SchemaName, type AstraReply } from '../prompts.ts'
import { integrations, olderThan } from '../integrations.ts'
import { getKey } from '../keys.ts'
import type { Settings } from '../../shared/types.ts'

/**
 * GPT Astra through the installed Codex CLI (`codex exec`), using its saved ChatGPT sign-in.
 *
 * Astra gets no tools at all: no shell, no web, no plugins, no MCP servers, an empty working folder
 * and a read-only sandbox. It can only return JSON that matches the schema for the question asked.
 */
export type AstraErrorKind = 'aborted' | 'timeout' | 'thread_missing' | 'unavailable' | 'failed' | 'bad_output'
export class AstraError extends Error {
  kind: AstraErrorKind
  constructor(kind: AstraErrorKind, message: string) { super(message); this.kind = kind }
}

export interface AstraUsage { input: number; cached: number; output: number }
/** `cumulative` means the numbers cover the whole thread so far, not just this turn. */
export interface AstraResult<K extends SchemaName> { data: AstraReply[K]; threadId: string; usage: AstraUsage; cumulative: boolean; ms: number }
export type AskPlanner = <K extends SchemaName>(o: { schema: K; prompt: string; threadId: string | null; settings: Settings; signal: AbortSignal }) => Promise<AstraResult<K>>

const home = path.join(dataDir, 'planner'), emptyCwd = path.join(home, 'empty')
fs.mkdirSync(emptyCwd, { recursive: true })
const instructionsFile = path.join(home, 'instructions.md')
const schemaFile = (n: SchemaName) => path.join(home, `${n}.schema.json`)
for (const n of Object.keys(schemas) as SchemaName[]) fs.writeFileSync(schemaFile(n), JSON.stringify(schemas[n]))

const off = ['shell_tool', 'unified_exec', 'multi_agent', 'apps', 'plugins', 'hooks', 'view_image', 'image_generation', 'goals', 'browser_use', 'computer_use', 'in_app_browser', 'sleep_tool', 'tool_suggest', 'code_mode_host']
const toml = (s: string) => JSON.stringify(s)

export async function askAstra<K extends SchemaName>(o: {
  schema: K; prompt: string; threadId: string | null; settings: Settings; signal: AbortSignal
}): Promise<AstraResult<K>> {
  const program = locate('codex')
  if (!program) throw new AstraError('unavailable', 'Codex, which provides the OpenAI models, was not found on this computer.')
  if (o.signal.aborted) throw new AstraError('aborted', 'Stopped')
  const args = [
    ...program.prefix, 'exec', ...(o.threadId ? ['resume'] : []),
    '--json', '--skip-git-repo-check', '--ignore-user-config', '--ignore-rules',
    '-m', o.settings.plannerModel, '--output-schema', schemaFile(o.schema),
    '-c', `model_reasoning_effort=${toml(o.settings.plannerEffort)}`, '-c', `model_instructions_file=${toml(instructionsFile)}`,
    '-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"', '-c', 'web_search="disabled"',
    '-c', 'skills.include_instructions=false', '-c', 'skills.bundled.enabled=false', '-c', 'include_environment_context=false', '-c', 'include_permissions_instructions=false',
    ...off.flatMap(f => ['--disable', f]), ...(o.threadId ? [o.threadId] : []), '-',
  ]
  fs.writeFileSync(instructionsFile, instructionsFor(o.settings))
  const started = Date.now()
  const child = spawn(program.command, args, { cwd: emptyCwd, env: cleanEnv('codex'), windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
  let stopped: 'aborted' | 'timeout' | null = null
  const stop = (why: 'aborted' | 'timeout') => { stopped ??= why; killTree(child.pid) }
  const onAbort = () => stop('aborted')
  o.signal.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => stop('timeout'), o.settings.astraTimeoutSec * 1000)

  let threadId = o.threadId, text = '', failure = '', stderr = '', usage: AstraUsage | null = null
  child.stderr.on('data', d => { stderr = (stderr + d).slice(-4000) })
  child.stdin.on('error', () => {}) // the exit code explains it better
  child.stdin.end(o.prompt)
  const lines = createInterface({ input: child.stdout })
  lines.on('line', line => {
    let e: any; try { e = JSON.parse(line) } catch { return }
    if (e.type === 'thread.started') threadId = e.thread_id
    else if (e.type === 'item.completed' && e.item?.type === 'agent_message') text = e.item.text
    else if (e.type === 'turn.failed') failure = e.error?.message ?? 'The turn failed'
    else if (e.type === 'error') failure = e.message
    else if (e.type === 'turn.completed') usage = { input: e.usage.input_tokens, cached: e.usage.cached_input_tokens, output: e.usage.output_tokens }
  })
  const code = await new Promise<number>((resolve) => {
    child.on('error', e => { failure = e.message; resolve(-1) })
    child.on('close', c => resolve(c ?? -1))
  })
  clearTimeout(timer); o.signal.removeEventListener('abort', onAbort)

  if (stopped === 'aborted') throw new AstraError('aborted', 'Stopped')
  if (stopped === 'timeout') throw new AstraError('timeout', `The planner did not answer within ${o.settings.astraTimeoutSec} seconds.`)
  if (code !== 0 || !usage || !threadId) {
    const why = failure || stderr.trim() || `Codex exited with code ${code}`
    if (/no rollout found|thread\/resume failed|active writer/i.test(why)) throw new AstraError('thread_missing', why)
    throw new AstraError('failed', why)
  }
  try { return { data: JSON.parse(text), threadId, usage, cumulative: true, ms: Date.now() - started } }
  catch { throw new AstraError('bad_output', 'The planner returned a reply that is not valid JSON.') }
}

/** The account saved in Codex, through its documented account interface. */
export async function codexSession(): Promise<ProviderSession | null> {
  const p = locate('codex'); if (!p) return null
  let rpc: CodexRpc | null = null, account: any
  try { rpc = await new CodexRpc().start(); account = (await rpc.call('account/read', { refreshToken: false }, 15_000)).account }
  catch { // still say whether someone is signed in, even if Codex can't say who
    return (await capture(p, ['login', 'status'])).code === 0 ? { key: null, workspace: null, label: 'an account Codex did not name', plan: null, how: 'Signed in through Codex', stored: true } : null
  } finally { rpc?.close() }
  if (!account) return null
  if (account.type === 'chatgpt') return { key: account.email, workspace: account.workspaceName, label: `${account.email ?? 'ChatGPT account'}${account.workspaceName ? ` (${account.workspaceName})` : ''}`, plan: account.planType && account.planType !== 'unknown' ? account.planType : null, how: 'Signed in with ChatGPT', stored: true }
  if (account.type === 'apiKey') { // Codex prints the key shortened, which is enough to tell two apart
    const short = (await capture(p, ['login', 'status'])).out.match(/API key[^\n]* - (\S+)/)?.[1] ?? null
    return { key: short && `key:${short}`, workspace: null, label: `API key saved in Codex${short ? ` (${short})` : ''}`, plan: null, how: 'Uses an API key saved in Codex', stored: true }
  }
  return { key: account.type, workspace: null, label: `${account.type} credentials`, plan: null, how: `Uses ${account.type} credentials set up in Codex`, stored: false }
}

export async function astraStatus(settings: Settings): Promise<ProgramStatus> {
  const p = locate('codex')
  const base = { provider: 'codex' as const, label: 'OpenAI', executable: p?.display ?? null, source: p?.source ?? null, hasKey: !!getKey('codex'), model: settings.plannerProvider === 'codex' ? settings.plannerModel : settings.coderProvider === 'codex' ? settings.coderModel : '' }
  if (!p) return { ...base, installed: false, outdated: false, updateTo: null, version: null, session: null, problem: 'Codex, the program that connects to OpenAI, is not installed yet.' }
  const [v, session] = await Promise.all([capture(p, ['--version']), settings.codexAuth === 'apikey' ? keySession('codex') : codexSession()])
  const version = v.out.match(/\d+\.\d+\.\d+/)?.[0] ?? null, outdated = !!version && olderThan(version, integrations.codex.minimum)
  const problem = !version ? 'Codex is installed but does not start.' : outdated ? `Codex ${version} is too old for this version of Tandem.` : null
  return { ...base, installed: !!version, outdated, updateTo: p.source === 'tandem' && version !== integrations.codex.version ? integrations.codex.version : null, version, session, problem }
}
