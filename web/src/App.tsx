import { useEffect, useState } from 'react'
import { PanelLeft, PanelRight, Download, FolderPlus } from 'lucide-react'
import { Wizard } from './components/Setup.tsx'
import { attempt, connect, getState, isActive, set, useNames, useStore } from './store.ts'
import { api } from './api.ts'
import { Sidebar } from './components/Sidebar.tsx'
import { Thread } from './components/Thread.tsx'
import { Composer } from './components/Composer.tsx'
import { Inspector } from './components/Inspector.tsx'
import { AddProject, ProjectContext, SettingsDialog } from './components/Dialogs.tsx'
import { shortcut } from './platform.ts'

export type DialogName = 'add' | 'settings' | 'accounts' | 'context' | null
const flag = (k: string, d: boolean) => { const v = localStorage.getItem(k); return v === null ? d : v === '1' }

export function App() {
  const s = useStore(), [dialog, setDialog] = useState<DialogName>(null)
  const [left, setLeft] = useState(() => flag('left', true)), [right, setRight] = useState(() => flag('right', window.innerWidth > 1180))
  useEffect(connect, [])
  useEffect(() => { localStorage.setItem('left', left ? '1' : '0'); localStorage.setItem('right', right ? '1' : '0') }, [left, right])
  useEffect(() => { // on a narrow window the details panel covers the conversation, so it starts closed there
    const narrow = matchMedia('(max-width: 1100px)'), onChange = () => { if (narrow.matches) setRight(false) }
    narrow.addEventListener('change', onChange); return () => narrow.removeEventListener('change', onChange)
  }, [])
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => { if ((e.ctrlKey || e.metaKey) && e.key === 'b') { e.preventDefault(); setLeft(v => !v) } if ((e.ctrlKey || e.metaKey) && e.key === 'i') { e.preventDefault(); setRight(v => !v) } }
    addEventListener('keydown', onKey); return () => removeEventListener('keydown', onKey)
  }, [])
  const [wizard, setWizard] = useState(false), [skipped, setSkipped] = useState(false)
  const conv = s.conversations.find(c => c.id === s.openId), project = s.projects.find(p => p.id === s.projectId)
  useEffect(() => {
    const waiting = s.conversations.some(c => ['WAITING_FOR_USER', 'WAITING_FOR_APPROVAL'].includes(c.state))
    document.title = waiting ? 'Needs you · Tandem' : conv && isActive(conv.state) ? 'Working · Tandem' : 'Tandem'
  }, [s.conversations, conv?.state])

  if (!s.ready) return <div className="boot"><Rings /><p>{s.online ? 'Starting Tandem' : 'Waiting for Tandem to respond. If this stays, close Tandem and open it again.'}</p></div>
  if (wizard || (!s.settings!.setupComplete && !skipped)) return <Wizard close={() => setWizard(false)} skip={() => { setSkipped(true); setWizard(false) }} />
  return <div className={`app${left ? '' : ' no-left'}${right && conv ? '' : ' no-right'}`}>
    {left && <Sidebar open={setDialog} />}
    <main>
      <header className="bar">
        <button className="icon-btn" title={`Toggle sidebar (${shortcut('B')})`} aria-label="Toggle sidebar" onClick={() => setLeft(!left)}><PanelLeft size={17} /></button>
        <div className="bar-title">{conv ? <Title key={conv.id} id={conv.id} title={conv.title} /> : <span>{project ? 'New conversation' : 'Tandem'}</span>}</div>
        {!s.online && <span className="offline" role="status">Reconnecting</span>}
        {conv && <><a className="icon-btn" title="Export as Markdown" aria-label="Export as Markdown" href={`/api/conversations/${conv.id}/export`} download><Download size={16} /></a>
          <button className="icon-btn" title={`Toggle details (${shortcut('I')})`} aria-label="Toggle details" aria-pressed={right} onClick={() => setRight(!right)}><PanelRight size={17} /></button></>}
      </header>
      {conv && project ? <Thread conv={conv} messages={s.messages} root={project.path} /> : <Welcome hasProject={!!project} add={() => setDialog('add')} />}
      {project && <Composer key={s.openId ?? 'new'} conv={conv} project={project} openAccounts={() => setDialog('accounts')} />}
    </main>
    {right && conv && project && <Inspector conv={conv} project={project} />}
    {dialog === 'add' && <AddProject close={() => setDialog(null)} />}
    {(dialog === 'settings' || dialog === 'accounts') && <SettingsDialog at={dialog === 'accounts' ? 'accounts' : undefined} close={() => setDialog(null)} runWizard={() => { setDialog(null); setWizard(true) }} />}
    {dialog === 'context' && project && <ProjectContext project={project} close={() => setDialog(null)} />}
    {s.toast && <div className="toast" role="alert" onClick={() => set({ toast: null })}>{s.toast}</div>}
  </div>
}
export const Rings = () => <span className="rings big"><i /><i /></span>

function Title({ id, title }: { id: string; title: string }) {
  const [text, setText] = useState(title); useEffect(() => setText(title), [title])
  const save = () => { const t = text.trim(); if (t && t !== title) void attempt(() => api.patch(`/conversations/${id}`, { title: t })); else setText(title) }
  return <input aria-label="Conversation title" value={text} onChange={e => setText(e.target.value)} onBlur={save} onKeyDown={e => { if (e.key === 'Enter') e.currentTarget.blur(); if (e.key === 'Escape') { setText(title); requestAnimationFrame(() => (document.activeElement as HTMLElement)?.blur()) } }} />
}
function Welcome({ hasProject, add }: { hasProject: boolean; add: () => void }) {
  const project = getState().projects.find(p => p.id === getState().projectId), { t } = useNames()
  return <div className="welcome"><Rings />
    {hasProject ? <><h1>What should we build in {project!.name}?</h1><p>{t("Say it the way you'd say it to a colleague. Astra works out the brief, Claude does the engineering, and you're only asked when it's really your call.")}</p></>
      : <><h1>Choose a project to begin</h1><p>{t('Tandem works inside one folder at a time. Astra reads it to understand your requests, and Claude makes the changes there.')}</p><button className="btn primary" onClick={add}><FolderPlus size={16} />Add a project folder</button></>}
  </div>
}
