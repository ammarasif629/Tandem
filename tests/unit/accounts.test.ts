import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { ProviderSession } from '../../server/adapters/process.ts'

process.env.TANDEM_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-accounts-unit-'))
const { judgeAccount } = await import('../../server/accounts.ts'), db = await import('../../server/db.ts'), { recentTalk } = await import('../../server/history.ts')
const who = (key: string | null, workspace: string | null = null): ProviderSession => ({ key, workspace, label: key ?? 'unnamed', plan: null, how: '', stored: true })

test('the connected account is compared with the one really in use', () => {
  const a = judgeAccount('claude', 'account', who('a@x', 'home'), null); assert.equal(a.connection, 'connected')
  assert.equal(judgeAccount('claude', 'account', who('b@x'), a.account).connection, 'changed'); assert.equal(judgeAccount('claude', 'account', who('a@x', 'work'), a.account).connection, 'changed', 'same person, other workspace')
  assert.deepEqual(judgeAccount('claude', 'account', who('a@x'), a.account).account, a.account, 'a detail left out is not a change'); assert.equal(judgeAccount('claude', 'account', null, a.account).connection, 'disconnected')
  assert.deepEqual(judgeAccount('claude', 'none', who('a@x'), a.account), { connection: 'disconnected', account: null, found: 'a@x' })
  assert.equal(judgeAccount('claude', 'account', who('a@x', 'home'), null).account!.id, a.account!.id, 'signing in again as the same person keeps sessions'); assert.notEqual(judgeAccount('claude', 'account', who(null), null).account!.id, judgeAccount('claude', 'account', who(null), null).account!.id)
})
test('older sessions are assigned once, and saved history fits its budget', () => {
  const p = db.addProject(process.env.TANDEM_DATA!, false), c = db.createConversation(p.id, 'direct'); db.updateConversation(c.id, { claudeSessionId: 's' })
  db.claimSessions('codex', 'x'); assert.equal(db.getAccounts(c.id).coder, null); db.claimSessions('claude', 'y'); db.claimSessions('claude', 'z'); assert.deepEqual(db.getAccounts(c.id), { coder: 'y', planner: null })
  for (let i = 0; i < 9; i++) db.addMessage(c.id, 'old', i % 2 ? 'claude' : 'user', `m${i} ${'x'.repeat(100)}`); db.addMessage(c.id, 'now', 'user', 'current')
  const t = recentTalk(c.id, 'now', 350); assert.match(t, /m8/); assert.ok(!/m0|current/.test(t) && t.length < 360); assert.equal(recentTalk(c.id, 'old', 350), 'User: current')
})
