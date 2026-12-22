// Shared by the stand-in provider programs. The folder in FAKE_ACCOUNTS plays the part of the provider and its saved sign-in.
import fs from 'node:fs'
import path from 'node:path'
const dir = process.env.FAKE_ACCOUNTS
export const store = name => {
  const file = path.join(dir, `${name}.json`)
  return {
    get: () => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return { account: null, next: null, sessions: {} } } },
    set(patch) { const v = { ...this.get(), ...patch }; fs.writeFileSync(`${file}.${process.pid}`, JSON.stringify(v)); fs.renameSync(`${file}.${process.pid}`, file); return v },
  }
}
export const log = entry => fs.appendFileSync(path.join(dir, 'calls.jsonl'), JSON.stringify(entry) + '\n')
export const line = o => process.stdout.write(JSON.stringify(o) + '\n')
export const sleep = ms => new Promise(r => setTimeout(r, ms))
