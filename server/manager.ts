import * as db from './db.ts'
import { emitUsage, post, setConversation } from './bus.ts'
import { askPlanner } from './adapters/index.ts'
import { AstraError, type AstraUsage } from './adapters/astra.ts'
import { buildProfile, renderProfile, retrieve } from './context/engine.ts'
import { ensureConnected } from './accounts.ts'
import { recentTalk } from './history.ts'
import { redact } from './context/secrets.ts'
import { clip, data, estimateTokens, type AstraReply, type SchemaName } from './prompts.ts'
import { namesFor, voice } from '../shared/names.ts'
import type { Conversation, Project, Settings } from '../shared/types.ts'

/**
 * Astra's side of a conversation: one Codex thread that is reused, sent only what changed since its last turn,
 * and replaced by a fresh thread seeded with a short summary once it grows past the configured size.
 */
interface ThreadState { cumulative?: AstraUsage; profileHash?: string; notesHash?: string; sent?: Record<string, string>; lastInput?: number }

export class Manager {
  #conv: string; #project: Project; #runId: string; #signal: AbortSignal; #settings: Settings
  #queue: Promise<unknown> = Promise.resolve()
  constructor(conv: string, project: Project, runId: string, signal: AbortSignal, settings: Settings) { this.#settings = settings; this.#conv = conv; this.#project = project; this.#runId = runId; this.#signal = signal }

  /** A thread handles one turn at a time, so calls line up. */
  ask<K extends SchemaName>(schema: K, body: string, opts: { query?: string } = {}): Promise<AstraReply[K]> {
    const job = this.#queue.then(() => this.#ask(schema, body, opts.query))
    this.#queue = job.catch(() => {})
    return job
  }

  async #ask<K extends SchemaName>(schema: K, body: string, query?: string): Promise<AstraReply[K]> {
    const settings = this.#settings, names = namesFor(settings), t = voice(names)
    const note = (text: string) => post(this.#conv, this.#runId, 'event', text, { names })
    await ensureConnected(settings.plannerProvider, true).catch(e => { throw new AstraError('unavailable', e.message) })
    let conv = db.getConversation(this.#conv)!, state = db.getAstraState(this.#conv) as ThreadState
    if (conv.astraThreadId && (state.lastInput ?? 0) > settings.astraRotateTokens) {
      note(t`Astra moved to a fresh thread with a summary of this conversation, to keep token use down.`)
      conv = setConversation(this.#conv, { astraThreadId: null, astraState: {} }); state = {}
    }
    for (let attempt = 1; ; attempt++) {
      const fresh = !conv.astraThreadId
      const { text, state: nextState, contextTokens } = await this.#compose(conv, state, body, query, fresh)
      try {
        const r = await askPlanner({ schema, prompt: text, threadId: conv.astraThreadId, settings, signal: this.#signal })
        // Codex reports totals for the whole thread, so there this turn is the difference from the last total.
        const before = fresh || !r.cumulative ? { input: 0, cached: 0, output: 0 } : state.cumulative ?? { input: 0, cached: 0, output: 0 }
        const d = (k: keyof AstraUsage) => Math.max(0, r.usage[k] - before[k])
        db.addUsage(this.#conv, this.#runId, 'astra', { input: d('input'), cacheRead: d('cached'), output: d('output') })
        if (contextTokens) db.addUsage(this.#conv, this.#runId, 'context_estimate', { input: contextTokens })
        setConversation(this.#conv, { astraThreadId: r.threadId, astraState: { ...nextState, ...(r.cumulative && { cumulative: r.usage }), lastInput: d('input') } })
        emitUsage(this.#conv)
        return r.data
      } catch (e) {
        if (!(e instanceof AstraError) || attempt >= 2) throw e
        if (e.kind === 'thread_missing') {
          note(t`Astra's earlier thread is no longer available. Starting a new one from the saved summary.`)
          conv = setConversation(this.#conv, { astraThreadId: null, astraState: {} }); state = {}
        } else if (e.kind === 'failed' && /not supported|usage limit|limit reached|credit balance|quota|unauthorized|invalid api key|incorrect api key|401|log ?in/i.test(e.message) || e.kind === 'aborted' || e.kind === 'unavailable') throw e
        else note(t`Astra had a problem and is trying again. ${e.message.slice(0, 300)}`)
      }
    }
  }

  /** Adds only the context this thread has not seen yet. */
  async #compose(conv: Conversation, state: ThreadState, body: string, query: string | undefined, fresh: boolean) {
    const parts: string[] = [], next: ThreadState = { ...state, sent: { ...state.sent } }
    if (query !== undefined || fresh) {
      const profile = await buildProfile(this.#project.path)
      if (profile.hash !== state.profileHash) {
        parts.push(data(fresh ? 'project' : 'project, updated from disk', renderProfile(this.#project.name, profile))); next.profileHash = profile.hash
      }
      const notes = renderNotes(this.#project.id)
      if (notes !== (state.notesHash ?? '')) { parts.push(data('remembered project notes', notes || '(none)')); next.notesHash = notes }
      if (fresh && conv.summary) parts.push(data('conversation so far', conv.summary))
      const talk = fresh && recentTalk(this.#conv, this.#runId, 4000, 700)
      if (talk) parts.push(data('latest messages before this one', talk))
    }
    if (query) {
      const found = (await retrieve(this.#project.path, query, this.#settings.contextFiles)).filter(s => next.sent![s.path] !== s.hash)
      for (const s of found) { parts.push(data(`${s.path} from line ${s.startLine}`, s.text)); next.sent![s.path] = s.hash }
    }
    const context = parts.join('\n\n')
    return { text: redact(context ? `${body}\n\nCONTEXT\n${context}` : body), state: next, contextTokens: estimateTokens(context) }
  }
}

export function renderNotes(projectId: string): string {
  const notes = db.listNotes(projectId)
  const section = (title: string, kind: string, max: number) => {
    const n = notes.filter(n => n.kind === kind && !n.done).slice(0, max)
    return n.length ? `${title}:\n${n.map(x => `- ${x.text}`).join('\n')}` : ''
  }
  return [section('User preferences', 'preference', 15), section('Decisions', 'decision', 15), section('Known limitations', 'limitation', 10), section('Open tasks', 'task', 10)].filter(Boolean).join('\n')
}

export const refineBody = (message: string, extra = '') => `TASK: REFINE\n${extra}User's message:\n${message}`
export const answerBody = (questions: { question: string; options?: { label: string; description?: string }[]; multiSelect?: boolean }[]) =>
  `TASK: ANSWER\n${data('question from the engineer', questions.map(q => `${q.question}${q.multiSelect ? ' (several may be chosen)' : ''}\n${(q.options ?? []).map(o => `- ${o.label}: ${o.description ?? ''}`).join('\n')}`).join('\n\n'))}\nCopy each question's text exactly into "question".`
export const reviewBody = (request: string, finalText: string, activity: string) =>
  `TASK: REVIEW\nWhat the user asked for: ${clip(request, 1200)}\n\n${data('the engineer\'s message', clip(finalText || '(no text)', 6000))}\n\n${data('activity record', activity)}`
