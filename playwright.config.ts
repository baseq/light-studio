import os from 'node:os'
import { defineConfig, devices } from '@playwright/test'

/** The machine's first non-loopback IPv4 address: a plain-HTTP, non-secure origin like a tablet on the LAN sees. */
function lanAddress(): string | null {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const a of list ?? []) if (a.family === 'IPv4' && !a.internal) return a.address
  }
  return null
}

const lanHost = lanAddress()

/**
 * Browser launch for every project. By default the tests render on the machine's GPU through ANGLE: about 150 times faster than the
 * software renderer (SwiftShader) headless Chromium uses otherwise, and closer to the tablets the app targets, which all render on GPUs.
 * ANGLE's backend follows the platform: Direct3D 11 on Windows (its native backend there), Vulkan elsewhere.
 * `channel: 'chromium'` selects Chromium's full headless mode; the slim headless shell cannot use a GPU.
 * Set LIGHT_STUDIO_SOFTWARE_GL=1 on a machine without a usable GPU to run on SwiftShader as before.
 */
const gpuArgs =
  process.platform === 'win32' ? ['--use-angle=d3d11'] : ['--use-angle=vulkan', '--enable-features=Vulkan']
const browser =
  process.env.LIGHT_STUDIO_SOFTWARE_GL === '1'
    ? { browserName: 'chromium' as const }
    : {
        browserName: 'chromium' as const,
        channel: 'chromium',
        launchOptions: { args: [...gpuArgs, '--ignore-gpu-blocklist', '--enable-gpu'] },
      }

// The preview server's port: another working copy (a git worktree) testing at the same time sets its own, so neither reuses the other's
// server and tests the other's build.
const port = Number(process.env.LIGHT_STUDIO_E2E_PORT) || 4173
/**
 * At most half the logical cores, and at most 6: several browsers rendering at once otherwise make the whole desktop unresponsive.
 * LIGHT_STUDIO_WORKERS sets another number (more when the PC is not in use).
 */
const workers = Number(process.env.LIGHT_STUDIO_WORKERS) || Math.max(1, Math.min(6, Math.floor(os.cpus().length / 2)))
const LAN_SPEC = '**/lan.spec.ts'
const MEMORY_SPEC = '**/memory.spec.ts'
const SKIP = [LAN_SPEC, MEMORY_SPEC]

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  // Headless software WebGL is slow: the default 30 s left too little headroom for the longer specs.
  timeout: 60_000,
  workers,
  // The list on screen, and every test's time in e2e-timings/ (`npm run e2e:slowest` reads it). A --reporter on the command line replaces both.
  reporter: [['list'], ['json', { outputFile: `e2e-timings/${process.env.LIGHT_STUDIO_MEMORY === '1' ? 'memory' : 'main'}.json` }]],
  webServer: {
    // --host also serves on the LAN address, which the `lan` project loads.
    command: `npm run build && npm run preview -- --port ${port} --strictPort --host`,
    url: `http://localhost:${port}`,
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  use: {
    baseURL: `http://localhost:${port}`,
    // The start-up loader fades out over the 3D view for 0.3 s once the scene opens; a test reading pixels right after the app opens would
    // read the fade. With reduced motion (which only the loader reacts to) it is gone the moment the scene opens.
    reducedMotion: 'reduce',
  },
  projects: [
    { name: 'desktop', testIgnore: SKIP, use: { ...browser, viewport: { width: 1440, height: 900 } } },
    { name: 'ipad', testIgnore: SKIP, use: { ...devices['iPad Pro 11 landscape'], ...browser } },
    { name: 'android-tablet', testIgnore: SKIP, use: { ...devices['Galaxy Tab S4 landscape'], ...browser } },
    // Safari's engine (Playwright's WebKit, not iOS itself) at the iPad's size, touch and user agent: catches WebKit-only bugs. It renders
    // WebGL through its own GPU path; the Chromium GPU switches above do not apply.
    {
      name: 'ipad-webkit',
      testIgnore: SKIP,
      metadata: { ipadSafari: true }, // e2e/helpers.ts: no OPFS writes and 5 touch points, as on the owner's iPad
      // WebKit on Windows runs slower than Chromium here: an import or a reload under a full parallel run can take longer than 5 s.
      expect: { timeout: 10_000 },
      // Under a full parallel run a few of its slower tests (a held drag, two tabs) now and then run out of time: one retry, reported as flaky.
      retries: 1,
      use: { ...devices['iPad Pro 11 landscape'], browserName: 'webkit' as const },
    },
    {
      name: 'lan',
      testMatch: LAN_SPEC,
      metadata: { lanHost },
      use: {
        ...browser,
        viewport: { width: 1440, height: 900 },
        ...(lanHost && { baseURL: `http://${lanHost}:${port}` }),
      },
    },
    // Opt-in: `npm run e2e` runs it after the other projects (scripts/e2e.mjs sets LIGHT_STUDIO_MEMORY=1 for it).
    ...(process.env.LIGHT_STUDIO_MEMORY === '1'
      ? [{ name: 'memory', testMatch: MEMORY_SPEC, use: { ...browser, viewport: { width: 1440, height: 900 } } }]
      : []),
  ],
})