// Loaded before the server to play the desktop shell: a key store in memory, and a provider that accepts any key but "bad".
import { EventEmitter } from 'node:events'
const vault = new Map(), port = new EventEmitter()
port.postMessage = m => {
  if (!m.id) return
  const p = m.payload, result = m.type === 'secret-get' ? vault.get(p) ?? null : m.type === 'secret-set' ? void vault.set(p.name, p.value) : m.type === 'secret-delete' ? void vault.delete(p) : null
  setImmediate(() => port.emit('message', { data: { reply: m.id, result } }))
}
if (process.argv[1]?.endsWith('index.ts')) {
  process.parentPort = port
  const real = globalThis.fetch
  globalThis.fetch = (url, o) => /api\.(openai|anthropic)\.com\/v1\/models/.test(String(url)) ? Promise.resolve(new Response('{}', { status: JSON.stringify(o.headers).includes('bad') ? 401 : 200 })) : real(url, o)
}
