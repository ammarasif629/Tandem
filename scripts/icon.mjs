// Draws desktop/icon.ico and desktop/icon.icns from web/public/icon.svg with the installed Edge. Only needed if the icon changes.
import { chromium } from 'playwright-core'
import fs from 'node:fs'
import path from 'node:path'
const root = path.resolve(import.meta.dirname, '..'), svg = fs.readFileSync(path.join(root, 'web/public/icon.svg'), 'utf8'), sizes = [16, 24, 32, 48, 64, 128, 256]
const browser = await chromium.launch({ channel: 'msedge' }), page = await browser.newPage(), images = []
for (const s of sizes) {
  await page.setViewportSize({ width: s, height: s })
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${s}px;height:${s}px}</style>${svg}`); images.push(await page.screenshot({ omitBackground: true }))
}
// Mac icons leave a margin around the shape. Each entry is a PNG with a four-letter name for its size.
const mac = []
for (const [name, s] of [['ic11', 32], ['ic12', 64], ['ic07', 128], ['ic08', 256], ['ic13', 256], ['ic09', 512], ['ic14', 512], ['ic10', 1024]]) {
  const inner = Math.round(s * 824 / 1024), gap = Math.floor((s - inner) / 2)
  await page.setViewportSize({ width: s, height: s })
  await page.setContent(`<style>*{margin:0}svg{display:block;width:${inner}px;height:${inner}px;padding:${gap}px}</style>${svg}`)
  const png = await page.screenshot({ omitBackground: true }), top = Buffer.alloc(8); top.write(name, 'latin1'); top.writeUInt32BE(png.length + 8, 4); mac.push(top, png)
}
await browser.close()
const all = Buffer.concat(mac), icns = Buffer.alloc(8); icns.write('icns', 'latin1'); icns.writeUInt32BE(all.length + 8, 4)
fs.writeFileSync(path.join(root, 'desktop/icon.icns'), Buffer.concat([icns, all]))
const head = Buffer.alloc(6 + 16 * sizes.length); head.writeUInt16LE(1, 2); head.writeUInt16LE(sizes.length, 4); let offset = head.length
images.forEach((b, i) => { const at = 6 + 16 * i; head[at] = head[at + 1] = sizes[i] % 256; head.writeUInt16LE(1, at + 4); head.writeUInt16LE(32, at + 6); head.writeUInt32LE(b.length, at + 8); head.writeUInt32LE(offset, at + 12); offset += b.length })
fs.writeFileSync(path.join(root, 'desktop/icon.ico'), Buffer.concat([head, ...images]))
