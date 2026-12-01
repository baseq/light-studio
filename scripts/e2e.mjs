// The end-to-end runs, at low priority (inherited by Playwright and its browsers: Linux nice 10, Windows "below normal").
//
//   npm run e2e                 everything: every project, then (pass or fail) the opt-in memory project. Once per task and before a merge.
//   npm run e2e:quick           every spec on the Chromium iPad project, at High quality only. Before a commit.
//   npm run e2e:changed         only the specs that changed, or that import changed files, since the last commit (uncommitted work
//                               included), on the Chromium iPad project at High; when none do, the smoke and M3 journey specs.
//
// Anything after the command goes to Playwright (a spec file, -g "a title", --workers=8, …). Non-zero when a run failed.
import { spawnSync } from 'node:child_process'
import os from 'node:os'

try {
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL)
} catch {
  // Not permitted here: run at normal priority.
}

const playwright = (args, env = {}, capture = false) =>
  spawnSync('npx', ['playwright', 'test', ...args], {
    stdio: capture ? ['ignore', 'pipe', 'inherit'] : 'inherit',
    encoding: 'utf8',
    env: { ...process.env, ...env },
    shell: process.platform === 'win32',
  })

const [mode, ...extra] = process.argv.slice(2)
const QUICK = { LIGHT_STUDIO_QUICK: '1' }

if (mode === '--quick') {
  process.exit(playwright(['--project=ipad', ...extra], QUICK).status ?? 1)
}

if (mode === '--changed') {
  // Playwright's own selection: spec files changed since HEAD, or importing a changed file (helpers, src/core, …).
  const listed = playwright(['--project=ipad', '--only-changed', '--list'], QUICK, true)
  const changed = /Total: [1-9]/.test(listed.stdout ?? '')
  if (!changed) console.log('No spec changed or imports a changed file: running the smoke and M3 journey specs.')
  const target = changed ? ['--only-changed'] : ['e2e/smoke.spec.ts', 'e2e/m3-acceptance.spec.ts']
  process.exit(playwright(['--project=ipad', ...target, ...extra], QUICK).status ?? 1)
}

const args = mode === undefined ? extra : [mode, ...extra]
const main = playwright(['--project=desktop', '--project=ipad', '--project=android-tablet', '--project=ipad-webkit', '--project=lan', ...args]).status ?? 1
const memory = playwright(['--project=memory'], { LIGHT_STUDIO_MEMORY: '1' }).status ?? 1
process.exit(main !== 0 || memory !== 0 ? 1 : 0)
