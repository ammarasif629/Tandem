import fs from 'node:fs'
import path from 'node:path'
import { createHash } from 'node:crypto'
import { execFile } from 'node:child_process'
import ignore, { type Ignore } from 'ignore'
import { isSecretPath, redact } from './secrets.ts'
import type { ProjectProfile } from '../../shared/types.ts'

/**
 * Builds the project picture from the files on disk every time it is needed.
 * Nothing derived from files is stored, so a stale summary can never override the project itself.
 */
const MAX_FILES = 6000
const skipDirs = new Set(['.git', 'node_modules', 'dist', 'build', 'out', 'target', '.next', '.nuxt', '.venv', 'venv', '__pycache__', '.cache', 'coverage', '.idea', '.gradle', 'vendor', '.turbo'])
const textExt = /\.(m?[jt]sx?|cjs|cts|vue|svelte|astro|py|rb|go|rs|java|kt|swift|c|h|cc|cpp|hpp|cs|php|scala|ex|exs|lua|dart|sh|ps1|sql|graphql|prisma|proto|html?|css|scss|less|md|mdx|txt|json|ya?ml|toml|ini|xml|gradle)$/i
const noise = /(^|\/)(package-lock\.json|yarn\.lock|pnpm-lock\.yaml|poetry\.lock|Cargo\.lock|composer\.lock)$|\.min\.(js|css)$|\.map$/i

const git = (cwd: string, args: string[]) => new Promise<string | null>(resolve =>
  // fsmonitor and hooks are off so that listing files can't run anything a repository configures.
  execFile('git', ['-c', 'core.fsmonitor=false', '-c', 'core.hooksPath=/dev/null', ...args], { cwd, maxBuffer: 32e6, timeout: 10_000, windowsHide: true }, (e, out) => resolve(e ? null : out)))

async function walk(root: string): Promise<string[]> {
  const out: string[] = []
  const visit = async (dir: string, rules: { base: string; ig: Ignore }[]) => {
    if (out.length >= MAX_FILES) return
    const entries = await fs.promises.readdir(path.join(root, dir), { withFileTypes: true }).catch(() => [])
    if (entries.some(e => e.name === '.gitignore' && e.isFile())) {
      const text = await fs.promises.readFile(path.join(root, dir, '.gitignore'), 'utf8').catch(() => '')
      rules = [...rules, { base: dir, ig: ignore().add(text) }]
    }
    for (const e of entries) {
      const rel = dir ? `${dir}/${e.name}` : e.name
      const ignored = rules.some(r => r.ig.ignores(path.posix.relative(r.base, rel) + (e.isDirectory() ? '/' : '')))
      if (ignored) continue
      if (e.isDirectory()) { if (!skipDirs.has(e.name)) await visit(rel, rules) }
      else if (e.isFile() && out.length < MAX_FILES) out.push(rel)
    }
  }
  await visit('', [])
  return out
}

export async function listFiles(root: string): Promise<string[]> {
  const listed = await git(root, ['ls-files', '-z', '--cached', '--others', '--exclude-standard'])
  let files = listed === null ? await walk(root) : listed.split('\0').filter(Boolean)
  files = [...new Set(files)].filter(f => !isSecretPath(f) && !f.split('/').slice(0, -1).some(d => skipDirs.has(d)))
  return files.slice(0, MAX_FILES).sort()
}

/** Reads a project file for context: never a link, never a secret, never huge, always redacted. */
async function readSafe(root: string, rel: string, max = 200_000): Promise<string | null> {
  if (isSecretPath(rel)) return null
  try {
    const full = path.join(root, rel)
    const st = await fs.promises.lstat(full)
    if (!st.isFile() || st.size > max) return null
    const text = await fs.promises.readFile(full, 'utf8')
    return text.includes('\0') ? null : redact(text)
  } catch { return null }
}

function drawTree(files: string[], maxLines = 60): string {
  const counts = new Map<string, number>(), top: string[] = []
  for (const f of files) {
    const parts = f.split('/')
    if (parts.length === 1) top.push(f)
    for (let d = 1; d < Math.min(parts.length, 4); d++) { const k = parts.slice(0, d).join('/'); counts.set(k, (counts.get(k) ?? 0) + 1) }
  }
  const lines = [...counts].sort(([a], [b]) => a.localeCompare(b)).map(([d, n]) => `${'  '.repeat(d.split('/').length - 1)}${d.split('/').pop()}/ (${n})`)
  const shown = lines.slice(0, maxLines)
  if (lines.length > shown.length) shown.push(`… ${lines.length - shown.length} more folders`)
  return [...shown, ...top.slice(0, 30)].join('\n')
}

