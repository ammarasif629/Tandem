import { spawn, type ChildProcess } from 'node:child_process'
import path from 'node:path'
import { cleanEnv, system32 } from './adapters/process.ts'

/**
 * Asks Windows not to fall asleep from inactivity while work is due to continue by itself. The screen may still turn off,
 * and closing the lid or choosing Sleep still works. The request ends with the helper, which ends when its input closes, even after a crash.
 */
const script = `Add-Type -Namespace Tandem -Name Power -MemberDefinition '[DllImport("kernel32.dll")] public static extern uint SetThreadExecutionState(uint flags);'; [void][Tandem.Power]::SetThreadExecutionState([uint32]2147483649); [void][Console]::In.ReadLine()`
let helper: ChildProcess | null = null, failed = false
export function keepAwake(on: boolean) {
  if (process.platform !== 'win32' || failed || on === !!helper) return
  if (!on) { helper!.stdin!.end(); helper = null; return }
  const child = helper = spawn(path.join(system32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', script], { env: cleanEnv(), windowsHide: true, stdio: ['pipe', 'ignore', 'ignore'] })
  const gone = () => { if (helper === child) { helper = null; failed = true } } // it ended without being asked to, so it is not tried again
  child.on('error', gone); child.on('exit', gone); child.stdin!.on('error', () => {})
}
