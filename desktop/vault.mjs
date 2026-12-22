import fs from 'node:fs'
import path from 'node:path'

/** API keys, each in its own file, encrypted by Windows so that only this Windows account can read them. */
export function openVault(safeStorage, folder) {
  const file = name => { if (!['codex', 'claude'].includes(name)) throw new Error('Unknown key'); return path.join(folder, `${name}.bin`) }
  return {
    get: async name => { if (!fs.existsSync(file(name))) return null; return (await safeStorage.decryptStringAsync(fs.readFileSync(file(name)))).result },
    set: async (name, value) => {
      if (!await safeStorage.isAsyncEncryptionAvailable()) throw new Error('Windows could not provide encrypted storage, so the key was not saved.')
      fs.mkdirSync(folder, { recursive: true }); fs.writeFileSync(file(name), await safeStorage.encryptStringAsync(value))
    },
    remove: async name => fs.rmSync(file(name), { force: true }),
  }
}
