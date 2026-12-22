// Starts Tandem and opens its window. Safe to run again: it reuses a running copy.
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..'), port = Number(process.env.TANDEM_PORT ?? 4517), url = `http://127.0.0.1:${port}`
const dataDir = process.env.TANDEM_DATA ?? path.join(process.platform === 'darwin' ? path.join(os.homedir(), 'Library', 'Application Support') : process.env.APPDATA ?? path.join(os.homedir(), '.config'), 'Tandem')
const fail = m => { console.error(`\n${m}\n`); process.exit(1) }
if (Number(process.versions.node.split('.')[0]) < 24) fail(`Tandem needs Node.js 24 or newer. You have ${process.version}. Get it from https://nodejs.org`)

const health = async () => { try { const r = await fetch(`${url}/api/health`, { signal: AbortSignal.timeout(1000) }); return (await r.json()).app === 'tandem' } catch { return false } }
const npm = args => {
  const cli = path.join(path.dirname(process.execPath), 'node_modules', 'npm', 'bin', 'npm-cli.js')
  const r = fs.existsSync(cli) ? spawnSync(process.execPath, [cli, ...args], { cwd: root, stdio: 'inherit' }) : spawnSync('npm', args, { cwd: root, stdio: 'inherit', shell: process.platform === 'win32' })
  if (r.status !== 0) fail(`"npm ${args.join(' ')}" did not finish. See docs/TROUBLESHOOTING.md.`)
}
const newest = dir => fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter(f => f.isFile()).reduce((t, f) => Math.max(t, fs.statSync(path.join(f.parentPath, f.name)).mtimeMs), 0)

if (!await health()) {
  if (!fs.existsSync(path.join(root, 'node_modules', '@anthropic-ai', 'claude-agent-sdk'))) { console.log('Installing dependencies (first start only)...'); npm(['install']) }
  const built = path.join(root, 'web', 'dist', 'index.html')
  if (!fs.existsSync(built) || fs.statSync(built).mtimeMs < newest(path.join(root, 'web', 'src'))) { console.log('Building the interface...'); npm(['run', 'build']) }

  fs.mkdirSync(dataDir, { recursive: true })
  const logFile = path.join(dataDir, 'server.log'), log = fs.openSync(logFile, 'w')
  const child = spawn(process.execPath, [path.join(root, 'server', 'index.ts')], { cwd: root, detached: true, windowsHide: true, stdio: ['ignore', log, log] })
  let exited = false; child.on('exit', () => { exited = true }); child.unref()
  for (let i = 0; !await health(); i++) {
    if (exited || i > 60) fail(`Tandem did not start:\n${fs.readFileSync(logFile, 'utf8').slice(-2000)}`)
    await new Promise(r => setTimeout(r, 250))
  }
}
console.log(`Tandem is running at ${url}`)

if (!process.argv.includes('--no-open')) {
  if (process.platform === 'win32') {
    const browser = [process.env['ProgramFiles(x86)'], process.env.ProgramFiles, process.env.LOCALAPPDATA].filter(Boolean)
      .flatMap(b => [path.join(b, 'Microsoft/Edge/Application/msedge.exe'), path.join(b, 'Google/Chrome/Application/chrome.exe')]).find(p => fs.existsSync(p))
    if (browser) spawn(browser, [`--app=${url}`, '--window-size=1480,940'], { detached: true, stdio: 'ignore' }).unref()
    else spawn('explorer.exe', [url], { detached: true, stdio: 'ignore' }).unref()
  } else spawn(process.platform === 'darwin' ? 'open' : 'xdg-open', [url], { detached: true, stdio: 'ignore' }).unref()
}
process.exit(0)
