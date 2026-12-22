import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { cleanEnv, isMac, isWin, system32 } from './adapters/process.ts'

/**
 * Asks the computer not to fall asleep from inactivity while work is due to continue by itself. The screen may still turn off,
 * and closing the lid or choosing Sleep still works. The request ends with the helper, which ends when its input closes, even after a crash.
 * On a Mac the helper is Apple's caffeinate, which watches this process instead of its input.
 */
const script = `Add-Type -Namespace Tandem -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'; [void][Tandem.Power]::SetThreadExecutionState([uint32]2147483649); [void][Console]::In.ReadLine()`
let helper: ChildProcess | null = null, failed = false
export function keepAwake(on: boolean) {
  if (!isWin && !isMac || failed || on === !!helper) return
  if (!on) { const h = helper!; helper = null; isMac ? h.kill() : h.stdin!.end(); return }
  const child = helper = isMac ? spawn('/usr/bin/caffeinate', ['-i', '-w', String(process.pid)], { env: cleanEnv(), stdio: ['pipe', 'ignore', 'ignore'] }) : spawn(path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], { env: cleanEnv(), windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
  const gone = () => { if (helper === child) { helper = null; failed = true } } // it ended without being asked to, so it is not tried again
  child.on('error', gone); child.on('exit', gone); child.stdin!.on('error', () => {})
}
