/** What works differently away from Windows: one copy per data folder, and stopping a program with everything it started. */
import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { spawn, spawnSync } from 'node:child_process'

const dir = process.env.TANDEM_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-unix-')), notWindows = { skip: process.platform === 'win32' }
const root = path.resolve(import.meta.dirname, '../..'), { killTree } = await import('../../server/adapters/process.ts')
const claim = `const { claimData } = await import('./server/single.ts'); console.log(await claimData()); setTimeout(() => {}, 20000)`
const holder = async () => { const c = spawn(process.execPath, ['--input-type=module', '-e', claim], { cwd: root, stdio: ['ignore', 'pipe', 'inherit'] }); const said = await new Promise<string>(r => c.stdout.once('data', d => r(String(d).trim()))); return { c, said, end: () => new Promise(r => { c.once('exit', r); c.kill('SIGKILL') }) } }

test('a second copy is refused, and a crash does not lock anybody out', async () => {
  const a = await holder(); assert.equal(a.said, 'true'); const b = await holder(); assert.equal(b.said, 'false'); await b.end()
  await a.end(); const c = await holder(); assert.equal(c.said, 'true'); await c.end()
})
test('stopping a program also stops what it started, even if that ignores the request', notWindows, async () => {
  const pids = path.join(dir, 'pids'), child = spawn('/bin/sh', ['-c', `sh -c 'trap "" TERM; echo $$ > "${pids}"; while :; do sleep 0.2; done' & wait`], { stdio: 'ignore' })
  while (!fs.existsSync(pids) || !fs.readFileSync(pids, 'utf8').trim()) await new Promise(r => setTimeout(r, 50))
  const inner = Number(fs.readFileSync(pids, 'utf8')), alive = () => spawnSync('/bin/kill', ['-0', String(inner)]).status === 0
  assert.ok(alive()); killTree(child.pid); await new Promise(r => setTimeout(r, 4000)); assert.ok(!alive())
})
