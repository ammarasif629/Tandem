// Builds the distributable app for the computer it runs on: release/Tandem-<version>-win-x64/ or -mac-<arm64|x64>/, and the matching .zip.
// On a Mac, `npm run package -- x64` or `-- arm64` chooses the processor. A Mac app can only be built on a Mac, because it has to be signed there.
// Optional: TANDEM_UPDATE_FEED (https address) and TANDEM_UPDATE_KEY (public key from `npm run release:key`).
import { build } from 'esbuild'
import { packager } from '@electron/packager'
import { flipFuses, FuseV1Options, FuseVersion } from '@electron/fuses'
import { createHash } from 'node:crypto'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'

const root = path.resolve(import.meta.dirname, '..'), at = (...p) => path.join(root, ...p), out = process.env.TANDEM_OUT ?? at('release')
const pkg = JSON.parse(fs.readFileSync(at('package.json'), 'utf8')), version = process.env.TANDEM_BUILD_VERSION ?? pkg.version, mac = process.platform === 'darwin'
if (!mac && process.platform !== 'win32') throw new Error('Tandem can be packaged on Windows and macOS.')
const arch = mac ? process.argv[2] ?? process.arch : 'x64'; if (!['x64', 'arm64'].includes(arch)) throw new Error('Choose x64 or arm64.')
const name = `Tandem-${version}-${mac ? 'mac' : 'win'}-${arch}`
const feed = process.env.TANDEM_UPDATE_FEED ?? null, publicKey = process.env.TANDEM_UPDATE_KEY ?? null
if (!!feed !== !!publicKey) throw new Error('Set both TANDEM_UPDATE_FEED and TANDEM_UPDATE_KEY, or neither.')
const stage = path.join(out, '.stage'); fs.rmSync(stage, { recursive: true, force: true }); fs.mkdirSync(stage, { recursive: true })

console.log('Interface'); execFileSync(process.execPath, [at('node_modules/vite/bin/vite.js'), 'build', at('web')], { stdio: ['ignore', 'ignore', 'inherit'] })
fs.cpSync(at('web/dist'), path.join(stage, 'web'), { recursive: true })
console.log('Server')
const server = await build({
  entryPoints: [at('server/index.ts')], outfile: path.join(stage, 'server.mjs'), bundle: true, platform: 'node', format: 'esm', target: 'node24', legalComments: 'none', metafile: true, minifySyntax: true,
  banner: { js: "import { createRequire as __cr } from 'node:module'; const require = __cr(import.meta.url);" },
})
for (const f of ['main.mjs', 'swap.mjs', 'vault.mjs', 'icon.ico']) fs.copyFileSync(at('desktop', f), path.join(stage, f))
fs.writeFileSync(path.join(stage, 'release.json'), JSON.stringify({ feed, publicKey }))
fs.writeFileSync(path.join(stage, 'package.json'), JSON.stringify({ name: 'tandem', productName: 'Tandem', version, type: 'module', main: 'main.mjs' }))

console.log('Application')
const [made] = await packager({
  dir: stage, out: path.join(out, '.packed'), name: 'Tandem', platform: mac ? 'darwin' : 'win32', arch, overwrite: true, asar: true, prune: false, quiet: true, icon: at(mac ? 'desktop/icon.icns' : 'desktop/icon.ico'),
  electronVersion: JSON.parse(fs.readFileSync(at('node_modules/electron/package.json'), 'utf8')).version, appVersion: version, appCopyright: 'Tandem', win32metadata: { CompanyName: 'Tandem', FileDescription: 'Tandem', ProductName: 'Tandem', InternalName: 'Tandem', OriginalFilename: 'Tandem.exe' },
  ...(mac && { appBundleId: 'app.tandem.desktop', appCategoryType: 'public.app-category.developer-tools', extendInfo: Object.fromEntries(['Desktop', 'Documents', 'Downloads'].map(f => [`NS${f}FolderUsageDescription`, 'Tandem works in the project folders you choose.'])) }),
})
await flipFuses(path.join(made, mac ? 'Tandem.app' : 'Tandem.exe'), {
  version: FuseVersion.V1, [FuseV1Options.RunAsNode]: false, [FuseV1Options.EnableNodeOptionsEnvironmentVariable]: false, [FuseV1Options.EnableNodeCliInspectArguments]: false,
  [FuseV1Options.EnableCookieEncryption]: !mac, // Tandem has no cookies, and on a Mac this would ask for the Keychain at every first start
  [FuseV1Options.EnableEmbeddedAsarIntegrityValidation]: true, [FuseV1Options.OnlyLoadAppFromAsar]: true,
})

