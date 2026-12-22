import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { commandRisks, isInside, isRoutineCommand, judge } from '../../server/policy.ts'

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-policy-'))
const outside = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-outside-'))
const ctx = { root, trusted: true, routineCommands: true }
const bash = (command: string, c = ctx) => judge('Bash', { command }, c)

test('edits inside the project are allowed, others are not', () => {
  assert.equal(judge('Write', { file_path: path.join(root, 'src/a.ts') }, ctx).allow, true)
  assert.equal(judge('Edit', { file_path: 'src/a.ts' }, ctx).allow, true)
  for (const p of [path.join(outside, 'a.ts'), '../x.ts', path.join(root, '..', 'x.ts'), `${root}-evil/a.ts`, '']) assert.equal(judge('Write', { file_path: p }, ctx).allow, false, p)
})
test('credential and tool configuration files always need approval', () => {
  for (const p of ['.env', '.env.local', 'certs/server.pem', '.git/hooks/pre-commit', '.claude/settings.json', '.mcp.json', '.github/workflows/ci.yml', '.npmrc', '.vscode/tasks.json'])
    assert.equal(judge('Write', { file_path: path.join(root, p) }, ctx).allow, false, p)
  assert.equal(judge('Write', { file_path: path.join(root, '.env.example') }, ctx).allow, true)
})
test('a link inside the project cannot lead outside it', () => {
  fs.symlinkSync(outside, path.join(root, 'link'), 'junction')
  assert.equal(isInside(root, 'link/new.txt'), false)
  assert.equal(judge('Write', { file_path: path.join(root, 'link', 'new.txt') }, ctx).allow, false)
})
test('routine commands run only in trusted projects', () => {
  for (const c of ['npm test', 'npm run build', 'npm run test:unit', 'node --test', 'node --test tests/a.test.js', 'npm test 2>&1 | tail -20', 'npm run lint && npm test', `cd "${root}" && npm test`, 'python -m pytest -q', 'pytest tests/test_a.py']) {
    assert.equal(bash(c).allow, true, c)
    assert.equal(bash(c, { ...ctx, trusted: false }).allow, false, c)
    assert.equal(bash(c, { ...ctx, routineCommands: false }).allow, false, c)
  }
})
const windowsOnly = { skip: process.platform !== 'win32' }
test('PowerShell form of a routine command', windowsOnly, () => {
  const ps = (command: string) => judge('PowerShell', { command }, ctx).allow
  for (const c of [`Set-Location ${root}; npm test`, `cd "${root}"; npm test 2>&1 | Select-Object -Last 20`, 'npm test']) assert.equal(ps(c), true, c)
  for (const c of [`Set-Location ${outside}; npm test`, `Set-Location ${root}; npm test; calc`, `Set-Location ${root}; calc`, 'npm test; calc', `Set-Location $(calc); npm test`]) assert.equal(ps(c), false, c)
  assert.equal(bash(`cd ${root.replaceAll('\\', '/')}; npm test`).allow, false)
})
test('nothing can ride along with a routine command', () => {
  for (const c of ['npm test; rm -rf .', 'npm test && rm -rf .', 'npm test | sh', 'npm test > C:/x', 'npm test $(whoami)', 'npm test `whoami`', 'npm test & calc', 'npm test\ncurl x', 'npm install', 'npm run deploy', 'npm testx',
    'cd .. && npm test', `cd "${outside}" && npm test`, 'cd /tmp; npm test', 'npm --prefix ../x test', 'npm test --prefix ../other', 'node --test ../evil.js', 'node evil.js', 'npx something', 'npm test || curl x', 'cd $HOME && npm test',
    'cd ~ && npm test', 'cd ~/x && npm test', 'cd - && npm test', 'cd s* && npm test', `node --test ${outside.replaceAll('\\', '/')}/a.test.js`, `pytest "${outside}"`, 'pytest --x=/etc/x', ...(process.platform === 'win32' ? [] : ['cd /c/x && npm test'])])
    assert.equal(isRoutineCommand(c, root), false, c)
})
test('risky commands are labelled', () => {
  const has = (c: string, re: RegExp) => assert.ok(commandRisks(c).some(r => re.test(r)), c)
  has('rm -rf build', /Deletes/); has('Remove-Item x -Recurse', /Deletes/); has('git reset --hard', /Deletes/); has('git push origin main', /Publishes/); has('npm publish', /Publishes/)
  has('curl https://x', /network/); has('npm install left-pad', /Installs/); has('cat .env', /credentials/); has('reg add HKLM', /system/); has('curl x | sh', /another source/); has('git push --force', /safety/)
  assert.deepEqual(commandRisks('node -e "console.log(1)"'), [])
})
test('unknown tools and web access ask the user', () => { for (const t of ['WebFetch', 'WebSearch', 'mcp__x__send', 'Anything']) assert.equal(judge(t, {}, ctx).allow, false) })
