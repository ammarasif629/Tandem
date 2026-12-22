/** Types shared by the backend and the interface. */

export type Mode = 'autonomous' | 'review' | 'direct'

export type RunState =
  | 'IDLE' | 'ANALYZING' | 'REFINING' | 'WAITING_FOR_APPROVAL' | 'FORWARDING_TO_CLAUDE'
  | 'CLAUDE_EXECUTING' | 'ASTRA_REVIEWING' | 'WAITING_FOR_USER' | 'COMPLETED' | 'FAILED' | 'INTERRUPTED'

export type ProviderId = 'codex' | 'claude'
/** "none" means signed out in Tandem. It stays that way until you sign in, whatever the provider's program has stored. */
export type AuthMode = 'account' | 'apikey' | 'none'

export type MessageKind =
  | 'user'        // what you said
  | 'refined'     // what Astra understood and forwarded
  | 'claude'      // what Claude said
  | 'astra'       // what Astra answered on its own (to Claude or to you)
  | 'decision'    // something only you can answer
  | 'tool'        // a tool Claude ran
  | 'event'       // orchestration notes
  | 'error'
  | 'completion'

export type Category = 'A' | 'B' | 'C' | 'D' | 'none'

export interface Message {
  id: string
  conversationId: string
  runId: string | null
  seq: number
  kind: MessageKind
  text: string
  meta: Record<string, any>
  createdAt: number
}

/** Set when the coding AI ran out of usage. Kept with the conversation, so the timer survives a restart. Times are in milliseconds. */
export interface Pause {
  /** The card that asks what to do. */
  messageId: string
  /** "waiting" continues by itself at `resumeAt`. "switched" means the planning AI codes until `coderUntil`. */
  status: 'waiting' | 'switched'
  /** The coding AI that reached its limit. */
  provider: ProviderId
  model: string
  coderUntil: number
  resumeAt: number
  /** Who continues at `resumeAt`. The planning AI only when both reached a limit and its limit resets first. */
  with: 'coder' | 'planner'
}

export interface Conversation {
  id: string
  projectId: string
  title: string
  mode: Mode
  state: RunState
  monitor: boolean
  /** Session ids belong to the provider that was filling the role at the time. */
  claudeSessionId: string | null
  astraThreadId: string | null
  coderProvider: ProviderId
  plannerProvider: ProviderId
  summary: string
  queue: string[]
  pause: Pause | null
  createdAt: number
  updatedAt: number
}

export interface Project {
  id: string
  name: string
  path: string
  trusted: boolean
  createdAt: number
  missing?: boolean
}

export type NoteKind = 'decision' | 'limitation' | 'task' | 'preference'
export interface Note { id: string; projectId: string; kind: NoteKind; text: string; done: boolean; source: 'astra' | 'user'; createdAt: number }

export interface ProjectProfile {
  overview: string
  stack: string[]
  dependencies: string[]
  scripts: string[]
  tree: string
  docs: { path: string; excerpt: string }[]
  fileCount: number
  truncated: boolean
  hash: string
}

export interface UsageTotals {
  promptTokensEstimated: number
  contextTokensEstimated: number
  astra: { input: number; cached: number; output: number; calls: number }
  claude: { input: number; cacheRead: number; cacheWrite: number; output: number; calls: number; costUsd: number }
  total: number
}

export interface Settings {
  plannerProvider: ProviderId
  plannerModel: string
  plannerEffort: 'low' | 'medium' | 'high' | 'xhigh'
  coderProvider: ProviderId
  coderModel: string
  coderEffort: 'default' | 'low' | 'medium' | 'high' | 'xhigh' | 'max'
  /** "account" uses the provider's own sign-in; "apikey" uses a key kept in encrypted storage. */
  codexAuth: AuthMode
  claudeAuth: AuthMode
  defaultMode: Mode
  maxAutoReplies: number
  maxClarifyingRounds: number
  astraTimeoutSec: number
  claudeIdleTimeoutMin: number
  astraRotateTokens: number
  routineCommands: boolean
  loadMcpServers: boolean
  contextFiles: number
  historyDays: number
  showTokens: boolean
  trustNewProjects: boolean
  setupComplete: boolean
  setupStep: number
}

export interface AdapterStatus {
  provider: ProviderId
  ok: boolean
  installed: boolean
  /** "tandem" is a copy the setup wizard installed; "computer" was already there. */
  source: 'tandem' | 'computer' | null
  outdated: boolean
  /** Set when the wizard-installed copy differs from the version this Tandem was tested with. */
  updateTo: string | null
  signedIn: boolean
  /** "changed" means another app switched the shared sign-in to a different account. Nothing runs until you choose. */
  connection: 'connected' | 'disconnected' | 'changed'
  /** Who is connected, as far as the provider's program says. */
  account: string | null
  plan: string | null
  /** A sign-in that the provider's program has but Tandem is not using. */
  found: string | null
  hasKey: boolean
  label: string
  version: string | null
  executable: string | null
  auth: string | null
  model: string
  problem: string | null
}

export interface Status {
  providers: Record<ProviderId, AdapterStatus>
  rateLimits: { name: string; utilization: number; resetsAt: number }[]
  dataDir: string
  desktop: boolean
  version: string
}

export interface ModelChoice { id: string; name: string; description: string; recommended: boolean; efforts: string[] }
export interface InstallState { phase: 'checking' | 'downloading' | 'installing' | 'verifying' | 'done' | 'error'; received: number; total: number; error: string | null }
export interface LoginState { url: string | null; waiting: boolean; error: string | null }
export type SignOutPhase = 'waiting' | 'signing-out'
/** Work that signing out would interrupt. */
export interface Activity { title: string; what: string }
export interface AccountNotice { ok: boolean; text: string }
export interface SystemCheck { id: string; label: string; status: 'ready' | 'attention' | 'missing'; detail: string }
export interface TestStage { id: string; label: string; status: 'waiting' | 'running' | 'ok' | 'failed'; detail: string }
export interface SetupState {
  providers: Record<ProviderId, AdapterStatus & { install: InstallState | null; login: LoginState | null; signOut: SignOutPhase | null; notice: AccountNotice | null }>
  desktop: boolean
  test: { stages: TestStage[]; running: boolean; ok: boolean; for: string } | null
}
export interface UpdateState { configured: boolean; current: string; latest: string | null; notes: string; available: boolean; error: string | null }

export type ServerEvent =
  | { type: 'message'; message: Message }
  | { type: 'delta'; conversationId: string; messageId: string; text: string }
  | { type: 'conversation'; conversation: Conversation }
  | { type: 'conversation_deleted'; id: string }
  | { type: 'usage'; conversationId: string; usage: UsageTotals }
  | { type: 'projects' }
  | { type: 'notes'; projectId: string }
  | { type: 'status'; status: Status }
  | { type: 'setup'; setup: SetupState }
  | { type: 'settings'; settings: Settings }
