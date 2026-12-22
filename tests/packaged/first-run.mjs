// First start on a "new" computer, up to the point where a person signs in. Usage: first-run.mjs <Tandem.exe> <empty home folder> [screenshot folder]
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import path from 'node:path'
import { cleanEnvironment, open } from './drive.mjs'
const [exe, home, shots] = process.argv.slice(2), env = cleanEnvironment(home), log = (...a) => console.log(...a)
for (const t of ['node', 'npm', 'python', 'codex', 'claude', 'git']) assert.notEqual(spawnSync('where.exe', [t], { env }).status, 0, `${t} is visible`)
log('no node, npm, python, codex, claude or git visible')
let { page, ms, problems, close } = await open(exe, env, 9331); const shot = n => shots && page.screenshot({ path: path.join(shots, `${n}.png`), scale: "css" })
const next = () => page.getByRole('button', { name: 'Next' }), card = n => page.locator(`.provider.${n}`)
log('window ready in', ms, 'ms')
await page.getByRole('heading', { name: 'Welcome to Tandem.' }).waitFor(); await shot('1-welcome'); await page.getByRole('button', { name: 'Start Setup' }).click()
await page.locator('.checks li').nth(5).waitFor(); await shot('2-computer'); log((await page.locator('.checks li').allInnerTexts()).map(t => '  ' + t.replace(/\n+/g, ' | ')).join('\n'))
await next().click(); await card('codex').getByText('Not installed').waitFor(); assert.equal(await next().isDisabled(), true); await shot('3-connect')
await card('codex').getByRole('button', { name: 'Install Codex' }).click(); await card('claude').getByRole('button', { name: 'Install Claude Code' }).click()
await page.waitForTimeout(1500); await shot('4-installing')
const t0 = Date.now(), seen = new Set()
while (true) { const s = await page.locator('.installing .now, .provider .problem').allInnerTexts(); s.forEach(x => seen.add(x)); if (!await page.locator('.installing').count()) break; if (Date.now() - t0 > 400_000) throw new Error('install took too long'); await page.waitForTimeout(150) }
log('install finished in', Math.round((Date.now() - t0) / 1000), 's; saw', [...seen].join(', ')); await page.waitForTimeout(3000); await shot('5-installed')
log((await page.locator('.provider').allInnerTexts()).map(t => '  ' + t.replace(/\n+/g, ' | ').slice(0, 300)).join('\n'))
for (const p of ['codex', 'claude']) { await card(p).getByLabel('API key').fill('sk-not-a-real-key-000000000000'); await card(p).getByRole('button', { name: 'Save key' }).click(); log(p, 'bad key:', await card(p).locator('.problem').innerText()) }
assert.equal(await next().isDisabled(), true); await shot('6-bad-key')
await close(); log('closed cleanly')
;({ page, problems, close } = await open(exe, env, 9332)); await page.getByRole('heading', { name: 'Connect your AI accounts' }).waitFor(); await card('codex').getByText('Not connected').waitFor(); log('reopened on the same step, programs still installed')
log('page problems:', problems.filter(p => !/400/.test(p))); await close()
