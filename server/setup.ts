import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { execFileSync, spawn } from 'node:child_process'
import { randomUUID } from 'node:crypto'
import { dataDir, defaultSettings, getSettings, localDir, saveSettings, toolsDir, validateSettings, version } from './config.ts'
import { bus, emit } from './bus.ts'
import * as db from './db.ts'
import { callHost, isDesktop } from './host.ts'
import { checkKey, getKey, removeKey, saveKey } from './keys.ts'
import { installIntegration, installs } from './install.ts'
import { integrations } from './integrations.ts'
import { accountId, authField, forget, leaving, providerIds, providers, remember } from './accounts.ts'
import { askPlanner, checkConnection, listModels, logout, openCoder, readSession } from './adapters/index.ts'
import { CodexRpc } from './adapters/codex-rpc.ts'
import { cleanEnv, isMac, isWin, keySession, locate, system32, type ProviderSession } from './adapters/process.ts'
import { refineBody } from './manager.ts'
import * as orch from './orchestrator.ts'
import { judge } from './policy.ts'
import { Conflict } from './state.ts'
import { providerNames } from '../shared/names.ts'
import type { AccountNotice, Activity, AuthMode, LoginState, ModelChoice, ProviderId, Settings, SetupState, SystemCheck, TestStage } from '../shared/types.ts'

const logins: Partial<Record<ProviderId, LoginState>> = {}
const notices: Partial<Record<ProviderId, AccountNotice>> = {}
let test: SetupState['test'] = null, testAbort = new AbortController()

export async function setupState(refresh = false): Promise<SetupState> {
  const p = await providers(refresh), full = (id: ProviderId) => ({ ...p[id], install: installs[id] ?? null, login: logins[id] ?? null, signOut: leaving.get(id) ?? null, notice: notices[id] ?? null })
  return { providers: { codex: full('codex'), claude: full('claude') }, desktop: isDesktop, test }
}
export async function announce(refresh = false) { emit({ type: 'setup', setup: await setupState(refresh) }) }
bus.on('accounts', () => void announce())

// ---------------------------------------------------------------- system check

