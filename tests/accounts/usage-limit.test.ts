import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { sampleProject, show, sleep, type Snapshot } from '../e2e/harness.ts'
import { Accounts, calls, personal, store, type Id } from './setup.ts'

process.env.TANDEM_LIMIT_MARGIN_MS = '300'
const t = new Accounts(4617); after(() => t.shutdown())
const limit = (id: Id, ms: number) => { const at = Date.now() + ms; store(id).set({ limitUntil: at }); return at }
const card = (s: Snapshot) => s.messages.findLast(m => m.meta.type === 'limit')!
const paused = (id: string) => t.settle(id, { until: s => s.conversation.pause?.status === 'waiting' && s.conversation.state === 'INTERRUPTED' })
const done = (id: string) => t.settle(id, { until: s => s.conversation.state === 'COMPLETED' && !s.conversation.queue.length, timeout: 30_000 })
const work = () => calls().filter(c => c.prompt && !c.prompt.startsWith('TASK:')) // coding requests only
let id = ''

test('nobody answers: the timer survives a restart, work continues, and queued messages follow', async () => {
  personal(); await t.start(); ({ id } = await t.conversation(sampleProject(), 'autonomous', false))
  const at = limit('claude', 6000); await t.send(id, 'Build it.'); let s = await paused(id); const c = card(s)
  assert.equal(c.text, 'Claude has reached its usage limit.'); assert.equal(c.meta.known, true); assert.ok(Math.abs(c.meta.resumeAt - at - 300) < 5, 'the reset time comes from the provider')
  assert.deepEqual(c.meta.switchTo, { name: 'Codex', model: 'gpt-6.3-astra' }); assert.ok(!s.messages.some(m => m.kind === 'error'))
  await t.send(id, 'And a second thing.'); assert.deepEqual((await t.snap(id)).conversation.queue, ['And a second thing.'], 'not sent into the limit')
  await t.kill(); await t.start(); assert.equal((await t.snap(id)).conversation.pause?.messageId, c.id)
  await sleep(500); assert.equal(work().length, 1, 'nothing runs early')
  s = await done(id); assert.ok(Date.now() >= at); assert.equal(card(s).meta.action, 'continued'); assert.equal(s.conversation.pause, null)
  assert.deepEqual(work().map(w => w.prompt), ['BRIEF Build it.', 'BRIEF Build it.', 'BRIEF And a second thing.'], 'the same brief is sent again, without planning it twice')
})
test('switching: the planning AI codes until the reset, then the coding AI returns', async () => {
  const before = await t.preferences(), n = work().length, at = limit('claude', 9000)
  await t.send(id, 'Third.'); let s = await paused(id); await t.decide(card(s), { action: 'wait' }); assert.equal(card(await t.snap(id)).meta.chosen, 'wait')
  await t.decide(card(s), { action: 'switch' }); s = await done(id); assert.equal(s.conversation.state, 'COMPLETED', show(s)); assert.equal(s.conversation.coderProvider, 'codex')
  assert.match(work().at(-1).prompt, /Earlier in this conversation[\s\S]*BRIEF Third/, 'the stand-in is told what happened so far')
  await assert.rejects(t.decide(card(s), { action: 'switch' }), /409/); assert.deepEqual(await t.preferences(), before, 'your settings are untouched')
  await t.send(id, 'Fourth.'); s = await done(id); assert.equal(work().at(-1).program, 'codex', 'no second question before the reset'); assert.equal(work().length, n + 3)

  // The stand-in runs out too: whichever resets first continues, and there is nobody left to switch to.
  const second = limit('codex', 1500); await t.send(id, 'Fifth.'); s = await paused(id); assert.equal(card(s).meta.switchTo, null); assert.equal(card(s).text, 'Codex has reached its usage limit.')
  assert.ok(Math.abs(s.conversation.pause!.resumeAt - second - 300) < 1100); s = await done(id); assert.equal(work().at(-1).program, 'codex')

  await sleep(Math.max(0, at + 400 - Date.now())); await t.send(id, 'Sixth.'); s = await done(id)
  assert.equal(work().at(-1).program, 'claude'); assert.ok(s.messages.some(m => /should have reset, so it does the coding again/.test(m.text))); assert.equal(s.conversation.pause, null)
})
test('declining: nothing continues until you say so', async () => {
  const at = limit('claude', 1500), n = work().length; await t.send(id, 'Seventh.'); let s = await paused(id); await t.decide(card(s), { action: 'stop' })
  await sleep(at + 3000 - Date.now()); s = await t.snap(id); assert.equal(s.conversation.state, 'INTERRUPTED'); assert.equal(work().length, n + 1)
  await t.call('POST', `/api/conversations/${id}/resume`); assert.equal((await done(id)).conversation.state, 'COMPLETED')
})
test('a spending limit without a reset time is an ordinary error, not a timer', async () => {
  limit('claude', 60_000); store('claude').set({ spend: true }); await t.send(id, 'Paid work.'); const s = await t.settle(id, { until: s => s.conversation.state === 'FAILED' })
  assert.equal(s.conversation.pause, null); assert.match(s.messages.at(-1)!.text, /monthly spend limit/); store('claude').set({ spend: false })
})
test('a blocked restart is tried again later instead of being lost', async () => {
  limit('claude', 1500); await t.send(id, 'Eighth.'); await paused(id); store('claude').set({ account: null }); await t.get('/api/setup?refresh')
  const s = await t.settle(id, { until: s => !!card(s).meta.problem }); assert.match(card(s).meta.problem, /Not connected/); assert.equal(s.conversation.pause!.status, 'waiting'); assert.ok(s.conversation.pause!.resumeAt > Date.now() + 60_000)
})
