/**
 * Tandem's desktop shell. It starts the local server in a separate process, shows its page in a locked-down window,
 * and does the few things that need Windows: encrypted keys, opening the browser, choosing a folder, swapping in updates.
 */
import { app, BrowserWindow, dialog, Menu, safeStorage, session, shell, utilityProcess } from 'electron'
import { execFile, spawn } from 'node:child_process'
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { finishSwap } from './swap.mjs'
import { openVault } from './vault.mjs'

const swapAt = process.argv.indexOf('--finish-update')
if (swapAt > 0) await finishSwap(process.argv[swapAt + 1], Number(process.argv[swapAt + 2])).finally(() => app.exit(0))

const isMac = process.platform === 'darwin'
const dataDir = process.env.TANDEM_DATA ?? path.join(process.env.APPDATA ?? app.getPath('appData'), 'Tandem') // the same folders as in server/config.ts
const localDir = process.env.TANDEM_DATA || isMac ? path.join(dataDir, 'local') : path.join(process.env.LOCALAPPDATA ?? app.getPath('appData'), 'Tandem')
app.setPath('userData', path.join(dataDir, 'desktop')) // holds the key Windows protects, so it stays with the data
app.setPath('sessionData', path.join(localDir, 'cache'))
app.setAppUserModelId('app.tandem.desktop')
app.enableSandbox()
// Without a menu a Mac has no Copy, Paste or Quit shortcuts.
Menu.setApplicationMenu(isMac ? Menu.buildFromTemplate([{ role: 'appMenu' }, { role: 'editMenu' }, { role: 'windowMenu' }]) : null)

let window = null, server = null, port = 0, quitting = false, nextCall = 0
const token = randomBytes(32).toString('hex'), calls = new Map(), vault = openVault(safeStorage, path.join(dataDir, 'secrets'))
const release = JSON.parse(fs.readFileSync(path.join(import.meta.dirname, 'release.json'), 'utf8'))

const mayOpen = url => { try { const u = new URL(url); return u.protocol === 'https:' && !u.username } catch { return false } }
const host = {
  'secret-get': name => vault.get(name), 'secret-set': ({ name, value }) => vault.set(name, value), 'secret-delete': name => vault.remove(name),
  'open-url': async url => { if (!mayOpen(url)) throw new Error('That address can\'t be opened.'); await shell.openExternal(url) },
  'pick-folder': async () => { const r = await dialog.showOpenDialog(window, { title: 'Choose a project folder', message: 'Choose a project folder', properties: ['openDirectory', 'createDirectory'] }); return r.canceled ? null : r.filePaths[0] },
  'apply-update': async folder => {
    const target = path.dirname(process.execPath)
    try { fs.accessSync(path.dirname(target), fs.constants.W_OK); const probe = path.join(path.dirname(target), `.tandem-${process.pid}`); fs.mkdirSync(probe); fs.rmdirSync(probe) } catch { throw new Error('Tandem is in a folder it can\'t replace. Download the new version yourself and extract it over this one. Your data is kept.') }
    // The new copy moves itself into place once this one has closed, and puts the old one back if anything fails.
    spawn(path.join(folder, 'Tandem.exe'), ['--finish-update', target, String(process.pid)], { detached: true, stdio: 'ignore', cwd: folder }).unref()
    setTimeout(quit, 300)
  },
}

