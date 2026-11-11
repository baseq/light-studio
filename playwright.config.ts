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
const LAN_SPEC = '**/lan.spec.ts'
const MEMORY_SPEC = '**/memory.spec.ts'
const SKIP = [LAN_SPEC, MEMORY_SPEC]

export default defineConfig({
  testDir: './e2e',
  testMatch: '**/*.spec.ts',
  // Headless software WebGL is slow: the default 30 s left too little headroom for the longer specs.
  timeout: 60_000,
  webServer: {
    // --host also serves on the LAN address, which the `lan` project loads.
    command: 'npm run build && npm run preview -- --port 4173 --strictPort --host',
    url: 'http://localhost:4173',
    reuseExistingServer: !process.env.CI,
    timeout: 120_000,
  },
  use: { baseURL: 'http://localhost:4173' },
  projects: [
    { name: 'desktop', testIgnore: SKIP, teardown: 'memory', use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } } },
    { name: 'ipad', testIgnore: SKIP, teardown: 'memory', use: { ...devices['iPad Pro 11 landscape'], browserName: 'chromium' } },
    { name: 'android-tablet', testIgnore: SKIP, teardown: 'memory', use: { ...devices['Galaxy Tab S4 landscape'], browserName: 'chromium' } },
    {
      name: 'lan',
      testMatch: LAN_SPEC,
      teardown: 'memory',
      metadata: { lanHost },
      use: {
        browserName: 'chromium',
        viewport: { width: 1440, height: 900 },
        ...(lanHost && { baseURL: `http://${lanHost}:4173` }),
      },
    },
    // Runs alone, after every other project has finished (pass or fail): a project's `teardown` starts only once the
    // project and all its dependents are done, and runs even when they failed. `dependencies` would skip it on any failure.
    { name: 'memory', testMatch: MEMORY_SPEC, use: { browserName: 'chromium', viewport: { width: 1440, height: 900 } } },
  ],
})