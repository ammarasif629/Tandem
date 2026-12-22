// The rest of the wizard, with this computer's real sign-ins. Usage: signed-in.mjs <Tandem.exe> <home folder used by first-run> <real user folder> [screenshots]
// Programs come from Tandem's own downloads. The real user folder is only needed because sign-ins live there.
import assert from 'node:assert/strict'
import fs from 'node:fs'
import path from 'node:path'
import { cleanEnvironment, open } from './drive.mjs'
const [exe, home, user, shots] = process.argv.slice(2), data = path.join(home, 'signed-in'), log = (...a) => console.log(...a)
const env = cleanEnvironment(home, { USERPROFILE: user, APPDATA: data, CODEX_HOME: path.join(user, '.codex') }); fs.mkdirSync(data, { recursive: true })
let { page, problems, close } = await open(exe, env, 9333); const shot = n => shots && page.screenshot({ path: path.join(shots, `${n}.png`), scale: "css" }), next = () => page.getByRole('button', { name: 'Next' }), heading = n => page.getByRole('heading', { name: n })
if (process.env.SKIP_WIZARD !== '1') { // set it to repeat only the second half
await page.getByRole('button', { name: 'Start Setup' }).click(); await page.locator('.checks li').nth(5).waitFor(); await next().click()
await page.locator('.provider.codex.ok').waitFor(); await page.locator('.provider.claude.ok').waitFor(); await page.waitForTimeout(300); await shot('7-connected'); log((await page.locator('.provider').allInnerTexts()).map(t => '  ' + t.replace(/\n+/g, ' | ')).join('\n')); await next().click()
await heading('Which AI should understand').waitFor(); await page.locator('.codex .choice').first().waitFor(); await page.locator('.claude .choice').first().waitFor(); await page.waitForTimeout(500); await shot('8-planning'); log('  ' + (await page.locator('.choice').allInnerTexts()).map(t => t.replace(/\n+/g, ': ')).join('\n  '))
await page.waitForFunction(() => document.querySelector('.choice.on')); await next().click()
await heading('Which AI should perform').waitFor(); await page.locator('.claude .choice').first().waitFor()
await page.locator('.claude .choice', { hasText: 'Haiku' }).click(); await page.locator('.claude .choice.on', { hasText: 'Haiku' }).waitFor(); await page.waitForTimeout(800); await shot('9-coding'); await next().click()
await page.getByRole('button', { name: 'Run the test' }).click(); await page.getByText('Testing').first().waitFor(); await shot('10-testing')
await page.getByRole('button', { name: 'Run the test again' }).waitFor({ timeout: 150_000 }); await shot('11-tested'); log((await page.locator('.checks li').allInnerTexts()).map(t => '  ' + t.replace(/\n+/g, ' | ')).join('\n'))
await next().click(); await heading('How do you like to work?').waitFor(); await page.getByRole('radio', { name: 'Review before forwarding' }).click(); await page.waitForTimeout(300); await shot('12-preferences'); await next().click()
await heading('Tandem is ready.').waitFor(); await page.waitForTimeout(700); await shot('13-ready'); log('  ' + (await page.locator('.summary').innerText()).replace(/\n+/g, ' | ')); await page.getByRole('button', { name: 'Launch Tandem' }).click()
await page.locator('.app').waitFor(); await page.waitForTimeout(300); await shot('14-app')
}
await close()

// Everything was saved, and running setup again keeps the data.
;({ page, problems, close } = await open(exe, env, 9334)); await page.locator('.app').waitFor(); log('second start goes straight to the app')
const api = (m, p, b) => page.evaluate(async ([m, p, b]) => (await fetch('/api' + p, { method: m, ...(m !== 'GET' && { headers: { 'x-tandem': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(b ?? {}) }) })).json(), [m, p, b])
const { settings } = await api('GET', '/bootstrap'); assert.equal(settings.defaultMode, 'review'); assert.equal(settings.coderModel, 'claude-haiku-5-5'); assert.ok(settings.setupComplete)
const project = path.join(home, 'demo'); fs.mkdirSync(project, { recursive: true }); fs.writeFileSync(path.join(project, 'README.md'), '# Demo\n'); const p = await api('POST', '/projects', { path: project }); const c = await api('POST', '/conversations', { projectId: p.id, mode: 'autonomous' })
await page.reload(); await page.locator('.convs button').first().click(); await page.getByRole('textbox', { name: 'Message' }).fill('add a file hello.py that prints hello, dont run anything'); await page.keyboard.press('Enter')
await page.locator('.completion').waitFor({ timeout: 120_000 }); await shot('15-work'); assert.ok(fs.existsSync(path.join(project, 'hello.py'))); log('real request finished in the packaged app')
await page.getByTitle('Connections and settings').click(); await page.waitForTimeout(400); await shot('16-settings'); await page.getByRole('button', { name: 'Run Setup Wizard Again' }).click(); await heading('Welcome to Tandem.').waitFor(); await page.getByRole('button', { name: 'Close setup' }).click(); await page.locator('.app').waitFor()
const before = (await api('GET', '/bootstrap')).conversations.length; await api('POST', '/settings/reset', {}); await page.locator('.wizard').waitFor(); const after = await api('GET', '/bootstrap'); assert.equal(after.conversations.length, before); assert.equal(after.settings.setupComplete, false); log('reset settings kept the conversation')
log('page problems:', problems); await close()