export async function systemCheck(): Promise<SystemCheck[]> {
  const gb = (n: number) => `${(n / 1e9).toFixed(n < 1e10 ? 1 : 0)} GB`
  const build = Number(os.release().split('.')[2]), arch = process.env.PROCESSOR_ARCHITEW6432 ?? process.env.PROCESSOR_ARCHITECTURE ?? os.arch()
  const checks: SystemCheck[] = []
  const add = (id: string, label: string, status: SystemCheck['status'], detail: string) => checks.push({ id, label, status, detail })
  if (isMac) {
    let name = ''; try { name = execFileSync('/usr/bin/sw_vers', ['-productVersion'], { encoding: 'utf8', timeout: 5000 }).trim() } catch { /* shown without its number */ }
    const recent = Number(os.release().split('.')[0]) >= 22 // Darwin 22 is macOS 13
    add('os', 'macOS version', recent ? 'ready' : 'missing', recent ? `macOS ${name}`.trim() : 'macOS 13 (Ventura) or newer is needed. Open System Settings > General > Software Update, then try again.')
    add('arch', 'Processor', ['arm64', 'x64'].includes(os.arch()) ? 'ready' : 'missing', os.arch() === 'arm64' ? 'Apple silicon' : 'Intel')
  } else {
    add('os', 'Windows version', isWin && build >= 17763 ? 'ready' : 'missing', !isWin ? 'Tandem needs Windows or macOS' : build >= 17763 ? `${os.version()} (${build})` : 'Windows 10 version 1809 or newer is needed. Run Windows Update, then try again.')
    add('arch', 'Processor', /AMD64/i.test(arch) ? 'ready' : /ARM64/i.test(arch) ? 'attention' : 'missing', /AMD64/i.test(arch) ? '64-bit' : /ARM64/i.test(arch) ? 'ARM. Tandem should run through Windows\' built-in emulation, but this has not been tested.' : 'A 64-bit computer is needed.')
  }
  add('memory', 'Memory', os.totalmem() >= 7e9 ? 'ready' : os.totalmem() >= 3.7e9 ? 'attention' : 'missing', os.totalmem() >= 7e9 ? gb(os.totalmem()) : os.totalmem() >= 3.7e9 ? `${gb(os.totalmem())}. This works, but 8 GB is more comfortable.` : `${gb(os.totalmem())}. At least 4 GB is needed.`)
  try {
    fs.mkdirSync(toolsDir, { recursive: true }); const d = fs.statfsSync(toolsDir), free = d.bavail * d.bsize
    add('disk', 'Free disk space', free > 3e9 ? 'ready' : free > 1.5e9 ? 'attention' : 'missing', `${gb(free)} free. ${free > 3e9 ? '' : 'Setup may need up to 3 GB, so free up some space first.'}`.trim())
  } catch { add('disk', 'Free disk space', 'attention', 'This could not be measured.') }
  try {
    for (const dir of [dataDir, toolsDir]) { const f = path.join(dir, `.check-${randomUUID()}`); fs.writeFileSync(f, ''); fs.rmSync(f) }
    add('permissions', 'Permission to save files', 'ready', 'Tandem can save its data. Administrator rights are not needed.')
  } catch { add('permissions', 'Permission to save files', 'missing', `Tandem can't write to ${dataDir}. Security software may be blocking it.`) }
  const reach = await Promise.all(['https://registry.npmjs.org/', 'https://api.openai.com/', 'https://api.anthropic.com/'].map(u => fetch(u, { method: 'HEAD', signal: AbortSignal.timeout(10_000) }).then(() => true, () => false)))
  add('internet', 'Internet connection', reach.every(Boolean) ? 'ready' : reach.some(Boolean) ? 'attention' : 'missing', reach.every(Boolean) ? 'Downloads and both AI services can be reached.'
    : !reach.some(Boolean) ? 'Nothing could be reached. Connect to the internet, then check again.' : `Could not reach ${['the download server', 'OpenAI', 'Claude'].filter((_, i) => !reach[i]).join(' or ')}. A firewall or work network may be blocking it.`)
  add('runtime', 'Tandem\'s own components', 'ready', `Everything Tandem ${version} needs to run is included.`)
  const projects = db.listProjects().length
  add('existing', 'Earlier Tandem data', 'ready', projects ? `Found ${projects} project${projects === 1 ? '' : 's'}. Your conversations are kept.` : 'None found. This is a fresh start.')
  return checks
}

// ---------------------------------------------------------------- installing and connecting

export function install(id: ProviderId) { void installIntegration(id, () => void announce()).then(() => announce(true)) }

let codexLogin: { rpc: CodexRpc; loginId: string } | null = null, claudeWatch: NodeJS.Timeout | null = null
export function cancelLogin(id: ProviderId) {
  if (id === 'codex' && codexLogin) { const { rpc, loginId } = codexLogin; codexLogin = null; void rpc.call('account/login/cancel', { loginId }).catch(() => {}).finally(() => rpc.close()) }
  if (id === 'claude' && claudeWatch) { clearInterval(claudeWatch); claudeWatch = null }
  delete logins[id]; void announce()
}

/** OpenAI: Codex's documented sign-in for apps. The browser talks to OpenAI, and Codex itself receives and stores the result. */
async function loginCodex() {
  cancelLogin('codex')
  const rpc = await new CodexRpc().start()
  const finish = async (error: string | null) => {
    if (codexLogin?.rpc !== rpc) return
    codexLogin = null; rpc.close()
    if (!error) error = await finishLogin('codex')
    logins.codex = { url: null, waiting: false, error }; void announce(true)
  }
  try {
    rpc.onNotify = (m, p) => { if (m === 'account/login/completed') void finish(p.success ? null : p.error || 'The sign-in did not finish. Try again.') }
    rpc.onClose = () => void finish('Codex closed before the sign-in finished. Try again.')
    const r = await rpc.call('account/login/start', { type: 'chatgpt' })
    codexLogin = { rpc, loginId: r.loginId }; logins.codex = { url: r.authUrl, waiting: true, error: null }; await announce()
    if (isDesktop) await callHost('open-url', r.authUrl)
    setTimeout(() => void finish('The sign-in was not finished in time. Try again.'), 10 * 60_000).unref()
  } catch (e) { rpc.close(); throw e }
}