if (mac) { // Macs refuse to run changed programs. This signature says only that the app is intact, not who made it.
  const bundle = path.join(made, 'Tandem.app')
  execFileSync('/usr/bin/codesign', ['--force', '--deep', '--sign', '-', bundle], { stdio: 'inherit' }); execFileSync('/usr/bin/codesign', ['--verify', '--deep', '--strict', bundle], { stdio: 'inherit' })
}

// Licences of everything that ended up in the bundle.
const used = new Set(['react', 'react-dom', 'scheduler', 'react-markdown', 'rehype-highlight', 'highlight.js', 'lowlight', 'remark-gfm', 'lucide-react', '@fontsource-variable/hanken-grotesk', '@fontsource-variable/jetbrains-mono'])
for (const f of Object.keys(server.metafile.inputs)) { const m = f.replaceAll('\\', '/').match(/.*node_modules\/((?:@[^/]+\/)?[^/]+)/); if (m) used.add(m[1]) }
const notices = [...used].sort().map(n => {
  const dir = at('node_modules', n); if (!fs.existsSync(dir)) return null
  const p = JSON.parse(fs.readFileSync(path.join(dir, 'package.json'), 'utf8')), file = fs.readdirSync(dir).find(f => /^(licen[sc]e|copying)/i.test(f))
  return `${n} ${p.version}\nLicence: ${typeof p.license === 'string' ? p.license : 'see text'}\n\n${file ? fs.readFileSync(path.join(dir, file), 'utf8').trim() : ''}`
}).filter(Boolean).join(`\n\n${'-'.repeat(80)}\n\n`)
fs.writeFileSync(path.join(made, 'THIRD-PARTY-NOTICES.txt'), `Tandem includes the software below. Electron and Chromium are covered by LICENSE and LICENSES.chromium.html.\nCodex and Claude Code are not included. Tandem downloads them from their publishers when you ask it to.\n\n${notices}\n`)
fs.copyFileSync(at(mac ? 'desktop/READ ME FIRST (Mac).txt' : 'desktop/READ ME FIRST.txt'), path.join(made, 'READ ME FIRST.txt'))
fs.copyFileSync(at('RELEASE_NOTES.md'), path.join(made, 'RELEASE NOTES.txt'))

const folder = path.join(out, name), zip = `${folder}.zip`
fs.rmSync(folder, { recursive: true, force: true }); fs.renameSync(made, folder); fs.rmSync(path.join(out, '.packed'), { recursive: true, force: true }); fs.rmSync(stage, { recursive: true, force: true }); fs.rmSync(zip, { force: true })
console.log('ZIP')
if (mac) execFileSync('/usr/bin/ditto', ['-c', '-k', '--sequesterRsrc', '--keepParent', folder, zip], { stdio: 'inherit' }) // keeps links and permissions
else execFileSync(path.join(process.env.SystemRoot, 'System32', 'tar.exe'), ['-a', '-cf', zip, '-C', out, name], { stdio: 'inherit' })
const hash = createHash('sha256').update(fs.readFileSync(zip)).digest('hex')
fs.writeFileSync(path.join(out, `${name}.sha256.txt`), `${hash}  ${name}.zip\n`)
console.log(`${zip}\n${(fs.statSync(zip).size / 1e6).toFixed(0)} MB, sha256 ${hash}`)
