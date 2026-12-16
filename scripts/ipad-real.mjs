// Runs the iPad checks (docs/manual-checks/ipad-automated-checks.md) in Safari on a real iPad connected to this Mac by USB. It taps, holds and
// drags through safaridriver, Apple's own Safari automation, and needs Node 20 or later and nothing else (no npm install).
//
//   node scripts/ipad-real.mjs                    every test
//   node scripts/ipad-real.mjs --only T01,T07     some tests
//   node scripts/ipad-real.mjs --list             the tests and their names
//   node scripts/ipad-real.mjs --url <address>    another address than the published site (one the iPad can open)
//   node scripts/ipad-real.mjs --udid <id>        one iPad of several
//
// Each run saves report.md, results.json and a screenshot of every test in ipad-report/<time>/. Setup: docs/ipad-real.md.
// For trying the script itself without an iPad: --driver <address of a running WebDriver> --caps <file with its capabilities as JSON>.
import { spawn } from 'node:child_process'
import { mkdirSync, readFileSync, writeFileSync } from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { PAGE } from './ipad-real-page.mjs'
import { TESTS } from './ipad-real-tests.mjs'

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..')
const args = process.argv.slice(2)
const option = (name, fallback) => {
  const i = args.indexOf(name)
  return i >= 0 ? args[i + 1] : fallback
}
const APP = option('--url', 'https://baseq.github.io/light-studio/')
const ONLY = option('--only', '')
  .split(',')
  .map((s) => s.trim().toUpperCase())
  .filter(Boolean)
const PORT = 4799

/** The helper the document tells a tester to run in the page (`window.ls`): taken from the document, so there is one copy of it. */
const HELPER = readFileSync(path.join(ROOT, 'docs/manual-checks/ipad-automated-checks.md'), 'utf8').match(/```js\r?\n([\s\S]*?)```/)[1]

// ---- WebDriver ----

let driver = option('--driver')
let session = null
let safaridriver = null

async function call(method, route, body) {
  const r = await fetch(`${driver}${route}`, { method, headers: { 'content-type': 'application/json' }, body: method === 'POST' ? JSON.stringify(body ?? {}) : undefined })
  const { value } = await r.json()
  if (!r.ok) throw new Error(`${value?.error ?? r.status}: ${String(value?.message ?? '').split('\n')[0]}`)
  return value
}
const wd = (method, route, body) => call(method, `/session/${session}${route}`, body)
const wait = (ms) => new Promise((done) => setTimeout(done, ms))

async function start() {
  if (!driver) {
    if (process.platform !== 'darwin') throw new Error('This needs a Mac: safaridriver, which drives the iPad, only exists there.')
    driver = `http://localhost:${PORT}`
    safaridriver = spawn('safaridriver', ['-p', String(PORT)], { stdio: 'inherit' })
    safaridriver.on('error', (e) => console.error(`safaridriver did not start: ${e.message}`))
    for (let i = 0; ; i++) {
      try {
        await call('GET', '/status')
        break
      } catch (e) {
        if (i > 40) throw new Error('safaridriver does not answer. Run "safaridriver --enable" once, then try again.', { cause: e })
        await wait(250)
      }
    }
  }
  const udid = option('--udid')
  const ipad = { browserName: 'safari', platformName: 'iOS', 'safari:deviceType': 'iPad', 'safari:useSimulator': false, ...(udid && { 'safari:deviceUDID': udid }) }
  const caps = option('--caps') ? JSON.parse(readFileSync(option('--caps'), 'utf8')) : ipad
  const made = await call('POST', '/session', { capabilities: { alwaysMatch: caps } }).catch((e) => {
    throw new Error(`The iPad did not start a session (${e.message}).\nCheck: the cable, Trust on the iPad, the iPad unlocked, and Settings > Apps > Safari > Advanced > Remote Automation on.`, { cause: e })
  })
  session = made.sessionId
  await wd('POST', '/timeouts', { script: 120_000, pageLoad: 120_000 })
  return made.capabilities
}

async function stop() {
  if (session) await wd('DELETE', '').catch(() => {})
  session = null
  safaridriver?.kill()
}

