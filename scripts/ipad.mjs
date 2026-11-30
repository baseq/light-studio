// Opens the app in an iPad-like window on any PC: Playwright's WebKit (Safari's engine, not Safari itself) emulating an iPad Pro 11
// (1194 × 834, pixel ratio 2, touch screen, iPad user agent). Not a real iOS simulator: see docs/ipad-simulator.md for what it does and
// does not show.
//
//   npm run ipad                         builds the app, serves it, opens it (landscape)
//   npm run ipad -- --portrait           the same, portrait
//   npm run ipad -- --no-build           serves the last build as it is
//   npm run ipad -- --url <address>      opens another address instead (the dev server, or the published site); nothing is built
//   npm run ipad -- --fresh              starts with no saved scenes (a new profile)
//
// Scenes and settings are kept between runs in a profile folder of their own (under the system's temp folder), as Safari keeps them.
import { rmSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { devices, webkit } from 'playwright'
import { build, preview } from 'vite'

const args = process.argv.slice(2)
const flag = (name) => args.includes(name)
const option = (name) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : undefined
}

const portrait = flag('--portrait')
const device = devices[portrait ? 'iPad Pro 11' : 'iPad Pro 11 landscape']
const profile = path.join(os.tmpdir(), 'light-studio-ipad-sim')
if (flag('--fresh')) {
  try {
    rmSync(profile, { recursive: true, force: true })
  } catch {
    console.error('The iPad window is still open (its saved scenes are in use): close it, then run this again.')
    process.exit(1)
  }
}

let server = null
let url = option('--url')
if (!url) {
  if (!flag('--no-build')) {
    console.log('Building the app…')
    await build({ logLevel: 'warn' })
  }
  server = await preview({ preview: { port: 4180, strictPort: false, host: 'localhost' }, logLevel: 'warn' })
  url = server.resolvedUrls?.local[0] ?? 'http://localhost:4180/'
}

console.log(`Opening ${url} as an ${portrait ? 'iPad Pro 11 (portrait)' : 'iPad Pro 11 (landscape)'} in WebKit. Close the window to stop.`)
const context = await webkit.launchPersistentContext(profile, { ...device, headless: false })
// Playwright's WebKit on Windows cannot write files in OPFS (createWritable fails with an UnknownError). iPad Safari before iOS 26 (the
// owner's iPad runs 18) has no createWritable either, so removing it makes the app keep its scenes in IndexedDB, as on that iPad.
// It also reports no touch points (an iPad reports 5), so the app would size its camera view's memory as for a desktop.
await context.addInitScript(() => {
  const handle = globalThis.FileSystemFileHandle // runs in the page, not in Node
  if (handle) delete handle.prototype.createWritable
  Object.defineProperty(globalThis.Navigator.prototype, 'maxTouchPoints', { get: () => 5, configurable: true })
})
const page = context.pages()[0] ?? (await context.newPage())
page.on('pageerror', (e) => console.error('Page error:', e.message))
page.on('console', (m) => {
  if (m.type() === 'error') console.error('Console error:', m.text())
})
await page.goto(url)

// Closing the window ends the run (and the server this script started).
await new Promise((resolve) => context.on('close', resolve))
await server?.close()
process.exit(0)