function askServer(type) {
  return new Promise(resolve => { if (!server) return resolve(null); const id = ++nextCall; calls.set(id, resolve); server.postMessage({ id, type }); setTimeout(() => { if (calls.delete(id)) resolve(null) }, 3000) })
}
/** Apps opened from the Finder get a bare PATH. This asks the user's own shell, so that node, git and installed AI programs are found. */
async function macPath() {
  const mark = '__TANDEM__', shell = /^\/[\w./-]+$/.test(process.env.SHELL ?? '') ? process.env.SHELL : '/bin/zsh'
  const said = await new Promise(resolve => {
    const child = execFile(shell, ['-ilc', `printf '${mark}%s${mark}' "$PATH"`], { timeout: 8000, killSignal: 'SIGKILL', encoding: 'utf8' }, (_, out) => resolve(out?.split(mark)[1] ?? '')); child.stdin?.end()
  })
  const usual = ['/opt/homebrew/bin', '/usr/local/bin', path.join(os.homedir(), '.local', 'bin'), '/usr/bin', '/bin', '/usr/sbin', '/sbin']
  return [...new Set([...said.split(':'), ...(process.env.PATH ?? '').split(':'), ...usual].filter(d => path.isAbsolute(d)))].join(':')
}
async function startServer() {
  const logs = path.join(dataDir, 'logs'); fs.mkdirSync(logs, { recursive: true })
  const file = path.join(logs, 'tandem.log'); try { fs.renameSync(file, path.join(logs, 'tandem.previous.log')) } catch { /* first start */ }
  const log = fs.createWriteStream(file)
  const env = { ...process.env, TANDEM_VERSION: app.getVersion(), TANDEM_TOKEN: token, TANDEM_WEB: path.join(import.meta.dirname, 'web'), TANDEM_FEED: release.feed ?? '', TANDEM_FEED_KEY: release.publicKey ?? '' }
  env.TANDEM_PORT ??= '4617'; if (isMac) env.PATH = await macPath()
  server = utilityProcess.fork(path.join(import.meta.dirname, 'server.mjs'), [], { env, cwd: dataDir, stdio: 'pipe', serviceName: 'Tandem server' })
  server.stdout.pipe(log, { end: false }); server.stderr.pipe(log, { end: false })
  server.on('message', async m => {
    if (m.reply) { calls.get(m.reply)?.(m.result); calls.delete(m.reply); return }
    if (m.type === 'ready') { port = m.payload.port; return showWindow() }
    if (m.type === 'already-open') { dialog.showErrorBox('Tandem is already open', 'Another copy of Tandem is using your conversations. Close it first, then open this one.'); return app.exit(0) }
    try { server.postMessage({ reply: m.id, result: await host[m.type](m.payload) }) } catch (e) { server.postMessage({ reply: m.id, error: e.message }) }
  })
  server.on('exit', async code => {
    server = null; if (quitting || code === 3) return
    const { response } = await dialog.showMessageBox(window ?? undefined, { type: 'error', title: 'Tandem', message: 'Part of Tandem stopped unexpectedly.', detail: `Your conversations are saved. Details are in ${file}`, buttons: ['Restart Tandem', 'Close'], defaultId: 0, cancelId: 1 })
    if (response === 0) app.relaunch(); app.exit(0)
  })
}
async function showWindow() {
  const origin = `http://127.0.0.1:${port}`, s = session.defaultSession
  s.webRequest.onBeforeSendHeaders({ urls: [`${origin}/*`] }, (d, done) => done({ requestHeaders: { ...d.requestHeaders, 'x-tandem-token': token } }))
  s.webRequest.onBeforeRequest((d, done) => done({ cancel: !d.url.startsWith(`${origin}/`) && !d.url.startsWith('data:') && !d.url.startsWith('blob:') && !d.url.startsWith('devtools:') }))
  s.setPermissionRequestHandler((_, permission, done) => done(permission === 'clipboard-sanitized-write'))
  window = new BrowserWindow({ width: 1480, height: 940, minWidth: 560, minHeight: 520, title: 'Tandem', backgroundColor: '#0e0f11', show: false, ...(!isMac && { icon: path.join(import.meta.dirname, 'icon.ico') }), webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, webviewTag: false, devTools: !app.isPackaged || process.env.TANDEM_DEVTOOLS === '1' } })
  window.webContents.setWindowOpenHandler(({ url }) => { if (mayOpen(url)) void shell.openExternal(url); return { action: 'deny' } })
  window.webContents.on('will-navigate', (e, url) => { if (!url.startsWith(`${origin}/`)) e.preventDefault() })
  window.webContents.on('will-attach-webview', e => e.preventDefault())
  window.webContents.on('render-process-gone', () => { if (!quitting && window && !window.isDestroyed()) window.reload() })
  window.once('ready-to-show', () => window.show())
  window.on('close', async e => {
    if (quitting) return
    e.preventDefault()
    const busy = await askServer('running')
    if (busy) {
      const { response } = await dialog.showMessageBox(window, { type: 'question', title: 'Tandem', defaultId: 1, cancelId: 1, ...(busy === 'waiting'
        ? { message: 'Work is waiting for a usage limit to reset. Close anyway?', detail: 'It can\'t continue by itself while Tandem is closed. If the time has passed, it continues when you open Tandem again.', buttons: ['Close', 'Keep open'] }
        : { message: 'Work is still running. Stop it and close?', detail: 'You can resume it when you open Tandem again.', buttons: ['Stop and close', 'Keep working'] }) })
      if (response !== 0) return
    }
    quit()
  })
  await window.loadURL(origin).catch(() => {})
}
function quit() {
  if (quitting) return; quitting = true
  if (!server) return app.exit(0)
  server.on('exit', () => app.exit(0)); server.postMessage({ id: ++nextCall, type: 'shutdown' }); setTimeout(() => app.exit(0), 8000)
}

if (!app.requestSingleInstanceLock()) app.exit(0)
else {
  app.on('second-instance', () => { if (window) { if (window.isMinimized()) window.restore(); window.focus() } })
  app.on('window-all-closed', quit)
  // Command+Q takes the same way as closing the window, so running work is never stopped without asking.
  app.on('before-quit', e => { if (!quitting) { e.preventDefault(); isMac && window && !window.isDestroyed() ? window.close() : quit() } })
  app.whenReady().then(startServer).catch(e => { dialog.showErrorBox('Tandem could not start', String(e?.message ?? e)); app.exit(1) })
}
