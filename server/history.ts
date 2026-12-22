import * as db from './db.ts'

/**
 * The latest messages of a conversation as Tandem saved them, for a session that has never seen them.
 * Newest first until the budget is used, so a long conversation keeps its most recent part.
 */
export function recentTalk(cid: string, exceptRun: string, budget: number, each = 1500): string {
  const out: string[] = []
  for (const m of db.listMessages(cid).reverse()) {
    if (m.runId === exceptRun || !m.text.trim()) continue
    const who = m.kind === 'user' ? 'User' : m.kind === 'claude' ? 'Assistant' : m.kind === 'astra' && m.meta.to === 'user' ? 'Manager' : null; if (!who) continue
    const line = `${who}: ${m.text.length > each ? `${m.text.slice(0, each)} […]` : m.text}`
    if (out.length && line.length > budget) break
    budget -= line.length; out.unshift(line)
  }
  return out.join('\n')
}
