import { useEffect, useRef, useState, type ReactNode } from 'react'
import { ArrowUp, Check, Folder, FolderOpen, Trash2, X } from 'lucide-react'
import { api } from '../api.ts'
import { attempt, selectProject, set, toast, useNames, useStore } from '../store.ts'
import { ModelPicker, Preferences, ProviderCard, providerIds } from './Setup.tsx'
import type { Note, NoteKind, Project, ProjectProfile, Settings } from '../../../shared/types.ts'
import { isMac } from '../platform.ts'

function Dialog({ title, close, children }: { title: string; close: () => void; children: ReactNode }) {
  const ref = useRef<HTMLDialogElement>(null); useEffect(() => { ref.current?.showModal() }, [])
  return <dialog ref={ref} aria-label={title} onClose={close} onMouseDown={e => { if (e.target === ref.current) ref.current?.close() }}><div className="dialog"><header><h1>{title}</h1><button className="icon-btn" aria-label="Close" onClick={() => ref.current?.close()}><X size={17} /></button></header>{children}</div></dialog>
}
const TrustText = () => { const { t } = useNames(); return <span><b>I trust this folder</b><small>{t("Lets Claude run its test and build scripts without asking, and loads the folder's own settings for Claude Code. Those can run code on this computer, so leave this off for projects you didn't write or check.")}</small></span> }

export function AddProject({ close }: { close: () => void }) {
  const [at, setAt] = useState<{ path: string; parent: string | null; drives: string[]; folders: string[] } | null>(null), [typed, setTyped] = useState(''), [trusted, setTrusted] = useState(useStore().settings!.trustNewProjects), { status } = useStore()
  const latest = useRef(0), touched = useRef(false)
  const go = (p?: string) => attempt(async () => {
    const turn = ++latest.current, r = await api.get(`/folders${p ? `?path=${encodeURIComponent(p)}` : ''}`)
    if (turn !== latest.current) return // a newer request has been made since
    setAt(r); if (p || !touched.current) setTyped(r.path) // never fill in a box you are already using
  })
  useEffect(() => { void go() }, [])
  const join = (f: string) => `${at!.path.replace(/[\\/]$/, '')}${at!.path.includes('\\') ? '\\' : '/'}${f}`
  return <Dialog title="Add a project" close={close}>
    {status?.desktop && <button className="btn" onClick={() => attempt(async () => { const r = await api.post('/pick-folder'); if (r.path) await go(r.path) })}><FolderOpen size={16} />Browse with {isMac ? 'Finder' : 'Windows'}</button>}
    <form className="path" onSubmit={e => { e.preventDefault(); void go(typed) }}><button type="button" className="icon-btn" disabled={!at?.parent} title="Up one folder" aria-label="Up one folder" onClick={() => go(at!.parent!)}><ArrowUp size={16} /></button><input value={typed} onFocus={() => { touched.current = true }} onChange={e => setTyped(e.target.value)} aria-label="Folder path" spellCheck={false} /><button className="btn">Go</button></form>
    <ul className="folders">{at && at.drives.length > 1 && !at.parent && at.drives.map(d => <li key={d}><button onClick={() => go(d)}><Folder size={15} />{d}</button></li>)}{at?.folders.map(f => <li key={f}><button onClick={() => go(join(f))}><Folder size={15} />{f}</button></li>)}{at && !at.folders.length && <li className="empty">No folders inside this one</li>}</ul>
    <label className="trust"><input type="checkbox" checked={trusted} onChange={e => setTrusted(e.target.checked)} /><TrustText /></label>
    <footer><span className="ellipsis fine">{at?.path}</span><button className="btn primary" disabled={!at} onClick={async () => { if (await attempt(async () => { const p = await api.post<Project>('/projects', { path: at!.path, trusted }); set({ projects: await api.get('/projects') }); selectProject(p.id) })) close() }}>Use this folder</button></footer>
  </Dialog>
}

