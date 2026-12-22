import { memo, useLayoutEffect, useRef, useState } from 'react'
import { ArrowDown, ChevronRight, CircleAlert, CircleCheck, FilePen, FileSearch, Globe, Info, Terminal, Wrench } from 'lucide-react'
import { api } from '../api.ts'
import { attempt, getState, isActive, namesOf } from '../store.ts'
import { namesFor, rename } from '../../../shared/names.ts'
import type { Conversation, Message } from '../../../shared/types.ts'
import { CopyButton, Markdown } from './Markdown.tsx'
import { DecisionCard } from './Decision.tsx'

const duration = (ms: number) => ms < 1000 ? `${ms} ms` : ms < 60_000 ? `${(ms / 1000).toFixed(1)} s` : `${Math.floor(ms / 60_000)} min ${Math.round(ms % 60_000 / 1000)} s`
const time = (t: number) => new Date(t).toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' })
const toolIcon = (t: string) => ['Bash', 'PowerShell'].includes(t) ? Terminal : ['Write', 'Edit', 'Delete', 'NotebookEdit'].includes(t) ? FilePen : ['Read', 'Glob', 'Grep'].includes(t) ? FileSearch : t.startsWith('Web') ? Globe : Wrench

function toolLabel(m: Message, root: string): [string, string] {
  const i = m.meta.input ?? {}, short = (p = '') => { const n = String(p).replaceAll('\\', '/'), r = root.replaceAll('\\', '/'); return n.toLowerCase().startsWith(r.toLowerCase() + '/') ? n.slice(r.length + 1) : n }
  switch (m.meta.tool) {
    case 'Bash': case 'PowerShell': return ['Ran', i.command ?? '']
    case 'Read': return ['Read', short(i.file_path)]; case 'Write': return ['Wrote', short(i.file_path)]; case 'Edit': return ['Edited', short(i.file_path)]; case 'Delete': return ['Deleted', short(i.file_path)]
    case 'Glob': return ['Listed', i.pattern ?? '']; case 'Grep': return ['Searched for', i.pattern ?? '']; case 'Task': return ['Delegated', i.description ?? '']
    default: return [m.meta.tool, m.text.slice(String(m.meta.tool).length).trim()]
  }
}
function Diff({ input }: { input: Record<string, any> }) {
  if (typeof input.old_string === 'string') return <pre className="out diff">{input.old_string && input.old_string.split('\n').map((l: string, k: number) => <div key={`o${k}`} className="del">- {l}</div>)}{String(input.new_string).split('\n').map((l, k) => <div key={`n${k}`} className="ins">+ {l}</div>)}</pre>
  if (typeof input.diff === 'string') return <pre className="out diff">{input.diff.split('\n').map((l: string, k: number) => <div key={k} className={l.startsWith('+') ? 'ins' : l.startsWith('-') ? 'del' : ''}>{l || ' '}</div>)}</pre>
  if (typeof input.content === 'string') return <pre className="out">{input.content}</pre>
  return null
}
const ToolRow = memo(({ m, root }: { m: Message; root: string }) => {
  const [open, setOpen] = useState(false), Icon = toolIcon(m.meta.tool), [verb, what] = toolLabel(m, root), failed = m.meta.status === 'error'
  return <div className={`tool ${m.meta.status}${m.meta.nested ? ' nested' : ''}`}>
    <button className="tool-head" aria-expanded={open} onClick={() => setOpen(!open)}>
      <Icon size={14} /><span className="verb">{verb}</span><code>{what}</code>
      <span className="tool-end">{m.meta.status === 'running' ? <i className="pulse" /> : failed ? 'failed' : m.meta.status === 'interrupted' ? 'stopped' : m.meta.ms > 1500 ? duration(m.meta.ms) : ''}</span><ChevronRight size={14} className="chev" />
    </button>
    {open && <div className="tool-body">
      {['Bash', 'PowerShell'].includes(m.meta.tool) && <pre className="out cmd">{m.meta.input?.command}</pre>}
      <Diff input={m.meta.input ?? {}} />
      {m.meta.output && !(['Write', 'Edit'].includes(m.meta.tool) && !failed) && <pre className="out">{m.meta.output}</pre>}
      {m.meta.approvedBy === 'policy' && <p className="fine">Ran without asking: {String(m.meta.approvalReason).toLowerCase()}.</p>}
    </div>}
  </div>
})
/** Finished tool calls fold into one line, so the conversation stays readable. */
function ToolGroup({ items, root, live }: { items: Message[]; root: string; live: boolean }) {
  const [open, setOpen] = useState(false), failed = items.filter(m => m.meta.status === 'error').length
  if (items.length < 4 || live) return <div className="tools">{items.map(m => <ToolRow key={m.id} m={m} root={root} />)}</div>
  const count = (names: string[]) => items.filter(m => names.includes(m.meta.tool)).length
  const parts = [[count(['Read', 'Glob', 'Grep']), 'looked at', 'file', 'files'], [count(['Write', 'Edit', 'NotebookEdit']), 'made', 'edit', 'edits'], [count(['Bash', 'PowerShell']), 'ran', 'command', 'commands']].filter(p => p[0]).map(([n, v, one, many]) => `${v} ${n} ${n === 1 ? one : many}`)
  const label = parts.join(', ') || `${items.length} steps`
  return <div className="tools"><button className="tool-head group" aria-expanded={open} onClick={() => setOpen(!open)}><Wrench size={14} /><span className="verb">{label[0].toUpperCase() + label.slice(1)}</span><span className="tool-end">{failed ? `${failed} failed` : ''}</span><ChevronRight size={14} className="chev" /></button>
    {open && <div className="group-body">{items.map(m => <ToolRow key={m.id} m={m} root={root} />)}</div>}</div>
}

