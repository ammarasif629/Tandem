import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { canMove, isActive } from '../../server/state.ts'

process.env.TANDEM_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-db-'))
const db = await import('../../server/db.ts')
const { validateSettings } = await import('../../server/config.ts')

test('state machine', () => {
  assert.ok(canMove('IDLE', 'ANALYZING')); assert.ok(canMove('CLAUDE_EXECUTING', 'FAILED')); assert.ok(canMove('INTERRUPTED', 'FORWARDING_TO_CLAUDE'))
  assert.ok(!canMove('IDLE', 'COMPLETED')); assert.ok(!canMove('COMPLETED', 'CLAUDE_EXECUTING')); assert.ok(!canMove('ANALYZING', 'CLAUDE_EXECUTING'))
  assert.ok(!isActive('IDLE') && !isActive('FAILED') && isActive('WAITING_FOR_USER'))
})
test('conversations, search, usage and crash recovery', () => {
  const p = db.addProject(process.env.TANDEM_DATA!, false), c = db.createConversation(p.id, 'autonomous')
  assert.equal(db.addProject(process.env.TANDEM_DATA!.toUpperCase(), true).id, p.id)
  db.addMessage(c.id, 'r', 'user', 'Build a 100% purple button'); const m = db.addMessage(c.id, 'r', 'decision', 'ok?', { status: 'pending' })
  assert.equal(db.searchConversations('100%').length, 1); assert.equal(db.searchConversations('1_0').length, 0)
  db.addUsage(c.id, 'r', 'astra', { input: 100, cacheRead: 40, output: 5 }); db.addUsage(c.id, 'r', 'claude', { input: 2, cacheRead: 50, cacheWrite: 10, output: 7, cost: 0.5 }); db.addUsage(c.id, 'r', 'prompt_estimate', { input: 999 })
  assert.equal(db.getUsage(c.id).total, 174, 'estimates and cached Astra input are not double counted')
  db.updateConversation(c.id, { state: 'WAITING_FOR_USER', claudeSessionId: 's1' })
  assert.deepEqual(db.recoverInterrupted(), [c.id]); assert.equal(db.getConversation(c.id)!.state, 'INTERRUPTED')
  assert.equal(db.getConversation(c.id)!.claudeSessionId, 's1'); assert.equal(db.getMessage(m.id)!.meta.status, 'expired'); assert.deepEqual(db.recoverInterrupted(), [])
  db.addNote(p.id, 'decision', 'Use SQLite', 'astra'); db.addNote(p.id, 'decision', 'use sqlite', 'astra'); assert.equal(db.listNotes(p.id).length, 1)
  db.removeProject(p.id); assert.equal(db.listMessages(c.id).length, 0)
})
test('settings are validated', () => {
  assert.deepEqual(validateSettings({ maxAutoReplies: 3, unknown: 1 }), { maxAutoReplies: 3 })
  assert.throws(() => validateSettings({ maxAutoReplies: 9999 })); assert.throws(() => validateSettings({ coderModel: '--dangerously-skip-permissions x' }))
})
