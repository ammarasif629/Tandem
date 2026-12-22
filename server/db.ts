import { DatabaseSync } from 'node:sqlite'
import { randomUUID } from 'node:crypto'
import path from 'node:path'
import fs from 'node:fs'
import { dataDir, getSettings, hasSettingsFile, legacyDb, saveSettings, validateSettings } from './config.ts'
import type { Conversation, Message, MessageKind, Mode, Note, NoteKind, Project, UsageTotals } from '../shared/types.ts'

const file = path.join(dataDir, 'tandem.db')
if (legacyDb && !fs.existsSync(file) && fs.existsSync(legacyDb)) {
  // Bring version 1.0's conversations along. The old file is copied, not moved.
  const old = new DatabaseSync(legacyDb)
  try { old.exec(`VACUUM INTO '${file.replaceAll("'", "''")}'`) } finally { old.close() }
}
const db = new DatabaseSync(file)
db.exec(`
PRAGMA journal_mode = WAL;
PRAGMA foreign_keys = ON;
PRAGMA busy_timeout = 3000;
CREATE TABLE IF NOT EXISTS projects (
  id TEXT PRIMARY KEY, name TEXT NOT NULL, path TEXT NOT NULL UNIQUE COLLATE NOCASE, trusted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS notes (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  kind TEXT NOT NULL, text TEXT NOT NULL, done INTEGER NOT NULL DEFAULT 0, source TEXT NOT NULL, created_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS conversations (
  id TEXT PRIMARY KEY, project_id TEXT NOT NULL REFERENCES projects(id) ON DELETE CASCADE,
  title TEXT NOT NULL, mode TEXT NOT NULL, state TEXT NOT NULL DEFAULT 'IDLE', monitor INTEGER NOT NULL DEFAULT 1,
  claude_session_id TEXT, claude_cost REAL NOT NULL DEFAULT 0, astra_thread_id TEXT, astra_state TEXT NOT NULL DEFAULT '{}', grants TEXT NOT NULL DEFAULT '[]',
  summary TEXT NOT NULL DEFAULT '', queue TEXT NOT NULL DEFAULT '[]', created_at INTEGER NOT NULL, updated_at INTEGER NOT NULL);
CREATE TABLE IF NOT EXISTS messages (
  seq INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE,
  conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE,
  run_id TEXT, kind TEXT NOT NULL, text TEXT NOT NULL, meta TEXT NOT NULL DEFAULT '{}', created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS messages_conv ON messages(conversation_id, seq);
CREATE TABLE IF NOT EXISTS usage (
  id INTEGER PRIMARY KEY, conversation_id TEXT NOT NULL REFERENCES conversations(id) ON DELETE CASCADE, run_id TEXT,
  source TEXT NOT NULL, input INTEGER NOT NULL DEFAULT 0, cache_read INTEGER NOT NULL DEFAULT 0, cache_write INTEGER NOT NULL DEFAULT 0,
  output INTEGER NOT NULL DEFAULT 0, cost REAL NOT NULL DEFAULT 0, created_at INTEGER NOT NULL);
CREATE INDEX IF NOT EXISTS usage_conv ON usage(conversation_id);
`)

type Row = Record<string, any>
const all = (sql: string, ...p: any[]) => db.prepare(sql).all(...p) as Row[]
const get = (sql: string, ...p: any[]) => db.prepare(sql).get(...p) as Row | undefined
const run = (sql: string, ...p: any[]) => db.prepare(sql).run(...p)

export const closeDb = () => db.close()

