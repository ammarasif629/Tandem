import path from 'node:path'
import { query } from '@anthropic-ai/claude-agent-sdk'
import { dataDir } from '../config.ts'
import { instructionsFor, schemas, type SchemaName } from '../prompts.ts'
import { AstraError, type AskPlanner } from './astra.ts'
import { cleanEnv, locate } from './process.ts'

/** Claude as the planner, under the same limits as Astra: no tools, no settings, an empty folder, schema-shaped replies. */
export const askClaudePlanner: AskPlanner = async o => {
  const program = locate('claude'); if (!program) throw new AstraError('unavailable', 'Claude Code was not found on this computer.')
  if (o.signal.aborted) throw new AstraError('aborted', 'Stopped')
  const abort = new AbortController(), started = Date.now(); let timedOut = false
  const onAbort = () => abort.abort(); o.signal.addEventListener('abort', onAbort, { once: true })
  const timer = setTimeout(() => { timedOut = true; abort.abort() }, o.settings.astraTimeoutSec * 1000)
  try {
    const run = query({ prompt: o.prompt, options: {
      cwd: path.join(dataDir, 'planner', 'empty'), pathToClaudeCodeExecutable: program.display, env: cleanEnv('claude'), abortController: abort, model: o.settings.plannerModel, effort: o.settings.plannerEffort,
      ...(o.threadId && { resume: o.threadId }), systemPrompt: instructionsFor(o.settings), tools: [], settingSources: [], strictMcpConfig: true, outputFormat: { type: 'json_schema', schema: schemas[o.schema as SchemaName] },
    } })
    for await (const m of run) if (m.type === 'result') {
      if (m.subtype !== 'success' || m.is_error) throw new AstraError('failed', m.subtype === 'success' ? m.result : m.errors.join('\n') || m.subtype)
      if (!m.structured_output) throw new AstraError('bad_output', 'The planner did not return a structured reply.')
      const u = m.usage, input = u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens
      return { data: m.structured_output as any, threadId: m.session_id, usage: { input, cached: u.cache_read_input_tokens, output: u.output_tokens }, cumulative: false, ms: Date.now() - started }
    }
    throw new AstraError('failed', 'Claude Code closed without answering.')
  } catch (e) {
    if (o.signal.aborted) throw new AstraError('aborted', 'Stopped')
    if (timedOut) throw new AstraError('timeout', `The planner did not answer within ${o.settings.astraTimeoutSec} seconds.`)
    if (e instanceof AstraError) throw e
    const why = (e as Error).message
    throw new AstraError(/No conversation found/i.test(why) ? 'thread_missing' : 'failed', why)
  } finally { clearTimeout(timer); o.signal.removeEventListener('abort', onAbort); abort.abort() }
}
