import http from 'node:http'
import { createHash, timingSafeEqual } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { accessToken, dataDir, getSettings, preferredPort, saveSettings, validateSettings, version } from './config.ts'
import * as db from './db.ts'
import { bus, emit, setConversation } from './bus.ts'
import * as orch from './orchestrator.ts'
import { buildProfile } from './context/engine.ts'
import * as setup from './setup.ts'
import { applyUpdate, checkForUpdate, updateState } from './update.ts'
import { callHost, isDesktop, onHost, tellHost } from './host.ts'
import { loadKeys } from './keys.ts'
import { claimData } from './single.ts'
import { leaving, providers, providerIds } from './accounts.ts'
import { exportMarkdown } from './export.ts'
import type { Mode, NoteKind, ProviderId, ServerEvent, Status } from '../shared/types.ts'

const dist = process.env.TANDEM_WEB ?? path.resolve(import.meta.dirname, '../web/dist')
let port = preferredPort
const modes = ['autonomous', 'review', 'direct'], noteKinds = ['decision', 'limitation', 'task', 'preference']
class HttpError extends Error { status: number; constructor(status: number, m: string) { super(m); this.status = status } }
const need = <T>(v: T | undefined | null, what: string): T => { if (v === undefined || v === null) throw new HttpError(404, `${what} not found`); return v }
const text = (v: unknown, max = 200_000): string => { if (typeof v !== 'string' || !v.trim() || v.length > max) throw new HttpError(400, 'Text is missing or too long'); return v.trim() }

const status = async (refresh = false): Promise<Status> => ({ providers: await providers(refresh), rateLimits: [...orch.rateLimits.values()], dataDir, desktop: isDesktop, version })
/** Problems the person can fix, as opposed to faults in Tandem. */
const plain = async <T>(fn: () => Promise<T> | T): Promise<T> => { try { return await fn() } catch (e) { throw e instanceof HttpError || e instanceof orch.Conflict ? e : new HttpError(400, (e as Error).message) } }
const idle = () => { if (leaving.size) throw new orch.Conflict('Tandem is signing out of an account. Try again when that is done.'); if (orch.running()) throw new orch.Conflict('Wait for the current work to finish, or stop it, and then try again.') }
const provider = (s: string) => s as ProviderId

function checkProjectPath(input: string): string {
  if (!path.isAbsolute(input)) throw new HttpError(400, 'Use the full path to the folder')
  let dir: string
  try { dir = fs.realpathSync.native(input); if (!fs.statSync(dir).isDirectory()) throw 0 } catch { throw new HttpError(400, 'That folder does not exist') }
  const same = (a: string, b: string) => path.relative(a, b) === ''
  const toHome = path.relative(dir, os.homedir()) // absolute when the folder is on another drive
  if (same(dir, path.parse(dir).root) || (!toHome.startsWith('..') && !path.isAbsolute(toHome))) throw new HttpError(400, 'Choose a project folder, not a drive, your home folder or a folder that contains it. Claude can edit files anywhere inside the folder you choose.')
  return dir
}