/**
 * Claude: Tandem offers no Claude sign-in of its own, because Anthropic asks apps not to. It opens the unmodified
 * Claude Code program in its own window, where you use whichever sign-in it offers you, and only checks for the result.
 */
async function openClaudeCode() {
  cancelLogin('claude'); const p = locate('claude'); if (!p) throw new Error('Install Claude Code first.')
  const env = cleanEnv(); if (p.source === 'tandem') env.DISABLE_AUTOUPDATER = '1'
  const start = [p.command, ...p.prefix] // a copy that is a script needs its interpreter named
  if (isMac) {
    // Terminal starts a program from a file, not from arguments, and doesn't pass on our environment.
    const quote = (x: string) => `'${x.replaceAll("'", "'\\''")}'`, file = path.join(localDir, 'Claude Code.command')
    fs.writeFileSync(file, `#!/bin/sh\ncd ${quote(path.join(dataDir, 'planner', 'empty'))} || exit 1\n${p.source === 'tandem' ? 'export DISABLE_AUTOUPDATER=1\n' : ''}exec ${start.map(quote).join(' ')}\n`); fs.chmodSync(file, 0o700)
    spawn(process.env.TANDEM_TERMINAL ?? '/usr/bin/open', [file], { env, stdio: 'ignore' }).on('error', () => {})
  } else {
    if (start.some(x => /["%&^|<>]/.test(x))) throw new Error('Claude Code is in a folder whose name Windows can\'t start it from.')
    spawn(path.join(system32, 'cmd.exe'), ['/d', '/s', '/c', `"start "Claude Code" ${start.map(x => `"${x}"`).join(' ')}"`], { cwd: path.join(dataDir, 'planner', 'empty'), env, windowsVerbatimArguments: true, windowsHide: true, stdio: 'ignore' }).on('error', () => {})
  }
  logins.claude = { url: null, waiting: true, error: null }; const until = Date.now() + 15 * 60_000
  const watch = claudeWatch = setInterval(async () => {
    const session = await readSession('claude').catch(() => null)
    if (claudeWatch !== watch || !session && Date.now() < until) return
    clearInterval(watch); claudeWatch = null
    logins.claude = { url: null, waiting: false, error: session ? await finishLogin('claude', session) : 'No sign-in was found. Open Claude Code again and finish signing in there.' }; void announce(true)
  }, 4000)
  await announce()
}

/** Signing in is possible only while nothing is connected. `use` names a sign-in already on this computer that the user chose to keep. */
export async function login(id: ProviderId, use?: unknown) {
  await requireDisconnected(id, typeof use === 'string')
  const session = await readSession(id)
  if (typeof use === 'string') {
    if (session?.label !== use) { void announce(true); throw new Conflict('The sign-in on this computer has changed. Check the name shown and choose again.') }
    return connect(id, 'account', session)
  }
  // Starting a second sign-in would replace this one without anybody having signed out of it.
  if (session) { void announce(true); throw new Conflict(`${integrations[id].product} on this computer is still signed in as ${session.label}. Use that account, or sign out of it first.`) }
  await (id === 'codex' ? loginCodex() : openClaudeCode())
}
async function requireDisconnected(id: ProviderId, orChanged = false) {
  if (leaving.has(id)) throw new Conflict('Tandem is still signing out. Try again in a moment.')
  const st = (await providers(true))[id]
  if (st.connection === 'connected' || st.connection === 'changed' && !orChanged) throw new Conflict(`Only one ${providerNames[id]} account can be connected at a time. Sign out of ${st.account ?? 'the current one'} first.`)
}
/** Reads back who really signed in. The browser may have reused an account without asking. */
async function finishLogin(id: ProviderId, seen?: ProviderSession): Promise<string | null> {
  const session = seen ?? await readSession(id).catch(() => null)
  if (!session) return 'The sign-in finished, but no account was found afterwards. Try again.'
  await connect(id, 'account', session); return null
}
/** Makes a sign-in the one connected account, then checks it. */
async function connect(id: ProviderId, mode: AuthMode, session: ProviderSession) {
  remember(id, session); useAuth(id, mode); delete logins[id]; await verify(id)
}
function useAuth(id: ProviderId, mode: AuthMode) { modelCache.delete(id); test = null; saveSettings({ [authField(id)]: mode }); emit({ type: 'settings', settings: getSettings() }) }

export async function verify(id: ProviderId): Promise<AccountNotice> {
  const done = async (ok: boolean, text: string) => { const n = notices[id] = { ok, text }; await announce(); return n }
  const st = (await providers(true))[id]; if (st.connection !== 'connected' || st.problem) return done(false, st.problem!)
  try {
    const { checked, problem } = await checkConnection(id); if (problem) return done(false, problem)
    const list = await models(id, true), s = getSettings()
    const missing = [...new Set([s.plannerProvider === id && s.plannerModel, s.coderProvider === id && s.coderModel])].filter((m): m is string => !!m && !list.some(x => x.id === m))
    if (missing.length) return done(false, `Connected as ${st.account}, but this account does not offer ${missing.join(' or ')}. Choose another model.`)
    return done(true, `Connected as ${st.account}. ${checked ? `${providerNames[id] === 'Claude' ? 'Anthropic' : 'OpenAI'} accepted the connection.` : `${integrations[id].product} reports this sign-in. Your first message, or the test in setup, confirms it with the provider.`}`)
  } catch (e) { return done(false, explain((e as Error).message, providerNames[id])) }
}

// ---------------------------------------------------------------- signing out

const testUses = (id: ProviderId) => !!test?.running && [testing?.plannerProvider, testing?.coderProvider].includes(id)
export const busy = (id: ProviderId): Activity[] => [...orch.busyWith(id), ...(testUses(id) ? [{ title: 'Connection test', what: 'an AI request is in progress' }] : [])]

/** Disconnects one provider. Only its own credentials are affected: conversations, notes, projects and settings are never touched here. */
export async function signOut(id: ProviderId, when?: 'wait' | 'interrupt') {
  if (leaving.get(id) === 'signing-out') throw new Conflict('Tandem is already signing out.')
  if (installs[id] && !['done', 'error'].includes(installs[id]!.phase)) throw new Conflict('Wait for the installation to finish first.')
  const work = busy(id)
  if (work.length && !when) throw new Conflict(`Signing out now would interrupt "${work[0].title}": ${work[0].what}. Wait for it to finish, or confirm that it may be stopped.`)
  delete notices[id]
  if (work.length && when === 'wait') { leaving.set(id, 'waiting'); await announce(); void afterWork(); return }
  leaving.set(id, 'signing-out'); await announce()
  try {
    if (work.length) {
      if (testUses(id)) testAbort.abort()
      await orch.interrupt(id); for (let i = 0; i < 150 && testUses(id); i++) await pause(100)
      if (testUses(id)) throw new Error('The connection test could not be stopped. Try again in a moment.')
    }
    await disconnect(id, work.length > 0)
  } finally { leaving.delete(id); await announce(true) }
}
export function cancelSignOut(id: ProviderId) { if (leaving.get(id) === 'waiting') { leaving.delete(id); void announce() } }

/** Carries out sign-outs that were waiting for work to finish. */
async function afterWork() {
  for (const id of providerIds) if (leaving.get(id) === 'waiting' && !busy(id).length) {
    leaving.set(id, 'signing-out'); await announce()
    try { await disconnect(id, true) } catch (e) { notices[id] = { ok: false, text: (e as Error).message } } finally { leaving.delete(id); await announce(true) }
  }
}
bus.on('run-ended', () => void afterWork())
const pause = (ms: number) => new Promise(r => setTimeout(r, ms))

async function disconnect(id: ProviderId, justWorked: boolean) {
  cancelLogin(id)
  if (justWorked) await pause(3500) // the coding program saves its session as it closes, and must not write its sign-in back afterwards
  const product = integrations[id].product; let left: ProviderSession | null = null
  // A key belongs to Tandem alone. A sign-in the program has besides it belongs to that program, so it stays.
  if (getSettings()[authField(id)] !== 'apikey') {
    await logout(id); left = await readSession(id)
    if (left?.stored) throw new Error(`${product} still reports that ${left.label} is signed in, so you are still connected. Try again, or sign out inside ${product}.`)
  }
  if (getKey(id)) await removeKey(id)
  useAuth(id, 'none'); forget(id)
  for (const k of orch.rateLimits.keys()) if (k.startsWith('codex') === (id === 'codex')) orch.rateLimits.delete(k) // they described the old account
  notices[id] = { ok: true, text: `Signed out of ${providerNames[id]}.${left ? ` ${product} can still use ${left.label}, which is set outside its own sign-in. Tandem won't use it unless you choose it.` : ''}` }
}
export const closeSetup = () => { codexLogin?.rpc.close(); if (claudeWatch) clearInterval(claudeWatch) }

export async function useKey(id: ProviderId, key: string) {
  if (!isDesktop) throw new Error('Keys can only be saved in the Tandem desktop app, where they can be encrypted.')
  if (!/^[\x21-\x7e]{20,400}$/.test(key)) throw new Error('That does not look like an API key. Copy it again, without spaces.')
  await requireDisconnected(id)
  const problem = await checkKey(id, key); if (problem) throw new Error(problem)
  cancelLogin(id); await saveKey(id, key); await connect(id, 'apikey', keySession(id)!)
}
/** For a key left over from before. Removing the one in use is signing out, and goes through that. */
export async function forgetKey(id: ProviderId) {
  if (getSettings()[authField(id)] === 'apikey') throw new Conflict('This key is connected. Use Sign Out instead.')
  await removeKey(id); await announce(true)
}

// ---------------------------------------------------------------- models

const modelCache = new Map<ProviderId, { at: number; models: ModelChoice[] }>()
export async function models(id: ProviderId, refresh = false): Promise<ModelChoice[]> {
  const c = modelCache.get(id); if (c && !refresh && Date.now() - c.at < 10 * 60_000) return c.models
  const list = await listModels(id); if (!list.length) throw new Error('The provider returned no models.')
  modelCache.set(id, { at: Date.now(), models: list }); return list
}
/** Refuses a model its provider doesn't list. The names used here are the programs' own, not API names. */
export async function chooseModel(role: 'planner' | 'coder', id: ProviderId, model: string) {
  const list = await models(id), found = list.find(m => m.id === model)
  if (!found) throw new Error(`${model} is not available for your account. Choose one of: ${list.slice(0, 5).map(m => m.name).join(', ')}.`)
  const s = getSettings(), effort = role === 'planner' ? s.plannerEffort : s.coderEffort
  const fits = !found.efforts.length || effort === 'default' || found.efforts.includes(effort)
  const safe = found.efforts.includes('low') ? 'low' : found.efforts[0]
  saveSettings(validateSettings(role === 'planner' ? { plannerProvider: id, plannerModel: model, ...(!fits && { plannerEffort: safe }) } : { coderProvider: id, coderModel: model, ...(!fits && { coderEffort: 'default' }) }))
  test = null; emit({ type: 'settings', settings: getSettings() }); await announce(true)
}

// ---------------------------------------------------------------- the live test

let testing: Settings | null = null
const comboOf = (s: Settings) => [accountId('codex'), accountId('claude'), s.plannerProvider, s.plannerModel, s.codexAuth, s.coderProvider, s.coderModel, s.claudeAuth].join('|')
/** Turns a provider's error into something a person can act on. */
export function explain(message: string, who: string): string {
  const m = message.toLowerCase(), detail = message.replace(/\s+/g, ' ').slice(0, 240)
  const say = /usage limit|limit reached|rate.?limit|429/.test(m) ? `${who} has reached its usage limit for now. Wait for it to reset, or choose another provider.`
    : /credit balance|quota|billing/.test(m) ? `${who}'s account has no credit left. Add credit on the provider's website, then try again.`
    : /401|unauthorized|invalid api key|incorrect api key|not logged in|log ?in/.test(m) ? `${who} did not accept the sign-in or key. Go back to "Connect" and connect again.`
    : /not supported|does not exist|model.*(not found|unavailable|access)/.test(m) ? `This model is not available for your account. Go back and choose another one.`
    : /network|econn|enotfound|fetch failed|timed? ?out|did not answer/.test(m) ? `${who} could not be reached. Check your internet connection and try again.` : `${who} reported a problem.`
  return `${say} (${detail})`
}

/** Said up front, because the coder is told never to work around a refusal: one refused shell command would end the test without a file. */
const testRules = 'This is a connection test. Create the file with your file editing tool (apply_patch, Write or similar). Shell commands are not available in this test, not even to check the result, so do not run any.'

/** One coder turn in a scratch folder. Only file edits inside that folder are allowed; everything else is refused. */
function coderTurn(settings: Settings, cwd: string, prompt: string, signal: AbortSignal): Promise<string> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) return reject(new Error('It was stopped.'))
    const end = (f: () => void) => { signal.removeEventListener('abort', onAbort); session.close(); f() }
    const onAbort = () => end(() => reject(new Error('It did not answer in time.')))
    signal.addEventListener('abort', onAbort, { once: true })
    const session = openCoder({ cwd, sessionId: null, trusted: false, grants: [], settings, onEvent: e => {
      if (e.type === 'result') end(() => e.ok ? resolve(e.text) : reject(new Error(e.error))); else if (e.type === 'closed') end(() => reject(new Error(e.error ?? 'It closed without answering.')))
    }, canUseTool: async (tool, input) => judge(tool, input, { root: cwd, trusted: false, routineCommands: false }).allow ? { behavior: 'allow', updatedInput: input } : { behavior: 'deny', message: 'Not allowed during the connection test. Use your file editing tool instead.' } })
    session.send(prompt)
  })
}

