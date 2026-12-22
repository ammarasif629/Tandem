import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Tandem, sampleProject, show } from './harness.ts'

const t = new Tandem(4604); after(() => t.shutdown())
test('stop, crash, resume and errors', async () => {
  await t.start(); const dir = sampleProject(), { id } = await t.conversation(dir, 'direct', false)
  await t.call('PATCH', `/api/conversations/${id}`, { monitor: false })
  await t.send(id, 'The code word is HERON. Write a 900 word essay about integers in plain text, straight into the chat.')
  await t.settle(id, { until: () => t.events.filter(e => e.type === 'delta').length > 5 })
  await assert.rejects(t.call('DELETE', `/api/conversations/${id}`), /409/)
  await t.call('POST', `/api/conversations/${id}/stop`)
  let s = await t.settle(id); assert.equal(s.conversation.state, 'INTERRUPTED'); const session = s.conversation.claudeSessionId; assert.ok(session)
  assert.ok(s.messages.some(m => m.kind === 'claude' && m.meta.status === 'interrupted' && m.text.length > 20), 'partial text is kept')

  assert.ok(s.usage.claude.calls >= 1, 'the interrupted turn still counts')
  const deltas = t.events.filter(e => e.type === 'delta').length
  await t.send(id, 'Again, please: the full 900 words.')
  await t.settle(id, { until: () => t.events.filter(e => e.type === 'delta').length > deltas + 30 })
  await t.kill(); await t.start(); s = await t.snap(id)
  assert.equal(s.conversation.state, 'INTERRUPTED', 'a crash is recovered as interrupted'); assert.ok(s.messages.some(m => m.meta.recovery))
  const n = s.messages.length
  await t.send(id, 'Forget the essay. Reply with only the code word.')
  s = await t.settle(id, { until: s => s.messages.length > n + 1 && ['COMPLETED', 'FAILED'].includes(s.conversation.state) }); console.log(show({ ...s, messages: s.messages.slice(n) }))
  assert.equal(s.conversation.claudeSessionId, session); assert.match(s.messages.findLast(m => m.kind === 'claude')!.text, /HERON/)

  // A model that does not exist: the failure is shown, and the message can still go straight to Claude.
  await t.call('POST', '/api/settings/import', { app: 'tandem', kind: 'settings', settings: { plannerModel: 'gpt-does-not-exist' } })
  const c2 = await t.call('POST', '/api/conversations', { projectId: s.conversation.projectId, mode: 'autonomous' })
  await t.send(c2.id, 'Reply with only the word: ready')
  s = await t.settle(c2.id); console.log(show(s)); assert.equal(s.conversation.state, 'FAILED')
  const err = s.messages.find(m => m.kind === 'error')!; assert.match(err.text, /not supported/); assert.equal(err.meta.canSendDirect, true)
  await t.call('POST', `/api/conversations/${c2.id}/resume`, { direct: true })
  s = await t.settle(c2.id, { until: s => s.conversation.state === 'COMPLETED' }); assert.match(s.messages.findLast(m => m.kind === 'claude')!.text, /ready/i)
})
test('other websites cannot drive the server', async () => {
  const post = (headers: Record<string, string>) => fetch(t.url('/api/shutdown'), { method: 'POST', headers }).then(r => r.status)
  assert.equal(await post({}), 403); assert.equal(await post({ 'x-tandem': '1', origin: 'https://evil.example' }), 403)
  await assert.rejects(t.call('POST', '/api/projects', { path: 'C:\\' }), /400/); await assert.rejects(t.call('POST', '/api/projects', { path: process.env.USERPROFILE }), /400/)
})
