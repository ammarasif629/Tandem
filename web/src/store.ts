import { useSyncExternalStore } from 'react'
import { api } from './api.ts'
import type { Conversation, Message, Project, ServerEvent, Settings, SetupState, Status, UpdateState, UsageTotals } from '../../shared/types.ts'
import { namesFor, rename, type Names } from '../../shared/names.ts'

export interface State {
  ready: boolean; online: boolean; projects: Project[]; conversations: Conversation[]; settings: Settings | null; status: Status | null; setup: SetupState | null; update: UpdateState | null
  projectId: string | null; openId: string | null; messages: Message[]; usage: UsageTotals | null; toast: string | null; notesVersion: number
}
let state: State = { ready: false, online: true, projects: [], conversations: [], settings: null, status: null, setup: null, update: null, projectId: null, openId: null, messages: [], usage: null, toast: null, notesVersion: 0 }
const listeners = new Set<() => void>()
export const getState = () => state
export function set(p: Partial<State>) { state = { ...state, ...p }; listeners.forEach(l => l()) }
export const useStore = () => useSyncExternalStore(l => { listeners.add(l); return () => listeners.delete(l) }, getState)

const classic: Names = { planner: 'Astra', coder: 'Claude', product: 'Claude Code' }
/** What the two AIs are called now, and a helper that puts those names into fixed wording. */
export function useNames() { const n = state.settings ? namesFor(state.settings) : classic; return { ...n, t: (text: string) => rename(text, n) } }
/** Who took part when a message was written, which may differ from today's settings. */
export function namesOf(m: Message) { const n: Names = m.meta.names ?? classic; return { ...n, t: (text: string) => rename(text, n) } }

let toastTimer = 0
export function toast(message: string) { set({ toast: message }); clearTimeout(toastTimer); toastTimer = window.setTimeout(() => set({ toast: null }), 6000) }
/** Runs an action and shows its error, if any. Resolves to true when it worked. */
export async function attempt(fn: () => Promise<unknown>): Promise<boolean> { try { await fn(); return true } catch (e) { toast((e as Error).message); return false } }

export async function load() {
  const b = await api.get('/bootstrap')
  const remembered = localStorage.getItem('project'), projectId = state.projectId ?? (b.projects.some((p: Project) => p.id === remembered) ? remembered : b.projects[0]?.id ?? null)
  set({ ...b, projectId, ready: true })
  const open = state.openId ?? localStorage.getItem('open')
  if (open && b.conversations.some((c: Conversation) => c.id === open)) await openConversation(open); else if (state.openId) closeConversation()
}
export async function openConversation(id: string) {
  const r = await api.get(`/conversations/${id}`)
  localStorage.setItem('open', id); localStorage.setItem('project', r.conversation.projectId)
  set({ openId: id, messages: r.messages, usage: r.usage, projectId: r.conversation.projectId })
}
export function closeConversation() { localStorage.removeItem('open'); set({ openId: null, messages: [], usage: null }) }
export function selectProject(id: string) { localStorage.setItem('project', id); set({ projectId: id }); const c = state.conversations.find(c => c.id === state.openId); if (c && c.projectId !== id) closeConversation() }

const upsert = <T extends { id: string }>(list: T[], item: T, atStart = false) => list.some(x => x.id === item.id) ? list.map(x => x.id === item.id ? item : x) : atStart ? [item, ...list] : [...list, item]

// Streamed text arrives many times a second; one repaint per frame is enough.
let waiting = new Map<string, string>(), frame = 0
function flush() {
  frame = 0; const d = waiting; waiting = new Map()
  set({ messages: state.messages.map(m => d.has(m.id) ? { ...m, text: m.text + d.get(m.id) } : m) })
}
function handle(e: ServerEvent) {
  if (e.type === 'delta') { if (e.conversationId === state.openId) { waiting.set(e.messageId, (waiting.get(e.messageId) ?? '') + e.text); frame ||= window.setTimeout(flush, 33) } }
  else if (e.type === 'message') { if (e.message.conversationId === state.openId) { waiting.delete(e.message.id); set({ messages: upsert(state.messages, e.message) }) } }
  else if (e.type === 'conversation') set({ conversations: upsert(state.conversations, e.conversation, true).sort((a, b) => b.updatedAt - a.updatedAt) })
  else if (e.type === 'conversation_deleted') { set({ conversations: state.conversations.filter(c => c.id !== e.id) }); if (state.openId === e.id) closeConversation() }
  else if (e.type === 'usage') { if (e.conversationId === state.openId) set({ usage: e.usage }) }
  else if (e.type === 'projects') void api.get<Project[]>('/projects').then(projects => {
    const conversations = state.conversations.filter(c => projects.some(p => p.id === c.projectId))
    set({ projects, conversations, projectId: projects.some(p => p.id === state.projectId) ? state.projectId : projects[0]?.id ?? null })
    if (state.openId && !conversations.some(c => c.id === state.openId)) closeConversation()
  })
  else if (e.type === 'notes') set({ notesVersion: state.notesVersion + 1 })
  else if (e.type === 'status') set({ status: e.status })
  else if (e.type === 'setup') set({ setup: e.setup, ...(state.status && { status: { ...state.status, providers: e.setup.providers } }) })
  else if (e.type === 'settings') set({ settings: e.settings })
}
export function connect() {
  const source = new EventSource('/api/events')
  // Reload everything on each (re)connect, so nothing sent while disconnected is missed.
  source.onopen = () => { set({ online: true }); void attempt(load) }
  source.onerror = () => set({ online: false })
  source.onmessage = m => handle(JSON.parse(m.data))
  return () => source.close()
}

export async function sendMessage(text: string, mode: string): Promise<boolean> {
  return attempt(async () => {
    let id = state.openId
    if (!id) { id = (await api.post<Conversation>('/conversations', { projectId: state.projectId, mode })).id; await openConversation(id) }
    await api.post(`/conversations/${id}/send`, { text })
  })
}
export const isActive = (s?: string) => !!s && !['IDLE', 'COMPLETED', 'FAILED', 'INTERRUPTED'].includes(s)
