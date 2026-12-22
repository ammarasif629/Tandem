import type { ProviderId } from '../shared/types.ts'

/**
 * The exact provider programs this version of Tandem was tested with. The checksums are part of Tandem itself,
 * so a download that differs from what was tested is refused, wherever it came from.
 * `npm run integrations -- <codex version> <claude version>` prints new addresses and checksums.
 */
interface Package { url: string; integrity: string; exe: string }
/** `signer` is matched against the Windows certificate, and `team` against Apple's id for the publisher. */
export interface Integration extends Package { version: string; minimum: string; bytes: number; signer: RegExp; team: string; product: string }
type Target = 'win32-x64' | 'darwin-arm64' | 'darwin-x64'
const target: Target = process.platform === 'darwin' ? process.arch === 'arm64' ? 'darwin-arm64' : 'darwin-x64' : 'win32-x64'

const codex: Record<Target, Package> = {
  'win32-x64': {
    url: 'https://registry.npmjs.org/@openai/codex/-/codex-0.179.0-win32-x64.tgz', exe: 'vendor/x86_64-pc-windows-msvc/bin/codex.exe',
    integrity: 'sha512-+5PWoSzczP4pq5IiBTSSyQme0kbpYBRYqKbpZ8lxkH3InEa93WlHhYEAJ/yWem1zE2/YboHeF4hgoSC8Aj+mdg==',
  },
  'darwin-arm64': {
    url: 'https://registry.npmjs.org/@openai/codex/-/codex-0.179.0-darwin-arm64.tgz', exe: 'vendor/aarch64-apple-darwin/bin/codex',
    integrity: 'sha512-JOzMa/uSwC1HH4qnyNtWF9Mr5cwjF1ZEyC+JlahIja13aBw8K1rEKdSJhYSUddG2aprUwlaIPHAtjs8QSQjnMg==',
  },
  'darwin-x64': {
    url: 'https://registry.npmjs.org/@openai/codex/-/codex-0.179.0-darwin-x64.tgz', exe: 'vendor/x86_64-apple-darwin/bin/codex',
    integrity: 'sha512-k0UcN5+YNcOD7MsRSP8mhhKRid82/rRrsIRgEmxRv2rm6pek7rOQVFe7uwWyCLpQPQt+H2xpKC+u1oYSHaNSkQ==',
  },
}
const claude: Record<Target, Package> = {
  'win32-x64': {
    url: 'https://registry.npmjs.org/@anthropic-ai/claude-code-win32-x64/-/claude-code-win32-x64-2.1.355.tgz', exe: 'claude.exe',
    integrity: 'sha512-at4E9QCpyNIKHVGQaMSfF/vRqMBvYmGGJvbS3QCBhNERi7WD8ACch9WwEgA2im2AQBnBM/UJ+8gC/aQT1yETkA==',
  },
  'darwin-arm64': {
    url: 'https://registry.npmjs.org/@anthropic-ai/claude-code-darwin-arm64/-/claude-code-darwin-arm64-2.1.355.tgz', exe: 'claude',
    integrity: 'sha512-ISdNLMtRsLcnl7UAvXSjQNzMf7Zbl6U6bHNPFeGc36FY73GjFMuddNB25Nwm5YNOb7rkttO/3jzqhFRGRRw8Ag==',
  },
  'darwin-x64': {
    url: 'https://registry.npmjs.org/@anthropic-ai/claude-code-darwin-x64/-/claude-code-darwin-x64-2.1.355.tgz', exe: 'claude',
    integrity: 'sha512-jZlRYODpaazONy7SpzXKUgBiLgJcXHzoyf696PS2Lkmw16mOaVNdOqI5kFrUT/4Fh/g+kf91l7GKHHog+5e+HA==',
  },
}
export const integrations: Record<ProviderId, Integration> = {
  codex: { product: 'Codex', version: '0.179.0', minimum: '0.170.0', bytes: 0, signer: /\bO="?OpenAI/, team: '2DC432GLL2', ...codex[target] },
  claude: { product: 'Claude Code', version: '2.1.355', minimum: '2.1.327', bytes: 0, signer: /\bO="?Anthropic, PBC/, team: 'Q6L2SF6YDW', ...claude[target] },
}
export function olderThan(a: string, b: string): boolean {
  const x = a.split('.').map(Number), y = b.split('.').map(Number)
  for (let i = 0; i < 3; i++) if ((x[i] || 0) !== (y[i] || 0)) return (x[i] || 0) < (y[i] || 0)
  return false
}
