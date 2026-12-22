import type { RunState } from '../shared/types.ts'

/** Something the person has to settle first. Shown to them as it is. */
export class Conflict extends Error {}

/** Which state may follow which. Every active state can also end in COMPLETED, FAILED or INTERRUPTED. */
const next: Record<RunState, RunState[]> = {
  IDLE: ['ANALYZING', 'FORWARDING_TO_CLAUDE'],
  ANALYZING: ['REFINING'],
  REFINING: ['WAITING_FOR_APPROVAL', 'WAITING_FOR_USER', 'FORWARDING_TO_CLAUDE'],
  WAITING_FOR_APPROVAL: ['FORWARDING_TO_CLAUDE', 'CLAUDE_EXECUTING', 'ASTRA_REVIEWING', 'WAITING_FOR_USER'],
  FORWARDING_TO_CLAUDE: ['CLAUDE_EXECUTING'],
  CLAUDE_EXECUTING: ['ASTRA_REVIEWING', 'WAITING_FOR_APPROVAL', 'WAITING_FOR_USER'],
  ASTRA_REVIEWING: ['CLAUDE_EXECUTING', 'FORWARDING_TO_CLAUDE', 'WAITING_FOR_USER', 'WAITING_FOR_APPROVAL'],
  WAITING_FOR_USER: ['REFINING', 'FORWARDING_TO_CLAUDE', 'CLAUDE_EXECUTING', 'ASTRA_REVIEWING', 'WAITING_FOR_APPROVAL'],
  COMPLETED: ['ANALYZING', 'FORWARDING_TO_CLAUDE'],
  FAILED: ['ANALYZING', 'FORWARDING_TO_CLAUDE'],
  INTERRUPTED: ['ANALYZING', 'FORWARDING_TO_CLAUDE'],
}
const terminal: RunState[] = ['COMPLETED', 'FAILED', 'INTERRUPTED']
export const isActive = (s: RunState) => s !== 'IDLE' && !terminal.includes(s)
export const canMove = (from: RunState, to: RunState) => from === to || next[from].includes(to) || (isActive(from) && terminal.includes(to))
