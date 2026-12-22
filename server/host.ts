/**
 * The desktop shell that started this process. It owns what needs Windows' help: encrypted storage, opening the
 * browser, and replacing the application during an update. When Tandem runs from source there is no host.
 */
const channel = (process as any).parentPort as { postMessage(m: unknown): void; on(e: 'message', f: (e: { data: any }) => void): void } | undefined
export const isDesktop = !!channel

let next = 0
const waiting = new Map<number, { resolve: (v: any) => void; reject: (e: Error) => void }>()
const handlers: Record<string, (payload: any) => unknown> = {}
channel?.on('message', async ({ data: m }) => {
  if (m.reply) { const w = waiting.get(m.reply); waiting.delete(m.reply); m.error ? w?.reject(new Error(m.error)) : w?.resolve(m.result); return }
  channel.postMessage({ reply: m.id, result: await handlers[m.type]?.(m.payload) })
})
export function callHost<T = any>(type: string, payload?: unknown): Promise<T> {
  if (!channel) return Promise.reject(new Error('This needs the Tandem desktop app.'))
  return new Promise((resolve, reject) => { const id = ++next; waiting.set(id, { resolve, reject }); channel.postMessage({ id, type, payload }) })
}
export const onHost = (type: string, f: (payload: any) => unknown) => { handlers[type] = f }
export const tellHost = (type: string, payload?: unknown) => channel?.postMessage({ type, payload })