const noteTitles: Record<NoteKind, string> = { preference: 'Your preferences', decision: 'Decisions', limitation: 'Known limitations', task: 'Outstanding tasks' }
export function ProjectContext({ project, close }: { project: Project; close: () => void }) {
  const { notesVersion } = useStore(), [ctx, setCtx] = useState<{ profile: ProjectProfile | null; notes: Note[] } | null>(null), [confirm, setConfirm] = useState(false)
  const [kind, setKind] = useState<NoteKind>('preference'), [text, setText] = useState(''), { planner, t } = useNames()
  const refresh = () => attempt(async () => setCtx(await api.get(`/projects/${project.id}/context`)))
  useEffect(() => { void refresh() }, [project.id, notesVersion])
  const p = ctx?.profile
  return <Dialog title={project.name} close={close}><div className="scroll">
    <p className="fine"><code>{project.path}</code></p>
    <label className="trust"><input type="checkbox" checked={project.trusted} onChange={e => attempt(() => api.patch(`/projects/${project.id}`, { trusted: e.target.checked }))} /><TrustText /></label>
    <h2>What {planner} remembers</h2>
    <form className="add-note" onSubmit={async e => { e.preventDefault(); if (text.trim() && await attempt(() => api.post(`/projects/${project.id}/notes`, { kind, text }))) setText('') }}><select value={kind} onChange={e => setKind(e.target.value as NoteKind)} aria-label="Type of note"><option value="preference">Preference</option><option value="decision">Decision</option><option value="limitation">Limitation</option><option value="task">Task</option></select><input value={text} onChange={e => setText(e.target.value)} placeholder="For example: use British spelling in the interface" aria-label="Note" /><button className="btn" disabled={!text.trim()}>Add</button></form>
    {(Object.keys(noteTitles) as NoteKind[]).map(k => { const list = ctx?.notes.filter(n => n.kind === k) ?? []; return list.length > 0 && <section key={k} className="notes"><h3>{noteTitles[k]}</h3><ul>{list.map(n => <li key={n.id} className={n.done ? 'done' : ''}>{k === 'task' && <button className="icon-btn" aria-label={n.done ? 'Mark as open' : 'Mark as done'} onClick={async () => { await attempt(() => api.patch(`/notes/${n.id}`, { done: !n.done })); void refresh() }}><Check size={14} /></button>}<span>{n.text}{n.source === 'astra' && <small> noted by {planner}</small>}</span><button className="icon-btn" aria-label={`Forget: ${n.text}`} title="Forget" onClick={async () => { await attempt(() => api.del(`/notes/${n.id}`)); void refresh() }}><Trash2 size={13} /></button></li>)}</ul></section> })}
    {ctx && !ctx.notes.length && <p className="fine">{t('Nothing yet. Astra adds lasting decisions and preferences as you work, and you can add your own.')}</p>}
    <h2>Read from the files just now</h2>
    {p ? <><p>{p.overview || 'No description found in the project'}</p><p className="fine">{[p.stack.join(', '), `${p.fileCount} files${p.truncated ? ' (first part only)' : ''}`].filter(Boolean).join(' · ')}</p><pre className="out">{p.tree}</pre>
      {p.scripts.length > 0 && <><h3>Scripts</h3><pre className="out">{p.scripts.join('\n')}</pre></>}{p.dependencies.length > 0 && <><h3>Dependencies</h3><p className="fine">{p.dependencies.join(', ')}</p></>}{p.docs.length > 0 && <><h3>Documents {planner} reads</h3><p className="fine">{p.docs.map(d => d.path).join(', ')}</p></>}</> : ctx && <p>The folder can't be found.</p>}
    <footer>{confirm ? <><span>This deletes its conversations from Tandem. Your files stay as they are.</span><button className="btn danger" onClick={async () => { if (await attempt(() => api.del(`/projects/${project.id}`))) close() }}>Remove project</button><button className="btn" onClick={() => setConfirm(false)}>Keep it</button></> : <button className="btn danger" onClick={() => setConfirm(true)}>Remove from Tandem</button>}</footer>
  </div></Dialog>
}

export function SettingsDialog({ close, runWizard, at }: { close: () => void; runWizard: () => void; at?: string }) {
  useEffect(() => { if (at) document.getElementById(at)?.scrollIntoView() }, [at])
  const { settings, status, update } = useStore(), { t, planner, coder } = useNames(), [picking, setPicking] = useState<'planner' | 'coder' | null>(null), [ask, setAsk] = useState<'reset' | 'delete' | null>(null), [typed, setTyped] = useState(''), [keys, setKeys] = useState(false), file = useRef<HTMLInputElement>(null)
  const s = settings!, save = (patch: Partial<Settings>) => attempt(async () => set({ settings: await api.patch('/settings', patch) }))
  const num = (k: keyof Settings, label: string, hint: string, min: number, max: number) => <label className="field"><span>{t(label)}<small>{t(hint)}</small></span><input key={String(s[k])} type="number" min={min} max={max} defaultValue={s[k] as number} onBlur={e => { const v = e.target.valueAsNumber; if (v !== s[k]) void save({ [k]: v }).then(ok => { if (!ok) e.target.value = String(s[k]) }) }} /></label>
  const pick = (k: keyof Settings, label: string, hint: string, options: [string, string][]) => <label className="field"><span>{t(label)}<small>{t(hint)}</small></span><select value={s[k] as string} onChange={e => save({ [k]: e.target.value })}>{options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}</select></label>
  const toggle = (k: 'routineCommands' | 'loadMcpServers', label: string, hint: string) => <label className="field"><span>{t(label)}<small>{t(hint)}</small></span><input type="checkbox" checked={s[k]} onChange={e => save({ [k]: e.target.checked })} /></label>
  const levels: [string, string][] = [['low', 'Low'], ['medium', 'Medium'], ['high', 'High'], ['xhigh', 'Extra high']]
  const roles = [['planner', planner, 'Understands your instructions and checks results', s.plannerModel], ['coder', coder, 'Does the coding work', s.coderModel]] as const
  const importFile = (f?: File) => f && attempt(async () => { set({ settings: await api.post('/settings/import', await f.text().then(JSON.parse).catch(() => null)) }); toast('Settings imported.') })
  return <Dialog title="Settings" close={close}><div className="scroll">
    <div className="field"><span>Setup<small>Reconnect, change models, repair or recheck. Your conversations and projects stay as they are.</small></span><button className="btn" onClick={runWizard}>Run Setup Wizard Again</button></div>
    <h2>Models</h2>
    {roles.map(([role, name, what, model]) => <div key={role}><div className="field"><span>{name}<small>{what}</small></span><button className="btn" aria-expanded={picking === role} onClick={() => setPicking(picking === role ? null : role)}><span className="ellipsis">{model}</span></button></div>{picking === role && <ModelPicker role={role} onSaved={() => setPicking(null)} />}</div>)}
    <p className="fine">A change applies from your next message. When you change provider, open conversations continue from a summary.</p>
    <h2 id="accounts">Accounts</h2><p className="fine">One account per provider. Signing out never deletes conversations, projects or memory.</p>{providerIds.map(id => <ProviderCard key={id} id={id} />)}
    <h2>Preferences</h2><Preferences />
    {update?.configured && <><h2>Updates</h2><div className="field"><span>{update.available ? `Version ${update.latest} is available` : `Tandem ${update.current}`}<small>{update.error ?? (update.available ? update.notes : 'You have the latest version.')}</small></span>{update.available ? <button className="btn primary" onClick={() => attempt(async () => { toast('Downloading the update. Tandem will restart by itself.'); await api.post('/update') })}>Update and restart</button> : <button className="btn" onClick={() => attempt(async () => set({ update: await api.get('/update') }))}>Check now</button>}</div></>}
    <h2>Your data</h2>
    <div className="field"><span>Settings file<small>Contains your choices. Never keys, sign-ins or conversations.</small></span><div className="row"><a className="btn" href="/api/settings/export" download>Export</a><button className="btn" onClick={() => file.current?.click()}>Import</button><input ref={file} type="file" accept=".json" hidden onChange={e => { void importFile(e.target.files?.[0]); e.target.value = '' }} /></div></div>
    <div className="field"><span>Reset settings<small>Back to the defaults, then setup starts again. Conversations and projects are kept.</small></span><button className="btn" onClick={() => setAsk('reset')}>Reset settings</button></div>
    {ask === 'reset' && <div className="confirm"><label className="check"><input type="checkbox" checked={keys} onChange={e => setKeys(e.target.checked)} />Also remove saved API keys</label><div className="row"><button className="btn primary" onClick={async () => { if (await attempt(async () => set({ settings: await api.post('/settings/reset', { keys }) }))) close() }}>Reset settings</button><button className="btn" onClick={() => setAsk(null)}>Cancel</button></div></div>}
    <div className="field"><span>Delete all conversations<small>Permanently removes every project entry, conversation and note from Tandem. Settings and the files in your project folders are kept.</small></span><button className="btn danger" onClick={() => setAsk('delete')}>Delete</button></div>
    {ask === 'delete' && <div className="confirm"><label>Type DELETE to confirm. This can't be undone.<input value={typed} onChange={e => setTyped(e.target.value)} /></label><div className="row"><button className="btn danger" disabled={typed !== 'DELETE'} onClick={async () => { if (await attempt(() => api.post('/data/delete', { confirm: typed }))) close() }}>Delete all conversations</button><button className="btn" onClick={() => setAsk(null)}>Cancel</button></div></div>}
    <details className="advanced"><summary>Advanced settings</summary>
      {pick('plannerEffort', 'Astra reasoning', 'Higher is slower and uses more tokens', levels)}{pick('coderEffort', 'Claude effort', 'How hard Claude works on each step', [['default', 'The model\'s default'], ...levels, ['max', 'Maximum']])}
      {num('maxAutoReplies', 'Automatic replies per request', 'After this many, Astra checks with you', 0, 30)}{num('maxClarifyingRounds', 'Questions before starting', 'How often Astra may ask you to clarify one request', 0, 5)}
      {num('astraTimeoutSec', 'Astra time limit, seconds', '', 20, 900)}{num('claudeIdleTimeoutMin', 'Claude silence limit, minutes', 'Stops a run when Claude sends nothing for this long', 2, 120)}{num('astraRotateTokens', 'Astra thread size, tokens', 'Past this, Astra continues from a short summary', 15000, 250000)}
      {toggle('routineCommands', 'Run test and build scripts without asking', 'Only in projects you marked as trusted')}{s.coderProvider === 'claude' && toggle('loadMcpServers', 'Give Claude your MCP servers and connectors', 'Uses more tokens on every turn. Each use still asks you.')}
      <p className="fine">Tandem {status?.version}. Your data is in <code>{status?.dataDir}</code>.</p></details>
    <p className="fine">Deleting, installing, deploying, network access and changes outside the project always ask you.</p>
  </div></Dialog>
}
