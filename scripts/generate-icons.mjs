// Regenerates the PWA PNG icons in /public from the same artwork as favicon.svg.
// Usage: npm run icons   (requires the dev dependency `sharp`)
import { mkdir, writeFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import sharp from 'sharp'

const out = (name) => fileURLToPath(new URL(`../public/${name}`, import.meta.url))
const BG = '#4f46e5'

const rings = (scale, offset) => `
  <g transform="translate(${offset} ${offset}) scale(${scale})" fill="none" stroke="#fff"
     stroke-width="40" stroke-linecap="round">
    <circle cx="204" cy="256" r="112"/>
    <circle cx="308" cy="256" r="112" stroke-opacity="0.72"/>
  </g>`

/** Rounded-corner icon ("any" purpose). */
const any = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" rx="112" fill="${BG}"/>${rings(1, 0)}</svg>`

/** Full-bleed icon whose artwork stays inside the 80% maskable safe zone. */
const maskable = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${BG}"/>${rings(0.72, 71.7)}</svg>`

/** Square, opaque icon for iOS (it applies its own corner mask). */
const apple = `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 512 512">
  <rect width="512" height="512" fill="${BG}"/>${rings(0.82, 46)}</svg>`

const targets = [
  ['icon-192.png', any, 192],
  ['icon-512.png', any, 512],
  ['icon-maskable-512.png', maskable, 512],
  ['apple-touch-icon.png', apple, 180],
]

await mkdir(fileURLToPath(new URL('../public/', import.meta.url)), { recursive: true })
for (const [name, svg, size] of targets) {
  const png = await sharp(Buffer.from(svg), { density: 384 }).resize(size, size).png().toBuffer()
  await writeFile(out(name), png)
  console.log(`wrote public/${name} (${size}x${size})`)
}
