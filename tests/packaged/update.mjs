// Self-update of a packaged build. Usage: update.mjs <installed folder> <folder with update.json and the new zip> <home>
// Both builds must be packaged with the feed http://127.0.0.1:4790/update.json and the matching public key.
import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import fs from 'node:fs'
import http from 'node:http'
import path from 'node:path'
import { cleanEnvironment, open } from './drive.mjs'
const [app, feed, home] = process.argv.slice(2), exe = path.join(app, 'Tandem.exe'), env = cleanEnvironment(home), good = fs.readFileSync(path.join(feed, 'update.json'), 'utf8'); let served = good
http.createServer((q, r) => q.url === '/update.json' ? r.end(served) : fs.createReadStream(path.join(feed, path.basename(q.url))).pipe(r)).listen(4790, '127.0.0.1')
const { page, child } = await open(exe, env, 9341), api = (m, p) => page.evaluate(async ([m, p]) => (await fetch('/api' + p, { method: m, ...(m !== 'GET' && { headers: { 'x-tandem': '1' }, body: '{}' }) })).json(), [m, p])
served = good.replace('2.0.1', '9.9.9'); let u = await api('GET', '/update'); assert.match(u.error, /not signed/); console.log('altered update information refused')
served = good; u = await api('GET', '/update'); assert.ok(u.available && u.latest === '2.0.1'); fs.writeFileSync(path.join(env.APPDATA, 'Tandem', 'marker.txt'), 'mine')
const gone = new Promise(r => child.on('exit', r)); console.log('update request', JSON.stringify(await api('POST', '/update').catch(() => 'window closed'))); await gone; console.log('old copy closed')
const version = () => { try { return spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Item -LiteralPath '${exe}').VersionInfo.ProductVersion`], { encoding: 'utf8' }).stdout.trim() } catch { return '' } }
const running = () => spawnSync('powershell.exe', ['-NoProfile', '-Command', `(Get-Process Tandem -ErrorAction SilentlyContinue | ? Path -eq '${exe}' | ? MainWindowHandle -ne 0).Id`], { encoding: 'utf8' }).stdout.trim()
let pid = ''; for (let i = 0; i < 40 && !pid; i++) { await new Promise(r => setTimeout(r, 1000)); pid = running() }
console.log('now installed', version(), 'and reopened as', pid || 'nothing'); if (pid) spawnSync('taskkill.exe', ['/PID', pid])
await new Promise(r => setTimeout(r, 2500))
assert.match(version(), /^2\.0\.1/); assert.ok(pid); assert.ok(!fs.existsSync(`${app}.previous`)); assert.equal(fs.readFileSync(path.join(env.APPDATA, 'Tandem', 'marker.txt'), 'utf8'), 'mine'); console.log('data kept, no leftovers'); process.exit(0)
