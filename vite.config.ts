import path from 'node:path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import type { Plugin } from 'vite'
import { VitePWA } from 'vite-plugin-pwa'
import { defineConfig } from 'vitest/config'

/**
 * three's DRACOLoader and KTX2Loader name their default decoders with `new URL(..., import.meta.url)`, so the build emits hashed copies of them
 * into assets/. The app points both loaders at the copies in public/draco and public/basis (see src/engine/assets/loaders.ts), so the
 * emitted ones are never fetched: drop them from the output, which also keeps them out of the service worker's precache.
 */
const UNUSED_DECODER_COPY = /^assets\/(draco_decoder|draco_wasm_wrapper|basis_transcoder)-[\w-]+\.(js|wasm)$/

function dropUnusedDecoderCopies(): Plugin {
  return {
    name: 'light-studio:drop-unused-decoder-copies',
    apply: 'build',
    generateBundle(_options, bundle) {
      for (const fileName of Object.keys(bundle)) if (UNUSED_DECODER_COPY.test(fileName)) delete bundle[fileName]
    },
  }
}

/**
 * The path the app is served under: `/` locally and in the tests; the repository's sub-path on GitHub Pages (`/<repo>/`, set by the Pages
 * workflow). Vite prefixes the built files with it; the app's own requests use `import.meta.env.BASE_URL`.
 */
const base = process.env.LIGHT_STUDIO_BASE ?? '/'

export default defineConfig({
  base,
  plugins: [
    react(),
    tailwindcss(),
    dropUnusedDecoderCopies(),
    VitePWA({
      registerType: 'autoUpdate',
      manifest: {
        name: 'Light Studio',
        short_name: 'Light Studio',
        display: 'standalone',
        orientation: 'any',
        // The app's base path: it opens there and owns everything under it.
        start_url: base,
        scope: base,
        background_color: '#111111',
        theme_color: '#111111',
        icons: [
          { src: `${base}icons/icon-192.png`, sizes: '192x192', type: 'image/png' },
          { src: `${base}icons/icon-512.png`, sizes: '512x512', type: 'image/png' },
          { src: `${base}icons/icon-maskable-512.png`, sizes: '512x512', type: 'image/png', purpose: 'maskable' },
        ],
      },
      workbox: {
        // The app's one script passed workbox's default 2 MiB limit with the plan view (M3 Task 3): above the limit it would silently not be
        // precached, and the app would not open offline. The build fails instead of that, so the limit is raised (the script is ~2.1 MB).
        maximumFileSizeToCacheInBytes: 4 * 1024 * 1024,
        globPatterns: ['**/*.{js,css,html,png,svg,woff2,wasm,hdr,exr,bin,json}'],
        navigateFallback: 'index.html',
        cleanupOutdatedCaches: true,
      },
    }),
  ],
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    include: ['src/**/*.test.{ts,tsx}'],
    exclude: ['e2e/**', 'node_modules/**'],
    setupFiles: ['./src/test-setup.ts'],
    globals: true,
  },
})
