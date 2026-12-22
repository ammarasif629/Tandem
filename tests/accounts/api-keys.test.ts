import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { Accounts, calls, personal, store } from './setup.ts'
import { show } from '../e2e/harness.ts'

test('API keys follow the same rule and never fall back to another sign-in', async () => {
  process.env.NODE_OPTIONS = `--import ${pathToFileURL(path.join(import.meta.dirname, 'desktop.mjs'))}`
  const d = new Accounts(4612); try {
    personal(); await d.start(); delete process.env.NODE_OPTIONS
    await assert.rejects(d.call('POST', '/api/setup/key/claude', { key: 'sk-first-key-0000000001111' }), /409 Only one Claude/); await d.call('POST', '/api/accounts/claude/signout')
    await assert.rejects(d.call('POST', '/api/setup/key/claude', { key: 'sk-bad-key-00000000000000' }), /not accepted/); await d.call('POST', '/api/setup/key/claude', { key: 'sk-first-key-0000000001111' })
    assert.equal((await d.card('claude')).account, 'API key ending in 1111'); await assert.rejects(d.call('POST', '/api/setup/key/claude', { key: 'sk-second-key-000000002222' }), /409/); await assert.rejects(d.call('DELETE', '/api/setup/key/claude'), /409/)
    const c = await d.direct(); await d.send(c.id, 'hi'); const s = await d.settle(c.id); assert.equal(s.conversation.state, 'COMPLETED', show(s)); assert.equal(calls().findLast(x => x.program === 'claude' && x.prompt)?.account, 'key:sk-first-key-0000000001111')
    store('claude').set({ account: { email: 'cli@home.example' } }); await d.call('POST', '/api/accounts/claude/signout')
    const k = await d.card('claude'); assert.equal(k.connection, 'disconnected'); assert.equal(k.hasKey, false); assert.equal(k.found, 'cli@home.example'); assert.equal(store('claude').get().account.email, 'cli@home.example', 'the program\'s own sign-in is not Tandem\'s to remove here')
    assert.ok(!fs.readFileSync(path.join(d.dataDir, 'accounts.json'), 'utf8').includes('sk-'))
    await d.call('POST', '/api/setup/login/claude', { use: 'cli@home.example' }); await d.call('POST', '/api/settings/reset', { keys: true }); assert.equal((await d.card('claude')).account, 'cli@home.example')
  } finally { delete process.env.NODE_OPTIONS; await d.shutdown() }
})