type Ctx = { p: string[]; q: URLSearchParams; body: any }
const routes: [string, RegExp, (c: Ctx) => unknown][] = [
  ['GET', /^\/api\/health$/, () => ({ app: 'tandem', pid: process.pid, version })],
  ['GET', /^\/api\/bootstrap$/, async () => ({ projects: db.listProjects(), conversations: db.listConversations(), settings: getSettings(), status: await status(), setup: await setup.setupState(), update: updateState() })],
  ['GET', /^\/api\/status$/, async ({ q }) => status(q.has('refresh'))],
  ['PATCH', /^\/api\/settings$/, async ({ body }) => {
    const clean = await plain(() => validateSettings(body))
    // Providers and models go through /api/setup/model, which checks that they exist.
    for (const k of ['plannerProvider', 'plannerModel', 'coderProvider', 'coderModel', 'codexAuth', 'claudeAuth'] as const) delete clean[k]
    saveSettings(clean); if (clean.historyDays) prune(); emit({ type: 'settings', settings: getSettings() }); return getSettings()
  }],

  ['GET', /^\/api\/setup$/, ({ q }) => setup.setupState(q.has('refresh'))],
  ['GET', /^\/api\/setup\/system$/, () => setup.systemCheck()],
  ['POST', /^\/api\/setup\/install\/(codex|claude)$/, ({ p }) => { idle(); setup.install(provider(p[0])); return {} }],
  ['POST', /^\/api\/setup\/login\/(codex|claude)$/, ({ p, body }) => plain(() => setup.login(provider(p[0]), body.use))],
  ['DELETE', /^\/api\/setup\/login\/(codex|claude)$/, ({ p }) => { setup.cancelLogin(provider(p[0])); return {} }],
  ['POST', /^\/api\/setup\/key\/(codex|claude)$/, ({ p, body }) => plain(() => setup.useKey(provider(p[0]), text(body.key, 400)))],
  ['DELETE', /^\/api\/setup\/key\/(codex|claude)$/, ({ p }) => plain(() => setup.forgetKey(provider(p[0])))],
  // Switching accounts is always sign out, then sign in. There is no request that replaces a connected account.
  ['GET', /^\/api\/accounts\/(codex|claude)\/activity$/, ({ p }) => setup.busy(provider(p[0]))],
  ['POST', /^\/api\/accounts\/(codex|claude)\/signout$/, ({ p, body }) => plain(() => setup.signOut(provider(p[0]), body.when === 'wait' || body.when === 'interrupt' ? body.when : undefined))],
  ['DELETE', /^\/api\/accounts\/(codex|claude)\/signout$/, ({ p }) => setup.cancelSignOut(provider(p[0]))],
  ['POST', /^\/api\/accounts\/(codex|claude)\/verify$/, ({ p }) => plain(() => setup.verify(provider(p[0])))],
  ['GET', /^\/api\/setup\/models\/(codex|claude)$/, ({ p, q }) => plain(() => setup.models(provider(p[0]), q.has('refresh')))],
  ['POST', /^\/api\/setup\/model\/(planner|coder)$/, ({ p, body }) => plain(async () => { if (!providerIds.includes(body.provider)) throw new HttpError(400, 'Unknown provider'); await setup.chooseModel(p[0] as 'planner' | 'coder', body.provider, text(body.model, 100)); return getSettings() })],
  ['POST', /^\/api\/setup\/test$/, () => { idle(); void setup.runTest(); return {} }],
  ['POST', /^\/api\/setup\/finish$/, () => { if (!setup.testPassed()) throw new orch.Conflict('Run the connection test first. It has to pass with the models you chose.'); saveSettings({ setupComplete: true, setupStep: 0 }); emit({ type: 'settings', settings: getSettings() }); return {} }],

  ['POST', /^\/api\/settings\/import$/, ({ body }) => plain(async () => { idle(); setup.importSettings(body); emit({ type: 'settings', settings: getSettings() }); await setup.announce(true); return getSettings() })],
  ['POST', /^\/api\/settings\/reset$/, async ({ body }) => { idle(); await setup.resetSettings(body.keys === true); return getSettings() }],
  ['POST', /^\/api\/data\/delete$/, ({ body }) => { idle(); if (body.confirm !== 'DELETE') throw new HttpError(400, 'Type DELETE to confirm.'); db.deleteAllHistory(); emit({ type: 'projects' }); return {} }],
  ['GET', /^\/api\/update$/, () => checkForUpdate()],
  ['POST', /^\/api\/update$/, () => plain(async () => { idle(); await applyUpdate(); return {} })],
  ['POST', /^\/api\/pick-folder$/, async () => ({ path: await callHost('pick-folder') })],

  ['POST', /^\/api\/projects$/, ({ body }) => { const p = db.addProject(checkProjectPath(text(body.path, 1000)), body.trusted === true); emit({ type: 'projects' }); return p }],
  ['GET', /^\/api\/projects$/, () => db.listProjects()],
  ['PATCH', /^\/api\/projects\/([\w-]+)$/, ({ p, body }) => {
    need(db.getProject(p[0]), 'Project')
    if (orch.activeProjects().includes(p[0])) throw new orch.Conflict('Wait for the current run in this project to finish.')
    db.updateProject(p[0], { ...(body.name !== undefined && { name: text(body.name, 100) }), ...(typeof body.trusted === 'boolean' && { trusted: body.trusted }) })
    emit({ type: 'projects' }); return db.getProject(p[0])
  }],
  ['DELETE', /^\/api\/projects\/([\w-]+)$/, ({ p }) => { if (orch.activeProjects().includes(p[0])) throw new orch.Conflict('Stop the current run in this project first.'); db.removeProject(p[0]); emit({ type: 'projects' }); return {} }],
  ['GET', /^\/api\/projects\/([\w-]+)\/context$/, async ({ p }) => { const pr = need(db.getProject(p[0]), 'Project'); return { profile: pr.missing ? null : await buildProfile(pr.path), notes: db.listNotes(pr.id) } }],
  ['POST', /^\/api\/projects\/([\w-]+)\/notes$/, ({ p, body }) => {
    need(db.getProject(p[0]), 'Project'); if (!noteKinds.includes(body.kind)) throw new HttpError(400, 'Unknown note type')
    db.addNote(p[0], body.kind as NoteKind, text(body.text, 500), 'user'); emit({ type: 'notes', projectId: p[0] }); return {}
  }],
  ['PATCH', /^\/api\/notes\/([\w-]+)$/, ({ p, body }) => { db.setNoteDone(p[0], body.done === true); return {} }],
  ['DELETE', /^\/api\/notes\/([\w-]+)$/, ({ p }) => { db.deleteNote(p[0]); return {} }],
  ['GET', /^\/api\/folders$/, ({ q }) => {
    const at = path.resolve(q.get('path') || os.homedir())
    let entries: fs.Dirent[]; try { entries = fs.readdirSync(at, { withFileTypes: true }) } catch { throw new HttpError(400, 'That folder can\'t be opened') }
    const up = path.dirname(at)
    const drives = process.platform === 'win32' ? [...'CDEFGHIJKLMNOPQRSTUVWXYZ'].map(l => `${l}:\\`).filter(d => fs.existsSync(d)) : ['/']
    return { path: at, parent: up === at ? null : up, drives, folders: entries.filter(e => e.isDirectory() && !e.name.startsWith('.') && !e.name.startsWith('$')).map(e => e.name).sort((a, b) => a.localeCompare(b)) }
  }],

  ['POST', /^\/api\/conversations$/, ({ body }) => {
    need(db.getProject(String(body.projectId)), 'Project')
    const conversation = db.createConversation(body.projectId, modes.includes(body.mode) ? body.mode as Mode : getSettings().defaultMode)
    emit({ type: 'conversation', conversation }); return conversation
  }],
  ['GET', /^\/api\/conversations\/([\w-]+)$/, ({ p }) => ({ conversation: need(db.getConversation(p[0]), 'Conversation'), messages: db.listMessages(p[0]), usage: db.getUsage(p[0]) })],
  ['PATCH', /^\/api\/conversations\/([\w-]+)$/, ({ p, body }) => {
    need(db.getConversation(p[0]), 'Conversation'); const patch: Record<string, any> = {}
    if (body.title !== undefined) patch.title = text(body.title, 200)
    if (modes.includes(body.mode)) patch.mode = body.mode
    if (typeof body.monitor === 'boolean') patch.monitor = body.monitor
    if (Array.isArray(body.queue) && body.queue.every((x: unknown) => typeof x === 'string')) patch.queue = body.queue
    return setConversation(p[0], patch)
  }],
  ['DELETE', /^\/api\/conversations\/([\w-]+)$/, ({ p }) => { if (orch.isRunning(p[0])) throw new orch.Conflict('Stop this conversation before deleting it.'); db.deleteConversation(p[0]); emit({ type: 'conversation_deleted', id: p[0] }); return {} }],
  ['POST', /^\/api\/conversations\/([\w-]+)\/send$/, ({ p, body }) => { need(db.getConversation(p[0]), 'Conversation'); return orch.send(p[0], text(body.text)) }],
  ['POST', /^\/api\/conversations\/([\w-]+)\/stop$/, ({ p }) => { orch.stop(p[0]); return {} }],
  ['POST', /^\/api\/conversations\/([\w-]+)\/resume$/, ({ p, body }) => { need(db.getConversation(p[0]), 'Conversation'); return orch.resume(p[0], body.direct === true) }],
  ['POST', /^\/api\/decisions\/([\w-]+)$/, async ({ p, body }) => { if (!await orch.decide(p[0], body)) throw new orch.Conflict('This is no longer waiting for an answer.'); return {} }],
  ['GET', /^\/api\/search$/, ({ q }) => { const s = (q.get('q') ?? '').trim(); return s ? db.searchConversations(s.slice(0, 200)) : [] }],
  ['POST', /^\/api\/shutdown$/, () => { setTimeout(shutdown, 50); return {} }],
]

