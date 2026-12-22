import { spawn } from 'node:child_process'
import { createInterface } from 'node:readline'
import { getSettings, version } from '../config.ts'
import { getKey } from '../keys.ts'
import { cleanEnv, killTree, locate } from './process.ts'

/** A running `codex app-server`: Codex's documented interface for apps, speaking JSON lines over stdin and stdout. */
export class CodexRpc {
  #child; #next = 0; #waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
  #stderr = ''
  onNotify: (method: string, params: any) => void = () => {}
  onRequest: (method: string, params: any) => Promise<unknown> = async () => { throw new Error('Not supported') }
  onClose: (error: string) => void = () => {}
  closed = false

  constructor(extra: string[] = [], cwd?: string) {
    const p = locate('codex'); if (!p) throw new Error('Codex was not found on this computer.')
    const withKey = getSettings().codexAuth === 'apikey'
    const env = cleanEnv('codex'); delete env.CODEX_API_KEY // handed over in memory below, so commands Codex runs can't see it
    this.#child = spawn(p.command, [...p.prefix, 'app-server', ...(withKey ? ['-c', 'cli_auth_credentials_store="ephemeral"'] : []), ...extra], { cwd, env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] })
    this.#child.stderr.on('data', d => { this.#stderr = (this.#stderr + d).slice(-2000) })
    this.#child.stdin.on('error', () => {})
    this.#child.on('error', e => this.#end(e.message)); this.#child.on('close', () => this.#end(this.#stderr.trim() || 'Codex closed unexpectedly.'))
    createInterface({ input: this.#child.stdout }).on('line', line => {
      let m: any; try { m = JSON.parse(line) } catch { return }
      if (m.method && m.id !== undefined) this.onRequest(m.method, m.params).then(result => this.#send({ id: m.id, result }), e => this.#send({ id: m.id, error: { code: -32601, message: e.message } }))
      else if (m.method) this.onNotify(m.method, m.params)
      else { const w = this.#waiting.get(m.id); this.#waiting.delete(m.id); m.error ? w?.reject(new Error(m.error.message)) : w?.resolve(m.result) }
    })
  }
  #send(o: unknown) { if (!this.closed) this.#child.stdin.write(JSON.stringify(o) + '\n') }
  #end(error: string) { if (this.closed) return; this.closed = true; for (const w of this.#waiting.values()) w.reject(new Error(error)); this.#waiting.clear(); this.onClose(error) }
  call<T = any>(method: string, params: unknown = {}, timeout = 60_000): Promise<T> {
    if (this.closed) return Promise.reject(new Error('Codex is not running.'))
    return new Promise((resolve, reject) => {
      const id = ++this.#next, t = setTimeout(() => { this.#waiting.delete(id); reject(new Error('Codex did not answer in time.')) }, timeout)
      this.#waiting.set(id, { resolve: v => { clearTimeout(t); resolve(v) }, reject: e => { clearTimeout(t); reject(e) } }); this.#send({ id, method, params })
    })
  }
  async start(): Promise<this> {
    await this.call('initialize', { clientInfo: { name: 'tandem', title: 'Tandem', version } }); this.#send({ method: 'initialized', params: {} })
    const key = getSettings().codexAuth === 'apikey' && getKey('codex')
    if (key) await this.call('account/login/start', { type: 'apiKey', apiKey: key })
    return this
  }
  close() { this.onClose = () => {}; this.closed = true; for (const w of this.#waiting.values()) w.reject(new Error('Closed')); killTree(this.#child.pid) }
}