const stackHints: [RegExp, string][] = [
  [/^react$/, 'React'], [/^next$/, 'Next.js'], [/^vue$/, 'Vue'], [/^svelte$/, 'Svelte'], [/^@angular\/core$/, 'Angular'], [/^express$/, 'Express'], [/^fastify$/, 'Fastify'],
  [/^typescript$/, 'TypeScript'], [/^vite$/, 'Vite'], [/^tailwindcss$/, 'Tailwind CSS'], [/^electron$/, 'Electron'], [/^prisma$/, 'Prisma'], [/^vitest$/, 'Vitest'], [/^jest$/, 'Jest'], [/^@playwright\/test$/, 'Playwright'],
]
const langs: Record<string, string> = { ts: 'TypeScript', tsx: 'TypeScript', js: 'JavaScript', mjs: 'JavaScript', jsx: 'JavaScript', py: 'Python', go: 'Go', rs: 'Rust', java: 'Java', kt: 'Kotlin', cs: 'C#', cpp: 'C++', cc: 'C++', c: 'C', rb: 'Ruby', php: 'PHP', swift: 'Swift', dart: 'Dart', html: 'HTML', css: 'CSS' }

const docOrder = [/^readme(\.md|\.txt)?$/i, /^(docs\/)?architecture\.md$/i, /^claude\.md$/i, /^agents\.md$/i, /^(docs\/)?contributing\.md$/i, /^(docs\/)?(development|conventions|style[-_]?guide|design)\.md$/i]

