import react from '@vitejs/plugin-react'
import { readFileSync } from 'node:fs'
import { defineConfig, type Plugin } from 'vite'

/** Writes sw.js with every built file listed, so the whole app works offline. */
function serviceWorker(): Plugin {
  return {
    name: 'matilda-sw',
    apply: 'build',
    generateBundle(_opts, bundle) {
      // The on-device AI engine is several megabytes: it is saved when first used, not up front.
      const size = (b: (typeof bundle)[string]) => (b.type === 'chunk' ? b.code.length : typeof b.source === 'string' ? b.source.length : b.source.byteLength)
      const files = Object.keys(bundle).filter((f) => !f.endsWith('.map') && size(bundle[f]) < 1_500_000)
      const statics = ['manifest.webmanifest', 'favicon.svg', 'icon-192.png', 'icon-512.png', 'apple-touch-icon.png']
      const assets = ['./', ...files.filter((f) => f !== 'index.html'), ...statics].map((f) => (f === './' ? f : `./${f}`))
      const version = Date.now().toString(36)
      const src = readFileSync(new URL('./sw.template.js', import.meta.url), 'utf8')
        .replace('__VERSION__', version)
        .replace('__ASSETS__', JSON.stringify(assets, null, 2))
      this.emitFile({ type: 'asset', fileName: 'sw.js', source: src })
    },
  }
}

// https://vite.dev/config/
export default defineConfig({
  plugins: [react(), serviceWorker()],
})
