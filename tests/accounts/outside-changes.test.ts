import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { Accounts, calls, personal, store } from './setup.ts'

const t = new Accounts(4614); after(() => t.shutdown())

test('an account changed by another app is never used without asking', async () => {
  personal(); await t.start(); const { id } = await t.direct(); await t.send(id, 'hello'); await t.settle(id)
  store('claude').set({ account: { email: 'stranger@else.example' } }); await t.get('/api/setup?refresh')
  let c = await t.card('claude'); assert.equal(c.connection, 'changed'); assert.match(c.problem, /from me@home.example to stranger@else.example/); const n = calls().length
  await assert.rejects(t.send(id, 'hi'), /409 .*changed outside Tandem/); assert.equal(calls().length, n)
  await assert.rejects(t.call('POST', '/api/setup/login/claude', { use: 'someone@old.example' }), /409/); await t.call('POST', '/api/setup/login/claude', { use: c.found }); assert.equal((await t.card('claude')).account, 'stranger@else.example')
  // Signed out in Tandem stays signed out, even if another app signs in again.
  await t.call('POST', '/api/accounts/claude/signout'); store('claude').set({ account: { email: 'stranger@else.example' } }); await t.get('/api/setup?refresh')
  c = await t.card('claude'); assert.equal(c.connection, 'disconnected'); assert.equal(c.found, 'stranger@else.example'); await assert.rejects(t.send(id, 'hi'), /409/)
  await assert.rejects(t.call('POST', '/api/setup/login/claude'), /409 .*still signed in as stranger/)
  await t.call('POST', '/api/accounts/claude/signout'); await t.signIn('claude', 'me@home.example')
})
test('a failed sign-out is reported as still connected, and a restart keeps the account', async () => {
  store('codex').set({ refuseLogout: true }); await assert.rejects(t.call('POST', '/api/accounts/codex/signout'), /Codex could not sign out/); assert.equal((await t.card('codex')).connection, 'connected'); store('codex').set({ refuseLogout: false })
  await t.call('POST', '/api/accounts/codex/signout'); await t.shutdown(); await t.start(); assert.equal((await t.card('codex')).connection, 'disconnected', 'still signed out after a restart'); assert.equal((await t.card('claude')).account, 'me@home.example')
  assert.ok(!/key|token/i.test(Object.keys(JSON.parse(fs.readFileSync(path.join(t.dataDir, 'settings.json'), 'utf8'))).filter(k => k !== 'showTokens' && k !== 'astraRotateTokens').join()))
})
