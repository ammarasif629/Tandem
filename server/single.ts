import net from 'node:net'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { dataDir } from './config.ts'

/** Makes sure only one Tandem uses a data folder. Windows frees the pipe by itself if that copy ends for any reason. */
export function claimData(): Promise<boolean> {
  const id = createHash('sha256').update(path.resolve(dataDir).toLowerCase()).digest('hex').slice(0, 24)
  return new Promise(resolve => {
    const s = net.createServer(c => c.destroy())
    s.once('error', () => resolve(false)); s.listen(process.platform === 'win32' ? `\\\\.\\pipe\\tandem-${id}` : path.join(dataDir, '.lock'), () => { s.unref(); resolve(true) })
  })
}
