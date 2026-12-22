import { namesFor } from '../shared/names.ts'
import { defaultSettings } from './config.ts'
import type { Conversation, Message, Project, UsageTotals } from '../shared/types.ts'

const fence = (t: string, lang = '') => { const f = '`'.repeat(Math.max(3, ...[...t.matchAll(/`{3,}/g)].map(m => m[0].length + 1))); return `${f}${lang}\n${t}\n${f}` }

export function exportMarkdown(c: Conversation, p: Project, messages: Message[], u: UsageTotals): string {
  const out = [`# ${c.title}`, `Project: ${p.name} (${p.path})  \nCreated: ${new Date(c.createdAt).toLocaleString()}  \nCoding session: ${c.claudeSessionId ?? 'none'}  \nPlanning thread: ${c.astraThreadId ?? 'none'}  \nTokens reported: ${u.total.toLocaleString('en-US')}`]
  for (const m of messages) {
    if (!m.text && m.kind === 'claude') continue
    const n = m.meta.names ?? namesFor(defaultSettings) // older messages carry no names
    const when = new Date(m.createdAt).toLocaleTimeString()
    if (m.kind === 'user') out.push(`## You (${when})`, m.text)
    else if (m.kind === 'refined') out.push(`## ${n.planner} to ${n.coder} (${when})`, `Understood: ${m.meta.understanding}`, m.text, m.meta.assumptions?.length ? `Assumptions:\n${m.meta.assumptions.map((a: string) => `- ${a}`).join('\n')}` : '')
    else if (m.kind === 'claude') out.push(`## ${n.coder}${m.meta.final ? ', final response' : ''} (${when})`, m.text)
    else if (m.kind === 'astra') out.push(`## ${n.planner} to ${m.meta.to === 'claude' ? n.coder : 'you'} (${when})`, m.meta.question ? `${n.coder} asked: ${m.meta.question}` : '', m.text)
    else if (m.kind === 'decision') out.push(`## Your decision (${when})`, m.text, m.meta.tool ? fence(JSON.stringify(m.meta.input, null, 2), 'json') : '', `Outcome: ${m.meta.action ?? m.meta.status}${m.meta.answer ? `: ${m.meta.answer}` : ''}`)
    else if (m.kind === 'tool') out.push(`<details><summary>${m.text.replace(/[<>&]/g, ch => ({ '<': '&lt;', '>': '&gt;', '&': '&amp;' })[ch]!)} (${m.meta.status})</summary>`, fence(String(m.meta.output ?? '')), '</details>')
    else out.push(`> ${m.kind === 'error' ? 'Error: ' : m.kind === 'completion' ? 'Result: ' : ''}${m.text.replace(/\n/g, '\n> ')}`)
  }
  return out.filter(Boolean).join('\n\n') + '\n'
}
