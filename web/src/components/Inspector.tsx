import { useEffect, useState, type ReactNode } from 'react'
import { ChevronRight } from 'lucide-react'
import { api } from '../api.ts'
import { namesOf, useNames, useStore } from '../store.ts'
import type { Conversation, Message, Note, Project, ProjectProfile } from '../../../shared/types.ts'
import { CopyButton } from './Markdown.tsx'

const n = (x: number) => x.toLocaleString('en-US')
function Section({ title, open, children, aside }: { title: string; open?: boolean; children: ReactNode; aside?: ReactNode }) {
  return <details open={open}><summary><ChevronRight size={14} className="chev" />{title}<span className="aside">{aside}</span></summary><div className="sec">{children}</div></details>
}
const stateLabel: Record<string, string> = { IDLE: 'Ready', ANALYZING: 'Astra is analysing', REFINING: 'Astra is refining', WAITING_FOR_APPROVAL: 'Waiting for your approval', FORWARDING_TO_CLAUDE: 'Forwarding to Claude', CLAUDE_EXECUTING: 'Claude is working', ASTRA_REVIEWING: 'Astra is reviewing', WAITING_FOR_USER: 'Waiting for your answer', COMPLETED: 'Completed', FAILED: 'Failed', INTERRUPTED: 'Stopped' }
const who = (m: Message): [string, string] | null => {
  const { planner: P, coder: C } = namesOf(m)
  return m.kind === 'user' ? ['You', m.meta.reply || m.meta.mode === 'direct' ? C : P] : m.kind === 'refined' ? [P, m.meta.status === 'forwarded' ? C : 'not sent'] : m.kind === 'claude' && m.text ? [C, m.meta.final ? 'you' : P]
    : m.kind === 'astra' ? [P, m.meta.to === 'claude' ? C : 'you'] : m.kind === 'decision' ? [m.meta.from === 'astra' || m.meta.type === 'prompt' ? P : C, 'you'] : null
}

export function Inspector({ conv, project }: { conv: Conversation; project: Project }) {
  const { messages, usage: u, status, settings, notesVersion } = useStore(), { planner, coder, product, t } = useNames()
  const [ctx, setCtx] = useState<{ profile: ProjectProfile | null; notes: Note[] } | null>(null)
  useEffect(() => { let live = true; api.get(`/projects/${project.id}/context`).then(r => { if (live) setCtx(r) }, () => {}); return () => { live = false } }, [project.id, conv.state === 'COMPLETED', notesVersion])
  const request = messages.findLast(m => m.kind === 'user' && !m.meta.reply), refined = messages.findLast(m => m.kind === 'refined' && m.runId === request?.runId)
  const log = messages.filter(m => ['tool', 'event', 'error'].includes(m.kind)), talk = messages.map(m => ({ m, w: who(m) })).filter(x => x.w)
  return <aside className="inspect" aria-label="Details">
    <p className={`now ${conv.state}`} role="status"><i />{conv.pause?.status === 'waiting' ? 'Waiting for the limit to reset' : t(stateLabel[conv.state])}</p>
    <Section title="Original prompt" open>{request ? <div className="quote"><CopyButton text={request.text} /><p>{request.text}</p></div> : <p className="fine">Nothing sent yet</p>}</Section>
    <Section title="Refined prompt" open>{refined ? <div className="quote"><CopyButton text={refined.text} /><p>{refined.text}</p>{refined.meta.files?.length > 0 && <p className="fine">Relevant files: {refined.meta.files.join(', ')}</p>}{refined.meta.edited && <p className="fine">Edited by you</p>}</div> : <p className="fine">{conv.mode === 'direct' ? 'Direct mode sends your words unchanged' : t('Appears once Astra has written it')}</p>}</Section>
    {settings?.showTokens && <Section title="Token usage" open aside={u && n(u.total)}>{u && <><table><thead><tr><th scope="col"><span className="sr">Kind</span></th><th scope="col">{planner}</th><th scope="col">{coder}</th></tr></thead><tbody>
      <tr><th scope="row">Input, new</th><td>{n(u.astra.input - u.astra.cached)}</td><td>{n(u.claude.input + u.claude.cacheWrite)}</td></tr>
      <tr><th scope="row">Input, from cache</th><td>{n(u.astra.cached)}</td><td>{n(u.claude.cacheRead)}</td></tr>
      <tr><th scope="row">Output</th><td>{n(u.astra.output)}</td><td>{n(u.claude.output)}</td></tr><tr><th scope="row">Turns</th><td>{u.astra.calls}</td><td>{u.claude.calls}</td></tr></tbody></table>
      <dl><dt>Your prompts (estimate)</dt><dd>{n(u.promptTokensEstimated)}</dd><dt>Project context sent (estimate)</dt><dd>{n(u.contextTokensEstimated)}</dd>{u.claude.costUsd > 0 && <><dt title="What this would cost at API list prices. A Claude subscription is not billed this way.">Claude at API list prices</dt><dd>${u.claude.costUsd.toFixed(3)}</dd></>}</dl>
      <p className="fine">Both programs report these counts themselves, except the two marked as estimates.</p></>}
      {status?.rateLimits.map(r => <div key={r.name} className="limit"><span>{r.name === 'five_hour' ? 'Claude 5-hour limit' : r.name === 'seven_day' ? 'Claude weekly limit' : r.name === 'codex_week' ? 'Codex weekly limit' : r.name === 'codex_window' ? 'Codex short-term limit' : r.name}</span><span>{Math.round(r.utilization * 100)}%</span><meter min={0} max={1} high={0.8} value={r.utilization} aria-label={`${r.name} used`} /></div>)}</Section>}
    <Section title="Active sessions"><dl className="stack"><dt>{coder} session</dt><dd><code>{conv.claudeSessionId ?? 'Starts with the first message'}</code></dd><dt>{planner} thread</dt><dd><code>{conv.astraThreadId ?? 'Starts with the first message'}</code></dd><dt>Folder</dt><dd><code>{project.path}</code></dd></dl>{conv.claudeSessionId && <p className="fine">Also available in {product}: <code>{conv.coderProvider === 'codex' ? 'codex resume' : 'claude --resume'} {conv.claudeSessionId}</code></p>}</Section>
    <Section title="Project context" aside={ctx?.profile && `${n(ctx.profile.fileCount)} files`}>{ctx?.profile ? <><p>{ctx.profile.overview || 'No description found in the project'}</p><p className="fine">{ctx.profile.stack.join(', ')}</p><pre className="out">{ctx.profile.tree}</pre>{ctx.notes.filter(x => !x.done).slice(0, 8).map(x => <p key={x.id} className="fine">{x.kind}: {x.text}</p>)}</> : <p className="fine">Not available</p>}</Section>
    <Section title="Execution log" aside={log.length || ''}><ol className="log">{log.map(m => <li key={m.id} className={m.kind === 'error' || m.meta.status === 'error' ? 'bad' : ''}><time>{new Date(m.createdAt).toLocaleTimeString()}</time><span>{m.text.replaceAll(project.path + '\\', '')}</span></li>)}</ol>{!log.length && <p className="fine">Nothing has run yet</p>}</Section>
    <Section title="Communication history" aside={talk.length || ''}><ol className="talk">{talk.map(({ m, w }) => <li key={m.id}><b>{w![0]} to {w![1]}</b><p>{m.text}</p></li>)}</ol>
      <p className="fine">Export everything: <a href={`/api/conversations/${conv.id}/export`} download>Markdown</a> or <a href={`/api/conversations/${conv.id}/export?format=json`} download>JSON</a></p></Section>
  </aside>
}
