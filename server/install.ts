import fs from 'node:fs'
import path from 'node:path'
import { createHash, timingSafeEqual } from 'node:crypto'
import { Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { Readable } from 'node:stream'
import * as tar from 'tar'
import { toolsDir } from './config.ts'
import { capture, cleanEnv, isMac, managedFile, system32 } from './adapters/process.ts'
import { integrations, type Integration } from './integrations.ts'
import type { InstallState, ProviderId } from '../shared/types.ts'

export const installs: Partial<Record<ProviderId, InstallState>> = {}

/** Downloads one provider program, and accepts it only after its checksum, publisher signature and a trial run all pass. */
export async function installIntegration(id: ProviderId, changed: () => void): Promise<void> {
  if (installs[id] && !['done', 'error'].includes(installs[id]!.phase)) return
  const spec = integrations[id], state: InstallState = { phase: 'checking', received: 0, total: spec.bytes, error: null }
  installs[id] = state
  const go = (phase: InstallState['phase']) => { state.phase = phase; changed() }
  const base = path.join(toolsDir, id), work = path.join(base, `.partial-${process.pid}`), archive = path.join(work, 'package.tgz')
  try {
    go('checking')
    await fs.promises.rm(work, { recursive: true, force: true }); await fs.promises.mkdir(work, { recursive: true })
    const disk = await fs.promises.statfs(work)
    if (disk.bavail * disk.bsize < 1.5e9) throw new Error('There is not enough free disk space. Free up at least 1.5 GB and try again.')

    go('downloading')
    const stall = new AbortController(); let timer = setTimeout(() => stall.abort(), 60_000)
    try {
      const res = await fetch(spec.url, { signal: stall.signal, redirect: 'error' }).catch(() => { throw new Error('The download could not start. Check your internet connection and try again.') })
      if (!res.ok || !res.body) throw new Error(`The download server answered with an error (${res.status}). Try again in a few minutes.`)
      state.total = Number(res.headers.get('content-length')) || spec.bytes
      const hash = createHash('sha512'); let shown = 0
      const meter = new Transform({ transform(chunk, _, cb) {
        hash.update(chunk); state.received += chunk.length
        clearTimeout(timer); timer = setTimeout(() => stall.abort(), 60_000)
        if (Date.now() - shown > 200) { shown = Date.now(); changed() }
        cb(null, chunk)
      } })
      await pipeline(Readable.fromWeb(res.body as any), meter, fs.createWriteStream(archive), { signal: stall.signal }).catch(e => { throw new Error(e.code === 'ENOSPC' ? 'The disk is full. Free up some space and try again.' : 'The download stopped before it finished. Check your internet connection and try again.') })
      const expected = Buffer.from(spec.integrity.slice(7), 'base64'), actual = hash.digest()
      if (expected.length !== actual.length || !timingSafeEqual(expected, actual)) throw new Error('The downloaded file does not match the version Tandem was tested with, so it was thrown away. Try again. If this keeps happening, something on your network may be altering downloads.')
    } finally { clearTimeout(timer) }

    go('installing')
    const unpacked = path.join(work, 'files'); await fs.promises.mkdir(unpacked)
    await tar.x({ file: archive, cwd: unpacked, strip: 1, strict: true, filter: (_, e) => 'type' in e ? ['File', 'OldFile', 'Directory'].includes(e.type as string) : true })
    await fs.promises.rm(archive)

    go('verifying')
    const exe = path.join(unpacked, spec.exe)
    if (!await signedByPublisher(exe, spec)) throw new Error(`${spec.product} is not signed by its publisher, so it was not installed.`)
    const final = path.join(base, spec.version)
    await fs.promises.rm(final, { recursive: true, force: true }).catch(() => { throw new Error(`${spec.product} is in use. Stop any running work and try again.`) })
    await moveFolder(unpacked, final)
    const run = await capture({ command: path.join(final, spec.exe), prefix: [] }, ['--version'], 60_000, cleanEnv())
    if (run.code !== 0 || !run.out.includes(spec.version)) throw new Error(`${spec.product} was downloaded but would not start. Security software may be blocking it. ${run.out.slice(0, 200)}`)
    // Written last: until this exists, nothing counts as installed.
    await fs.promises.writeFile(managedFile(id), JSON.stringify({ version: spec.version, exe: path.join(spec.version, spec.exe) }))
    for (const old of await fs.promises.readdir(base)) if (old !== spec.version && old !== 'current.json') await fs.promises.rm(path.join(base, old), { recursive: true, force: true }).catch(() => {})
    go('done')
  } catch (e) {
    await fs.promises.rm(work, { recursive: true, force: true }).catch(() => {})
    state.error = (e as Error).message; go('error')
  }
}

/** Virus scanners often hold new files for a moment, so moving is tried a few times. */
async function moveFolder(from: string, to: string) {
  for (let i = 0; ; i++) try { return await fs.promises.rename(from, to) } catch (e) { if (i > 20) throw e; await new Promise(r => setTimeout(r, 500)) }
}

async function signedByPublisher(file: string, spec: Integration): Promise<boolean> {
  if (isMac) {
    // Apple issued the certificate, it is a Developer ID, and it belongs to the publisher's team.
    const rule = `=anchor apple generic and certificate 1[field.1.2.840.113635.100.6.2.6] exists and certificate leaf[field.1.2.840.113635.100.6.1.13] exists and certificate leaf[subject.OU] = "${spec.team}"`
    return (await capture({ command: '/usr/bin/codesign', prefix: [] }, ['--verify', '--strict', '-R', rule, file], 60_000, cleanEnv())).code === 0
  }
  const script = '$s = Get-AuthenticodeSignature -LiteralPath $env:SIGNED_FILE; "$($s.Status)|$($s.SignerCertificate.Subject)"'
  // Without this, a PowerShell 7 module path inherited from the parent stops Windows PowerShell finding the command.
  const env: Record<string, string> = { ...cleanEnv(), SIGNED_FILE: file }; for (const k of Object.keys(env)) if (/^psmodulepath$/i.test(k)) delete env[k]
  const r = await capture({ command: path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), prefix: [] }, ['-NoProfile', '-NonInteractive', '-Command', script], 60_000, env)
  const [status, ...subject] = r.out.split('|')
  return status.trim() === 'Valid' && spec.signer.test(subject.join('|'))
}
