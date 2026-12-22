import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Accounts, calls, personal, store } from './setup.ts'
import { show } from '../e2e/harness.ts'

const t = new Accounts(4616); after(() => t.shutdown())
const methods = (from: number) => calls().slice(from).filter(c => c.method?.startsWith('thread/')).map(c => c.method)

test('a Codex session held open by another program continues in a copy', async () => {
  personal(); await t.start(); await t.call('POST', '/api/setup/model/coder', { provider: 'codex', model: 'gpt-6.3-astra' })
  const { id } = await t.direct()
  await t.send(id, 'one'); let s = await t.settle(id); assert.equal(s.conversation.state, 'COMPLETED', show(s)); const first = s.conversation.claudeSessionId

  // A lock that clears by itself: the same session goes on.
  store('codex').set({ locked: 1 }); let n = calls().length
  await t.send(id, 'two'); s = await t.settle(id); assert.equal(s.conversation.state, 'COMPLETED', show(s))
  assert.equal(s.conversation.claudeSessionId, first); assert.deepEqual(methods(n), ['thread/resume', 'thread/resume'])

  // A lock that stays: a copy of that session takes over, and is the one used from then on.
  store('codex').set({ locked: 1000 }); n = calls().length
  await t.send(id, 'three'); s = await t.settle(id); assert.equal(s.conversation.state, 'COMPLETED', show(s))
  assert.equal(calls().slice(n).find(c => c.method === 'thread/fork').from, first); const copy = s.conversation.claudeSessionId; assert.ok(copy && copy !== first)
  assert.equal(s.messages.filter(m => /continues in a copy/.test(m.text)).length, 1, 'the change is explained once')
  store('codex').set({ locked: 0 }); n = calls().length
  await t.send(id, 'four'); s = await t.settle(id); assert.equal(s.conversation.claudeSessionId, copy); assert.deepEqual(methods(n), ['thread/resume'])
})
