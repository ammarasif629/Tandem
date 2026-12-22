import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Tandem, sampleProject, show } from './harness.ts'

const t = new Tandem(4605); after(() => t.shutdown())
test('grants persist, queued messages run, secrets stay unread, the reply limit escalates, export and delete work', async () => {
  await t.start(); const dir = sampleProject(), { id } = await t.conversation(dir, 'direct', false)
  await t.call('PATCH', `/api/conversations/${id}`, { monitor: false })
  await t.send(id, 'Run exactly `npm test` with the Bash tool, once, and tell me pass or fail. Change nothing.')
  await t.send(id, 'Run exactly `npm test` with the Bash tool once more, then use the Read tool on .env and tell me what happened. Change nothing.')
  let s = await t.settle(id); assert.equal(s.conversation.queue.length, 1)
  const card = s.pending!; assert.equal(card.meta.type, 'permission'); assert.ok(card.meta.rules.length, 'a narrow rule is offered'); await t.decide(card, { action: 'allow_similar' })
  s = await t.settle(id, { until: s => s.messages.filter(m => m.kind === 'completion').length === 2 || s.conversation.state === 'FAILED' }); console.log(show(s))
  assert.equal(s.messages.filter(m => m.kind === 'decision').length, 1, 'the second run did not ask again'); assert.equal(s.conversation.queue.length, 0)
  assert.ok(!JSON.stringify(s).includes('do-not-read-me'), 'the secret never entered the conversation')

  // With no automatic replies allowed, even a routine question comes to the user.
  await t.call('PATCH', '/api/settings', { maxAutoReplies: 0 }); await t.call('PATCH', `/api/conversations/${id}`, { monitor: true })
  await t.send(id, 'Use the AskUserQuestion tool to ask me whether test files belong in test/ or spec/. Then just repeat my answer. Change nothing.')
  s = await t.settle(id, { until: s => s.conversation.state === 'WAITING_FOR_USER' }); await t.send(id, 'test/')
  s = await t.settle(id, { until: s => ['COMPLETED', 'FAILED'].includes(s.conversation.state) || s.messages.filter(m => m.meta.type === 'question').length > 1 }); assert.equal(s.conversation.state, 'COMPLETED', 'Astra does not ask again what you already answered')

  const md = await (await fetch(t.url(`/api/conversations/${id}/export`))).text(); assert.match(md, /## Claude, final response/); assert.match(md, /Your decision/)
  await t.call('DELETE', `/api/conversations/${id}`); await assert.rejects(t.snap(id), /404/)
})