// ---- upgrades from version 1.0
const columns = all('PRAGMA table_info(conversations)').map(c => c.name)
if (!columns.includes('coder_provider')) db.exec(`ALTER TABLE conversations ADD COLUMN coder_provider TEXT NOT NULL DEFAULT 'claude'; ALTER TABLE conversations ADD COLUMN planner_provider TEXT NOT NULL DEFAULT 'codex'`)
// Which account each session belongs to. Empty means it is not known.
if (!columns.includes('coder_account')) db.exec('ALTER TABLE conversations ADD COLUMN coder_account TEXT; ALTER TABLE conversations ADD COLUMN planner_account TEXT')
if (!columns.includes('pause')) db.exec('ALTER TABLE conversations ADD COLUMN pause TEXT')
if (get("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'settings'")) {
  const renamed: Record<string, string> = { astraModel: 'plannerModel', astraEffort: 'plannerEffort', claudeModel: 'coderModel', claudeEffort: 'coderEffort' }
  if (!hasSettingsFile()) for (const r of all('SELECT key, value FROM settings')) try { saveSettings(validateSettings({ [renamed[r.key] ?? r.key]: JSON.parse(r.value) })) } catch { /* not valid any more */ }
  db.exec('DROP TABLE settings')
}

// ---- projects
const toProject = (r: Row): Project => ({ id: r.id, name: r.name, path: r.path, trusted: !!r.trusted, createdAt: r.created_at, missing: !fs.existsSync(r.path) })
export const listProjects = () => all('SELECT * FROM projects ORDER BY name COLLATE NOCASE').map(toProject)
export const getProject = (id: string) => { const r = get('SELECT * FROM projects WHERE id = ?', id); return r && toProject(r) }
export function addProject(dir: string, trusted: boolean): Project {
  const existing = get('SELECT * FROM projects WHERE path = ?', dir)
  if (existing) return toProject(existing)
  const id = randomUUID()
  run('INSERT INTO projects VALUES (?, ?, ?, ?, ?)', id, path.basename(dir) || dir, dir, trusted ? 1 : 0, Date.now())
  return getProject(id)!
}
export function updateProject(id: string, p: { name?: string; trusted?: boolean }) {
  if (p.name !== undefined) run('UPDATE projects SET name = ? WHERE id = ?', p.name, id)
  if (p.trusted !== undefined) run('UPDATE projects SET trusted = ? WHERE id = ?', p.trusted ? 1 : 0, id)
}
export const removeProject = (id: string) => run('DELETE FROM projects WHERE id = ?', id)

// ---- notes
const toNote = (r: Row): Note => ({ id: r.id, projectId: r.project_id, kind: r.kind, text: r.text, done: !!r.done, source: r.source, createdAt: r.created_at })
export const listNotes = (projectId: string) => all('SELECT * FROM notes WHERE project_id = ? ORDER BY created_at DESC', projectId).map(toNote)
export function addNote(projectId: string, kind: NoteKind, text: string, source: 'astra' | 'user') {
  const clean = text.trim().slice(0, 500)
  if (!clean || get('SELECT 1 FROM notes WHERE project_id = ? AND kind = ? AND lower(text) = lower(?)', projectId, kind, clean)) return
  run('INSERT INTO notes VALUES (?, ?, ?, ?, 0, ?, ?)', randomUUID(), projectId, kind, clean, source, Date.now())
}
export const setNoteDone = (id: string, done: boolean) => run('UPDATE notes SET done = ? WHERE id = ?', done ? 1 : 0, id)
export const deleteNote = (id: string) => run('DELETE FROM notes WHERE id = ?', id)

