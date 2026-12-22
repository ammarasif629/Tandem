import fs from 'node:fs'
import path from 'node:path'
import { isSecretPath } from './context/secrets.ts'

/**
 * Decides what happens when the coding program (Claude Code or Codex) asks its host for permission.
 *
 * This is plain code on purpose: neither model is consulted, so nothing a model reads or writes
 * can approve an action. The only outcomes are "allow" (narrow list below) and "ask the user".
 */
export interface Verdict { allow: boolean; reason: string; risks: string[] }

const isWin = process.platform === 'win32'
const real = (p: string): string => {
  // Resolve links on the deepest part that exists, so a link inside the project can't lead outside it.
  let cur = path.resolve(p); const rest: string[] = []
  while (!fs.existsSync(cur)) { const up = path.dirname(cur); if (up === cur) break; rest.unshift(path.basename(cur)); cur = up }
  try { cur = fs.realpathSync.native(cur) } catch { /* keep the unresolved path */ }
  return path.join(cur, ...rest)
}

export function isInside(root: string, target: string): boolean {
  if (process.platform === 'win32') {
    const rootPath = path.win32.resolve(real(root)).toLowerCase()
    const targetPath = path.win32.resolve(real(path.win32.resolve(root, target))).toLowerCase()
    const rel = path.win32.relative(rootPath, targetPath)
    return rel === '' || (!rel.startsWith('..') && !path.win32.isAbsolute(rel))
  }
  const rel = path.relative(real(root), real(path.resolve(root, target)))
  return rel === '' || (!rel.startsWith('..') && !path.isAbsolute(rel))
}

/** Files that change how tools behave on this machine. Editing them always needs the user. */
const controlFile = /(^|[\\/])(\.git|\.claude|\.codex|\.vscode|\.husky|\.github)([\\/]|$)|(^|[\\/])(\.mcp\.json|\.gitconfig|\.npmrc)$/i

const arg = String.raw`(?:\s+(?!-{0,2}(?:config|rootdir|prefix|C)\b)[\w@.,:=/\\*-]+|\s+"[\w@.,:=/\\* -]+")*`
const routine = [
  String.raw`npm(?:\.cmd)? (?:test|t)`, String.raw`(?:npm|pnpm)(?:\.cmd)? run (?:test|build|lint|typecheck|type-check|check)(?::[\w-]+)?`, String.raw`pnpm test`, String.raw`yarn (?:test|build|lint)`,
  String.raw`node --test`, String.raw`(?:python|python3|py) -m (?:pytest|unittest)`, String.raw`pytest`, String.raw`cargo (?:test|build|check|clippy)`,
  String.raw`go (?:test|build|vet)`, String.raw`dotnet (?:test|build)`,
].map(r => new RegExp(`^${r}${arg}$`))

