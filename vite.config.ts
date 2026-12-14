import react from '@vitejs/plugin-react'
import { readdir, readFile, writeFile } from 'node:fs/promises'
import { join, relative, sep } from 'node:path'
import { defineConfig, type Plugin } from 'vite'

/** Recursively lists files under `dir` as posix-style paths relative to it. */
async function listFiles(dir: string, root = dir): Promise<string[]> {
  const entries = await readdir(dir, { withFileTypes: true })
  const nested = await Promise.all(
    entries.map((e) =>
      e.isDirectory() ? listFiles(join(dir, e.name), root) : [relative(root, join(dir, e.name))],
    ),
  )
  return nested.flat().map((p) => p.split(sep).join('/'))
}

/**
 * Fills in the service worker's placeholders after the bundle is written:
 * a unique build id (so each release gets a fresh cache) and the list of files
 * to precache (so the app works offline right after the first visit).
 */
function serviceWorkerManifest(): Plugin {
  let outDir = 'dist'
  return {
    name: 'correlator-sw-manifest',
    apply: 'build',
    configResolved(config) {
      outDir = join(config.root, config.build.outDir)
    },
    async closeBundle() {
      const swPath = join(outDir, 'sw.js')
      const files = (await listFiles(outDir)).filter(
        (f) => f !== 'sw.js' && !f.endsWith('.map'),
      )
      const source = await readFile(swPath, 'utf8')
      const next = source
        .replace('__BUILD_ID__', Date.now().toString(36))
        .replace('/*__PRECACHE__*/', files.map((f) => JSON.stringify(f)).join(', '))
      await writeFile(swPath, next)
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  // Relative asset URLs let the app be hosted from any path (and keep PWA scope correct).
  base: './',
  plugins: [react(), serviceWorkerManifest()],
  // `npm run server` (port 3000) provides the 14-day sign-in API during development.
  server: { proxy: { '/api': 'http://localhost:3000' } },
})
