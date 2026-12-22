// Update publishing. `key <file>` makes a signing key; `sign <private key file> <zip> <download address>` writes update.json.
// Keep the private key out of this folder and out of the app. Whoever has it can update every copy of Tandem.
import { createHash, generateKeyPairSync, createPrivateKey, sign } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
const [what, file, zip, url] = process.argv.slice(2), root = path.resolve(import.meta.dirname, '..')
if (what === 'key' && file) {
  if (!path.relative(root, path.resolve(file)).startsWith('..') && !path.isAbsolute(path.relative(root, path.resolve(file)))) throw new Error('Save the private key outside the project folder.')
  const k = generateKeyPairSync('ed25519'); fs.writeFileSync(file, k.privateKey.export({ type: 'pkcs8', format: 'pem' }), { flag: 'wx', mode: 0o600 })
  console.log(`Private key saved to ${file}\nTANDEM_UPDATE_KEY=${k.publicKey.export({ type: 'spki', format: 'der' }).toString('base64')}`)
} else if (what === 'sign' && url) {
  const version = path.basename(zip).match(/Tandem-(\d+\.\d+\.\d+)-/)?.[1]; if (!version) throw new Error('The ZIP must keep its original name.')
  const data = fs.readFileSync(zip), notes = process.env.TANDEM_NOTES ?? ''
  const payload = JSON.stringify({ version, notes, url, sha256: createHash('sha256').update(data).digest('hex'), bytes: data.length })
  const target = path.join(path.dirname(zip), 'update.json')
  fs.writeFileSync(target, JSON.stringify({ payload, signature: sign(null, Buffer.from(payload), createPrivateKey(fs.readFileSync(file))).toString('base64') })); console.log(target)
} else { console.error('Usage: release.mjs key <new private key file>\n       release.mjs sign <private key file> <zip> <https address of the zip>'); process.exit(1) }
