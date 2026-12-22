import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import { Accounts, calls, personal, store, type Id } from './setup.ts'
import { sampleProject, show } from '../e2e/harness.ts'

const t = new Accounts(4611); after(() => t.shutdown())
let id = '', projectId = ''

test('personal accounts are connected and a conversation is made', async () => {
  personal()
  await t.start(); ({ id, projectId } = await t.conversation(sampleProject(), 'autonomous', false)); await t.call('PATCH', '/api/settings', { maxAutoReplies: 3 })
  await t.send(id, 'The code word is HERON. Remember it.'); const s = await t.settle(id); assert.equal(s.conversation.state, 'COMPLETED', show(s))
  assert.equal((await t.card('codex')).account, 'me@home.example'); assert.equal((await t.card('claude')).plan, 'pro'); assert.equal((await t.get(`/api/projects/${projectId}/context`)).notes.length, 1)
})
test('a second account is refused while one is connected', async () => {
  for (const p of ['codex', 'claude']) { store(p).set({ next: { email: 'work@corp.example' } }); await assert.rejects(t.call('POST', `/api/setup/login/${p}`), /409 Only one .* Sign out of me@home/); store(p).set({ next: null }) }
  await assert.rejects(t.call('POST', '/api/setup/auth/claude', { mode: 'apikey' }), /404/)
})
for (const [who, name] of [['codex', 'OpenAI'], ['claude', 'Claude']] as const) test(`${name}: sign out, sign in with another account, continue the conversation`, async () => {
  const other: Id = who === 'codex' ? 'claude' : 'codex', data = t.everything(), prefs = await t.preferences(), before = await t.snap(id), otherAccount = (await t.card(other)).account
  await t.call('POST', `/api/accounts/${who}/signout`)
  let c = await t.card(who); assert.equal(c.connection, 'disconnected'); assert.equal(c.account, null); assert.equal(store(who).get().account, null, 'the program itself signed out')
  assert.equal((await t.card(other)).account, otherAccount, 'the other provider is untouched'); assert.equal((await t.card(other)).connection, 'connected')
  assert.equal(t.everything(), data, 'sign-out changed no row'); assert.deepEqual(await t.preferences(), prefs)
  await assert.rejects(t.send(id, 'hello?'), /409 .*[Nn]ot connected|409 .*disconnected/); assert.equal(t.everything(), data, 'a refused message leaves nothing behind')

  await t.signIn(who, 'work@corp.example'); c = await t.card(who); assert.equal(c.account, 'work@corp.example'); assert.ok(c.notice.ok, c.notice.text)
  assert.equal(t.everything(), data, 'sign-in changed no row'); assert.deepEqual((await t.snap(id)).messages, before.messages, 'every message is still there')

  await t.send(id, 'What was the code word?'); const s = await t.settle(id); assert.equal(s.conversation.state, 'COMPLETED', show(s))
  const call = calls().find((x, i, all) => x.program === who && x.prompt && i > all.findLastIndex(y => y.program === who && 'logout' in y))
  assert.equal(call.account, 'work@corp.example'); assert.equal(call.resume, null, 'the other account\'s session is not used'); assert.match(call.prompt, /HERON/, 'context was rebuilt'); assert.match(call.prompt, /stored in cents/, 'project memory was included')
  assert.equal(s.messages.slice(before.messages.length).filter(m => /different account than before/.test(m.text)).length, 1, 'the change is explained once'); assert.equal((await t.get('/api/bootstrap')).conversations.length, 1, 'no new conversation')
  const sessions = [s.conversation.claudeSessionId, s.conversation.astraThreadId]
  await t.send(id, 'And again?'); const s2 = await t.settle(id); assert.deepEqual([s2.conversation.claudeSessionId, s2.conversation.astraThreadId], sessions, 'after that, the new session is reused')
})
