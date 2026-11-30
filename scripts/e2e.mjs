// Runs the normal Playwright projects, then (pass or fail) the opt-in memory project; non-zero if either failed.
import { spawnSync } from 'node:child_process'
import os from 'node:os'

// Low priority, inherited by Playwright and its browsers (Linux nice 10, Windows "below normal"): a full run must not starve the desktop.
try {
  os.setPriority(os.constants.priority.PRIORITY_BELOW_NORMAL)
} catch {
  // Not permitted here: run at normal priority.
}

const run = (args, env = {}) =>
  spawnSync('npx', ['playwright', 'test', ...args], { stdio: 'inherit', env: { ...process.env, ...env }, shell: process.platform === 'win32' }).status ?? 1

const extra = process.argv.slice(2)
const main = run(['--project=desktop', '--project=ipad', '--project=android-tablet', '--project=ipad-webkit', '--project=lan', ...extra])
const memory = run(['--project=memory'], { LIGHT_STUDIO_MEMORY: '1' })
process.exit(main !== 0 || memory !== 0 ? 1 : 0)