// ---- conversations
const toConv = (r: Row): Conversation => ({
  id: r.id, projectId: r.project_id, title: r.title, mode: r.mode, state: r.state, monitor: !!r.monitor,
  claudeSessionId: r.claude_session_id, astraThreadId: r.astra_thread_id, coderProvider: r.coder_provider, plannerProvider: r.planner_provider, summary: r.summary, queue: JSON.parse(r.queue), pause: r.pause ? JSON.parse(r.pause) : null,
  createdAt: r.created_at, updatedAt: r.updated_at,
})
export const listConversations = () => all('SELECT * FROM conversations ORDER BY updated_at DESC').map(toConv)
export const pausedConversations = () => all('SELECT * FROM conversations WHERE pause IS NOT NULL').map(toConv).filter(c => c.pause!.status === 'waiting')
export const getConversation = (id: string) => { const r = get('SELECT * FROM conversations WHERE id = ?', id); return r && toConv(r) }
export function createConversation(projectId: string, mode: Mode): Conversation {
  const id = randomUUID(), now = Date.now()
  const s = getSettings()
  run('INSERT INTO conversations (id, project_id, title, mode, coder_provider, planner_provider, created_at, updated_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)', id, projectId, 'New conversation', mode, s.coderProvider, s.plannerProvider, now, now)
  return getConversation(id)!
}
const convCols: Record<string, string> = {
  title: 'title', mode: 'mode', state: 'state', monitor: 'monitor', claudeSessionId: 'claude_session_id', claudeCost: 'claude_cost',
  astraThreadId: 'astra_thread_id', coderProvider: 'coder_provider', plannerProvider: 'planner_provider', astraState: 'astra_state', coderAccount: 'coder_account', plannerAccount: 'planner_account', grants: 'grants', summary: 'summary', queue: 'queue', pause: 'pause',
}
export function updateConversation(id: string, patch: Record<string, any>): Conversation {
  for (const [k, v] of Object.entries(patch)) {
    if (!convCols[k]) throw new Error(`Unknown conversation field ${k}`)
    const value = typeof v === 'boolean' ? Number(v) : v !== null && typeof v === 'object' ? JSON.stringify(v) : v
    run(`UPDATE conversations SET ${convCols[k]} = ?, updated_at = ? WHERE id = ?`, value, Date.now(), id)
  }
  return getConversation(id)!
}
export const getAstraState = (id: string): Row => JSON.parse(get('SELECT astra_state FROM conversations WHERE id = ?', id)?.astra_state ?? '{}')
export const getAccounts = (id: string): { coder: string | null; planner: string | null } => { const r = get('SELECT coder_account, planner_account FROM conversations WHERE id = ?', id); return { coder: r?.coder_account ?? null, planner: r?.planner_account ?? null } }
/** For sessions made before accounts were tracked: they belong to the account that was already connected. */
export function claimSessions(provider: string, account: string) {
  run('UPDATE conversations SET coder_account = ? WHERE coder_provider = ? AND coder_account IS NULL AND claude_session_id IS NOT NULL', account, provider)
  run('UPDATE conversations SET planner_account = ? WHERE planner_provider = ? AND planner_account IS NULL AND astra_thread_id IS NOT NULL', account, provider)
}
export const getGrants = (id: string): string[] => JSON.parse(get('SELECT grants FROM conversations WHERE id = ?', id)?.grants ?? '[]')
/** Claude reports a running total for the session, kept across resumes. Returns what was added since last time. */
export function claudeCostSince(id: string, total: number): number {
  const last = get('SELECT claude_cost FROM conversations WHERE id = ?', id)?.claude_cost ?? 0
  updateConversation(id, { claudeCost: total })
  return total >= last ? total - last : total
}
/** Honours the "keep history" preference. Unfinished conversations are never removed. */
export function pruneHistory(days: number): number {
  if (!days) return 0
  return Number(run(`DELETE FROM conversations WHERE updated_at < ? AND state IN ('IDLE','COMPLETED')`, Date.now() - days * 86_400_000).changes)
}
export const deleteAllHistory = () => { db.exec('DELETE FROM projects') }
export const deleteConversation = (id: string) => run('DELETE FROM conversations WHERE id = ?', id)

export function searchConversations(q: string): { id: string; snippet: string }[] {
  const like = `%${q.replace(/[\\%_]/g, '\\$&')}%`
  const rows = all(`SELECT c.id, (SELECT m.text FROM messages m WHERE m.conversation_id = c.id AND m.kind NOT IN ('tool','event') AND m.text LIKE ? ESCAPE '\\' ORDER BY m.seq DESC LIMIT 1) AS hit
    FROM conversations c WHERE hit IS NOT NULL OR c.title LIKE ? ESCAPE '\\' ORDER BY c.updated_at DESC LIMIT 100`, like, like)
  return rows.map(r => {
    const t: string = r.hit ?? '', at = Math.max(0, t.toLowerCase().indexOf(q.toLowerCase()) - 30)
    return { id: r.id, snippet: t.slice(at, at + 110).replace(/\s+/g, ' ') }
  })
}

