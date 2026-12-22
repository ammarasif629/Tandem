import { randomUUID } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import type { CanUseTool, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import * as db from './db.ts'
import { bus, emitUsage, emit, patch, post, setConversation } from './bus.ts'
import { getSettings, limitMargin } from './config.ts'
import { openCoder } from './adapters/index.ts'
import type { ClaudeEvent, ClaudeSession, UsageLimit } from './adapters/claude.ts'
import { AstraError } from './adapters/astra.ts'
import { Manager, answerBody, refineBody, renderNotes, reviewBody } from './manager.ts'
import { redact } from './context/secrets.ts'
import { estimateTokens } from './prompts.ts'
import { namesFor, voice, type Names } from '../shared/names.ts'
import { judge } from './policy.ts'
import { Conflict, canMove, isActive } from './state.ts'
import { accountId, ensureConnected } from './accounts.ts'
import { keepAwake } from './awake.ts'
import { recentTalk } from './history.ts'
import type { Activity, Conversation, MessageKind, Mode, Pause, Project, ProviderId, RunState, Settings } from '../shared/types.ts'

class Stopped extends Error {}
class RunFailed extends Error {}
/** The coding AI ran out of usage. The run ends, and the conversation waits for you or for the reset. */
class LimitReached extends Error { limit: UsageLimit; constructor(limit: UsageLimit, message: string) { super(message); this.limit = limit } }

type Answer =
  | { action: 'approve'; text?: string }                      // prompt review
  | { action: 'allow' | 'allow_similar' }                     // permission
  | { action: 'deny'; text?: string }
  | { action: 'answer'; text?: string; answers?: Record<string, string> }
  | { action: 'finish' | 'cancel' }
  | { action: 'switch' | 'wait' | 'stop' }                    // usage limit
interface Pending { type: 'prompt' | 'permission' | 'question'; resolve: (a: Answer) => void }
interface Turn { ok: boolean; text: string; error: string; stopReason: string | null; limit?: UsageLimit }

const allowedActions: Record<Pending['type'], Answer['action'][]> = { prompt: ['approve', 'cancel'], permission: ['allow', 'allow_similar', 'deny'], question: ['answer', 'finish'] }

const runs = new Map<string, Run>()
export const rateLimits = new Map<string, { name: string; utilization: number; resetsAt: number }>()

export { Conflict }

class Run {
  id = randomUUID()
  /** Fixed when the run starts, so a change in Settings applies from your next message. */
  settings: Settings
  names: Names
  /** Fixed wording with whoever fills each role named in it. */
  t: ReturnType<typeof voice>
  /** Continued by itself after a usage limit, so nobody may be at the computer. */
  unattended = false
  cid: string; project: Project; mode: Mode; monitor: boolean; request: string
  abort = new AbortController()
  manager: Manager
  pending = new Map<string, Pending>()
  astraBusy = 0
  claude: ClaudeSession | null = null
  #turn: { resolve: (t: Turn) => void; reject: (e: Error) => void } | null = null
  #text: { id: string; text: string; saved: number } | null = null
  #lastText: string | null = null
  #tools = new Map<string, { messageId: string; name: string; input: Record<string, any>; started: number }>()
  #files = new Set<string>(); #commands: { command: string; ok: boolean; output: string }[] = []; #denied: string[] = []; #answered: string[] = []
  #tasks: { type: string; description: string }[] = []
  #lastActivity = Date.now()
  #gotResult = false
  #autoReplies = 0; #replies = new Set<string>()
  started = Date.now()
  /** What to tell the user about sessions that had to start again, once their message is posted. */
  notices: string[] = []

  constructor(cid: string, project: Project, mode: Mode, monitor: boolean, request: string, settings: Settings) {
    this.settings = settings; this.names = namesFor(settings); this.t = voice(this.names)
    this.cid = cid; this.project = project; this.mode = mode; this.monitor = monitor; this.request = request
    this.manager = new Manager(cid, project, this.id, this.abort.signal, this.settings)
  }

  get state() { return db.getConversation(this.cid)!.state }
  move(to: RunState) {
    const from = this.state
    if (from === to) return
    if (!canMove(from, to)) throw new Error(`Invalid state change: ${from} to ${to}`)
    setConversation(this.cid, { state: to })
  }
  post(kind: MessageKind, text: string, meta: Record<string, any> = {}) { return post(this.cid, this.id, kind, text, { ...meta, names: this.names }) }
  event(text: string, meta = {}) { return this.post('event', text, meta) }
  check() { if (this.abort.signal.aborted) throw new Stopped() }

  uses(id: ProviderId) { return this.settings.coderProvider === id || (this.settings.plannerProvider === id && (this.mode !== 'direct' || this.monitor)) }
  /** What signing out of a provider would interrupt. */
  doing(id: ProviderId): string {
    if (this.pending.size) return 'waiting for your answer'
    if (this.astraBusy || ['ANALYZING', 'REFINING'].includes(this.state)) return this.settings.plannerProvider === id ? 'an AI request is in progress' : 'work that needs this account next is in progress'
    return this.settings.coderProvider === id ? `a ${this.names.coder} coding task is running` : 'work that needs this account next is in progress'
  }

  /** While Claude has the turn, the visible state follows whoever is being waited for. */
  settle() {
    if (this.abort.signal.aborted) return
    const types = [...this.pending.values()].map(p => p.type)
    this.move(types.includes('permission') || types.includes('prompt') ? 'WAITING_FOR_APPROVAL' : types.includes('question') ? 'WAITING_FOR_USER' : this.astraBusy ? 'ASTRA_REVIEWING' : 'CLAUDE_EXECUTING')
  }

  /** Shows a card and waits, for as long as it takes, for the user. */
  async waitForUser(type: Pending['type'], text: string, meta: Record<string, any>, state?: RunState): Promise<Answer> {
    this.check()
    const m = this.post('decision', text, { ...meta, type, status: 'pending' })
    let onAbort = () => {}
    try {
      const answer = await new Promise<Answer>((resolve, reject) => {
        onAbort = () => reject(new Stopped())
        this.abort.signal.addEventListener('abort', onAbort, { once: true })
        this.pending.set(m.id, { type, resolve })
        state ? this.move(state) : this.settle()
      })
      const said = 'text' in answer && answer.text ? answer.text : 'answers' in answer && answer.answers ? Object.values(answer.answers).join('\n') : ''
      patch(m.id, undefined, { status: 'answered', action: answer.action, answer: type === 'prompt' ? '' : said })
      return answer
    } catch (e) { patch(m.id, undefined, { status: 'expired' }); throw e }
    finally { this.pending.delete(m.id); this.abort.signal.removeEventListener('abort', onAbort); this.#lastActivity = Date.now() }
  }

  async withAstra<T>(fn: () => Promise<T>): Promise<T> {
    this.astraBusy++
    try { return await fn() }
    catch (e) { if (e instanceof AstraError && e.kind === 'aborted') throw new Stopped(); throw e }
    finally { this.astraBusy--; this.#lastActivity = Date.now() }
  }

  // ---------------------------------------------------------------- step 1: understand

  /** Returns the prompt for Claude, or null when Astra dealt with the message itself. */
  async prepare(): Promise<string | null> {
    db.addUsage(this.cid, this.id, 'prompt_estimate', { input: estimateTokens(this.request) }); emitUsage(this.cid)
    if (this.mode === 'direct') {
      if (db.getConversation(this.cid)!.title === 'New conversation') setConversation(this.cid, { title: this.request.replace(/\s+/g, ' ').slice(0, 60) })
      return this.request
    }
    this.move('ANALYZING')
    const settings = this.settings
    if (redact(this.request) !== this.request) this.event(this.t`Your message contains something that looks like a credential. It was removed before the message went to Astra, so Claude will not receive it either.`)
    let body = refineBody(this.request), asked = 0
    while (true) {
      this.check(); this.move('REFINING')
      const r = await this.withAstra(() => this.manager.ask('refine', body, { query: this.request }))
      this.check()
      if (r.title.trim() && db.getConversation(this.cid)!.title === 'New conversation') setConversation(this.cid, { title: r.title.trim().slice(0, 80) })

      if (r.action === 'answer' && r.direct_answer.trim()) {
        this.post('astra', r.direct_answer, { to: 'user' }); return null
      }
      if (r.action === 'ask_user' && r.question.text.trim() && asked < settings.maxClarifyingRounds) {
        asked++
        const a = await this.waitForUser('question', r.question.text, { from: 'astra', options: r.question.options, understanding: r.understanding, canFinish: true }, 'WAITING_FOR_USER')
        if (a.action === 'finish') return null
        const said = a.action === 'answer' ? a.text ?? '' : ''
        this.request += `\n(You asked: ${r.question.text} The user answered: ${said})`
        body = refineBody(said, `This answers your question "${r.question.text}". Now refine the original request.\n`)
        continue
      }
      let prompt = r.prompt.trim() || this.request
      const m = this.post('refined', prompt, { original: this.request, understanding: r.understanding, assumptions: r.assumptions, files: r.relevant_files, status: 'ready' })
      if (this.mode === 'review') {
        const a = await this.waitForUser('prompt', this.t`Review the prompt before it goes to Claude.`, { prompt, refinedId: m.id }, 'WAITING_FOR_APPROVAL')
        if (a.action !== 'approve') { patch(m.id, undefined, { status: 'cancelled' }); return null }
        if (a.text?.trim() && a.text.trim() !== prompt) { prompt = a.text.trim(); this.request = `${prompt}\n(The user wrote this themselves, replacing your draft. It is the whole request, even where it differs from their first message.)`; patch(m.id, prompt, { edited: true, astraVersion: r.prompt }) }
      }
      patch(m.id, undefined, { status: 'forwarded' })
      return prompt
    }
  }

  // ---------------------------------------------------------------- step 2: Claude works

  canUseTool: CanUseTool = async (tool, input, opts) => {
    try {
      if (tool === 'AskUserQuestion') return { behavior: 'allow', updatedInput: { ...input, answers: await this.answerQuestions(input as any) } }
      const verdict = judge(tool, input, { root: this.project.path, trusted: this.project.trusted, routineCommands: this.settings.routineCommands })
      const known = this.#tools.get(opts.toolUseID)
      if (verdict.allow) { if (known) patch(known.messageId, undefined, { approvedBy: 'policy', approvalReason: verdict.reason }); return { behavior: 'allow', updatedInput: input } }

      // "Allow similar" reuses the narrow rule Claude Code itself suggests, and is not offered for risky actions.
      const rules = verdict.risks.length ? [] : (opts.suggestions ?? []).flatMap(s => s.type === 'addRules' && s.behavior === 'allow' ? s.rules : [])
      const labels = rules.map(r => r.ruleContent ? `${r.toolName}(${r.ruleContent})` : r.toolName)
      const a = await this.waitForUser('permission', verdict.reason, { tool, input: clipInput(input), risks: verdict.risks, rules: labels, category: 'D' })
      this.settle()
      if (a.action === 'allow_similar' && rules.length) {
        setConversation(this.cid, { grants: [...new Set([...db.getGrants(this.cid), ...labels])] })
        const updatedPermissions: PermissionUpdate[] = [{ type: 'addRules', rules, behavior: 'allow', destination: 'session' }]
        return { behavior: 'allow', updatedInput: input, updatedPermissions }
      }
      if (a.action === 'allow' || a.action === 'allow_similar') return { behavior: 'allow', updatedInput: input }
      const why = a.action === 'deny' && a.text?.trim()
      this.#denied.push(`${describeTool(tool, input)}${why ? ` (they said: ${why})` : ''}`)
      return { behavior: 'deny', message: `The user declined this action.${why ? ` They said: ${why}` : ''} Do not attempt the same result another way.` }
    } catch (e) {
      if (!(e instanceof Stopped)) this.event(`Permission handling failed, so the action was refused. ${(e as Error).message}`)
      return { behavior: 'deny', message: 'The run was stopped.' }
    }
  }

  async answerQuestions(input: { questions: { question: string; header?: string; options?: { label: string; description?: string }[]; multiSelect?: boolean }[] }): Promise<Record<string, string>> {
    const text = input.questions.map(q => q.question).join('\n\n')
    let category = 'C', reasoning = ''
    if (this.monitor && this.#autoReplies < this.settings.maxAutoReplies) {
      try {
        const r = await this.withAstra(() => { this.settle(); return this.manager.ask('answer', answerBody(input.questions)) })
        this.check(); category = r.category; reasoning = r.reasoning
        const answers = Object.fromEntries(input.questions.map((q, i) => [q.question, (r.answers.find(a => a.question.trim() === q.question.trim()) ?? r.answers[i])?.answer ?? '']))
        // Escalation is enforced here too: a C or D label always reaches the user, whatever "decision" says.
        if (r.decision === 'answer' && (category === 'A' || category === 'B') && Object.values(answers).every(a => a.trim())) {
          this.#autoReplies++
          this.post('astra', Object.values(answers).join('\n\n'), { to: 'claude', question: text, category, reasoning, via: 'question' })
          this.settle(); return answers
        }
      } catch (e) {
        if (e instanceof Stopped) throw e
        this.event(this.t`Astra couldn't answer Claude's question, so it comes to you. ${(e as Error).message}`)
      }
    } else if (this.monitor) this.event(this.t`Astra reached its automatic reply limit for this request, so this question comes to you.`)
    const a = await this.waitForUser('question', text, { from: 'claude', questions: input.questions, category, reasoning })
    this.settle()
    const given = a.action === 'answer' ? a : null
    const answers = Object.fromEntries(input.questions.map(q => [q.question, given?.answers?.[q.question]?.trim() || given?.text?.trim() || 'No preference; use your judgement.']))
    // Astra took no part in this exchange, so its review needs to be told, or it would ask again.
    for (const [q, said] of Object.entries(answers)) this.#answered.push(`"${q}" Answer: "${said}"`)
    return answers
  }

  onClaude = (e: ClaudeEvent) => {
    this.#lastActivity = Date.now()
    switch (e.type) {
      case 'init': if (db.getConversation(this.cid)!.claudeSessionId !== e.sessionId) setConversation(this.cid, { claudeSessionId: e.sessionId }); break
      case 'text_start': { const m = this.post('claude', '', { status: 'streaming' }); this.#text = { id: m.id, text: '', saved: Date.now() }; break }
      case 'text_delta':
        if (!this.#text) break
        this.#text.text += e.text
        emit({ type: 'delta', conversationId: this.cid, messageId: this.#text.id, text: e.text })
        if (Date.now() - this.#text.saved > 1000) { db.updateMessage(this.#text.id, this.#text.text); this.#text.saved = Date.now() }
        break
      case 'text_end': this.closeText('done'); break
      case 'tool_start': {
        if (e.name === 'AskUserQuestion') break // shown as a question instead
        const m = this.post('tool', redact(describeTool(e.name, e.input)), { tool: e.name, input: clipInput(e.input), status: 'running', nested: e.nested })
        this.#tools.set(e.id, { messageId: m.id, name: e.name, input: e.input, started: Date.now() }); break
      }
      case 'tool_end': {
        const t = this.#tools.get(e.id); if (!t) break
        this.#tools.delete(e.id)
        patch(t.messageId, undefined, { status: e.isError ? 'error' : 'done', output: redact(e.output.length > 12_000 ? `${e.output.slice(0, 4000)}\n… output shortened …\n${e.output.slice(-8000)}` : e.output), ms: Date.now() - t.started })
        if (['Write', 'Edit', 'Delete', 'NotebookEdit'].includes(t.name) && !e.isError) this.#files.add(path.relative(this.project.path, String(t.input.file_path ?? t.input.notebook_path)).replaceAll('\\', '/'))
        if (['Bash', 'PowerShell'].includes(t.name)) this.#commands.push({ command: String(t.input.command), ok: !e.isError, output: e.output })
        break
      }
      case 'notice': this.event(e.text); break
      case 'rate_limit': for (const w of e.windows) rateLimits.set(w.name, w); break
      case 'tasks': this.#tasks = e.tasks; break
      case 'result':
        this.closeText('done')
        db.addUsage(this.cid, this.id, 'claude', { ...e.usage, cost: db.claudeCostSince(this.cid, e.sessionCost) }); emitUsage(this.cid); this.#gotResult = true
        // Claude continues by itself when a background agent reports back, so that is not the end of the turn.
        if (e.ok && this.#tasks.some(t => /agent/.test(t.type))) { this.event(this.t`Claude is waiting for its background agents.`); break }
        this.#turn?.resolve(e); this.#turn = null; break
      case 'closed':
        this.closeText('interrupted')
        this.#turn?.reject(new RunFailed(e.error ?? this.t`Claude Code closed before finishing its turn.`)); this.#turn = null; this.claude = null; break
    }
  }
  closeText(status: string) {
    if (!this.#text) return
    if (this.#text.text.trim()) { patch(this.#text.id, this.#text.text, { status }); this.#lastText = this.#text.id }
    else patch(this.#text.id, '', { status: 'empty' })
    this.#text = null
  }

  /** Carries earlier work into a fresh session: the summary, the files changed so far, and the latest messages. */
  handoff(prompt: string): string {
    const all = db.listMessages(this.cid).filter(m => m.runId !== this.id), talk = recentTalk(this.cid, this.id, 10_000)
    if (!talk) return prompt
    // An unfinished run has no completion message, so its edits are read from the tools it used.
    const edited = (m: typeof all[number]) => m.kind === 'tool' && m.meta.status === 'done' && ['Write', 'Edit', 'Delete'].includes(m.meta.tool) && m.meta.input?.file_path ? [path.relative(this.project.path, m.meta.input.file_path).replaceAll('\\', '/')] : []
    const files = [...new Set(all.flatMap(m => m.kind === 'completion' ? m.meta.files as string[] ?? [] : edited(m)))].slice(-40), summary = db.getConversation(this.cid)!.summary, notes = renderNotes(this.project.id)
    const earlier = [summary && `Summary: ${summary}`, files.length && `Files changed: ${files.join(', ')}`, notes && `Remembered about this project:\n${notes}`, `Latest messages:\n${talk}`].filter(Boolean).join('\n')
    return `Earlier in this conversation, for reference:\n${redact(earlier)}\n\nWhat to do now:\n${prompt}`
  }

  async claudeTurn(prompt: string): Promise<Turn> {
    await ensureConnected(this.settings.coderProvider, true)
    this.check(); this.move('FORWARDING_TO_CLAUDE')
    const resumeId = db.getConversation(this.cid)!.claudeSessionId
    const attempt = (sessionId: string | null, text: string) => new Promise<Turn>((resolve, reject) => {
      this.#turn = { resolve, reject }
      this.#lastActivity = Date.now()
      this.claude ??= openCoder({ cwd: this.project.path, sessionId, trusted: this.project.trusted, grants: db.getGrants(this.cid), settings: this.settings, canUseTool: this.canUseTool, onEvent: this.onClaude })
      this.#gotResult = false; this.claude.send(text); this.move('CLAUDE_EXECUTING')
    })
    const limit = this.settings.claudeIdleTimeoutMin * 60_000
    const watchdog = setInterval(() => {
      if (!this.pending.size && !this.astraBusy && Date.now() - this.#lastActivity > limit) {
        this.#turn?.reject(new RunFailed(this.t`Claude sent nothing for ${limit / 60_000} minutes, so the run was stopped. You can resume it.`)); this.#turn = null
      }
    }, 5000)
    const onAbort = () => { this.#turn?.reject(new Stopped()); this.#turn = null }
    this.abort.signal.addEventListener('abort', onAbort, { once: true })
    try {
      // A new session in a conversation that already has history: after a provider change, or after a direct answer.
      return await attempt(resumeId, resumeId ? prompt : this.handoff(prompt))
    } catch (e) {
      if (!(e instanceof RunFailed) || !resumeId || !/No conversation found|session.*not found|no rollout found|thread.*not found/i.test(e.message)) throw e
      this.event(this.t`Claude's earlier session no longer exists. Starting a new one with a summary of this conversation.`)
      setConversation(this.cid, { claudeSessionId: null, claudeCost: 0 }); this.claude = null
      return await attempt(null, this.handoff(prompt))
    } finally { clearInterval(watchdog); this.abort.signal.removeEventListener('abort', onAbort) }
  }

  // ---------------------------------------------------------------- step 3: review, reply, or finish

  activity(): string {
    const c = this.#commands.slice(-12).map(c => `${c.ok ? 'ok    ' : 'FAILED'} ${c.command.replace(/\s+/g, ' ').slice(0, 160)}${c.ok ? '' : `\n       ${c.output.trim().slice(-300)}`}`)
    return [
      `Files changed: ${[...this.#files].slice(0, 40).join(', ') || 'none'}`, c.length ? `Commands:\n${c.join('\n')}` : 'Commands: none',
      this.#answered.length && `Claude asked the user, who has already answered:\n${this.#answered.join('\n')}`,
      this.#denied.length && `Declined by the user, which settles it, so don't ask about it again: ${this.#denied.join('; ')}`, this.#tasks.length && `Still running in the background: ${this.#tasks.map(t => t.description).join('; ')}`,
    ].filter(Boolean).join('\n')
  }

  complete(note: string, reviewed: boolean) {
    if (this.#lastText) patch(this.#lastText, undefined, { final: true })
    this.post('completion', note, {
      reviewed, files: [...this.#files], commands: this.#commands.length, failedCommands: this.#commands.filter(c => !c.ok).length, denied: this.#denied,
      background: this.#tasks.map(t => t.description), autoReplies: this.#autoReplies, ms: Date.now() - this.started, usage: db.getUsage(this.cid, this.id),
    })
    this.move('COMPLETED')
  }

  async execute(preset?: string) {
    let prompt = preset ?? await this.prepare()
    if (prompt === null) { this.check(); this.move('COMPLETED'); return }
    while (true) {
      const turn = await this.claudeTurn(prompt)
      this.check()
      if (turn.limit) throw new LimitReached(turn.limit, turn.error)
      if (!turn.ok) throw new RunFailed(turn.error || this.t`Claude Code reported an error.`)
      if (turn.stopReason === 'refusal') this.event(this.t`Claude declined part of this request.`)
      if (!this.monitor) return this.complete(this.t`Claude ended its turn. Astra is not monitoring this conversation, so nobody has checked the result.`, false)

      let r
      try {
        r = await this.withAstra(() => { this.settle(); return this.manager.ask('review', reviewBody(this.request, turn.text, this.activity())) })
      } catch (e) {
        if (e instanceof Stopped) throw e
        this.event(this.t`Astra couldn't review the result. ${(e as Error).message}`)
        return this.complete(this.t`Claude ended its turn. Astra could not review the result, so check it yourself.`, false)
      }
      this.check(); this.remember(r.summary, r.context)
      if (r.verdict === 'complete') return this.complete(r.completion_note, true)

      const settings = this.settings, key = r.reply.trim().toLowerCase()
      let question = r.question.text.trim() || r.completion_note || r.reply, options = r.question.options, why = ''
      if (r.verdict === 'reply' && key && r.category !== 'C' && r.category !== 'D') {
        if (this.#autoReplies < settings.maxAutoReplies && !this.#replies.has(key)) {
          this.#autoReplies++; this.#replies.add(key)
          this.post('astra', r.reply, { to: 'claude', category: r.category, via: 'review' })
          prompt = r.reply; continue
        }
        why = this.#replies.has(key) ? this.t`Astra was about to repeat itself, so it stopped to check with you.` : this.t`Astra has replied ${this.#autoReplies} times, which is your limit for one request.`
        question = this.t`Astra wants to tell Claude: "${r.reply}" How should this continue?`; options = [this.t`Send that to Claude`]
      }
      const a = await this.waitForUser('question', question, { from: 'astra', options, category: r.category, reasoning: why, canFinish: true }, 'WAITING_FOR_USER')
      if (a.action !== 'answer') return this.complete('You ended this request here.', false)
      const said = a.text?.trim() || 'Use your judgement.'
      this.#autoReplies = 0; this.#replies.clear()
      prompt = why && said === this.t`Send that to Claude` ? r.reply : `The user was asked: ${question}\nThe user's answer: ${said}`
    }
  }

  remember(summary: string, c: { decisions: string[]; limitations: string[]; tasks_open: string[]; tasks_done: string[]; preferences: string[] }) {
    if (summary.trim()) setConversation(this.cid, { summary: redact(summary).slice(0, 1500) })
    const pid = this.project.id, before = JSON.stringify(db.listNotes(pid))
    for (const t of c.decisions.slice(0, 5)) db.addNote(pid, 'decision', redact(t), 'astra')
    for (const t of c.limitations.slice(0, 5)) db.addNote(pid, 'limitation', redact(t), 'astra')
    for (const t of c.tasks_open.slice(0, 5)) db.addNote(pid, 'task', redact(t), 'astra')
    for (const t of c.preferences.slice(0, 5)) db.addNote(pid, 'preference', redact(t), 'astra')
    for (const t of c.tasks_done) { const n = db.listNotes(pid).find(n => n.kind === 'task' && !n.done && n.text.toLowerCase() === t.trim().toLowerCase()); if (n) db.setNoteDone(n.id, true) }
    if (JSON.stringify(db.listNotes(pid)) !== before) emit({ type: 'notes', projectId: pid })
  }

  /** Asks what to do about a usage limit. The timer starts right away, so work continues even if nobody answers. */
  async pause(limit: UsageLimit) {
    const now = Date.now(), known = !!limit.resetsAt && limit.resetsAt > now, at = known ? limit.resetsAt! + limitMargin : now + retryUnknown
    const s = this.settings, old = db.getConversation(this.cid)!.pause, both = old?.status === 'switched' && old.provider !== s.coderProvider ? old : null
    const next: Omit<Pause, 'messageId'> = both
      ? { ...both, status: 'waiting', resumeAt: Math.min(at, both.coderUntil), with: at < both.coderUntil ? 'planner' : 'coder' }
      : { status: 'waiting', provider: s.coderProvider, model: s.coderModel, coderUntil: at, resumeAt: at, with: 'coder' }
    // Another model of the same provider usually shares the limit, so switching is offered only to the other provider.
    const free = !both && s.plannerProvider !== s.coderProvider && await ensureConnected(s.plannerProvider).then(() => true, () => false)
    const m = this.post('decision', this.t`Claude has reached its usage limit.`, {
      type: 'limit', status: 'pending', known: known || !!both, resumeAt: next.resumeAt, awake: next.resumeAt - now < awakeLimit,
      switchTo: free ? { name: coderName(s.plannerProvider), model: s.plannerModel } : null, resumeWith: coderName(next.with === 'planner' ? s.coderProvider : next.provider),
    })
    setConversation(this.cid, { pause: { ...next, messageId: m.id } })
  }

  async drive(preset?: string) {
    try { await this.execute(preset) }
    catch (e) {
      const stopped = e instanceof Stopped || this.abort.signal.aborted
      this.closeText('interrupted')
      if (stopped && this.claude) {
        await this.claude.interrupt()
        for (let i = 0; i < 20 && !this.#gotResult; i++) await new Promise(r => setTimeout(r, 100)) // the interrupted turn still reports its tokens
      }
      for (const t of this.#tools.values()) patch(t.messageId, undefined, { status: 'interrupted' })
      if (stopped) this.event('You stopped this run.')
      else if (e instanceof LimitReached) await this.pause(e.limit)
      else {
        const astra = e instanceof AstraError
        this.post('error', (e as Error).message, { source: astra ? 'astra' : 'claude', canSendDirect: astra && !db.getConversation(this.cid)!.claudeSessionId })
      }
      this.move(stopped || e instanceof LimitReached ? 'INTERRUPTED' : 'FAILED')
    } finally {
      if (!this.abort.signal.aborted) this.abort.abort() // releases any card or call still waiting
      this.claude?.close(); this.claude = null
      runs.delete(this.cid)
      bus.emit('run-ended') // a sign-out that waited for this comes before queued messages
      void drainQueue(this.cid)
    }
  }
}

function clipInput(input: Record<string, any>) {
  return Object.fromEntries(Object.entries(input).map(([k, v]) => [k, typeof v === 'string' ? redact(v.length > 6000 ? `${v.slice(0, 6000)}\n… ${v.length - 6000} more characters` : v) : v]))
}
function describeTool(name: string, i: Record<string, any>): string {
  const s = i.command ?? i.file_path ?? i.notebook_path ?? i.pattern ?? i.url ?? i.query ?? i.description ?? i.skill ?? ''
  return `${name} ${String(s).replace(/\s+/g, ' ').slice(0, 240)}`.trim()
}

// -------------------------------------------------------------------- public API

const coderName = (id: ProviderId) => id === 'codex' ? 'Codex' : 'Claude'
/** The settings a conversation runs with. During a limit you chose to bridge, the planning AI also codes, until the reset or until you choose other models. */
function settingsFor(p: Pause | null): Settings {
  const s = getSettings()
  if (p?.status !== 'switched' || Date.now() >= p.coderUntil || s.coderProvider !== p.provider || s.coderModel !== p.model || s.plannerProvider === p.provider) return s
  return { ...s, coderProvider: s.plannerProvider, coderModel: s.plannerModel, coderEffort: 'default' }
}

function begin(cid: string, request: string, opts: { mode?: Mode; preset?: string } = {}) {
  const conv = db.getConversation(cid)!, project = db.getProject(conv.projectId)!
  if (!fs.existsSync(project.path)) throw new Conflict(`The project folder no longer exists: ${project.path}`)
  for (const r of runs.values()) if (r.project.id === project.id) throw new Conflict('Another conversation is already working in this project. Wait for it to finish or stop it first.')
  const mode = opts.mode ?? conv.mode
  const run = new Run(cid, project, mode, mode === 'direct' ? conv.monitor : true, request, settingsFor(conv.pause))
  // Sessions can't move between providers, so each starts fresh and receives a summary. Nothing is lost from the conversation itself.
  const { coderProvider, plannerProvider } = run.settings
  if (conv.coderProvider !== coderProvider) setConversation(cid, { coderProvider, claudeSessionId: null, claudeCost: 0, grants: [] })
  if (conv.plannerProvider !== plannerProvider) setConversation(cid, { plannerProvider, astraThreadId: null, astraState: {} })
  // Nor between accounts: a session made with one account is never assumed to be open to another.
  const had = db.getAccounts(cid), coder = accountId(coderProvider), planner = accountId(plannerProvider)
  if (coder && had.coder !== coder) {
    if (conv.claudeSessionId && conv.coderProvider === coderProvider) run.notices.push(run.t`Claude is using a different account than before. It starts a new session from this conversation's saved history.`)
    setConversation(cid, { coderAccount: coder, claudeSessionId: null, claudeCost: 0 })
  }
  if (planner && had.planner !== planner) {
    if (conv.astraThreadId && conv.plannerProvider === plannerProvider) run.notices.push(run.t`Astra is using a different account than before. It starts a new thread from this conversation's saved history.`)
    setConversation(cid, { plannerAccount: planner, astraThreadId: null, astraState: {} })
  }
  if (conv.pause?.status === 'waiting') { patch(conv.pause.messageId, undefined, { status: 'answered', action: 'resumed' }); setConversation(cid, { pause: null }) }
  else if (conv.pause && run.settings.coderProvider === getSettings().coderProvider) { // the limit has reset, or you chose other models since
    if (conv.pause.provider === run.settings.coderProvider && Date.now() >= conv.pause.coderUntil) run.notices.push(run.t`Claude's usage limit should have reset, so it does the coding again.`)
    setConversation(cid, { pause: null })
  }
  runs.set(cid, run)
  return run
}

/** Refuses to start without the accounts a request needs, before anything is stored. In direct mode the planner only assists, so it may be missing. */
async function checkAccounts(conv: Conversation, mode = conv.mode, s = settingsFor(conv.pause)) {
  for (const id of new Set([s.coderProvider, ...(mode === 'direct' ? [] : [s.plannerProvider])])) await ensureConnected(id)
}
/** Hands a message to a run that is already going. False when there is none. */
function join(cid: string, text: string): boolean {
  const active = runs.get(cid)
  if (!active) {
    const c = db.getConversation(cid)!; if (c.pause?.status !== 'waiting') return false
    setConversation(cid, { queue: [...c.queue, text] }); return true // it follows once the paused work is done
  }
  const q = [...active.pending.values()].find(p => p.type === 'question')
  if (q) { active.post('user', text, { reply: true }); q.resolve({ action: 'answer', text }) }
  else setConversation(cid, { queue: [...db.getConversation(cid)!.queue, text] })
  return true
}
function start(cid: string, text: string) {
  const run = begin(cid, text)
  run.post('user', text, { mode: run.mode }); for (const n of run.notices) run.event(n)
  void run.drive()
}
export async function send(cid: string, text: string) {
  if (join(cid, text)) return
  await checkAccounts(db.getConversation(cid)!)
  if (!join(cid, text)) start(cid, text) // another message may have started a run during the check
}

/** Continues after a stop, crash or error, reusing Claude's saved session when there is one. */
export async function resume(cid: string, direct = false) {
  await checkAccounts(db.getConversation(cid)!, direct ? 'direct' : undefined)
  if (runs.has(cid)) throw new Conflict('This conversation is already running.')
  const { lastUser, reached, preset } = unfinished(cid)
  const run = begin(cid, lastUser.text, direct ? { mode: 'direct' } : {})
  run.event(reached ? run.t`Resuming where Claude left off.` : direct ? run.t`Sending your message straight to Claude.` : 'Trying again.'); for (const n of run.notices) run.event(n)
  void run.drive(reached ? preset : undefined)
}
/** What was being worked on, over every attempt since your last message. */
function unfinished(cid: string) {
  const messages = db.listMessages(cid), at = messages.findLastIndex(m => m.kind === 'user' && !m.meta.reply)
  if (at < 0) throw new Conflict('There is nothing to resume.')
  const lastUser = messages[at], since = messages.slice(at), reached = since.some(m => m.kind === 'tool' || m.kind === 'claude' && !!m.text.trim())
  const sent = since.findLast(m => m.kind === 'refined' && m.meta.status === 'forwarded')?.text ?? lastUser.text
  return { lastUser, reached, preset: reached ? `The previous run stopped before it finished. Check the current state of the files, then continue this task:\n\n${sent}` : sent }
}

// ---- usage limits
const retryUnknown = 30 * 60_000, retryBlocked = 2 * 60_000, awakeLimit = 6 * 3_600_000

/** Goes on with paused work, either with the coding AI or with the planning AI in its place. Nothing changes if it can't start. */
async function continuePaused(cid: string, who: Pause['with'], action: 'switch' | 'continued') {
  const conv = db.getConversation(cid)!, paused = conv.pause!, next: Pause | null = who === 'planner' ? { ...paused, status: 'switched' } : null
  await checkAccounts(conv, undefined, settingsFor(next))
  const now = db.getConversation(cid)?.pause
  if (runs.has(cid) || now?.messageId !== paused.messageId || now.status !== 'waiting') throw new Conflict('This has already continued.')
  const { lastUser, preset } = unfinished(cid)
  let run: Run
  setConversation(cid, { pause: next })
  try { run = begin(cid, lastUser.text) } catch (e) { setConversation(cid, { pause: paused }); throw e }
  patch(paused.messageId, undefined, { status: 'answered', action })
  run.unattended = action === 'continued'
  run.event(action === 'switch' ? `${run.names.coder} (${run.settings.coderModel}) takes over the coding until ${coderName(paused.provider)}'s limit resets.` : 'The usage limit should have reset. Continuing by itself.')
  for (const n of run.notices) run.event(n)
  void run.drive(preset)
}
async function decidePause(messageId: string, action: Answer['action']): Promise<boolean> {
  const m = db.getMessage(messageId), conv = m?.meta.type === 'limit' && db.getConversation(m.conversationId)
  if (!m || !conv || conv.pause?.messageId !== messageId || conv.pause.status !== 'waiting' || runs.has(conv.id)) return false
  if (action === 'wait') patch(messageId, undefined, { chosen: 'wait' })
  else if (action === 'stop') { setConversation(conv.id, { pause: null }); patch(messageId, undefined, { status: 'answered', action }) }
  else if (action === 'switch' && m.meta.switchTo) await continuePaused(conv.id, 'planner', 'switch')
  else throw new Conflict('That answer does not fit this card.')
  return true
}
/** Compares with the clock instead of using one long timer, so sleep and restarts don't matter. */
export function watchPauses() {
  let busy = false
  setInterval(async () => {
    if (busy) return; busy = true
    try {
      for (const c of db.pausedConversations()) {
        if (c.pause!.resumeAt > Date.now() || runs.has(c.id)) continue
        try { await continuePaused(c.id, c.pause!.with, 'continued') }
        catch (e) { // for example, another conversation is working in this project, or the account was signed out
          const p = db.getConversation(c.id)?.pause; if (p?.messageId !== c.pause!.messageId || p.status !== 'waiting') continue
          const resumeAt = Date.now() + retryBlocked
          setConversation(c.id, { pause: { ...p, resumeAt } }); patch(p.messageId, undefined, { resumeAt, problem: (e as Error).message })
        }
      }
      keepAwake([...runs.values()].some(r => r.unattended) || db.pausedConversations().some(c => c.pause!.resumeAt - Date.now() < awakeLimit))
    } catch (e) { console.error(e) } finally { busy = false }
  }, 2000).unref()
}

export function stop(cid: string) { runs.get(cid)?.abort.abort() }

export async function decide(messageId: string, answer: Answer): Promise<boolean> {
  for (const r of runs.values()) {
    const p = r.pending.get(messageId)
    if (p) { if (!allowedActions[p.type].includes(answer.action)) throw new Conflict('That answer does not fit this card.'); p.resolve(answer); return true }
  }
  return decidePause(messageId, answer.action)
}

export const isRunning = (cid: string) => runs.has(cid)
export const running = () => runs.size
/** Requests that signing out of a provider would interrupt. */
export const busyWith = (id: ProviderId): Activity[] => [...runs.values()].filter(r => r.uses(id)).map(r => ({ title: db.getConversation(r.cid)?.title ?? '', what: r.doing(id) }))
export async function interrupt(id: ProviderId) {
  for (const r of runs.values()) if (r.uses(id)) r.abort.abort()
  for (let i = 0; i < 150 && busyWith(id).length; i++) await new Promise(r => setTimeout(r, 100))
  if (busyWith(id).length) throw new Error('The running work could not be stopped. Try again in a moment.')
}
export const activeProjects = () => [...runs.values()].map(r => r.project.id)

async function drainQueue(cid: string) {
  const waiting = () => { const c = db.getConversation(cid); return c?.queue.length && c.state === 'COMPLETED' && !runs.has(cid) ? c : null } // after a stop or failure, you decide what happens next
  let conv = waiting(); if (!conv) return
  // A queued message is taken off the queue only once it can start, so signing out never loses one.
  try { await checkAccounts(conv) } catch (e) { post(cid, null, 'event', `Your queued message was not sent and is still saved. ${(e as Error).message}`); return }
  conv = waiting(); if (!conv) return
  const [next, ...rest] = conv.queue
  setConversation(cid, { queue: rest })
  try { start(cid, next) } catch (e) { setConversation(cid, { queue: [next, ...rest] }); post(cid, null, 'error', (e as Error).message, { source: 'tandem' }) }
}

export async function stopAll() {
  for (const r of runs.values()) r.abort.abort()
  for (let i = 0; i < 50 && runs.size; i++) await new Promise(r => setTimeout(r, 100))
}
