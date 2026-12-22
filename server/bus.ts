import { EventEmitter } from 'node:events'
import * as db from './db.ts'
import type { Message, MessageKind, ServerEvent } from '../shared/types.ts'

export const bus = new EventEmitter().setMaxListeners(0)
export const emit = (e: ServerEvent) => bus.emit('event', e)

/** Every message is stored first and shown second, so the interface never displays something that could be lost. */
export function post(cid: string, runId: string | null, kind: MessageKind, text: string, meta: Record<string, any> = {}): Message {
  const message = db.addMessage(cid, runId, kind, text, meta)
  emit({ type: 'message', message }); return message
}
export function patch(id: string, text?: string, meta?: Record<string, any>) {
  const message = db.updateMessage(id, text, meta)
  if (message) emit({ type: 'message', message })
}
export function setConversation(id: string, p: Record<string, any>) {
  const conversation = db.updateConversation(id, p)
  emit({ type: 'conversation', conversation }); return conversation
}
export const emitUsage = (conversationId: string) => emit({ type: 'usage', conversationId, usage: db.getUsage(conversationId) })