/** The value of a JavaScript expression in the page; a promise is waited for. */
async function js(expression) {
  const r = await wd('POST', '/execute/async', {
    script: `const done = arguments[arguments.length - 1]; (async () => (${expression}))().then((v) => done({ v: v === undefined ? null : v }), (e) => done({ e: String((e && e.message) || e) }))`,
    args: [],
  })
  if (r.e) throw new Error(r.e)
  return r.v
}
const q = JSON.stringify
const run = (script) => js(`((0, eval)(${q(script)}), true)`)

// ---- The finger ----

/** What the touch check found: how to turn a page point into the one to ask the driver for, and how controls are tapped. */
const finger = { scale: { x: 1, y: 1 }, offset: { x: 0, y: 0 }, taps: 'touch', forced: 0, count: 2 }
/** What the touch check said, for the report. */
const touchNotes = []
const round = (p) => ({ x: Math.round((p.x - finger.offset.x) / finger.scale.x), y: Math.round((p.y - finger.offset.y) / finger.scale.y) })
/** Fingers on the page, each a list of { p, ms } places it goes to (the first is where it touches), or { still } to rest. */
async function fingers(...paths) {
  const actions = paths.map(([first, ...rest], i) => ({
    type: 'pointer',
    id: `finger${i + 1}`,
    parameters: { pointerType: 'touch' },
    actions: [
      { type: 'pointerMove', duration: 0, origin: 'viewport', ...round(first.p) },
      { type: 'pointerDown', button: 0 },
      ...rest.map((s) => (s.p ? { type: 'pointerMove', duration: s.ms ?? 30, origin: 'viewport', ...round(s.p) } : { type: 'pause', duration: s.still })),
      { type: 'pointerUp', button: 0 },
      { type: 'pause', duration: 50 },
    ],
  }))
  await wd('POST', '/actions', { actions })
  // Safari on iPadOS 27 keeps the finger down after the last step until it is told to let go (seen on 2026-12-16).
  await wd('DELETE', '/actions').catch(() => {})
  await wait(450)
}
const along = (a, b, steps = 14, ms = 35) => Array.from({ length: steps }, (_, i) => ({ p: { x: a.x + ((b.x - a.x) * (i + 1)) / steps, y: a.y + ((b.y - a.y) * (i + 1)) / steps }, ms }))
const touch = (p) => fingers([{ p }, { still: 60 }])
const hold = (p, ms = 750) => fingers([{ p }, { still: ms }])
const drag = (a, b, steps, ms) => fingers([{ p: a }, { still: 40 }, ...along(a, b, steps, ms), { still: 60 }])

/**
 * Touches two places on a sheet laid over the page and sees where they land. Safari's driver may count from the top of the screen instead of
 * the page: that is corrected. Where touches do not arrive, or make no tap, controls are tapped through the driver's own click instead.
 */
async function touchCheck() {
  const say = (line) => {
    console.log(line)
    touchNotes.push(line)
  }
  const asked = [{ x: 300, y: 250 }, { x: 800, y: 550 }]
  const seen = []
  for (const p of asked) {
    await run(`ui.sheet()`)
    await touch(p).catch((e) => console.log(`        touch refused: ${e.message}`))
    await wait(400)
    seen.push(await js('ui.sheetSeen()'))
  }
  say(`Touch check: asked ${q(asked)}; arrived ${q(seen)}`)
  await run('ui.sheet(); window.__lifts.most = 0')
  await fingers([{ p: asked[0] }, { still: 200 }], [{ p: asked[1] }, { still: 200 }]).catch((e) => say(`Two fingers refused: ${e.message}`))
  finger.count = await js('ui.sheetSeen() && window.__lifts.most')
  if (finger.count < 2) say('The driver has one finger only: a pinch has to be tried by hand.')
  const { movedBack } = await js('window.__lifts')
  if (movedBack) say("The driver lifts the finger somewhere else than where it was: each lift is put back to the finger's last place.")
  const [a, b] = seen.map((s) => s.down)
  if (!a || !b) {
    finger.taps = 'click'
    say('Touches do not arrive in the page: controls are clicked through the driver, and tests that hold or drag will fail.')
    return
  }
  const fit = (axis) => {
    const scale = (b[axis] - a[axis]) / (asked[1][axis] - asked[0][axis])
    finger.scale[axis] = Math.abs(scale - 1) < 0.02 || scale < 0.1 ? 1 : scale
    finger.offset[axis] = a[axis] - asked[0][axis] * finger.scale[axis]
  }
  fit('x')
  fit('y')
  if (!seen.every((s) => s.up)) say('The finger is not lifted after a touch: tests that tap, hold or drag may fail because of the driver, not the app.')
  if (!seen.every((s) => s.click)) finger.taps = 'click'
  const off = Math.abs(finger.offset.x) > 1 || Math.abs(finger.offset.y) > 1 || finger.scale.x !== 1 || finger.scale.y !== 1
  say(`${off ? `Touches land elsewhere; corrected by ${q(finger)}` : 'Touches land where they should'}${finger.taps === 'click' ? '; they make no tap, so controls are clicked through the driver' : ''}.`)
}

