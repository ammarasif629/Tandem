import { callHost, isDesktop } from './host.ts'
import type { ProviderId } from '../shared/types.ts'

/**
 * API keys. Stored by the desktop shell, encrypted by Windows for this user account, and held here only in memory.
 * A key is handed to its own provider's program and to that provider's web address, and nowhere else.
 */
const keys = new Map<ProviderId, string>()
export async function loadKeys() {
  if (!isDesktop) return
  for (const id of ['codex', 'claude'] as const) { const k = await callHost<string | null>('secret-get', id).catch(() => null); if (k) keys.set(id, k) }
}
export const getKey = (id: ProviderId) => keys.get(id) ?? null
export async function saveKey(id: ProviderId, key: string) { await callHost('secret-set', { name: id, value: key }); keys.set(id, key) }
export async function removeKey(id: ProviderId) { if (isDesktop) await callHost('secret-delete', id); keys.delete(id) }

/** Asks the provider whether a key works, which costs nothing. Returns a plain explanation if it doesn't. */
export async function checkKey(id: ProviderId, key: string): Promise<string | null> {
  const [url, headers, site] = id === 'codex'
    ? ['https://api.openai.com/v1/models', { Authorization: `Bearer ${key}` }, 'platform.openai.com']
    : ['https://api.anthropic.com/v1/models', { 'x-api-key': key, 'anthropic-version': '2023-06-01' }, 'platform.claude.com']
  let r: Response
  try { r = await fetch(url, { headers: headers as Record<string, string>, signal: AbortSignal.timeout(20_000), redirect: 'error' }) } catch { return 'The provider could not be reached. Check your internet connection and try again.' }
  if (r.ok) return null
  if (r.status === 401) return `That key was not accepted. Copy it again from ${site}, and check that it has not been deleted.`
  if (r.status === 403) return `That key is not allowed to list models. Create one with full access at ${site}.`
  return `The provider answered with an error (${r.status}). Try again in a moment.`
}