function Refined({ m }: { m: Message }) {
  const { planner, t } = namesOf(m)
  const [open, setOpen] = useState(false)
  return <article className="msg astra">
    <header><b>{planner}</b><span>{m.meta.status === 'forwarded' ? m.meta.edited ? t('sent your edited version to Claude') : t('briefed Claude') : m.meta.status === 'cancelled' ? 'prepared a brief, not sent' : 'prepared a brief'}</span><time>{time(m.createdAt)}</time><CopyButton text={m.text} /></header>
    <p className="understood">{m.meta.understanding}</p>
    {m.meta.assumptions?.length > 0 && <ul className="assumptions">{m.meta.assumptions.map((a: string) => <li key={a}>Assumed: {a}</li>)}</ul>}
    <button className="disclose" aria-expanded={open} onClick={() => setOpen(!open)}><ChevronRight size={14} className="chev" />{m.meta.status === 'forwarded' ? t('What Claude received') : 'The brief'}</button>
    {open && <div className="brief"><Markdown text={m.text} /></div>}
  </article>
}
const Item = memo(({ m, root, last }: { m: Message; root: string; last: boolean }) => {
  const { planner, coder, t } = namesOf(m)
  switch (m.kind) {
    case 'user': return <article className="msg user"><header><b>You</b><time>{time(m.createdAt)}</time><CopyButton text={m.text} /></header><p>{m.text}</p></article>
    case 'refined': return <Refined m={m} />
    case 'claude': return !m.text && m.meta.status !== 'streaming' ? null : <article className={`msg claude${m.meta.final ? ' final' : ''}`}><header><b>{coder}</b>{m.meta.final && <span>final response</span>}{m.meta.status === 'interrupted' && <span>cut off</span>}<time>{time(m.createdAt)}</time><CopyButton text={m.text} /></header><Markdown text={m.text} />{m.meta.status === 'streaming' && <i className="caret" />}</article>
    case 'astra': return <article className="msg astra"><header><b>{planner}</b><span>{m.meta.to !== 'claude' ? '' : m.meta.question ? t('answered Claude for you') : t('followed up with Claude')}</span><time>{time(m.createdAt)}</time><CopyButton text={m.text} /></header>
      {m.meta.question && <blockquote data-asked={`${coder} asked: `}>{m.meta.question}</blockquote>}<Markdown text={m.text} />{m.meta.reasoning && <p className="fine">{m.meta.reasoning}</p>}</article>
    case 'decision': return <DecisionCard m={m} />
    case 'error': return <article className="msg error" role="alert"><CircleAlert size={16} /><div><b>{m.meta.source === 'astra' ? t('Astra couldn\'t continue') : m.meta.source === 'claude' ? t('Claude Code couldn\'t continue') : 'Something went wrong'}</b><pre>{m.text}</pre>
      {last && m.meta.canSendDirect && <button className="btn" onClick={() => attempt(() => api.post(`/conversations/${m.conversationId}/resume`, { direct: true }))}>{t('Send straight to Claude')}</button>}</div></article>
    case 'completion': return <Completion m={m} />
    default: return <p className="event"><Info size={13} />{m.text}</p>
  }
})
function Completion({ m }: { m: Message }) {
  const { files = [], failedCommands, usage, ms, background = [], reviewed } = m.meta
  return <article className={`completion${reviewed ? '' : ' unreviewed'}`}><CircleCheck size={16} /><div><Markdown text={m.text} />
    {files.length > 0 && <ul className="files">{files.map((f: string) => <li key={f}><code>{f}</code></li>)}</ul>}
    {background.length > 0 && <p className="fine">Stopped with the session: {background.join(', ')}</p>}
    <p className="fine">{[duration(ms), usage && `${(usage.astra.output + usage.claude.output).toLocaleString()} tokens written`, failedCommands > 0 && `${failedCommands} ${failedCommands === 1 ? 'command' : 'commands'} failed or declined along the way`].filter(Boolean).join(' · ')}</p></div></article>
}

