import path from 'node:path'

const secretNames = [
  /^\.env($|\.(?!example$|sample$|template$|dist$))/i, /\.(pem|key|pfx|p12|jks|keystore|kdbx|ppk)$/i, /^id_(rsa|dsa|ecdsa|ed25519)/i,
  /^\.(npmrc|pypirc|netrc|pgpass|git-credentials|htpasswd)$/i, /^(credentials|secrets?|service[-_]?account.*|auth)\.(json|ya?ml|toml|ini)$/i, /\.tfstate(\.backup)?$/i,
]
const secretDirs = /(^|[\\/])\.(ssh|aws|gnupg|azure|kube|docker)([\\/]|$)|[\\/]Library[\\/]Keychains([\\/]|$)/i

/** True for files whose contents must never reach a model through Tandem. */
export const isSecretPath = (p: string) => secretDirs.test(p) || secretNames.some(r => r.test(path.basename(p)))

/** The same set, as Claude Code permission rules. Its own rule engine then blocks the reads. */
export const claudeReadDenyRules = [
  '.env', '.env.local', '.env.development', '.env.production', '.env.staging', '.env.test', '.env.*.local', '*.pem', '*.key', '*.pfx', '*.p12',
  '*.ppk', '*.keystore', 'id_rsa*', 'id_ed25519*', '.git-credentials', '.netrc', '.pypirc', 'credentials.json', 'secrets.json', 'secrets.yaml', 'secrets.yml',
].map(g => `Read(**/${g})`).concat(['Read(~/.ssh/**)', 'Read(~/.aws/**)', 'Read(~/.codex/auth.json)', 'Read(~/.claude/.credentials.json)', 'Read(~/Library/Keychains/**)'])

const patterns: [RegExp, string][] = [
  [/-----BEGIN [A-Z ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z ]*PRIVATE KEY-----|$)/g, '[REDACTED PRIVATE KEY]'],
  [/\b(sk-[\w-]{16,}|gh[pousr]_\w{20,}|github_pat_\w{20,}|AKIA[0-9A-Z]{16}|AIza[\w-]{30,}|xox[abprs]-[\w-]{10,}|glpat-[\w-]{16,}|npm_\w{30,}|[rs]k_(live|test)_\w{16,})/g, '[REDACTED KEY]'],
  [/\beyJ[\w-]{10,}\.[\w-]{10,}\.[\w-]{5,}/g, '[REDACTED TOKEN]'],
  [/(\b[a-z][a-z0-9+.-]*:\/\/[^\s:/@]+:)[^\s@/]+(@)/gi, '$1[REDACTED]$2'],
  // NAME=value and "name": "literal". Code such as `token = getToken()` is left alone.
  [/(\b[\w-]*(?:password|passwd|secret|api[_-]?key|access[_-]?token|auth[_-]?token|private[_-]?key)["']?\s*[:=]\s*)(["'])(?!\s*\2)[^"'\n]{6,}\2/gi, '$1$2[REDACTED]$2'],
  [/^(\s*(?:export\s+)?[A-Z][A-Z0-9_]*(?:PASSWORD|SECRET|TOKEN|KEY)\s*=\s*)[^\s"'(]{6,}\s*$/gm, '$1[REDACTED]'],
]

export function redact(text: string): string {
  for (const [re, to] of patterns) text = text.replace(re, to)
  return text
}
