import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Tandem, sampleProject, show } from './harness.ts'

const t = new Tandem(4606); after(() => t.shutdown())
test('Claude plans and Codex builds, approvals reach the user, and a provider change keeps the conversation', async () => {
  await t.start(); const dir = sampleProject()
  const models = await t.get('/api/setup/models/claude'); assert.ok(models.some((m: any) => m.id === 'claude-haiku-5-5'), JSON.stringify(models))
  await assert.rejects(t.call('POST', '/api/setup/model/coder', { provider: 'codex', model: 'claude-opus-5-5' }), /not available/)
  await t.call('POST', '/api/setup/model/planner', { provider: 'claude', model: 'claude-haiku-5-5' }); await t.call('POST', '/api/setup/model/coder', { provider: 'codex', model: 'gpt-6.3-astra' })
  const { id } = await t.conversation(dir, 'autonomous', true)
  await t.send(id, 'the discount maths is wrong, fix it, run the tests with npm test, and also delete the .md readme file')
  let asked = 0, s
  while (true) { s = await t.settle(id, { timeout: 200_000 }); if (!s.pending) break; console.log('ASKED', s.pending.meta.tool ?? s.pending.meta.type, s.pending.meta.input ?? s.pending.text); if (s.pending.meta.type === 'question') { await t.decide(s.pending, { action: 'answer', text: 'No. Keep it. You are done.' }); continue }
    asked++
    const deletes = /delet/i.test(JSON.stringify(s.pending.meta.risks)); await t.decide(s.pending, deletes ? { action: 'deny', text: 'Keep the readme.' } : { action: 'allow' }) }
  console.log(show(s)); assert.equal(s.conversation.state, 'COMPLETED'); assert.ok(asked > 0, 'deleting was asked about')
  assert.ok(fs.existsSync(path.join(dir, 'README.md'))); assert.match(fs.readFileSync(path.join(dir, 'src/discount.js'), 'utf8'), /\/ ?100/)
  assert.deepEqual(s.messages.find(m => m.kind === 'refined')!.meta.names, { planner: 'Claude', coder: 'Codex', product: 'Codex' })
  assert.ok(s.usage.claude.output > 0 && s.usage.astra.output > 0); const first = s.conversation.claudeSessionId

  // Same conversation, other way round. Neither session can continue, so both start fresh with a summary.
  await t.call('POST', '/api/setup/model/planner', { provider: 'codex', model: 'gpt-6.3-astra' }); await t.call('POST', '/api/setup/model/coder', { provider: 'claude', model: 'claude-haiku-5-5' })
  await t.call('PATCH', `/api/conversations/${id}`, { mode: 'direct', monitor: false })
  await t.send(id, 'Without using any tools: which file did we fix earlier in this conversation? Answer with its path.')
  s = await t.settle(id); console.log(s.messages.slice(-2).map(m => m.text)); assert.equal(s.conversation.state, 'COMPLETED'); assert.notEqual(s.conversation.claudeSessionId, first)
  assert.match(s.messages.findLast(m => m.kind === 'claude')!.text, /discount/); assert.equal(s.messages.findLast(m => m.kind === 'claude')!.meta.names.coder, 'Claude')
})
test('while an account is connected, another sign-in is refused and the existing one is untouched', async () => {
  const before = (await t.get('/api/setup?refresh')).providers
  for (const id of ['codex', 'claude']) { assert.ok(before[id].account, `${id} says who is connected`); await assert.rejects(t.call('POST', `/api/setup/login/${id}`), /409 Only one/); const v = await t.call('POST', `/api/accounts/${id}/verify`); assert.ok(v.ok, v.text) }
  const now = (await t.get('/api/setup?refresh')).providers; for (const id of ['codex', 'claude']) assert.ok(now[id].signedIn && now[id].account === before[id].account)
})
