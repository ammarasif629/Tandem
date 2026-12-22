import fs from 'node:fs'
import path from 'node:path'
import { execFile, execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { toolsDir } from '../config.ts'
import { getKey } from '../keys.ts'
import { getSettings } from '../config.ts'
import type { AdapterStatus, ProviderId } from '../../shared/types.ts'

export interface Program { command: string; prefix: string[]; display: string; source: 'tandem' | 'computer' }

/** The sign-in a provider's program would use right now. `key` tells accounts apart and is null when the program gives no identity. */
export interface ProviderSession {
  key: string | null; workspace: string | null; label: string; plan: string | null; how: string
  /** The program saved this sign-in itself, so its logout command can remove it. False for environment variables and the like. */
  stored: boolean
}
/** What a program reports, before it is compared with the account connected in Tandem. */
export type ProgramStatus = Omit<AdapterStatus, 'ok' | 'signedIn' | 'connection' | 'account' | 'plan' | 'found' | 'auth'> & { session: ProviderSession | null }
export function keySession(provider: ProviderId): ProviderSession | null {
  const key = getKey(provider)
  return key ? { key: `key:${createHash('sha256').update(key).digest('hex').slice(0, 16)}`, workspace: null, label: `API key ending in ${key.slice(-4)}`, plan: null, how: 'Connected with an API key', stored: true } : null
}

export const isWin = process.platform === 'win32', isMac = process.platform === 'darwin'
export const system32 = path.join(process.env.SystemRoot ?? 'C:\\Windows', 'System32')
const onPath = (names: string[]): string | null => {
  for (const dir of (process.env.PATH ?? '').split(path.delimiter)) for (const n of names) {
    const p = path.join(dir.replace(/^"|"$/g, ''), n)
    if (dir && fs.existsSync(p)) return p
  }
  return null
}

export const managedFile = (name: ProviderId) => path.join(toolsDir, name, 'current.json')

/**
 * Finds the real program. A copy installed by the setup wizard comes first, then one already on the computer.
 * npm's shims are looked through: Windows' .cmd files would need a shell, and prompts must never meet shell quoting,
 * while elsewhere they are scripts for Node, which the desktop app does not have.
 */
export function locate(name: ProviderId): Program | null {
  const wrap = (p: string, source: Program['source'] = 'computer'): Program => /\.[cm]?js$/.test(p) ? { command: process.execPath, prefix: [p], display: p, source } : { command: p, prefix: [], display: p, source }
  const override = process.env[name === 'codex' ? 'TANDEM_CODEX_PATH' : 'TANDEM_CLAUDE_PATH']
  if (override) return fs.existsSync(override) ? wrap(override) : null
  try {
    const exe = path.resolve(toolsDir, name, JSON.parse(fs.readFileSync(managedFile(name), 'utf8')).exe)
    if (exe.startsWith(toolsDir + path.sep) && fs.existsSync(exe)) return wrap(exe, 'tandem')
  } catch { /* the wizard has not installed one */ }
  const home = process.env.USERPROFILE ?? process.env.HOME ?? ''
  const file = isWin ? `${name}.exe` : name
  const exe = onPath([file]) ?? [path.join(home, '.local', 'bin', file)].find(p => fs.existsSync(p))
  if (!isWin) {
    if (!exe) return null
    const target = fs.realpathSync(exe); if (!/\.[cm]?js$/.test(target)) return wrap(target)
    const pkg = path.resolve(target, '../..'), triple = `${process.arch === 'arm64' ? 'aarch64' : 'x86_64'}-apple-darwin`
    const native = isMac && name === 'codex' ? [path.join(pkg, 'node_modules'), path.resolve(pkg, '../..')].map(m => path.join(m, `@openai/codex-darwin-${process.arch}/vendor/${triple}/bin/codex`)).find(p => fs.existsSync(p)) : null
    return native ? wrap(native) : process.versions.electron ? null : wrap(target)
  }
  if (exe) return wrap(exe)
  const shim = onPath([`${name}.cmd`]); if (!shim) return null
  const modules = path.join(path.dirname(shim), 'node_modules'), pkg = path.join(modules, '@openai/codex')
  const arch = (process.env.PROCESSOR_ARCHITEW6432 ?? process.env.PROCESSOR_ARCHITECTURE) === 'ARM64' ? ['arm64', 'aarch64'] : ['x64', 'x86_64']
  const targets = name === 'claude' ? [path.join(modules, '@anthropic-ai/claude-code/bin/claude.exe')]
    : [path.join(pkg, 'node_modules'), modules].map(m => path.join(m, `@openai/codex-win32-${arch[0]}/vendor/${arch[1]}-pc-windows-msvc/bin/codex.exe`))
        .concat(process.versions.electron ? [] : [path.join(pkg, 'bin/codex.js')]) // needs a real Node, which the desktop app does not have
  const target = targets.find(p => fs.existsSync(p))
  return target ? wrap(target) : null
}

/**
 * The environment for one provider's program. Markers of an enclosing agent session are dropped, and an API key is
 * included only for the provider it belongs to, and only if the user chose to connect with a key.
 */
export function cleanEnv(provider?: ProviderId): Record<string, string> {
  const drop = /^(CLAUDECODE$|CLAUDE_PID$|CLAUDE_EFFORT$|CLAUDE_CODE_(CHILD|SESSION|MESSAGING|ENTRYPOINT|EXECPATH|STARTER|SSE)|CODEX_(THREAD|SANDBOX|CI)|TANDEM_|ELECTRON_|NODE_OPTIONS$)/
  const env = Object.fromEntries(Object.entries(process.env).filter(([k, v]) => v !== undefined && !drop.test(k))) as Record<string, string>
  if (!provider) return env
  const s = getSettings(), key = getKey(provider)
  // One credential at a time: a second one inherited from the environment could otherwise win over the connected account.
  if (provider === 'codex') { delete env.CODEX_API_KEY; if (s.codexAuth === 'apikey' && key) env.CODEX_API_KEY = key }
  if (provider === 'claude' && s.claudeAuth === 'apikey' && key) { delete env.ANTHROPIC_AUTH_TOKEN; delete env.CLAUDE_CODE_OAUTH_TOKEN; env.ANTHROPIC_API_KEY = key }
  if (provider === 'claude' && locate('claude')?.source === 'tandem') env.DISABLE_AUTOUPDATER = '1' // Tandem's copy changes only when you ask
  return env
}

export const capture = (p: Pick<Program, 'command' | 'prefix'>, args: string[], timeout = 20_000, env = cleanEnv()) => new Promise<{ code: number; out: string }>(resolve =>
  execFile(p.command, [...p.prefix, ...args], { timeout, windowsHide: true, env }, (e, so, se) => resolve({ code: e ? Number((e as any).code) || 1 : 0, out: `${so}${se}`.trim() })))

/** Ends a process we started, together with its children. */
export function killTree(pid: number | undefined) {
  if (!pid) return
  if (isWin) execFile(path.join(system32, 'taskkill.exe'), ['/PID', String(pid), '/T', '/F'], { windowsHide: true }, () => {})
  else {
    // Read before anything ends, because a child whose parent is gone can no longer be found. Finished before returning, as Tandem may be closing.
    const tree = descendants(pid); for (const p of tree.keys()) signal(p, 'SIGTERM')
    setTimeout(() => { const now = processes(); for (const [p, started] of tree) if (now.get(p)?.started === started) signal(p, 'SIGKILL') }, 3000).unref()
  }
}
const signal = (pid: number, s: NodeJS.Signals) => { try { process.kill(pid, s) } catch { /* already gone */ } }
/** Every process, with its start time, so that a number reused by another program is never mistaken for ours. */
function processes(): Map<number, { parent: number; started: string }> {
  try {
    const rows = execFileSync('/bin/ps', ['-axo', 'pid=,ppid=,lstart='], { encoding: 'utf8', timeout: 5000, maxBuffer: 1 << 24 }).split('\n').map(l => l.match(/^\s*(\d+)\s+(\d+)\s+(.+?)\s*$/))
    return new Map(rows.filter(m => !!m).map(m => [Number(m[1]), { parent: Number(m[2]), started: m[3] }]))
  } catch { return new Map() }
}
function descendants(root: number): Map<number, string> {
  const all = processes(), out = new Map([[root, all.get(root)?.started ?? '']])
  for (let grew = true; grew;) { grew = false; for (const [p, x] of all) if (out.has(x.parent) && !out.has(p)) { out.set(p, x.started); grew = true } }
  return out
}
