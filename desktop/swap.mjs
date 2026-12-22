import fs from 'node:fs'
import path from 'node:path'
import { spawn } from 'node:child_process'

const wait = ms => new Promise(r => setTimeout(r, ms))
const alive = pid => { try { process.kill(pid, 0); return true } catch { return false } }
const retry = async fn => { for (let i = 0; ; i++) try { return fn() } catch (e) { if (i > 40) throw e; await wait(500) } }

/** Runs from the freshly unpacked copy: replaces the old folder with this one, or leaves the old one as it was. */
export async function finishSwap(target, oldPid) {
  const here = path.dirname(process.execPath), backup = `${target}.previous`
  if (!path.isAbsolute(target ?? '') || !fs.existsSync(path.join(target, 'Tandem.exe')) || path.relative(here, target) === '') return
  for (let i = 0; alive(oldPid) && i < 60; i++) await wait(500)
  process.noAsar = true // so app.asar is copied as a plain file
  let moved = false
  try {
    fs.rmSync(backup, { recursive: true, force: true })
    await retry(() => fs.renameSync(target, backup)); moved = true
    fs.cpSync(here, target, { recursive: true })
    fs.rmSync(backup, { recursive: true, force: true, maxRetries: 10 })
  } catch {
    if (moved && fs.existsSync(backup)) { fs.rmSync(target, { recursive: true, force: true, maxRetries: 10 }); fs.renameSync(backup, target) }
  } finally { process.noAsar = false }
  spawn(path.join(target, 'Tandem.exe'), [], { detached: true, stdio: 'ignore', cwd: target }).unref()
  await wait(500)
}
