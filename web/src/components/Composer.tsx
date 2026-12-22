import { useLayoutEffect, useRef, useState } from 'react'
import { ArrowUp, Folder, Square, Unplug } from 'lucide-react'
import { api } from '../api.ts'
import { attempt, getState, isActive, sendMessage, useNames, useStore } from '../store.ts'
import { keptText } from './Setup.tsx'
import { providerNames } from '../../../shared/names.ts'
import type { Conversation, Mode, Project } from '../../../shared/types.ts'

const modes: [Mode, string, string][] = [
  ['autonomous', 'Auto-forward', 'Astra writes the brief and sends it to Claude straight away'],
  ['review', 'Review first', 'You check and edit each brief before Claude sees it'],
  ['direct', 'Direct', 'Your exact words go to Claude'],
]
export function Composer({ conv, project, openAccounts }: { conv?: Conversation; project: Project; openAccounts: () => void }) {
  const { planner, t: say } = useNames(), draftKey = `draft:${conv?.id ?? project.id}`, [text, setText] = useState(() => sessionStorage.getItem(draftKey) ?? ''), [busy, setBusy] = useState(false)
  const [newMode, setNewMode] = useState<Mode>(getState().settings?.defaultMode ?? 'autonomous'), mode = conv?.mode ?? newMode
  const area = useRef<HTMLTextAreaElement>(null), active = isActive(conv?.state), asking = conv?.state === 'WAITING_FOR_USER', queues = active && !asking || conv?.pause?.status === 'waiting'
  useLayoutEffect(() => { const a = area.current!; a.style.height = 'auto'; a.style.height = `${Math.min(a.scrollHeight, 260)}px` }, [text])
  // Checked before sending, so a missing account never leaves an empty conversation behind. What you typed stays.
  const { setup, settings } = useStore(), needed = [...new Set([settings!.coderProvider, ...(mode === 'direct' ? [] : [settings!.plannerProvider])])]
  const off = active ? undefined : needed.find(id => setup!.providers[id].connection !== 'connected' || setup!.providers[id].signOut)
  const change = (t: string) => { setText(t); sessionStorage.setItem(draftKey, t) }
  const submit = async () => {
    const t = text.trim(); if (!t || busy || off) return
    setBusy(true); change('')
    if (!await sendMessage(t, mode)) change(t)
    setBusy(false); area.current?.focus()
  }
  const setMode = (m: Mode) => conv ? void attempt(() => api.patch(`/conversations/${conv.id}`, { mode: m })) : setNewMode(m)
  return <div className="composer-wrap">
    {off && <div className="unplugged" role="status"><Unplug size={16} /><p><b>{providerNames[off]}:</b> {setup!.providers[off].signOut ? 'signing out.' : setup!.providers[off].connection === 'changed' ? setup!.providers[off].problem : keptText}</p><button className="btn" onClick={openAccounts}>Open Accounts</button></div>}
    <form className="composer" onSubmit={e => { e.preventDefault(); void submit() }}>
    <textarea ref={area} autoFocus rows={1} value={text} disabled={project.missing} onChange={e => change(e.target.value)} aria-label="Message"
      onKeyDown={e => { if (e.key === 'Enter' && !e.shiftKey && !e.nativeEvent.isComposing) { e.preventDefault(); void submit() } }}
      placeholder={project.missing ? 'This project folder can\'t be found' : asking ? 'Type your answer, or use the card above' : queues ? 'Add a message for when this finishes' : conv ? 'Reply, or ask for the next change' : 'Describe what you want'} />
    <div className="controls">
      <span className="chip" title={project.path}><Folder size={13} /><span className="ellipsis">{project.name}</span></span>
      <div className="modes" role="radiogroup" aria-label={say('How your messages reach Claude')}>{modes.map(([m, label, hint]) => <button key={m} type="button" role="radio" aria-checked={mode === m} title={say(hint)} className={mode === m ? 'on' : ''} onClick={() => setMode(m)}>{label}</button>)}</div>
      {mode === 'direct' && conv && <label className="check" title={say("Astra answers Claude's routine questions and checks the result")}><input type="checkbox" checked={conv.monitor} onChange={e => attempt(() => api.patch(`/conversations/${conv.id}`, { monitor: e.target.checked }))} />{planner} assists</label>}
      <span className="grow" />
      {active && <button type="button" className="btn stop" onClick={() => attempt(() => api.post(`/conversations/${conv!.id}/stop`))}><Square size={12} fill="currentColor" />Stop</button>}
      <button className="send" disabled={!text.trim() || busy || !!off} aria-label={queues ? 'Queue message' : 'Send'} title={queues ? 'Queue message' : 'Send (Enter)'}><ArrowUp size={17} /></button>
    </div>
  </form></div>
}
