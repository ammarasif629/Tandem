import fs from 'node:fs'
import path from 'node:path'
import { createHash, randomUUID } from 'node:crypto'
import { dataDir, getSettings } from './config.ts'
import * as db from './db.ts'
import { bus } from './bus.ts'
import { Conflict } from './state.ts'
import { providerStatus } from './adapters/index.ts'
import type { ProviderSession } from './adapters/process.ts'
import { providerNames } from '../shared/names.ts'
import type { AdapterStatus, AuthMode, ProviderId, SignOutPhase } from '../shared/types.ts'

/**
 * One account per provider. Tandem remembers which account you connected and compares it with the one the provider's
 * program is really using, so a sign-in changed by another app is noticed instead of being used silently.
 * accounts.json holds names only, never a key or token. Nothing here deletes conversations, notes or settings.
 */
export const providerIds: ProviderId[] = ['codex', 'claude']
export const authField = (id: ProviderId) => id === 'codex' ? 'codexAuth' as const : 'claudeAuth' as const

/** `id` marks which account a provider session belongs to. It stays the same for as long as the account is connected. */
export interface Account { id: string; key: string | null; workspace: string | null; label: string }
const file = path.join(dataDir, 'accounts.json')
let records: Partial<Record<ProviderId, Account>> = {}
try { records = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { /* nothing connected yet */ }
function record(id: ProviderId, a: Account | null) {
  if (JSON.stringify(records[id] ?? null) === JSON.stringify(a)) return
  if (a) records[id] = a; else delete records[id]
  const tmp = `${file}.tmp`; fs.writeFileSync(tmp, JSON.stringify(records, null, 2)); fs.renameSync(tmp, file)
}

const accountOf = (id: ProviderId, s: ProviderSession): Account => ({
  // An account the program can't name never counts as the same one twice.
  id: s.key ? createHash('sha256').update([id, s.key, s.workspace ?? ''].join('|')).digest('hex').slice(0, 16) : randomUUID(), key: s.key, workspace: s.workspace, label: s.label,
})
/** Details a program leaves out are not treated as a difference. */
const differs = (a: Account, s: ProviderSession) => !!a.key && !!s.key && a.key !== s.key || !!a.workspace && !!s.workspace && a.workspace !== s.workspace

export type Judged = { connection: AdapterStatus['connection']; account: Account | null; found: string | null }
/** Compares what was connected in Tandem with what the provider's program reports. */
export function judgeAccount(id: ProviderId, mode: AuthMode, session: ProviderSession | null, known: Account | null): Judged {
  if (mode === 'none') return { connection: 'disconnected', account: null, found: session?.label ?? null }
  if (!session) return { connection: 'disconnected', account: known, found: null }
  if (known && differs(known, session)) return { connection: 'changed', account: known, found: session.label }
  return { connection: 'connected', account: known ? { id: known.id, key: session.key ?? known.key, workspace: session.workspace ?? known.workspace, label: session.key ? session.label : known.label } : accountOf(id, session), found: null }
}

let statuses: Record<ProviderId, AdapterStatus> | null = null, checkedAt = 0, latest = 0
export async function providers(refresh = false): Promise<Record<ProviderId, AdapterStatus>> {
  if (statuses && !refresh) return statuses
  const turn = ++latest, s = getSettings(), raw = await Promise.all(providerIds.map(id => providerStatus(id, s))), now = getSettings()
  if (now.codexAuth !== s.codexAuth || now.claudeAuth !== s.claudeAuth) return providers(true) // changed while the programs were being asked
  if (turn !== latest && statuses) return statuses // a newer check has started, and its answer counts
  const [codex, claude] = raw.map(({ session, problem, ...p }): AdapterStatus => {
    const id = p.provider, known = records[id] ?? null, { connection, account, found } = judgeAccount(id, now[authField(id)], session, known), on = connection === 'connected', who = providerNames[id]
    if (on) { record(id, account); if (!known) db.claimSessions(id, account!.id) } // sessions from before accounts were tracked
    const why = problem ?? (on ? null : connection === 'changed' ? `The ${who} account on this computer changed outside Tandem, from ${account!.label} to ${found}. Confirm which one to use.` : `Not connected to ${id === 'codex' ? 'an OpenAI' : 'a Claude'} account.`)
    return { ...p, connection, found, signedIn: on, account: on ? account!.label : null, auth: on ? session!.how : null, plan: on ? session!.plan : null, problem: why, ok: !why }
  })
  const before = statuses, after = statuses = { codex, claude }; checkedAt = Date.now()
  if (before && providerIds.some(id => before[id].connection !== after[id].connection || before[id].account !== after[id].account)) bus.emit('accounts')
  return after
}

/** Which account a new provider session would belong to, or null when none is connected. */
export const accountId = (id: ProviderId) => getSettings()[authField(id)] === 'none' ? null : records[id]?.id ?? null

/** Makes the given sign-in the provider's only connected account. The caller saves the matching auth mode. */
export const remember = (id: ProviderId, s: ProviderSession) => record(id, accountOf(id, s))
export const forget = (id: ProviderId) => record(id, null)

/** Providers being signed out. No new work may start with them. */
export const leaving = new Map<ProviderId, SignOutPhase>()

/**
 * Call before using a provider. Looks again if the last check failed or is over a minute old, as other apps can change the sign-in.
 * `running` is for work that had already started, which a sign-out may be waiting for.
 */
export async function ensureConnected(id: ProviderId, running = false): Promise<void> {
  const who = providerNames[id]
  const stop = () => { if (!running && leaving.has(id)) throw new Conflict(`Tandem is signing out of ${who}, so no new work can start with it.`) }
  stop()
  let s = (await providers())[id]
  if (s.connection !== 'connected' || Date.now() - checkedAt > 60_000) s = (await providers(true))[id]
  stop()
  if (s.connection !== 'connected') throw new Conflict(`${s.problem} Open Settings > Accounts. Your conversations are safe, and this one continues once an account is connected.`)
}