/** Presses a control found by `ui.spot`, and makes sure the press reached it: if not, it is pressed from inside the page. */
async function press(spot) {
  await js('ui.expectClick()')
  if (finger.taps === 'touch') await touch(spot)
  else await wd('POST', `/element/${Object.values(spot.element)[0]}/click`).catch(() => {})
  for (let i = 0; i < 5; i++) {
    if (await js('ui.gotClick()').catch(() => true)) return
    await wait(150)
  }
  finger.forced++
  await js('ui.forceClick()')
  await wait(450)
}

/** Waits for a control, then for it to stop moving and be reachable, and taps it. */
async function tap(role, name) {
  let last = null
  for (let i = 0; i < 30; i++) {
    const s = await js(`ui.spot(${q(role)}, ${q(name)})`).catch(() => null)
    if (s?.hit && last && Math.abs(s.x - last.x) < 1 && Math.abs(s.y - last.y) < 1) return press(s)
    last = s
    await wait(200)
  }
  throw new Error(last ? `${role} "${name}" is covered by something` : `No ${role} named "${name}"`)
}

// ---- Opening the app ----

async function ready(hook) {
  for (let i = 0; ; i++) {
    const open = await run(PAGE)
      .then(() => js(`ui.has('button', 'Add')${hook ? ' && !!window.__lightStudioE2E' : ''}`))
      .catch(() => false)
    if (open) break
    if (i > 80) throw new Error('The app did not open within 40 seconds')
    await wait(500)
  }
  await wait(3000)
  if (hook) await run(HELPER)
}
async function load(query = '?e2e') {
  await wd('POST', '/url', { url: APP + query })
  await ready(query.includes('e2e'))
}
async function reload() {
  await wd('POST', '/refresh')
  await ready(true)
}
/** A new scene, in the Set stage and in 3D. */
async function newScene(size) {
  await tap('button', '^Scene menu')
  await tap('button', 'New scene')
  if (size) await tap('radio', size)
  await tap('button', 'Create')
  await wait(900)
  await tap('radio', 'Set')
  await tap('radio', '3D')
  await wait(900)
}

// ---- Running the tests ----

const OUT = path.join(ROOT, 'ipad-report', new Date().toISOString().slice(0, 19).replace(/[T:]/g, '-'))
async function shot(name) {
  const png = await wd('GET', '/screenshot').catch(() => null)
  if (png) writeFileSync(path.join(OUT, `${name}.png`), Buffer.from(png, 'base64'))
}

const cell = (s) => String(s).replaceAll('|', '\\|').replace(/\s+/g, ' ')
function report(device, results) {
  const count = (r) => results.filter((t) => t.result === r).length
  const lines = [
    '# iPad test report',
    '',
    `- Device: ${device}`,
    `- Address: ${APP}`,
    `- Result: ${count('pass')} passed, ${count('fail')} failed, ${count('error')} could not finish${count('by hand') ? `, ${count('by hand')} to do by hand` : ''}`,
    ...touchNotes.map((n) => `- ${n}`),
    '',
    '| Test | Result |',
    '|---|---|',
    ...results.map((t) => `| ${t.id} ${t.name} | ${t.result === 'pass' ? 'pass' : `**${t.result}**`} |`),
    '',
    ...results.flatMap((t) => [
      `## ${t.id} ${t.name}: ${t.result}`,
      '',
      ...(t.checks.length ? ['| Check | Result | Seen |', '|---|---|---|', ...t.checks.map((c) => `| ${cell(c.what)} | ${c.ok ? 'pass' : '**fail**'} | ${cell(c.seen)} |`), ''] : []),
      ...(t.error ? [`Stopped: ${t.error}`, ''] : []),
      ...t.notes.map((n) => `- ${n}`),
      ...(t.console.length ? ['- Errors in the page:', ...t.console.map((e) => `  - ${cell(e)}`)] : []),
      ...(t.result === 'by hand' ? [] : [`- Screenshot: ${t.id}.png`]),
      '',
    ]),
  ]
  writeFileSync(path.join(OUT, 'report.md'), lines.join('\n'))
  writeFileSync(path.join(OUT, 'results.json'), JSON.stringify({ device, url: APP, results }, null, 2))
}

