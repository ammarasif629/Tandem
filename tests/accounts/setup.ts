/** The real server, database and Agent SDK, with stand-in provider programs instead of real accounts. Each test file gets its own set, so files can run side by side. */
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import { Tandem, sampleProject, sleep } from '../e2e/harness.ts'

export const accounts = process.env.FAKE_ACCOUNTS = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-accounts-'))
process.env.TANDEM_CODEX_PATH = path.join(import.meta.dirname, 'codex.mjs'); process.env.TANDEM_CLAUDE_PATH = path.join(import.meta.dirname, 'claude.mjs')
process.env.TANDEM_TERMINAL = '/bin/sh' // on a Mac: runs what would open in Terminal, without a window
for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_API_KEY']) delete process.env[k]
export const { store } = await import('./fake.mjs' as string)
export const calls = (): any[] => { try { return fs.readFileSync(path.join(accounts, 'calls.jsonl'), 'utf8').trim().split('\n').map(l => JSON.parse(l)) } catch { return [] } }
export type Id = 'codex' | 'claude'
export const until = async (ok: () => Promise<unknown>, what: string) => { for (let i = 0; i < 200; i++) { if (await ok()) return; await sleep(100) } throw new Error(`Timed out: ${what}`) }
export const personal = () => { for (const id of ['codex', 'claude']) store(id).set({ account: { email: 'me@home.example' } }) }

export class Accounts extends Tandem {
  async card(id: Id) { return (await this.get('/api/setup')).providers[id] }
  async signIn(id: Id, email: string) { store(id).set({ next: { email } }); await this.call('POST', `/api/setup/login/${id}`); await until(async () => { const c = await this.card(id); return c.connection === 'connected' && !c.login?.waiting }, `${id} as ${email}`) }
  /** Every row of every table, so "untouched" means exactly that. */
  everything() { const db = new DatabaseSync(path.join(this.dataDir, 'tandem.db'), { readOnly: true }); try { return JSON.stringify(['projects', 'notes', 'conversations', 'messages', 'usage'].map(n => db.prepare(`SELECT * FROM ${n}`).all())) } finally { db.close() } }
  async preferences() { const { codexAuth, claudeAuth, ...rest } = (await this.get('/api/bootstrap')).settings; return rest }
  direct = async () => { const c = await this.conversation(sampleProject(), 'direct', false); await this.call('PATCH', `/api/conversations/${c.id}`, { monitor: false }); return c }
}