export async function runTest() {
  if (test?.running) return
  const s = testing = getSettings(), P = 'Your planning AI', C = 'Your coding AI', { signal } = testAbort = new AbortController()
  const within = (ms: number) => AbortSignal.any([AbortSignal.timeout(ms), signal])
  const stages: TestStage[] = ([['planner', `${P}: account and model`], ['planner-reply', `${P}: answers a message`], ['coder', `${C}: account and model`], ['coder-reply', `${C}: starts a session`],
    ['refine', 'Together: a rough request is turned into clear instructions'], ['build', 'Together: the instructions are carried out'], ['check', 'Together: the result is correct']] as const).map(([id, label]) => ({ id, label, status: 'waiting', detail: '' }))
  const t: NonNullable<SetupState['test']> = test = { stages, running: true, ok: false, for: comboOf(s) }
  const step = async (id: string, who: string, fn: () => Promise<string>): Promise<boolean> => {
    const st = stages.find(x => x.id === id)!; st.status = 'running'; void announce()
    try { st.detail = await fn(); st.status = 'ok' } catch (e) { st.status = 'failed'; st.detail = explain((e as Error).message, who) }
    void announce(); return st.status === 'ok'
  }
  const dir = path.join(os.tmpdir(), `tandem-check-${randomUUID().slice(0, 8)}`); fs.mkdirSync(dir)
  const ready = (id: ProviderId, model: string) => async () => {
    const st = (await providers(true))[id]; if (st.problem) throw new Error(st.problem)
    const found = (await models(id, true)).find(m => m.id === model); if (!found) throw new Error(`Model not found: ${model} is not available`)
    return `${found.name}. ${st.auth}.`
  }
  try {
    const refine = async (message: string) => (await askPlanner({ schema: 'refine', prompt: refineBody(message), threadId: null, settings: s, signal: within(120_000) })).data
    // The two AIs are independent, so they are tested side by side.
    const [planner, coder] = await Promise.all([
      (async () => await step('planner', P, ready(s.plannerProvider, s.plannerModel)) && step('planner-reply', P, async () => { const r = await refine('thanks!'); return `It replied: "${(r.direct_answer || r.understanding).slice(0, 120)}"` }))(),
      (async () => await step('coder', C, ready(s.coderProvider, s.coderModel)) && step('coder-reply', C, async () => `It replied: "${(await coderTurn(s, path.join(dataDir, 'planner', 'empty'), 'Connection test. Reply with exactly: Connected.', within(120_000))).slice(0, 120)}"`))(),
    ])
    if (!planner || !coder) return
    let prompt = '', built = ''
    if (!await step('refine', P, async () => { const r = await refine('make me a little text file called hello.txt that just says Tandem works'); prompt = r.prompt.trim(); if (!prompt) throw new Error('It returned no instructions.'); return prompt.replace(/\s+/g, ' ').slice(0, 260) })) return
    if (!await step('build', C, async () => { built = await coderTurn(s, dir, `${prompt}\n\n${testRules}`, within(180_000)); return 'It finished its work in a temporary folder.' })) return
    t.ok = await step('check', C, async () => { const f = path.join(dir, 'hello.txt'), said = fs.existsSync(f) ? fs.readFileSync(f, 'utf8').trim() : null; if (!said || !/tandem works/i.test(said)) throw new Error(said === null ? `The file hello.txt was not created. It said: ${built.slice(0, 160)}` : `The file says: ${said.slice(0, 80)}`); return `hello.txt was created and says "${said.slice(0, 80)}".` })
  } finally {
    t.running = false; void announce(); void afterWork()
    setTimeout(() => fs.rm(dir, { recursive: true, force: true, maxRetries: 5 }, () => {}), 4000).unref() // the coding program may still be letting go of it
  }
}
export const testPassed = () => !!test?.ok && test.for === comboOf(getSettings())

