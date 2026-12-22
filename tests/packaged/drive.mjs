/** Starts the packaged app, for example in an environment that shows it none of this computer's tools, sign-ins or app data. */
import { chromium } from 'playwright-core'
import { spawn, spawnSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

export const cleanEnvironment = (home, extra = {}) => {
  const win = process.env.SystemRoot, dirs = { USERPROFILE: home, APPDATA: path.join(home, 'AppData', 'Roaming'), LOCALAPPDATA: path.join(home, 'AppData', 'Local'), TEMP: path.join(home, 'AppData', 'Local', 'Temp') }
  // Codex asks Windows for the profile folder and ignores USERPROFILE, so it needs its own empty home to not find a real sign-in.
  dirs.CODEX_HOME = path.join(home, '.codex')
  for (const d of Object.values(dirs)) fs.mkdirSync(d, { recursive: true })
  const keep = ['SystemRoot', 'SystemDrive', 'windir', 'ComSpec', 'PATHEXT', 'PROCESSOR_ARCHITECTURE', 'NUMBER_OF_PROCESSORS', 'OS', 'ProgramData', 'ProgramFiles', 'ProgramFiles(x86)', 'CommonProgramFiles', 'PUBLIC', 'USERNAME', 'COMPUTERNAME']
  return { ...Object.fromEntries(keep.filter(k => process.env[k]).map(k => [k, process.env[k]])), ...dirs, TMP: dirs.TEMP, PATH: [`${win}\\System32`, win, `${win}\\System32\\Wbem`, `${win}\\System32\\WindowsPowerShell\\v1.0`].join(';'), ...extra }
}
export async function open(exe, env, debugPort) {
  const child = spawn(exe, [`--remote-debugging-port=${debugPort}`, "--disable-features=CalculateNativeWinOcclusion", "--disable-backgrounding-occluded-windows"], { env, cwd: path.dirname(exe), stdio: 'ignore' })
  const started = Date.now(); let browser
  while (!browser) { try { browser = await chromium.connectOverCDP(`http://127.0.0.1:${debugPort}`) } catch (e) { if (Date.now() - started > 30_000) { child.kill(); throw e } await new Promise(r => setTimeout(r, 200)) } }
  let page; while (!(page = browser.contexts()[0]?.pages().find(p => p.url().startsWith('http://127.0.0.1')))) { if (Date.now() - started > 40_000) throw new Error('No window'); await new Promise(r => setTimeout(r, 100)) }
  const problems = []; page.on('console', m => { if (m.type() === 'error') problems.push(m.text()) }); page.on('pageerror', e => problems.push(e.message)); page.setDefaultTimeout(15_000)
  await page.waitForSelector('.wizard, .app'); const ms = Date.now() - started
  // A failed test never leaves its copy running, and says what the page complained about.
  const failed = e => { console.error(e, 'Page problems:', problems); child.kill(); process.exit(1) }; process.once('uncaughtException', failed); process.once('unhandledRejection', failed)
  const close = async () => { const gone = child.exitCode !== null ? Promise.resolve() : new Promise(r => child.on('exit', r)); process.platform === 'win32' ? spawnSync('taskkill.exe', ['/PID', String(child.pid)]) : child.kill(); /* the same message as clicking X */ await Promise.race([gone, new Promise((_, no) => setTimeout(() => no(new Error('did not close')), 12_000))]); await browser.close().catch(() => {}); process.off('uncaughtException', failed); process.off('unhandledRejection', failed) }
  return { page, child, ms, problems, close }
}
