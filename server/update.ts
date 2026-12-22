import fs from 'node:fs'
import path from 'node:path'
import { createHash, verify, randomUUID } from 'node:crypto'
import { Readable, Transform } from 'node:stream'
import { pipeline } from 'node:stream/promises'
import { localDir, version } from './config.ts'
import { callHost, isDesktop } from './host.ts'
import { capture, cleanEnv, isWin, system32 } from './adapters/process.ts'
import { olderThan } from './integrations.ts'
import type { UpdateState } from '../shared/types.ts'

/**
 * Application updates. The address and public key are built into the app when it is packaged. An update is accepted only
 * (on Windows only: a Mac copy is replaced by hand) if its description was signed with the matching private key, is newer than this version, and the download matches it.
 */
interface Release { version: string; notes: string; url: string; sha256: string; bytes: number }
const feed = process.env.TANDEM_FEED || null, publicKey = process.env.TANDEM_FEED_KEY || null
let latest: Release | null = null
const state: UpdateState = { configured: isDesktop && isWin && !!feed && !!publicKey, current: version, latest: null, notes: '', available: false, error: null }
export const updateState = () => state
const allowed = (u: string) => { const x = new URL(u); return x.protocol === 'https:' || x.protocol === 'http:' && x.hostname === '127.0.0.1' }

export function verifyRelease(text: string, key: string): Release {
  const { payload, signature } = JSON.parse(text)
  if (typeof payload !== 'string' || !verify(null, Buffer.from(payload), { key: Buffer.from(key, 'base64'), format: 'der', type: 'spki' }, Buffer.from(String(signature), 'base64'))) throw new Error('The update information is not signed by Tandem\'s publisher, so it was ignored.')
  const r = JSON.parse(payload)
  if (!/^\d+\.\d+\.\d+$/.test(r.version) || !/^[0-9a-f]{64}$/.test(r.sha256) || typeof r.url !== 'string') throw new Error('The update information is incomplete.')
  return r
}
export async function checkForUpdate(): Promise<UpdateState> {
  if (!state.configured) return state
  try {
    if (!allowed(feed!)) throw new Error('The update address is not secure.')
    const r = await fetch(feed!, { signal: AbortSignal.timeout(15_000), cache: 'no-store' }).catch(() => { throw new Error('The update server could not be reached.') }); if (!r.ok) throw new Error('The update server could not be reached.')
    latest = verifyRelease(await r.text(), publicKey!)
    Object.assign(state, { latest: latest.version, notes: String(latest.notes ?? '').slice(0, 4000), available: olderThan(version, latest.version), error: null })
  } catch (e) { state.error = (e as Error).message }
  return state
}
/** Downloads, checks and unpacks the new version, then lets the desktop shell swap the folders and restart. */
export async function applyUpdate() {
  if (!latest || !state.available) throw new Error('There is no update to install.')
  if (!allowed(latest.url)) throw new Error('The update address is not secure.')
  const work = path.join(localDir, 'updates', randomUUID()), zip = path.join(work, 'update.zip'), out = path.join(work, 'files')
  fs.rmSync(path.join(localDir, 'updates'), { recursive: true, force: true }); fs.mkdirSync(out, { recursive: true })
  const res = await fetch(latest.url, { signal: AbortSignal.timeout(20 * 60_000) }); if (!res.ok || !res.body) throw new Error('The update could not be downloaded. Try again later.')
  const hash = createHash('sha256')
  await pipeline(Readable.fromWeb(res.body as any), new Transform({ transform(c, _, cb) { hash.update(c); cb(null, c) } }), fs.createWriteStream(zip))
  if (hash.digest('hex') !== latest.sha256) { fs.rmSync(work, { recursive: true, force: true }); throw new Error('The downloaded update is damaged or was altered, so it was thrown away.') }
  const r = await capture({ command: path.join(system32, 'tar.exe'), prefix: [] }, ['-xf', zip, '-C', out], 10 * 60_000, cleanEnv())
  const folder = fs.readdirSync(out).map(n => path.join(out, n)).find(d => fs.existsSync(path.join(d, 'Tandem.exe')))
  if (r.code !== 0 || !folder) throw new Error('The update could not be unpacked.')
  fs.rmSync(zip); await callHost('apply-update', folder)
}
