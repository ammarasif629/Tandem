import { useEffect, useState } from 'react'
import { BookOpen, FolderPlus, Pencil, Plus, Search, Settings, Trash2 } from 'lucide-react'
import { api } from '../api.ts'
import { attempt, closeConversation, isActive, openConversation, selectProject, useNames, useStore } from '../store.ts'
import type { Conversation } from '../../../shared/types.ts'
import type { DialogName } from '../App.tsx'

const stateText: Record<string, string> = { WAITING_FOR_USER: 'Needs your answer', WAITING_FOR_APPROVAL: 'Needs your approval', FAILED: 'Failed', INTERRUPTED: 'Stopped' }
export function Sidebar({ open }: { open: (d: DialogName) => void }) {
  const s = useStore(), names = useNames(), [q, setQ] = useState(''), [hits, setHits] = useState<{ id: string; snippet: string }[] | null>(null)
  useEffect(() => {
    if (!q.trim()) { setHits(null); return }
    let live = true; const t = setTimeout(() => { void attempt(async () => { const r = await api.get(`/search?q=${encodeURIComponent(q)}`); if (live) setHits(r) }) }, 160)
    return () => { live = false; clearTimeout(t) }
  }, [q])
  const list = hits ? hits.map(h => ({ c: s.conversations.find(c => c.id === h.id), snippet: h.snippet })).filter((x): x is { c: Conversation; snippet: string } => !!x.c) : s.conversations.filter(c => c.projectId === s.projectId).map(c => ({ c, snippet: '' }))
  return <nav className="side" aria-label="Workspace">
    <div className="brand"><span className="rings"><i /><i /></span>Tandem</div>
    <button className="btn new" disabled={!s.projectId} onClick={() => { closeConversation(); setTimeout(() => document.querySelector<HTMLTextAreaElement>('.composer textarea')?.focus()) }}><Plus size={16} />New conversation</button>
    <h2>Projects<button className="icon-btn" title="Add a project" aria-label="Add a project" onClick={() => open('add')}><FolderPlus size={15} /></button></h2>
    <ul className="projects">{s.projects.map(p => { const busy = s.conversations.some(c => c.projectId === p.id && isActive(c.state))
      return <li key={p.id} className={p.id === s.projectId ? 'on' : ''}><button aria-current={p.id === s.projectId} title={p.path} onClick={() => selectProject(p.id)}><span className="ellipsis">{p.name}</span>{p.missing ? <small>missing</small> : busy && <i className="pulse" />}</button>
        {p.id === s.projectId && <button className="icon-btn" title="Project context" aria-label={`Context for ${p.name}`} onClick={() => open('context')}><BookOpen size={14} /></button>}</li> })}
      {!s.projects.length && <li className="empty">No projects yet</li>}</ul>
    <h2>Conversations</h2>
    <label className="search"><Search size={14} /><input type="search" placeholder="Search all conversations" value={q} onChange={e => setQ(e.target.value)} /></label>
    <ul className="convs">{list.map(({ c, snippet }) => <Row key={c.id} c={c} snippet={snippet} on={c.id === s.openId} />)}
      {!list.length && <li className="empty">{hits ? 'Nothing matches' : 'Conversations in this project appear here'}</li>}</ul>
    <button className="status" onClick={() => open('settings')} title="Connections and settings">
      {(['astra', 'claude'] as const).map(k => { const plans = k === 'astra', a = s.status?.providers[plans ? s.settings!.plannerProvider : s.settings!.coderProvider]; return <span key={k} className={a?.ok ? k : 'bad'}><i />{plans ? names.planner : names.coder}<small>{a?.ok ? (plans ? s.settings!.plannerModel : s.settings!.coderModel).replace(/^(gpt|claude)-/, '') : 'not connected'}</small></span> })}<Settings size={16} />
    </button>
  </nav>
}
function Row({ c, snippet, on }: { c: Conversation; snippet: string; on: boolean }) {
  const [editing, setEditing] = useState(false), [confirm, setConfirm] = useState(false)
  useEffect(() => { if (confirm) { const t = setTimeout(() => setConfirm(false), 4000); return () => clearTimeout(t) } }, [confirm])
  if (editing) return <li className="on"><input autoFocus defaultValue={c.title} aria-label="New title" onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { e.currentTarget.value = c.title; e.currentTarget.blur() } }}
    onBlur={e => { const title = e.target.value.trim(); setEditing(false); if (title && title !== c.title) void attempt(() => api.patch(`/conversations/${c.id}`, { title })) }} /></li>
  const note = snippet || (c.pause?.status === 'waiting' ? 'Waiting for the limit to reset' : stateText[c.state])
  return <li className={on ? 'on' : ''}><button aria-current={on} onClick={() => attempt(() => openConversation(c.id))} onDoubleClick={() => setEditing(true)}><span className="ellipsis">{c.title}</span>{note && <small className={`ellipsis ${snippet ? '' : c.state}`}>{note}</small>}</button>
    {['ANALYZING', 'REFINING', 'FORWARDING_TO_CLAUDE', 'CLAUDE_EXECUTING', 'ASTRA_REVIEWING'].includes(c.state) ? <i className="pulse" /> : confirm ? <button className="link danger" onClick={() => attempt(() => api.del(`/conversations/${c.id}`))}>Delete?</button>
      : <span className="actions"><button className="icon-btn" title="Rename" aria-label={`Rename ${c.title}`} onClick={() => setEditing(true)}><Pencil size={13} /></button><button className="icon-btn" title="Delete" aria-label={`Delete ${c.title}`} onClick={() => setConfirm(true)}><Trash2 size={13} /></button></span>}</li>
}