const phases: Record<string, [string, string]> = {
  ANALYZING: ['astra', 'Astra is reading the project'], REFINING: ['astra', 'Astra is working out what you need'], FORWARDING_TO_CLAUDE: ['claude', 'Handing over to Claude'],
  CLAUDE_EXECUTING: ['claude', 'Claude is working'], ASTRA_REVIEWING: ['astra', 'Astra is reviewing Claude\'s message'],
}
export function Thread({ conv, messages, root }: { conv: Conversation; messages: Message[]; root: string }) {
  const box = useRef<HTMLDivElement>(null), stick = useRef(true), [away, setAway] = useState(false)
  useLayoutEffect(() => { stick.current = true; setAway(false) }, [conv.id])
  useLayoutEffect(() => { if (stick.current && box.current) box.current.scrollTop = box.current.scrollHeight }, [messages, conv.state, conv.id])

  const blocks: (Message | Message[])[] = []
  for (const m of messages) { if (m.kind === 'claude' && m.meta.status === 'empty') continue; const prev = blocks.at(-1); if (m.kind === 'tool') Array.isArray(prev) ? prev.push(m) : blocks.push([m]); else blocks.push(m) }
  const active = isActive(conv.state), phase = phases[conv.state], paused = conv.pause?.status === 'waiting', canResume = !paused && ['FAILED', 'INTERRUPTED'].includes(conv.state)
  // Who is really at work, which differs from Settings while one AI stands in for the other.
  const t = (text: string) => rename(text, namesFor({ ...getState().settings!, coderProvider: conv.coderProvider, plannerProvider: conv.plannerProvider }))
  return <div className="thread-wrap"><div className="thread" ref={box} tabIndex={0} aria-label="Conversation" onScroll={e => { const t = e.currentTarget; stick.current = t.scrollHeight - t.scrollTop - t.clientHeight < 80; setAway(!stick.current) }}>
    <div className="column">
      {blocks.map((b, i) => Array.isArray(b) ? <ToolGroup key={b[0].id} items={b} root={root} live={active && (i === blocks.length - 1 || b.some(m => m.meta.status === 'running'))} /> : <Item key={b.id} m={b} root={root} last={i === blocks.length - 1} />)}
      <div aria-live="polite">{phase && <p className={`phase ${phase[0]}`}><span className="rings"><i /><i /></span>{t(phase[1])}</p>}</div>
      {canResume && <div className="resume"><button className="btn primary" onClick={() => attempt(() => api.post(`/conversations/${conv.id}/resume`))}>{conv.state === 'FAILED' ? 'Try again' : 'Resume'}</button><span>or send a new message</span></div>}
      {conv.queue.map((q, i) => <article key={i} className="msg user queued"><header><b>You</b><span>{active || paused ? 'queued, starts after this finishes' : 'queued, starts after your next message'}</span><button className="link" onClick={() => attempt(() => api.patch(`/conversations/${conv.id}`, { queue: conv.queue.filter((_, k) => k !== i) }))}>Remove</button></header><p>{q}</p></article>)}
    </div></div>
    {away && <button className="to-end" aria-label="Go to the latest message" onClick={() => box.current?.scrollTo({ top: box.current.scrollHeight, behavior: 'smooth' })}><ArrowDown size={16} /></button>}
  </div>
}
