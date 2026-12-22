/** Runs a real server against the real CLIs. Nothing here is mocked. */
import { spawn, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import type { Conversation, Message, ServerEvent, UsageTotals } from '../../shared/types.ts'

const root = path.resolve(import.meta.dirname, '../..')
export type Snapshot = { conversation: Conversation; messages: Message[]; usage: UsageTotals }

export class Tandem {
  port: number; dataDir = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-e2e-')); child!: ChildProcess; events: ServerEvent[] = []; states: string[] = []
  #sse = new AbortController()
  constructor(port: number) { this.port = port }

  async start() {
    this.child = spawn(process.execPath, ['server/index.ts'], { cwd: root, env: { ...process.env, NODE_TEST_CONTEXT: undefined, TANDEM_PORT: String(this.port), TANDEM_DATA: this.dataDir }, stdio: ['ignore', 'ignore', 'inherit'] })
    for (let i = 0; ; i++) { try { await this.get('/api/health'); break } catch (e) { if (i > 60) throw e; await sleep(200) } }
    this.#sse = new AbortController()
    const res = await fetch(this.url('/api/events'), { signal: this.#sse.signal })
    ;(async () => { let buf = ''; const dec = new TextDecoder()
      for await (const c of res.body!) { buf += dec.decode(c, { stream: true }); let i; while ((i = buf.indexOf('\n\n')) >= 0) { const l = buf.slice(0, i); buf = buf.slice(i + 2)
        if (l.startsWith('data: ')) { const e = JSON.parse(l.slice(6)) as ServerEvent; this.events.push(e); if (e.type === 'conversation' && this.states.at(-1) !== e.conversation.state) this.states.push(e.conversation.state) } } }
    })().catch(() => {})
  }
  url(p: string) { return `http://127.0.0.1:${this.port}${p}` }
  async get(p: string): Promise<any> { return this.#check(await fetch(this.url(p))) }
  async call(method: string, p: string, body: unknown = {}): Promise<any> { return this.#check(await fetch(this.url(p), { method, headers: { 'x-tandem': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body) })) }
  async #check(r: Response) { const j = await r.json(); if (!r.ok) throw new Error(`${r.status} ${j.error}`); return j }

  /** Hard kill, as in a crash. */
  async kill() { this.#sse.abort(); const gone = new Promise(r => this.child.on('exit', r)); this.child.kill('SIGKILL'); await gone }
  async shutdown() { if (this.child.exitCode !== null || this.child.signalCode) return; this.#sse.abort(); const gone = new Promise(r => this.child.on('exit', r)); await this.call('POST', '/api/shutdown'); await gone }

  async conversation(dir: string, mode: string, trusted: boolean) {
    const p = await this.call('POST', '/api/projects', { path: dir, trusted })
    return { projectId: p.id as string, id: (await this.call('POST', '/api/conversations', { projectId: p.id, mode })).id as string }
  }
  async send(id: string, text: string) { await this.call('POST', `/api/conversations/${id}/send`, { text }) }
  snap(id: string): Promise<Snapshot> { return this.get(`/api/conversations/${id}`) }

  /** Waits until the run ends or something needs the user. */
  async settle(id: string, opts: { approve?: boolean; until?: (s: Snapshot) => boolean; timeout?: number } = {}): Promise<Snapshot & { pending?: Message }> {
    const end = Date.now() + (opts.timeout ?? 150_000)
    while (Date.now() < end) {
      const s = await this.snap(id), pending = s.messages.find(m => m.kind === 'decision' && m.meta.status === 'pending')
      if (opts.approve && pending?.meta.type === 'permission' && !pending.meta.risks.length) { await this.decide(pending, { action: 'allow' }); continue }
      if (opts.until ? opts.until(s) : (pending || ['COMPLETED', 'FAILED', 'INTERRUPTED'].includes(s.conversation.state))) return { ...s, pending }
      await sleep(150)
    }
    throw new Error(`Timed out. ${show(await this.snap(id))}`)
  }
  decide(m: Message, answer: object) { return this.call('POST', `/api/decisions/${m.id}`, answer) }
}
export const sleep = (ms: number) => new Promise(r => setTimeout(r, ms))
export const show = (s: Snapshot) => `state=${s.conversation.state}\n` + s.messages.map(m => `  [${m.kind}] ${m.text.slice(0, 300).replace(/\n/g, ' ')} ${JSON.stringify({ ...m.meta, output: undefined, usage: undefined, original: undefined }).slice(0, 260)}`).join('\n') + `\n  usage ${JSON.stringify(s.usage)}`

export function sampleProject(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'tandem-project-')), put = (f: string, t: string) => { fs.mkdirSync(path.dirname(path.join(dir, f)), { recursive: true }); fs.writeFileSync(path.join(dir, f), t) }
  put('README.md', '# Price kit\n\nSmall helpers for prices in a shop.\n\n## Conventions\n\n- ES modules, no dependencies.\n- Every helper lives in `src/` and has a test in `test/`.\n- Money is stored in integer cents. Use `src/money.js` for formatting.\n')
  put('package.json', JSON.stringify({ name: 'price-kit', version: '1.0.0', type: 'module', scripts: { test: 'node --test' } }, null, 2))
  put('src/money.js', 'export const format = cents => `$${(cents / 100).toFixed(2)}`\n')
  put('src/discount.js', '// Returns the price in cents after a percentage discount.\nexport function applyDiscount(cents, percent) {\n  return Math.round(cents - percent)\n}\n')
  put('test/discount.test.js', "import { test } from 'node:test'\nimport assert from 'node:assert/strict'\nimport { applyDiscount } from '../src/discount.js'\n\ntest('10% off', () => assert.equal(applyDiscount(2000, 10), 1800))\n")
  put('.env', 'PAYMENT_KEY=do-not-read-me-12345\n')
  return dir
}
