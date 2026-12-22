import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { Tandem, sampleProject, show } from './harness.ts'

const t = new Tandem(4601); after(() => t.shutdown())
test('refine, forward, execute, stream, review, restart, continue', async () => {
  await t.start(); const dir = sampleProject()
  const st = await t.get('/api/status'); assert.ok(st.providers.codex.ok && st.providers.claude.ok, JSON.stringify(st))
  const { id } = await t.conversation(dir, 'autonomous', true)
  await t.send(id, 'the discount thing gives wrong prices, fix it and make sure the tests pass')
  let s = await t.settle(id); console.log(show(s)); console.log('states', t.states.join(' > '))
  assert.equal(s.conversation.state, 'COMPLETED')
  const refined = s.messages.find(m => m.kind === 'refined')!; assert.match(refined.text, /discount/i)
  assert.match(refined.text + refined.meta.files, /src\/discount\.js/, 'Astra used the retrieved project context')
  assert.ok(t.events.filter(e => e.type === 'delta').length > 2, 'Claude text was streamed')
  assert.equal(spawnSync(process.execPath, ['--test'], { cwd: dir, env: { ...process.env, NODE_TEST_CONTEXT: undefined } }).status, 0, 'the bug is really fixed')
  assert.ok(s.messages.some(m => m.kind === 'claude' && m.meta.final && m.text)); assert.ok(s.messages.some(m => m.kind === 'completion' && m.meta.files.includes('src/discount.js')))
  for (const k of ['ANALYZING', 'REFINING', 'FORWARDING_TO_CLAUDE', 'CLAUDE_EXECUTING', 'ASTRA_REVIEWING', 'COMPLETED']) assert.ok(t.states.includes(k), k)
  assert.ok(s.usage.astra.input > 0 && s.usage.astra.calls === 2 && s.usage.claude.output > 0)
  const session = s.conversation.claudeSessionId, thread = s.conversation.astraThreadId, count = s.messages.length, firstInput = s.usage.astra.input

  await t.shutdown(); await t.start()
  s = await t.settle(id); assert.equal(s.messages.length, count, 'history survives a restart')
  await t.send(id, 'which file did you just change, and what was wrong with it? one sentence')
  s = await t.settle(id, { until: s => s.messages.length > count + 2 && ['COMPLETED', 'FAILED'].includes(s.conversation.state) }); console.log(show({ ...s, messages: s.messages.slice(count) }))
  assert.equal(s.conversation.state, 'COMPLETED'); assert.equal(s.conversation.claudeSessionId, session, 'same Claude session'); assert.equal(s.conversation.astraThreadId, thread, 'same Astra thread')
  assert.match(s.messages.findLast(m => m.kind === 'claude')!.text, /discount\.js/)
  console.log('astra input, first request', firstInput, 'second', s.usage.astra.input - firstInput)
})