// ---------------------------------------------------------------- settings files, reset, delete

const personal: (keyof Settings)[] = ['setupComplete', 'setupStep', 'codexAuth', 'claudeAuth']
export const exportSettings = () => ({ app: 'tandem', kind: 'settings', version, note: 'Contains no keys, sign-ins, projects or conversations.', settings: Object.fromEntries(Object.entries(getSettings()).filter(([k]) => !personal.includes(k as keyof Settings))) })
export function importSettings(file: any): Settings {
  if (file?.app !== 'tandem' || file.kind !== 'settings' || typeof file.settings !== 'object') throw new Error('That is not a Tandem settings file.')
  const known = Object.fromEntries(Object.entries(file.settings).filter(([k]) => k in defaultSettings && !personal.includes(k as keyof Settings)))
  test = null; return saveSettings(validateSettings(known))
}
export async function resetSettings(alsoKeys: boolean) {
  if (alsoKeys) for (const id of providerIds) await removeKey(id)
  const s = getSettings()
  // Removing a key disconnects. It never falls back to another account that happens to be signed in.
  const auth = (mode: AuthMode): AuthMode => alsoKeys && mode === 'apikey' ? 'none' : mode, keep = { codexAuth: auth(s.codexAuth), claudeAuth: auth(s.claudeAuth) }
  if (alsoKeys) for (const id of providerIds) if (s[authField(id)] === 'apikey') forget(id)
  test = null; modelCache.clear(); saveSettings({ ...defaultSettings, ...keep }); emit({ type: 'settings', settings: getSettings() }); await announce(true)
}
export const pinned = () => Object.fromEntries(providerIds.map(id => [id, integrations[id].version]))
