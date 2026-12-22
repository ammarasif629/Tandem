// Opens a packaged app with empty data, runs the system check, and installs both provider programs for real. No account is needed.
// Usage: smoke.mjs <Tandem.exe, or Tandem.app/Contents/MacOS/Tandem> [screenshot file]
import assert from 'node:assert/strict'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { open } from './drive.mjs'

const [exe, picture] = process.argv.slice(2), data = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-smoke-'))
const app = await open(path.resolve(exe), { ...process.env, TANDEM_DATA: data, TANDEM_PORT: '4731' }, 9431); console.log(`opened in ${app.ms} ms`)
const api = (method, url) => app.page.evaluate(async ([method, url]) => { const r = await fetch(`/api${url}`, { method, headers: { 'x-tandem': '1', 'Content-Type': 'application/json' }, ...(method === 'POST' && { body: '{}' }) }); return r.json() }, [method, url])
if (picture) await app.page.screenshot({ path: picture })

const checks = await api('GET', '/setup/system'); for (const c of checks) console.log(`${c.status.padEnd(9)} ${c.label}: ${c.detail}`)
for (const id of ['os', 'arch', 'permissions', 'runtime']) assert.equal(checks.find(c => c.id === id).status, 'ready', id)

for (const id of ['codex', 'claude']) await api('POST', `/setup/install/${id}`)
for (const id of ['codex', 'claude']) for (const end = Date.now() + 5 * 60_000; ;) {
  const p = (await api('GET', '/setup?refresh')).providers[id]
  if (p.install?.phase === 'error') throw new Error(`${id}: ${p.install.error}`)
  if (p.install?.phase === 'done' && p.source === 'tandem') { console.log(`${id} ${p.version} downloaded, verified and started`); break }
  if (Date.now() > end) throw new Error(`${id} was not installed in time`); await new Promise(r => setTimeout(r, 1000))
}
assert.deepEqual(app.problems, []); await app.close(); fs.rmSync(data, { recursive: true, force: true, maxRetries: 10, retryDelay: 500 }); console.log('closed cleanly'); process.exit(0)
