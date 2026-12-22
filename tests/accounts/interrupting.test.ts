import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Accounts, personal } from './setup.ts'

const t = new Accounts(4615); after(() => t.shutdown())

test('confirmed interruption stops the work first', async () => {
  personal(); await t.start(); const { id } = await t.direct(); await t.send(id, 'SLOW job'); await t.settle(id, { until: s => s.conversation.state === 'CLAUDE_EXECUTING' })
  await t.call('POST', '/api/accounts/claude/signout', { when: 'interrupt' }); assert.equal((await t.snap(id)).conversation.state, 'INTERRUPTED'); assert.equal((await t.card('claude')).connection, 'disconnected')
  await t.signIn('claude', 'me@home.example'); await t.call('POST', `/api/conversations/${id}/resume`); assert.equal((await t.settle(id)).conversation.state, 'COMPLETED')
  await t.call('PATCH', `/api/conversations/${id}`, { mode: 'autonomous' }); await t.send(id, 'SLOW-PLAN'); await t.settle(id, { until: s => s.conversation.state === 'REFINING' })
  assert.match((await t.get('/api/accounts/codex/activity'))[0].what, /AI request is in progress/); await t.call('POST', `/api/conversations/${id}/stop`); await t.settle(id)
})
