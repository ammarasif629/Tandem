import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { generateKeyPairSync, sign } from 'node:crypto'
import { DatabaseSync } from 'node:sqlite'
import { spawnSync } from 'node:child_process'

// The full path: GitHub's Windows temp folder is a short name (RUNNER~1), and the policy asks about any path with "~".
const dir = process.env.TANDEM_DATA = fs.realpathSync.native(fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-setup-')))
const { judge } = await import('../../server/policy.ts'), { innerCommand } = await import('../../server/adapters/codex-coder.ts'), { namesFor, rename, voice } = await import('../../shared/names.ts')
const { verifyRelease } = await import('../../server/update.ts'), { olderThan } = await import('../../server/integrations.ts'), setup = await import('../../server/setup.ts'), config = await import('../../server/config.ts')

const root = path.join(dir, 'project'); fs.mkdirSync(path.join(root, 'src'), { recursive: true })
const ps = (command: string, trusted = false, cwd?: string) => judge('PowerShell', { command, cwd }, { root, trusted, routineCommands: true }).allow

const windowsOnly = { skip: process.platform !== 'win32' }
test('Codex reading files inside the project does not need approval', windowsOnly, () => {
  for (const c of ['Get-Content -Raw a.js', "Get-Content 'src/a b.js'", 'Get-Content src\\a.js; Get-Content b.js', 'Get-ChildItem -Recurse -Name', 'Get-Content a.js | Select-Object -First 40', `Get-Content "${path.join(root, 'a.js')}"`, 'Test-Path src', 'Get-Location', 'Get-Content -LiteralPath a.js, src/b.js', 'Get-Content -Path src/*.js; Get-Item a.js']) assert.equal(ps(c), true, c)
})
fs.writeFileSync(path.join(root, 'src', 'a.js'), ''); fs.mkdirSync(path.join(root, 'conf')); fs.writeFileSync(path.join(root, 'conf', 'credentials.json'), '')
test('anything beyond a plain read is asked about', windowsOnly, () => {
  for (const c of ['Get-Content .env', 'Get-Content *', 'Get-Content ..\\x', 'Get-Content C:\\Windows\\win.ini', 'Get-Content Env:OPENAI_API_KEY', 'Get-ChildItem Env:', "Get-Content '~/.ssh/id_rsa'", 'Get-Content a.js > b.js', 'Get-Content (calc)', 'Get-Content $(calc)', 'Get-Content a.js | iex', 'Get-Content a.js & calc', 'Get-Content -Path:C:\\x', 'Get-Content -Wait a.js', 'Get-Content a.js\ncalc', 'Get-Content a.js; calc', 'Get-Content @args', 'Get-Content HKLM:\\x', 'Get-Content \\\\server\\share\\a', 'Get-Content a.js b.js', '& "x"', '. a.ps1', 'Get-Content a.js`', 'Get-Content id_rsa', 'node a.js', 'rg secret', 'Get-Content a.js, .env', 'Get-Content conf/*.json', 'Get-Content src/*', 'Get-Content a.js,', 'Get-Content nowhere/*.js', 'Get-Content "$HOME/a"'])
    assert.equal(ps(c), false, c)
  assert.equal(ps('Get-Content a.js', true, dir), false, 'outside folder')
  for (const c of ['rg -n foo src', 'git status --short', 'git diff a.js', 'rg --files']) { assert.equal(ps(c, true), true, c); assert.equal(ps(c), false, c) }
  for (const c of ['rg --pre calc foo', 'rg foo ..', 'git push', 'git -c core.pager=calc log', 'git branch -D x', 'git diff --ext-diff', 'rg --hidden KEY', 'git log --output=x']) assert.equal(ps(c, true), false, c)
  assert.equal(ps('npm.cmd test', true), true); assert.equal(ps('npm.cmd install x', true), false)
  assert.equal(judge('Delete', { file_path: path.join(root, 'a.js') }, { root, trusted: true, routineCommands: true }).allow, false)
})
test('the command inside Codex\'s shell wrapper is recovered, or shown whole', () => {
  const shell = '"C:\\windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -Command '
  assert.equal(innerCommand(`${shell}'Get-Content -Raw a.js'`), 'Get-Content -Raw a.js'); assert.equal(innerCommand(`${shell}'echo ''hi'''`), "echo 'hi'")
  for (const c of [`${shell}'a' ; calc`, `${shell}'a' 'b'`, 'calc', `${shell}"a $(calc)"`]) assert.equal(innerCommand(c), c)
  for (const [full, inner] of [["/bin/zsh -lc 'npm test'", 'npm test'], ['/bin/zsh -lc pwd', 'pwd'], [`/bin/bash -lc "echo 'hi' \\$HOME"`, "echo 'hi' $HOME"], [`/bin/zsh -lc 'echo '\\''hi'\\'''`, "echo 'hi'"], ["/bin/zsh -lc 'a\nb'", 'a\nb'], ["/bin/zsh -lc 'npm test; calc'", 'npm test; calc']]) assert.equal(innerCommand(full), inner)
  for (const c of ["/bin/zsh -lc 'npm test'; calc", "/bin/zsh -lc 'npm test' extra", '/bin/zsh -lc "a $(calc)"', "/bin/zsh -lc 'a' > b", "/tmp/zsh -lc 'npm test'", "/bin/zsh -lc 'npm test' &", "/bin/zsh -c", "/bin/zsh -lc 'open"]) assert.equal(innerCommand(c), c)
})
test('names follow the chosen models and never touch inserted text', () => {
  const swapped = namesFor({ plannerProvider: 'claude', plannerModel: 'claude-haiku-5-5', coderProvider: 'codex' }); assert.deepEqual(swapped, { planner: 'Claude', coder: 'Codex', product: 'Codex' })
  assert.equal(rename('Astra briefed Claude in Claude Code', swapped), 'Claude briefed Codex in Codex'); assert.equal(voice(swapped)`Astra said ${'Astra and Claude'}`, 'Claude said Astra and Claude')
  assert.equal(namesFor({ plannerProvider: 'claude', plannerModel: 'x', coderProvider: 'claude' }).planner, 'Planner')
})
test('only signed update information is accepted', () => {
  const k = generateKeyPairSync('ed25519'), other = generateKeyPairSync('ed25519'), pub = k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')
  const payload = JSON.stringify({ version: '9.0.0', notes: '', url: 'https://example.com/a.zip', sha256: 'a'.repeat(64), bytes: 1 }), by = (key: typeof k.privateKey, p = payload) => JSON.stringify({ payload: p, signature: sign(null, Buffer.from(payload), key).toString('base64') })
  assert.equal(verifyRelease(by(k.privateKey), pub).version, '9.0.0'); assert.throws(() => verifyRelease(by(other.privateKey), pub), /not signed/); assert.throws(() => verifyRelease(by(k.privateKey, payload.replace('9.0.0', '9.0.1')), pub), /not signed/)
  assert.ok(olderThan('2.0.0', '2.0.1') && olderThan('2.9.0', '2.10.0') && !olderThan('2.0.0', '2.0.0'))
})
test('exported settings hold nothing personal, and imports are checked', () => {
  config.saveSettings({ maxAutoReplies: 4, codexAuth: 'apikey', setupComplete: true }); const file = setup.exportSettings()
  assert.equal(file.settings.maxAutoReplies, 4); for (const k of ['codexAuth', 'claudeAuth', 'setupComplete']) assert.ok(!(k in file.settings), k)
  assert.throws(() => setup.importSettings(null)); assert.throws(() => setup.importSettings({ ...file, settings: { maxAutoReplies: 999 } }))
  assert.equal(setup.importSettings({ ...file, settings: { maxAutoReplies: 1, setupComplete: false, codexAuth: 'account' } }).maxAutoReplies, 1); assert.equal(config.getSettings().setupComplete, true); assert.equal(config.getSettings().codexAuth, 'apikey')
})
test('data and settings from version 1.0 are brought over, and the old file stays', windowsOnly, () => {
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-old-')), local = path.join(home, 'Local', 'Tandem'); fs.mkdirSync(local, { recursive: true })
  const old = new DatabaseSync(path.join(local, 'tandem.db'))
  old.exec(`CREATE TABLE projects (id TEXT PRIMARY KEY, path TEXT NOT NULL UNIQUE, name TEXT NOT NULL, trusted INTEGER NOT NULL DEFAULT 0, created_at INTEGER NOT NULL); INSERT INTO projects VALUES ('p','C:\\x','x',0,1); CREATE TABLE settings (key TEXT PRIMARY KEY, value TEXT NOT NULL); INSERT INTO settings VALUES ('claudeModel','"claude-sonnet-5-5"'),('maxAutoReplies','3')`)
  old.close()
  const env = { ...process.env, APPDATA: path.join(home, 'Roaming'), LOCALAPPDATA: path.join(home, 'Local'), TANDEM_DATA: undefined }
  const r = spawnSync(process.execPath, ['--input-type=module', '-e', `const db = await import('./server/db.ts'), c = await import('./server/config.ts'); console.log(JSON.stringify([db.listProjects().length, c.getSettings().coderModel, c.getSettings().maxAutoReplies]))`], { cwd: path.resolve(import.meta.dirname, '../..'), env, encoding: 'utf8' })
  assert.equal(r.stdout.trim(), '[1,"claude-sonnet-5-5",3]', r.stderr); assert.ok(fs.existsSync(path.join(local, 'tandem.db')))
})