export async function buildProfile(root: string): Promise<ProjectProfile> {
  const files = await listFiles(root)
  const stack = new Set<string>(), dependencies: string[] = [], scripts: string[] = []

  const byLang = new Map<string, number>()
  for (const f of files) { const l = langs[f.split('.').pop()!.toLowerCase()]; if (l) byLang.set(l, (byLang.get(l) ?? 0) + 1) }
  for (const [l] of [...byLang].sort((a, b) => b[1] - a[1]).slice(0, 4)) stack.add(l)

  const pkgText = files.includes('package.json') ? await readSafe(root, 'package.json') : null
  let description = ''
  if (pkgText) try {
    const pkg = JSON.parse(pkgText)
    const deps = Object.keys({ ...pkg.dependencies, ...pkg.devDependencies })
    description = typeof pkg.description === 'string' ? pkg.description : ''
    for (const d of deps) for (const [re, name] of stackHints) if (re.test(d)) stack.add(name)
    dependencies.push(...Object.entries({ ...pkg.dependencies, ...pkg.devDependencies }).slice(0, 40).map(([k, v]) => `${k}@${v}`))
    scripts.push(...Object.entries(pkg.scripts ?? {}).slice(0, 20).map(([k, v]) => `${k}: ${v}`))
  } catch { /* a broken package.json is Claude's problem to report, not ours */ }
  for (const [file, name] of [['requirements.txt', 'Python'], ['pyproject.toml', 'Python'], ['Cargo.toml', 'Rust'], ['go.mod', 'Go'], ['pom.xml', 'Maven'], ['build.gradle', 'Gradle'], ['Dockerfile', 'Docker']])
    if (files.includes(file)) {
      stack.add(name)
      if (file === 'requirements.txt') dependencies.push(...((await readSafe(root, file)) ?? '').split(/\r?\n/).filter(l => /^\w/.test(l)).slice(0, 40))
    }

  const docs: ProjectProfile['docs'] = []
  let budget = 6000 // characters of documentation, highest priority first
  for (const re of docOrder) for (const f of files.filter(f => re.test(f))) {
    if (budget < 300) break
    const text = await readSafe(root, f); if (!text?.trim()) continue
    const excerpt = text.replace(/<!--[\s\S]*?-->/g, '').replace(/\n{3,}/g, '\n\n').trim().slice(0, Math.min(2500, budget))
    docs.push({ path: f, excerpt }); budget -= excerpt.length
  }
  const readme = docs.find(d => /^readme/i.test(d.path))?.excerpt ?? ''
  const firstPara = readme.split(/\n\s*\n/).map(p => p.trim()).find(p => p && !/^([#!<[>|-]|```)/.test(p)) ?? ''
  const profile = {
    overview: (description || firstPara).slice(0, 400), stack: [...stack], dependencies, scripts, tree: drawTree(files), docs,
    fileCount: files.length, truncated: files.length >= MAX_FILES,
  }
  return { ...profile, hash: createHash('sha1').update(JSON.stringify(profile)).digest('hex').slice(0, 12) }
}

export function renderProfile(name: string, p: ProjectProfile): string {
  return [
    `Project: ${name} (${p.fileCount} files)`, p.overview && `Overview: ${p.overview}`, p.stack.length && `Stack: ${p.stack.join(', ')}`,
    p.dependencies.length && `Dependencies: ${p.dependencies.join(', ')}`, p.scripts.length && `Scripts:\n${p.scripts.map(s => '  ' + s).join('\n')}`,
    p.tree && `Structure:\n${p.tree}`, ...p.docs.map(d => `--- ${d.path} (excerpt)\n${d.excerpt}`),
  ].filter(Boolean).join('\n')
}

const stop = new Set('the a an and or of to in on for with is are be it its this that my me i you we our add make create build fix change update use using can should would could please want need not do does from into when then also all any new some have has was were will just like so if at by as'.split(' '))
export function terms(text: string): string[] {
  const words = text.replace(/([a-z0-9])([A-Z])/g, '$1 $2').toLowerCase().match(/[a-z0-9]{2,}/g) ?? []
  return [...new Set(words.filter(w => !stop.has(w)))].map(w => w.length > 4 ? w.replace(/(ing|ed|es|s)$/, '') : w)
}

export interface Snippet { path: string; score: number; startLine: number; text: string; hash: string }

/** Lexical retrieval: file names weigh most, then how rare and how frequent the request's words are in each file. */
export async function retrieve(root: string, query: string, limit = 5): Promise<Snippet[]> {
  const q = terms(query); if (!q.length) return []
  const files = (await listFiles(root)).filter(f => textExt.test(f) && !noise.test(f))
  const pathScore = (f: string) => { const p = terms(f); return q.filter(t => p.some(x => x === t || (t.length > 3 && x.startsWith(t)))).length }
  const mentioned = (f: string) => query.toLowerCase().includes(path.posix.basename(f).toLowerCase())
  const pool = files.map(f => ({ f, ps: pathScore(f) + (mentioned(f) ? 5 : 0) })).sort((a, b) => b.ps - a.ps).slice(0, 1200)

  const docs: { f: string; ps: number; text: string; counts: number[] }[] = []
  for (let i = 0; i < pool.length; i += 48) docs.push(...(await Promise.all(pool.slice(i, i + 48).map(async ({ f, ps }) => {
    const text = await readSafe(root, f, 120_000); if (text === null) return null
    const low = text.toLowerCase()
    return { f, ps, text, counts: q.map(t => low.split(t).length - 1) }
  }))).filter(d => d !== null))

  const idf = q.map((_, i) => Math.log(1 + docs.length / (1 + docs.filter(d => d.counts[i]).length)))
  const isDoc = (f: string) => docOrder.some(r => r.test(f)) // already in the profile
  return docs.map(d => ({ d, score: d.ps * 3 + d.counts.reduce((s, c, i) => s + Math.log1p(c) * idf[i], 0) / (1 + d.text.length / 40_000) }))
    .filter(x => x.score > 1 && !isDoc(x.d.f)).sort((a, b) => b.score - a.score).slice(0, limit)
    .map(({ d, score }) => ({ path: d.f, score: Math.round(score * 10) / 10, ...bestWindow(d.text, q), hash: createHash('sha1').update(d.text).digest('hex').slice(0, 10) }))
}

function bestWindow(text: string, q: string[], size = 24, maxChars = 1100): { startLine: number; text: string } {
  const lines = text.split(/\r?\n/), low = lines.map(l => l.toLowerCase())
  const hits = low.map(l => q.filter(t => l.includes(t)).length)
  let best = 0, bestSum = -1, sum = hits.slice(0, size).reduce((a, b) => a + b, 0)
  for (let i = 0; i + size <= lines.length || i === 0; i++) {
    if (i) sum += (hits[i + size - 1] ?? 0) - hits[i - 1]
    if (sum > bestSum) { bestSum = sum; best = i }
  }
  return { startLine: best + 1, text: lines.slice(best, best + size).join('\n').slice(0, maxChars) }
}
