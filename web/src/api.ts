async function request<T>(method: string, path: string, body?: unknown): Promise<T> {
  let res: Response
  try { res = await fetch(`/api${path}`, { method, ...(method !== 'GET' && { headers: { 'x-tandem': '1', 'Content-Type': 'application/json' }, body: JSON.stringify(body ?? {}) }) }) }
  catch { throw new Error('Tandem stopped responding. Close it and open it again.') }
  const json = await res.json().catch(() => ({}))
  if (!res.ok) throw new Error(json.error ?? `Request failed (${res.status})`)
  return json as T
}
export const api = {
  get: <T = any>(p: string) => request<T>('GET', p), post: <T = any>(p: string, b?: unknown) => request<T>('POST', p, b),
  patch: <T = any>(p: string, b: unknown) => request<T>('PATCH', p, b), del: <T = any>(p: string) => request<T>('DELETE', p),
}
