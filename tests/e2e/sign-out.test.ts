/** The real Codex and Claude Code programs, in empty profiles of their own, so this computer's sign-ins are never touched. Uses no quota. */
import { test, after } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { Tandem, sleep } from './harness.ts'

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-profiles-')), codex = process.env.CODEX_HOME = path.join(home, 'codex'), claude = process.env.CLAUDE_CONFIG_DIR = path.join(home, 'claude')
fs.mkdirSync(codex); fs.mkdirSync(claude); for (const k of ['ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN', 'CLAUDE_CODE_OAUTH_TOKEN', 'CODEX_API_KEY']) delete process.env[k]
// Made-up sign-ins in the programs' own files. They open nothing, but both programs count them as signed in.
fs.writeFileSync(path.join(codex, 'auth.json'), JSON.stringify({ auth_mode: 'apikey', OPENAI_API_KEY: 'sk-made-up-0000000000000000' }))
fs.writeFileSync(path.join(claude, '.credentials.json'), JSON.stringify({ claudeAiOauth: { accessToken: 'made-up', refreshToken: 'made-up', expiresAt: 1999999999000, scopes: ['user:inference', 'user:profile'], subscriptionType: 'pro' } }))
const t = new Tandem(4607); after(() => t.shutdown())
test('each program\'s own logout is used, and only for the provider that was chosen', async () => {
  await t.start(); let p = (await t.get('/api/setup')).providers; assert.equal(p.codex.connection, 'connected', JSON.stringify(p.codex)); assert.equal(p.claude.connection, 'connected', JSON.stringify(p.claude))
  await t.call('POST', '/api/accounts/codex/signout'); p = (await t.get('/api/setup')).providers
  assert.equal(p.codex.connection, 'disconnected'); assert.ok(!fs.existsSync(path.join(codex, 'auth.json')), 'Codex removed its sign-in'); assert.equal(p.claude.connection, 'connected')
  await t.call('POST', '/api/accounts/claude/signout'); p = (await t.get('/api/setup')).providers
  assert.equal(p.claude.connection, 'disconnected'); assert.equal(p.claude.found, null); assert.ok(!/accessToken/.test(fs.existsSync(path.join(claude, '.credentials.json')) ? fs.readFileSync(path.join(claude, '.credentials.json'), 'utf8') : ''))
})
test('the OpenAI sign-in starts with a real address and can be cancelled', async () => {
  await t.call('POST', '/api/setup/login/codex'); let l = (await t.get('/api/setup')).providers.codex.login
  assert.ok(l.waiting && new URL(l.url).hostname === 'auth.openai.com'); await t.call('DELETE', '/api/setup/login/codex'); await sleep(300)
  const p = (await t.get('/api/setup?refresh')).providers.codex; assert.equal(p.login, null); assert.equal(p.connection, 'disconnected')
})
