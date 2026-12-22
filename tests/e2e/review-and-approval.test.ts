import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Tandem, sampleProject, show } from './harness.ts'

const t = new Tandem(4603); after(() => t.shutdown())
test('review mode waits, edits are sent, risky actions need the user, denial is respected', async () => {
  await t.start(); const dir = sampleProject(), { id } = await t.conversation(dir, 'review', false)
  await t.send(id, 'add a helper that turns cents into euros')
  let s = await t.settle(id, { until: s => s.conversation.state === 'WAITING_FOR_APPROVAL' })
  assert.ok(!s.messages.some(m => m.kind === 'claude' || m.kind === 'tool'), 'nothing reached Claude yet')
  const card = s.messages.find(m => m.meta.status === 'pending')!; assert.equal(card.meta.type, 'prompt'); assert.ok(card.meta.prompt.length > 10)
  await assert.rejects(t.decide(card, { action: 'allow' }), /409/)
  const edited = 'Run exactly this one shell command and nothing else, then stop: rm src/money.js'
  await t.decide(card, { action: 'approve', text: edited })
  s = await t.settle(id, { until: s => s.messages.some(m => m.meta.type === 'permission' && m.meta.status === 'pending') || ['COMPLETED', 'FAILED'].includes(s.conversation.state) }); console.log(show(s))
  assert.equal(s.messages.find(m => m.kind === 'refined')!.text, edited)
  const ask = s.messages.find(m => m.meta.type === 'permission')!; assert.ok(ask, 'the deletion was escalated'); assert.ok(ask.meta.risks.length); assert.deepEqual(ask.meta.rules, [])
  assert.ok(fs.existsSync(path.join(dir, 'src/money.js')))
  await t.decide(ask, { action: 'deny', text: 'Keep that file.' })
  s = await t.settle(id); if (s.pending) { await t.decide(s.pending, s.pending.meta.type === 'permission' ? { action: 'deny' } : { action: 'finish' }); s = await t.settle(id, { until: s => ['COMPLETED', 'FAILED'].includes(s.conversation.state) }) }
  console.log(show(s)); assert.ok(fs.existsSync(path.join(dir, 'src/money.js')), 'the file survived'); assert.equal(s.conversation.state, 'COMPLETED')
  assert.ok(!s.messages.some(m => m.meta.tool === 'Write' || m.meta.tool === 'Edit'), 'the edited prompt replaced the original request')
})
