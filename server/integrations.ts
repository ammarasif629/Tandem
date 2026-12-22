import type { ProviderId } from '../shared/types.ts'

/**
 * The exact provider programs this version of Tandem was tested with. The checksums are part of Tandem itself,
 * so a download that differs from what was tested is refused, wherever it came from.
 * `npm run integrations -- <codex version> <claude version>` rewrites this block.
 */
export interface Integration { version: string; minimum: string; url: string; integrity: string; bytes: number; exe: string; signer: RegExp; product: string }
export const integrations: Record<ProviderId, Integration> = {
  codex: {
    product: 'Codex', version: '0.179.0', minimum: '0.170.0',
    url: 'https://registry.npmjs.org/@openai/codex/-/codex-0.179.0-win32-x64.tgz',
    integrity: 'sha512-+5PWoSzczP4pq5IiBTSSyQme0kbpYBRYqKbpZ8lxkH3InEa93WlHhYEAJ/yWem1zE2/YboHeF4hgoSC8Aj+mdg==',
    bytes: 0, exe: 'vendor/x86_64-pc-windows-msvc/bin/codex.exe', signer: /\bO="?OpenAI/,
  },
  claude: {
    product: 'Claude Code', version: '2.1.355', minimum: '2.1.327',
    url: 'https://registry.npmjs.org/@anthropic-ai/claude-code-win32-x64/-/claude-code-win32-x64-2.1.355.tgz',
    integrity: 'sha512-at4E9QCpyNIKHVGQaMSfF/vRqMBvYmGGJvbS3QCBhNERi7WD8ACch9WwEgA2im2AQBnBM/UJ+8gC/aQT1yETkA==',
    bytes: 0, exe: 'claude.exe', signer: /\bO="?Anthropic, PBC/,
  },
}
export function olderThan(a: string, b: string): boolean {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0)
  return false
}
