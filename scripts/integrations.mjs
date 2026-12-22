// Prints the pinned block for new provider versions, from the npm registry. Test them before pasting it into server/integrations.ts.
const [codex, claude] = process.argv.slice(2)
if (!claude) { console.error('Usage: integrations.mjs <codex version> <claude code version>'); process.exit(1) }
for (const [name, v] of [['@openai/codex', `${codex}-win32-x64`], ['@anthropic-ai/claude-code-win32-x64', claude]]) {
  const r = await fetch(`https://registry.npmjs.org/${name.replace('/', '%2f')}/${v}`); if (!r.ok) throw new Error(`${name} ${v}: ${r.status}`)
  const { dist } = await r.json(); console.log(`${name} ${v}\n  url: '${dist.tarball}',\n  integrity: '${dist.integrity}',\n`)
}