export function isRoutineCommand(command: string, root: string, shell: 'Bash' | 'PowerShell' = 'Bash', cwd = root): boolean {
  if (shell === 'PowerShell' && !isWin) return false // its paths can only be judged on Windows
  // PowerShell 5 has no "&&", so there a leading change of folder is separated with ";".
  const text = shell === 'PowerShell' ? command.trim().replace(/^((?:cd|Set-Location)\s+(?:"[^"]+"|'[^']+'|[^\s"';]+))\s*;\s*/i, '$1 && ') : command.trim()
  const parts = text.split(/\s*&&\s*/)
  return parts.every((part, i) => {
    const cd = i === 0 && parts.length > 1 && part.match(/^(?:cd|Set-Location)\s+(?:"([^"$`]+)"|'([^']+)'|([^\s"'$`;|&<>]+))$/)
    if (cd) {
      const to = cd[1] ?? cd[2] ?? cd[3], dir = isWin ? to.replace(/^\/([a-z])\//i, '$1:/') : to // Git Bash drive paths
      if (/^[~-]|[*?[\]{}\\]/.test(isWin ? to.replaceAll('\\', '/') : to)) return false // the shell would go somewhere else than the text says
      return isInside(root, path.resolve(cwd, dir))
    }
    const bare = part.replace(/\s*\|\s*(?:(?:tail|head)\s+(?:-n\s*)?-?\d+|Select-Object\s+-(?:Last|First)\s+\d+)\s*$/i, '').replace(/\s*2>&1\s*$/, '')
    // A test outside the project is not this project's test.
    for (const m of bare.matchAll(/(?:^|[\s"=])((?:[a-z]:)?[\\/][^\s"]*|[a-z]:[^\s"]*)/gi)) if (!isInside(root, path.resolve(cwd, m[1]))) return false
    return !/[;|&<>`$()\n\r]/.test(bare) && !/\.\.[\\/]/.test(bare) && routine.some(r => r.test(bare))
  })
}

/** Splits one simple PowerShell command into words, or returns null if it contains anything that could do more than it says. */
function words(command: string): string[] | null {
  const out: string[] = []
  for (const m of command.trim().matchAll(/\s*(?:'([^']*)'|"([^"$`]*)"|([\w.\/\\:=!*-]+|,)|(.))(?=\s|$)?/gsy)) {
    if (m[4] !== undefined) return null
    out.push(m[1] ?? m[2] ?? m[3])
  }
  return out
}
/**
 * Codex reads files by running shell commands, so plain reads inside the project are recognised here. Only listed
 * commands, with listed options, on ordinary paths. Everything else is asked about.
 */
export function isReadOnlyCommand(command: string, root: string, cwd = root, trusted = false): boolean {
  if (!isWin || /[\n\r]/.test(command)) return false
  const plain = (p: string) => !!p && !/[~*?\[\]{}%]/.test(p) && !/:/.test(p.replace(/^[a-z]:[\\/]/i, '')) && !p.startsWith('-') && isInside(root, path.resolve(cwd, p)) && !isSecretPath(real(path.resolve(cwd, p))) && !isSecretPath(p)
  /** One path, or several separated by commas. "*.js" is expanded here, so every file it stands for is checked. */
  const paths = (args: string[]) => args.length % 2 === 1 && args.every((a, i) => i % 2 ? a === ',' : plain(a) || (() => {
    if (!/^\*\.\w+$/.test(path.basename(a)) || !plain(path.dirname(a))) return false
    const dir = path.resolve(cwd, path.dirname(a)), end = path.extname(a).toLowerCase()
    try { return fs.readdirSync(dir).filter(f => f.toLowerCase().endsWith(end)).every(f => plain(path.join(dir, f))) } catch { return false }
  })())
  const text = command.replace(/\s*\|\s*Select-Object\s+-(?:Last|First|Skip)\s+\d+(?:\s+-(?:Last|First)\s+\d+)?\s*$/i, '')
  return text.split(/\s*(?:;|&&)\s*/).every(part => {
    const w = words(part); if (!w?.length) return false
    const [name, ...rest] = w, args: string[] = []
    const flags = (allowed: RegExp, withValue?: RegExp) => { for (let i = 0; i < rest.length; i++) { if (withValue?.test(rest[i])) { if (!/^\d+$/.test(rest[++i] ?? '')) return false } else if (rest[i].startsWith('-')) { if (!allowed.test(rest[i])) return false } else args.push(rest[i]) } return true }
    if (/^(Get-Content|gc|cat|type)$/i.test(name)) return flags(/^-(Raw|Path|LiteralPath)$/i, /^-(TotalCount|Tail|First|Last)$/i) && paths(args)
    if (/^(Get-ChildItem|gci|ls|dir)$/i.test(name)) return flags(/^-(Force|Recurse|Name|File|Directory|Path|LiteralPath)$/i, /^-Depth$/i) && (!args.length || paths(args))
    if (/^(Get-Location|pwd)$/i.test(name)) return !rest.length
    if (/^(Get-Item|gi)$/i.test(name)) return flags(/^-(Force|Path|LiteralPath)$/i) && paths(args)
    if (/^Test-Path$/i.test(name)) return flags(/^-(Path|LiteralPath)$/i) && paths(args)
    if (!trusted) return false // these two can be affected by files in the project
    if (/^rg(\.exe)?$/i.test(name)) return flags(/^(-[nilSFwc]+|--files|--line-number|--ignore-case|--fixed-strings)$/) && (rest.includes('--files') ? args : args.slice(1)).every(a => plain(a))
    if (/^git(\.exe)?$/i.test(name)) return flags(/^(--short|--stat|--oneline|--cached|--staged|--name-only|-\d+|--show-current)$/) && ['status', 'diff', 'log', 'branch'].includes(args[0]) && (args[0] !== 'branch' || args.length === 1 && rest.includes('--show-current')) && args.slice(1).every(a => plain(a))
    return false
  })
}

const riskPatterns: [RegExp, string][] = [
  [/\b(rm|rmdir|del|erase|rd|unlink|shred|Remove-Item|ri|Clear-Content)\b|\bfind\b.*-delete|\bgit\s+(clean|reset\s+--hard|checkout\s+--|restore|branch\s+-D|stash\s+drop)|\bDROP\s+(TABLE|DATABASE)|\bTRUNCATE\b/i, 'Deletes or discards files or data'],
  [/\bgit\s+push\b|\b(npm|pnpm|yarn|cargo)\s+publish\b|\b(vercel|netlify|firebase|flyctl|heroku|wrangler|gh)\b|\bdocker\s+push\b|\bterraform\s+(apply|destroy)\b|\bkubectl\b/i, 'Publishes or deploys outside this computer'],
  [/\b(curl|wget|Invoke-WebRequest|iwr|Invoke-RestMethod|irm|scp|sftp|ssh|ftp|rsync)\b/i, 'Uses the network'],
  [/\b(sudo|runas|Set-ExecutionPolicy|reg(\.exe)?\s+(add|delete)|netsh|schtasks|sc\.exe|icacls|takeown|setx|New-Service|launchctl|osascript|diskutil|csrutil|spctl|chown|defaults\s+(write|delete))\b|-Verb\s+RunAs/i, 'Changes system settings or needs elevated rights'],
  [/\b(npm|pnpm|yarn|bun)\s+(i|install|add|ci)\b|\bnpx\b|\b(pip|pip3|uv)\s+(install|add)\b|\b(winget|choco|scoop|brew|apt|apt-get)\s+install\b|\bcargo\s+(add|install)\b/i, 'Installs software'],
  [/\.env\b|\bprintenv\b|\benv\b\s*$|Get-ChildItem\s+env:|credentials|id_rsa|\.ssh\b|auth\.json|\bsecurity\s+(find|dump|export|unlock)-|Keychains/i, 'May read credentials or environment variables'],
  [/\|\s*(sh|bash|zsh|iex|python|node)\b|\b(Invoke-Expression|iex|eval)\b|EncodedCommand/i, 'Runs code from another source'],
  [/--force\b|--no-verify\b|--dangerously/i, 'Skips a safety check'],
]
export const commandRisks = (command: string) => riskPatterns.filter(([re]) => re.test(command)).map(([, label]) => label)

export function judge(tool: string, input: Record<string, any>, ctx: { root: string; trusted: boolean; routineCommands: boolean }): Verdict {
  if (tool === 'Delete') return { allow: false, reason: 'Deletes a file', risks: ['Deletes or discards files or data'] }
  if (tool === 'Write' || tool === 'Edit' || tool === 'NotebookEdit') {
    const file = String(input.file_path ?? input.notebook_path ?? '')
    if (!file) return { allow: false, reason: 'The file path is missing', risks: [] }
    const target = real(path.resolve(ctx.root, file))
    if (!isInside(ctx.root, file)) return { allow: false, reason: 'This file is outside the project folder', risks: ['Changes files outside the project'] }
    if (isSecretPath(target)) return { allow: false, reason: 'This file usually holds credentials', risks: ['Changes a credentials file'] }
    if (controlFile.test(path.relative(real(ctx.root), target))) return { allow: false, reason: 'This file changes how your tools behave', risks: ['Changes tool or repository configuration'] }
    return { allow: true, reason: 'File edit inside the project folder', risks: [] }
  }
  if (tool === 'Bash' || tool === 'PowerShell') {
    const command = String(input.command ?? ''), cwd = String(input.cwd ?? ctx.root)
    const risks = commandRisks(command)
    if (!isInside(ctx.root, cwd)) return { allow: false, reason: 'Runs outside the project folder', risks: [...risks, 'Runs in a folder outside the project'] }
    if (tool === 'PowerShell' && !risks.length && isReadOnlyCommand(command, ctx.root, cwd, ctx.trusted)) return { allow: true, reason: 'Reads files inside the project folder', risks }
    if (ctx.trusted && ctx.routineCommands && !risks.length && !input.dangerouslyDisableSandbox && isRoutineCommand(command, ctx.root, tool, cwd))
      return { allow: true, reason: 'Routine test or build command in a trusted project', risks }
    return { allow: false, reason: risks.length ? risks.join('. ') : 'This command needs your approval', risks }
  }
  if (tool === 'WebSearch' || tool === 'WebFetch') return { allow: false, reason: 'Sends a request to the internet', risks: ['Uses the network'] }
  if (['Read', 'Glob', 'Grep'].includes(tool)) return { allow: false, reason: 'Reads outside the project folder', risks: ['Reads files outside the project'] }
  return { allow: false, reason: `Using ${tool} needs your approval`, risks: [] }
}