if (args.includes('--list')) {
  for (const { id, name } of TESTS) console.log(id, name)
  process.exit(0)
}
const chosen = TESTS.filter(({ id }) => ONLY.length === 0 || ONLY.includes(id))
if (chosen.length === 0) {
  console.error('No such test. "--list" shows them all.')
  process.exit(1)
}
const results = []
let failed = false
process.on('SIGINT', () => void stop().finally(() => process.exit(130)))
try {
  const caps = await start()
  mkdirSync(OUT, { recursive: true })
  await load()
  const device = `${caps['safari:deviceName'] ?? caps.browserName} ${caps['safari:platformVersion'] ?? caps.browserVersion ?? ''}`.trim() + `, ${await js('`${innerWidth} × ${innerHeight} at ${devicePixelRatio}x`')}`
  console.log(`Testing on ${device}\n`)
  if (await js('innerWidth < innerHeight')) console.log('The iPad is in portrait: turn it to landscape, or tests will fail that should not.\n')
  await touchCheck()
  console.log('')
  for (const { id, name, steps, emptied, fingers: needs = 1 } of chosen) {
    const test = { id, name, result: 'pass', checks: [], notes: [], console: [], error: null }
    results.push(test)
    if (needs > finger.count) {
      test.result = 'by hand'
      test.notes.push('This needs two fingers and the driver has one: try it yourself on the iPad.')
      console.log(`BY HAND ${id} ${name} (needs two fingers)`)
      report(device, results)
      continue
    }
    finger.forced = 0
    const t = {
      js, fingers, along, touch, hold, drag, tap, wait, load, reload, newScene,
      shot: (n) => shot(`${id}-${n}`),
      fixture: (file) => readFileSync(path.join(ROOT, 'e2e/fixtures', file)).toString('base64'),
      /** Records one expectation. */
      check: (what, ok, seen = '') => test.checks.push({ what, ok: ok === true, seen: typeof seen === 'string' ? seen : q(seen) }),
      /** Records a measurement that decides nothing. */
      note: (what, seen) => test.notes.push(`${what}: ${typeof seen === 'string' ? seen : q(seen)}`),
    }
    try {
      // Each test starts from the page opened again (an open menu or a failed test before it leaves nothing behind) and a new scene.
      await load()
      if (emptied) {
        await js('ls.reset()')
        await reload()
      } else await newScene()
      await steps(t)
      if (test.checks.some((c) => !c.ok)) test.result = 'fail'
    } catch (e) {
      test.result = 'error'
      test.error = e.message
    }
    if (finger.forced) test.notes.push(`${finger.forced} taps did not reach their control and were made from inside the page instead`)
    test.console = await js('window.__errors').catch(() => [])
    await shot(id)
    if (test.result !== 'pass') failed = true
    console.log(`${test.result.toUpperCase().padEnd(5)} ${id} ${name}`)
    for (const c of test.checks) if (!c.ok) console.log(`        ${c.what}: ${c.seen || 'no'}`)
    if (test.error) console.log(`        ${test.error}`)
    if (test.result !== 'pass') for (const n of test.notes) console.log(`        ${n}`)
    report(device, results) // after each test, so a run cut short still leaves its report
  }
  console.log(`\n${results.filter((r) => r.result === 'pass').length} of ${results.length} passed${results.some((r) => r.result === 'by hand') ? `, ${results.filter((r) => r.result === 'by hand').length} to do by hand` : ''}. Report: ${path.join(OUT, 'report.md')}`)
} catch (e) {
  failed = true
  console.error(`\n${e.message}`)
} finally {
  await stop()
}
process.exit(failed ? 1 : 0)
