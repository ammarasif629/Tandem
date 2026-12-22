import { test } from 'node:test'
import assert from 'node:assert/strict'
import fs from 'node:fs'
import http from 'node:http'
import os from 'node:os'
import path from 'node:path'
import { createHash } from 'node:crypto'
import * as tar from 'tar'

process.env.TANDEM_DATA = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-install-'))
const { integrations } = await import('../../server/integrations.ts'), { installIntegration, installs } = await import('../../server/install.ts'), { managedFile } = await import('../../server/adapters/process.ts'), { toolsDir } = await import('../../server/config.ts')

test('altered, unsigned and unreachable downloads are refused, and leave nothing behind', async () => {
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-pack-')); fs.mkdirSync(path.join(work, 'package')); fs.writeFileSync(path.join(work, 'package', integrations.claude.exe), 'not a program')
  await tar.c({ gzip: true, file: path.join(work, 'p.tgz'), cwd: work }, ['package']); const file = fs.readFileSync(path.join(work, 'p.tgz'))
  const server = http.createServer((_, res) => res.end(file)); await new Promise<void>(r => server.listen(0, '127.0.0.1', r)); const spec = integrations.claude
  spec.url = `http://127.0.0.1:${(server.address() as any).port}/p.tgz`
  const clean = () => { assert.ok(!fs.existsSync(managedFile('claude'))); assert.deepEqual(fs.readdirSync(path.join(toolsDir, 'claude')), []) }
  const seen: string[] = []
  await installIntegration('claude', () => { seen.push(installs.claude!.phase) }); assert.equal(installs.claude!.phase, 'error'); assert.match(installs.claude!.error!, /does not match/); assert.ok(!seen.includes('installing')); clean()
  spec.integrity = 'sha512-' + createHash('sha512').update(file).digest('base64')
  await installIntegration('claude', () => {}); assert.match(installs.claude!.error!, /not signed by its publisher/); clean()
  server.close(); server.closeAllConnections()
  await installIntegration('claude', () => {}); assert.match(installs.claude!.error!, /could not start/); clean()
})