// ---- messages
const toMsg = (r: Row): Message => ({ id: r.id, conversationId: r.conversation_id, runId: r.run_id, seq: r.seq, kind: r.kind, text: r.text, meta: JSON.parse(r.meta), createdAt: r.created_at })
export const listMessages = (cid: string) => all('SELECT * FROM messages WHERE conversation_id = ? ORDER BY seq', cid).map(toMsg)
export const getMessage = (id: string) => { const r = get('SELECT * FROM messages WHERE id = ?', id); return r && toMsg(r) }
export function addMessage(cid: string, runId: string | null, kind: MessageKind, text: string, meta: Row = {}): Message {
  const id = randomUUID()
  run('INSERT INTO messages (id, conversation_id, run_id, kind, text, meta, created_at) VALUES (?, ?, ?, ?, ?, ?, ?)', id, cid, runId, kind, text, JSON.stringify(meta), Date.now())
  return getMessage(id)!
}
export function updateMessage(id: string, text?: string, meta?: Row): Message | undefined {
  if (text !== undefined) run('UPDATE messages SET text = ? WHERE id = ?', text, id)
  if (meta) { const cur = getMessage(id); if (cur) run('UPDATE messages SET meta = ? WHERE id = ?', JSON.stringify({ ...cur.meta, ...meta }), id) }
  return getMessage(id)
}

// ---- usage. Only numbers reported by the CLIs are stored; estimates are kept under their own source names.
export type UsageSource = 'astra' | 'claude' | 'prompt_estimate' | 'context_estimate'
export function addUsage(cid: string, runId: string | null, source: UsageSource, u: { input?: number; cacheRead?: number; cacheWrite?: number; output?: number; cost?: number }) {
  run('INSERT INTO usage (conversation_id, run_id, source, input, cache_read, cache_write, output, cost, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)',
    cid, runId, source, u.input ?? 0, u.cacheRead ?? 0, u.cacheWrite ?? 0, u.output ?? 0, u.cost ?? 0, Date.now())
}
export function getUsage(cid: string, runId?: string): UsageTotals {
  const rows = all(`SELECT source, SUM(input) i, SUM(cache_read) r, SUM(cache_write) w, SUM(output) o, SUM(cost) c, COUNT(*) n
    FROM usage WHERE conversation_id = ? ${runId ? 'AND run_id = ?' : ''} GROUP BY source`, ...(runId ? [cid, runId] : [cid]))
  const s = Object.fromEntries(rows.map(r => [r.source, r]))
  const a = s.astra ?? {}, c = s.claude ?? {}
  const n = (x: any) => x ?? 0
  return {
    promptTokensEstimated: n(s.prompt_estimate?.i), contextTokensEstimated: n(s.context_estimate?.i),
    astra: { input: n(a.i), cached: n(a.r), output: n(a.o), calls: n(a.n) },
    claude: { input: n(c.i), cacheRead: n(c.r), cacheWrite: n(c.w), output: n(c.o), calls: n(c.n), costUsd: n(c.c) },
    // Astra's input already includes its cached part; Claude reports its three input parts separately.
    total: n(a.i) + n(a.o) + n(c.i) + n(c.r) + n(c.w) + n(c.o),
  }
}

/** After a crash or restart nothing is running, so anything mid-flight becomes INTERRUPTED. */
export function recoverInterrupted(): string[] {
  const rows = all(`SELECT id FROM conversations WHERE state NOT IN ('IDLE','COMPLETED','FAILED','INTERRUPTED')`)
  for (const { id } of rows) {
    updateConversation(id, { state: 'INTERRUPTED' })
    for (const m of listMessages(id)) {
      if (m.meta.status === 'pending') updateMessage(m.id, undefined, { status: 'expired' })
      if (m.meta.status === 'streaming' || m.meta.status === 'running') updateMessage(m.id, undefined, { status: 'interrupted' })
    }
    addMessage(id, null, 'event', 'Tandem closed while this was running. The session was saved, so you can resume it.', { recovery: true })
  }
  return rows.map(r => r.id)
}
