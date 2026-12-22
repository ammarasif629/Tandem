import fs from 'node:fs'
import net from 'node:net'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { dataDir } from './config.ts'

/**
 * Makes sure only one Tandem uses a data folder. Windows frees the pipe by itself if that copy ends for any reason.
 * Elsewhere the socket is a file that outlives a crash, so one that nobody answers on is removed.
 */
export async function claimData(): Promise<boolean> {
  if (await listen()) return true
  const file = path.join(dataDir, '.lock')
  if (process.platform === 'win32' || await answers(file)) return false
  fs.rmSync(file, { force: true }); return listen()
}
const answers = (file: string) => new Promise<boolean>(resolve => {
  const c = net.connect(file); c.once('connect', () => { c.destroy(); resolve(true) })
  c.once('error', e => resolve(!['ECONNREFUSED', 'ENOENT'].includes((e as NodeJS.ErrnoException).code ?? '')))
})
function listen(): Promise<boolean> {
  const id = createHash('sha256').update(path.resolve(dataDir).toLowerCase()).digest('hex').slice(0, 24)
  return new Promise(resolve => {
    const s = net.createServer(c => c.destroy())
    s.once('error', () => resolve(false)); s.listen(process.platform === 'win32' ? `\\\\.\\pipe\\tandem-${id}` : path.join(dataDir, '.lock'), () => { s.unref(); resolve(true) })
  })
}
