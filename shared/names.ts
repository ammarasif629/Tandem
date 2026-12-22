import type { ProviderId, Settings } from './types.ts'

export const providerNames: Record<ProviderId, string> = { codex: 'OpenAI', claude: 'Claude' }
export interface Names { planner: string; coder: string; product: string }

/** What the two roles are called on screen, given who currently fills them. */
export function namesFor(s: Pick<Settings, 'plannerProvider' | 'plannerModel' | 'coderProvider'>): Names {
  const coder = s.coderProvider === 'codex' ? 'Codex' : 'Claude'
  const planner = s.plannerProvider === 'codex' ? (/astra/i.test(s.plannerModel) ? 'Astra' : 'GPT') : coder === 'Claude' ? 'Planner' : 'Claude'
  return { planner, coder, product: s.coderProvider === 'codex' ? 'Codex' : 'Claude Code' }
}

/** Texts are written with the default names. This swaps them in the fixed wording only, never in interpolated values. */
export const voice = (n: Names) => (parts: TemplateStringsArray, ...values: unknown[]) =>
  parts.map((p, i) => rename(p, n) + (i < values.length ? String(values[i]) : '')).join('')
export const rename = (text: string, n: Names) =>
  text.replace(/\b(Astra|Claude Code|Claude)\b/g, w => w === 'Astra' ? n.planner : w === 'Claude' ? n.coder : n.product)
