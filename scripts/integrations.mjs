// Prints the pinned block for new provider versions, from the npm registry. Test them before pasting it into server/integrations.ts.
const [codex, claude] = process.argv.slice(2)
if (!claude) { console.error('Usage: integrations.mjs <codex version> <claude code version>'); process.exit(1) }
for (const [name, v] of ['win32-x64', 'darwin-arm64', 'darwin-x64'].flatMap(t => [['@openai/codex', `${codex}-${t}`], [`@anthropic-ai/claude-code-${t}`, claude]])) {
  const r = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}/${v}`); if (!r.ok) throw new Error(`${name} ${v}: ${r.status}`)
  const { dist } = await r.json(); console.log(`${name} ${v}\n  url: '${dist.tarball}',\n  integrity: '${dist.integrity}',\n`)
}
