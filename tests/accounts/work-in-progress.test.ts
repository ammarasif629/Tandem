import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Accounts, personal, until } from './setup.ts'

const t = new Accounts(4613); after(() => t.shutdown())
let id = ''

test('running work is reported, never cut off silently, and can be waited for', async () => {
  personal(); await t.start(); ({ id } = await t.direct()); await t.send(id, 'SLOW job'); await t.settle(id, { until: s => s.conversation.state === 'CLAUDE_EXECUTING' })
  const [w] = await t.get('/api/accounts/claude/activity'); assert.match(w.what, /coding task is running/); assert.deepEqual(await t.get('/api/accounts/codex/activity'), [], 'direct work does not need OpenAI')
  await assert.rejects(t.call('POST', '/api/accounts/claude/signout'), /409 Signing out now would interrupt/); assert.equal((await t.snap(id)).conversation.state, 'CLAUDE_EXECUTING')
  await t.send(id, 'queued message'); await t.call('POST', '/api/accounts/claude/signout', { when: 'wait' }); assert.equal((await t.card('claude')).signOut, 'waiting')
  await until(async () => (await t.card('claude')).connection === 'disconnected' && !(await t.card('claude')).signOut, 'sign-out after the work')
  const s = await t.snap(id); assert.equal(s.conversation.state, 'COMPLETED', 'the work finished'); assert.deepEqual(s.conversation.queue, ['queued message'], 'the queued message is kept')
  await t.signIn('claude', 'me@home.example')
})
