import os from 'node:os'
import path from 'node:path'
import fs from 'node:fs'
import type { Settings } from '../shared/types.ts'

/**
 * Everything personal lives here, never in the application folder, so that folder can be replaced or deleted freely.
 *   %APPDATA%\Tandem       settings.json, accounts.json (names only), tandem.db (projects and conversations), secrets\ (encrypted keys), logs\
 *   %LOCALAPPDATA%\Tandem  tools\ (downloaded Codex and Claude Code), cache\
 * On a Mac, both are in ~/Library/Application Support/Tandem, the second one in its "local" folder.
 */
const home = os.homedir(), isMac = process.platform === 'darwin'
export const dataDir = process.env.TANDEM_DATA ?? path.join(isMac ? path.join(home, 'Library', 'Application Support') : process.env.APPDATA ?? path.join(home, '.config'), 'Tandem')
export const localDir = process.env.TANDEM_DATA || isMac ? path.join(dataDir, 'local') : path.join(process.env.LOCALAPPDATA ?? path.join(home, '.local', 'share'), 'Tandem')
export const toolsDir = process.env.TANDEM_TOOLS ?? path.join(localDir, 'tools')
/** Where version 1.0 kept its database. */
export const legacyDb = process.env.TANDEM_DATA || isMac ? null : path.join(localDir, 'tandem.db')
for (const d of [dataDir, localDir]) fs.mkdirSync(d, { recursive: true })

export const version: string = process.env.TANDEM_VERSION ?? JSON.parse(fs.readFileSync(new URL('../package.json', import.meta.url), 'utf8')).version
export const preferredPort = Number(process.env.TANDEM_PORT ?? 4517)
/** How long after a usage limit resets work continues, so a slightly early clock doesn't run into it again. */
export const limitMargin = Number(process.env.TANDEM_LIMIT_MARGIN_MS ?? 60_000)
/** When set (always, in the desktop app), every request must carry it. */
export const accessToken = process.env.TANDEM_TOKEN ?? null

export const defaultSettings: Settings = {
  plannerProvider: 'codex',
  plannerModel: 'gpt-6.3-astra',
  plannerEffort: 'low',
  coderProvider: 'claude',
  coderModel: 'claude-opus-5-5',
  coderEffort: 'default',
  codexAuth: 'account',
  claudeAuth: 'account',
  defaultMode: 'autonomous',
  maxAutoReplies: 6,
  maxClarifyingRounds: 2,
  astraTimeoutSec: 180,
  claudeIdleTimeoutMin: 15,
  astraRotateTokens: 60_000,
  routineCommands: true,
  loadMcpServers: false,
  contextFiles: 5,
  historyDays: 0,
  showTokens: true,
  trustNewProjects: false,
  setupComplete: false,
  setupStep: 0,
}

const oneOf = (...v: string[]) => (x: unknown) => v.includes(x as string)
const int = (lo: number, hi: number) => (x: unknown) => Number.isInteger(x) && (x as number) >= lo && (x as number) <= hi
const bool = (x: unknown) => typeof x === 'boolean'
const model = (x: unknown) => typeof x === 'string' && /^\w[\w.:[\]-]{1,79}$/.test(x)

const validators: { [K in keyof Settings]: (x: unknown) => boolean } = {
  plannerProvider: oneOf('codex', 'claude'),
  plannerModel: model,
  plannerEffort: oneOf('low', 'medium', 'high', 'xhigh'),
  coderProvider: oneOf('codex', 'claude'),
  coderModel: model,
  coderEffort: oneOf('default', 'low', 'medium', 'high', 'xhigh', 'max'),
  codexAuth: oneOf('account', 'apikey', 'none'),
  claudeAuth: oneOf('account', 'apikey', 'none'),
  defaultMode: oneOf('autonomous', 'review', 'direct'),
  maxAutoReplies: int(0, 30),
  maxClarifyingRounds: int(0, 5),
  astraTimeoutSec: int(20, 900),
  claudeIdleTimeoutMin: int(2, 120),
  astraRotateTokens: int(15_000, 250_000),
  routineCommands: bool,
  loadMcpServers: bool,
  contextFiles: int(0, 12),
  historyDays: int(0, 3650),
  showTokens: bool,
  trustNewProjects: bool,
  setupComplete: bool,
  setupStep: int(0, 20),
}

/** Returns only known keys; throws on a value that is out of range. */
export function validateSettings(patch: Record<string, unknown>): Partial<Settings> {
  const out: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(patch)) {
    const check = validators[k as keyof Settings]
    if (!check) continue
    if (!check(v)) throw new Error(`Invalid value for ${k}`)
    out[k] = v
  }
  return out as Partial<Settings>
}

/** Settings are a small readable file of their own, separate from conversation history. */
const settingsFile = path.join(dataDir, 'settings.json')
let cached: Settings | null = null
export const hasSettingsFile = () => fs.existsSync(settingsFile)
export function getSettings(): Settings {
  if (cached) return { ...cached }
  let stored: Record<string, unknown> = {}
  try { stored = JSON.parse(fs.readFileSync(settingsFile, 'utf8')) } catch { /* first start, or unreadable: use defaults */ }
  const clean: Record<string, unknown> = {}
  for (const [k, v] of Object.entries(stored)) try { Object.assign(clean, validateSettings({ [k]: v })) } catch { /* skip a value this version doesn't accept */ }
  cached = { ...defaultSettings, ...clean }
  return { ...cached }
}
export function saveSettings(patch: Partial<Settings>): Settings {
  cached = { ...getSettings(), ...patch }
  const tmp = `${settingsFile}.tmp`
  fs.writeFileSync(tmp, JSON.stringify(cached, null, 2)); fs.renameSync(tmp, settingsFile)
  return { ...cached }
}