const mime: Record<string, string> = { '.html': 'text/html; charset=utf-8', '.js': 'text/javascript', '.css': 'text/css', '.svg': 'image/svg+xml', '.woff2': 'font/woff2', '.ico': 'image/x-icon' }
const securityHeaders = {
  'Content-Security-Policy': "default-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self' data:; font-src 'self' data:; connect-src 'self'; frame-ancestors 'none'; base-uri 'none'; form-action 'none'",
  'X-Content-Type-Options': 'nosniff', 'Referrer-Policy': 'no-referrer', 'Cross-Origin-Resource-Policy': 'same-origin',
}

const sameToken = (given: string) => { const a = createHash('sha256').update(given).digest(), b = createHash('sha256').update(accessToken!).digest(); return timingSafeEqual(a, b) }
const server = http.createServer(async (req, res) => {
  const json = (code: number, body: unknown) => { res.writeHead(code, { 'Content-Type': 'application/json', 'Cache-Control': 'no-store', ...securityHeaders }); res.end(JSON.stringify(body)) }
  try {
    // Only this computer's own page may talk to the server. The Host check defeats DNS rebinding;
    // the custom header means another website can't send a request without a preflight, which is refused.
    const hosts = [`127.0.0.1:${port}`, `localhost:${port}`]
    if (!hosts.includes(req.headers.host ?? '')) return json(403, { error: 'Forbidden' })
    if (req.headers.origin && !hosts.some(h => req.headers.origin === `http://${h}`)) return json(403, { error: 'Forbidden' })
    // In the desktop app only its own window knows this token, so other programs on this computer can't use the server either.
    if (accessToken && !sameToken(String(req.headers['x-tandem-token'] ?? ''))) return json(403, { error: 'Forbidden' })
    const url = new URL(req.url!, `http://${hosts[0]}`)

    if (url.pathname.startsWith('/api/')) {
      if (req.method !== 'GET' && req.headers['x-tandem'] !== '1') return json(403, { error: 'Forbidden' })
      if (url.pathname === '/api/events') return stream(req, res)
      if (url.pathname === '/api/settings/export') {
        res.writeHead(200, { 'Content-Type': 'application/json', 'Content-Disposition': 'attachment; filename="tandem-settings.json"', ...securityHeaders })
        return res.end(JSON.stringify(setup.exportSettings(), null, 2))
      }
      const ex = url.pathname.match(/^\/api\/conversations\/([\w-]+)\/export$/)
      if (ex) {
        const c = need(db.getConversation(ex[1]), 'Conversation'), asJson = url.searchParams.get('format') === 'json', messages = db.listMessages(c.id)
        const name = c.title.replace(/[^\w -]/g, '').trim().slice(0, 60) || 'conversation'
        res.writeHead(200, { 'Content-Type': asJson ? 'application/json' : 'text/markdown; charset=utf-8', 'Content-Disposition': `attachment; filename="${name}.${asJson ? 'json' : 'md'}"`, ...securityHeaders })
        return res.end(asJson ? JSON.stringify({ conversation: c, usage: db.getUsage(c.id), messages }, null, 2) : exportMarkdown(c, need(db.getProject(c.projectId), 'Project'), messages, db.getUsage(c.id)))
      }
      for (const [method, re, handler] of routes) {
        const m = req.method === method && url.pathname.match(re); if (!m) continue
        let body: any = {}
        if (method !== 'GET') {
          let raw = ''; for await (const c of req) { raw += c; if (raw.length > 1_000_000) throw new HttpError(413, 'Too large') }
          try { body = raw ? JSON.parse(raw) : {} } catch { throw new HttpError(400, 'Invalid JSON') }
          if (typeof body !== 'object' || body === null) throw new HttpError(400, 'Invalid JSON')
        }
        return json(200, await handler({ p: m.slice(1), q: url.searchParams, body }) ?? {})
      }
      return json(404, { error: 'Not found' })
    }

    const file = path.join(dist, path.normalize(decodeURIComponent(url.pathname)))
    const target = file.startsWith(dist + path.sep) && fs.existsSync(file) && fs.statSync(file).isFile() ? file : path.join(dist, 'index.html')
    if (!fs.existsSync(target)) return json(503, { error: 'The interface has not been built. Run: npm run build' })
    res.writeHead(200, { 'Content-Type': mime[path.extname(target)] ?? 'application/octet-stream', 'Cache-Control': target.includes(`${path.sep}assets${path.sep}`) ? 'max-age=31536000, immutable' : 'no-cache', ...securityHeaders })
    fs.createReadStream(target).pipe(res)
  } catch (e) {
    const code = e instanceof HttpError ? e.status : e instanceof orch.Conflict ? 409 : 500
    if (code === 500) console.error(e)
    if (!res.headersSent) json(code, { error: (e as Error).message })
  }
})

