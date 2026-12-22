import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Tandem, sampleProject, show } from './harness.ts'

const t = new Tandem(4602); after(() => t.shutdown())
test('Astra answers a routine question alone and escalates a personal one', async () => {
  await t.start(); const dir = sampleProject(), { id, projectId } = await t.conversation(dir, 'direct', true)
  await t.send(id, 'Add src/tax.js exporting addTax(cents, percent). Before writing it, use the AskUserQuestion tool to ask exactly one question: should prices be handled as integer cents or as decimal dollars in this project? Do not look it up yourself. No tests needed.')
  let s = await t.settle(id, { approve: true }); console.log(show(s))
  assert.equal(s.conversation.state, 'COMPLETED')
  const auto = s.messages.find(m => m.kind === 'astra' && m.meta.via === 'question')!; assert.ok(auto, 'Astra answered'); assert.match(auto.text, /cent/i); assert.match(auto.meta.category, /^[AB]$/)
  assert.ok(!s.messages.some(m => m.meta.type === 'question'), 'the user was not interrupted'); assert.ok(fs.existsSync(path.join(dir, 'src/tax.js')))

  const n = s.messages.length
  await t.send(id, 'I want a landing page index.html for this. Before writing it, use the AskUserQuestion tool to ask me which visual style I personally prefer: playful and colourful, or dark and minimal. Then write a tiny page, under 20 lines, in that style.')
  s = await t.settle(id, { until: s => s.messages.length > n && s.conversation.state === 'WAITING_FOR_USER' })
  const card = s.messages.find(m => m.meta.status === 'pending')!; assert.equal(card.meta.type, 'question'); assert.match(card.meta.category, /^[CD]$/)
  await t.decide(card, { action: 'answer', answers: { [card.meta.questions[0].question]: card.meta.questions[0].options[1].label } })
  s = await t.settle(id, { approve: true, until: s => ['COMPLETED', 'FAILED'].includes(s.conversation.state) }); console.log(show({ ...s, messages: s.messages.slice(n) }))
  assert.equal(s.conversation.state, 'COMPLETED'); assert.ok(fs.existsSync(path.join(dir, 'index.html')))
  assert.ok((await t.get(`/api/projects/${projectId}/context`)).profile.tree.includes('index.html'), 'context follows the files')
})
