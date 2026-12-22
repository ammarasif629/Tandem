// Draws desktop/icon.ico from web/public/icon.svg with the installed Edge. Only needed if the icon changes.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '..'), svg = fs.readFileSync(path.join(root, 'web/public/icon.svg'), 'utf8'), sizes = [16, 24, 32, 48, 64, 128, 256]
const browser = await chromium.launch({ channel: 'msedge' }), page = await browser.newPage(), images = []
for (const s of sizes) {
  await page.setViewportSize({ width: s, height: s })
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${s}px;height:${s}px}</style>${svg}`); images.push(await page.screenshot({ omitBackground: true }))
}
await browser.close()
const head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4); let offset = head.length
images.forEach((b, i) => { const at = 6 + 16 * i; head[at] = head[at + 1] = sizes[i] % 256; head.writeUInt16LE(1, at + 4); head.writeUInt16LE(32, at + 6); head.writeUInt32LE(b.length, at + 8); head.writeUInt32LE(offset, at + 12); offset += b.length })
fs.writeFileSync(path.join(root, 'desktop/icon.ico'), Buffer.concat([head, ...images]))