function stream(req: http.IncomingMessage, res: http.ServerResponse) {
  res.writeHead(200, { 'Content-Type': 'text/event-stream', 'Cache-Control': 'no-store', Connection: 'keep-alive', ...securityHeaders })
  res.write('retry: 1000\n\n')
  const on = (e: ServerEvent) => res.write(`data: ${JSON.stringify(e)}\n\n`)
  const beat = setInterval(() => res.write(': \n\n'), 20_000)
  bus.on('event', on)
  req.on('close', () => { clearInterval(beat); bus.off('event', on) })
}

let closing = false
async function shutdown() {
  if (closing) return; closing = true
  setup.closeSetup(); await orch.stopAll()
  server.close(); server.closeAllConnections(); db.closeDb(); process.exit(0)
}
process.on('SIGINT', shutdown); process.on('SIGTERM', shutdown)

server.on('error', (e: NodeJS.ErrnoException) => {
  if (isDesktop && !server.listening && port) { port = 0; server.listen(0, '127.0.0.1'); return } // the usual port is taken, so use any free one
  console.error(e.code === 'EADDRINUSE' ? `Port ${port} is already in use. Set TANDEM_PORT to use another one.` : e.message); process.exit(1) })

function prune() { const days = getSettings().historyDays; if (db.pruneHistory(days)) emit({ type: 'projects' }) }
onHost('running', () => orch.running() || (db.pausedConversations().length ? 'waiting' : 0))
onHost('shutdown', () => shutdown())

if (!await claimData()) { console.error('Tandem is already open with this data folder.'); tellHost('already-open'); setTimeout(() => process.exit(3), 200) }
else {
  await loadKeys()
  // The desktop app keeps to one port when it can, because the window's own memory is tied to it.
  server.listen(preferredPort, '127.0.0.1')
  server.once('listening', () => {
    port = (server.address() as { port: number }).port
    // Recovery runs only once this copy owns the data, so a second copy can't disturb a running one.
    const recovered = db.recoverInterrupted(); prune(); orch.watchPauses()
    console.log(`Tandem is running at http://127.0.0.1:${port}${recovered.length ? ` (${recovered.length} interrupted conversation(s) recovered)` : ''}`)
    tellHost('ready', { port })
    void checkForUpdate()
  })
}
