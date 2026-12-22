import fs from 'node:fs'
import path from 'node:path'

/** API keys, each in its own file, encrypted by Windows, or with a key in the Mac's Keychain, so that only this user account can read them. */
export function openVault(safeStorage, folder) {
  const file = name => { if (!['codex', 'claude'].includes(name)) throw new Error('Unknown key'); return path.join(folder, `${name}.bin`) }
  return {
    get: async name => { if (!fs.existsSync(file(name))) return null; return (await safeStorage.decryptStringAsync(fs.readFileSync(file(name)))).result },
    set: async (name, value) => {
      if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Encrypted storage is not available on this computer, so the key was not saved.')
      fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(file(name), await safeStorage.encryptStringAsync(value))
    },
    remove: async name => fs.rmSync(file(name), { force: true }),
  }
}
