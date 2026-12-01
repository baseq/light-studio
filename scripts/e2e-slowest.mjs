// Where the last end-to-end run spent its time, from the JSON every run writes (e2e-timings/main.json, playwright.config.ts).
//
//   npm run e2e:slowest            time per project, the 15 slowest spec files and the 20 slowest tests
//   npm run e2e:slowest -- 40      the 40 slowest of each
import { readFileSync } from 'node:fs'

const FILE = 'e2e-timings/main.json'
const top = Number(process.argv[2]) || 0

let report
try {
  report = JSON.parse(readFileSync(FILE, 'utf8'))
} catch {
  console.error(`No ${FILE} yet: it is written by the next run of npm run e2e (or e2e:quick, e2e:changed).`)
  process.exit(1)
}

/** Every test result in the report: spec file, title, project and time (ms, every retry counted). */
const rows = []
const walk = (suite, file) => {
  const here = suite.file ?? file
  for (const spec of suite.specs ?? [])
    for (const t of spec.tests ?? []) {
      const ms = (t.results ?? []).reduce((sum, r) => sum + (r.duration ?? 0), 0)
      rows.push({ file: here, title: spec.title, project: t.projectName, ms, status: t.status })
    }
  for (const child of suite.suites ?? []) walk(child, here)
}
for (const s of report.suites ?? []) walk(s, s.file)

const sum = (list) => list.reduce((a, r) => a + r.ms, 0)
const minutes = (ms) => `${(ms / 60000).toFixed(1)} min`
const seconds = (ms) => `${(ms / 1000).toFixed(1)} s`
const by = (key) => {
  const m = new Map()
  for (const r of rows) m.set(r[key], [...(m.get(r[key]) ?? []), r])
  return [...m].map(([k, list]) => ({ k, ms: sum(list), n: list.length })).sort((a, b) => b.ms - a.ms)
}

const wall = report.stats?.duration ?? 0
console.log(`Last run: ${rows.length} tests, ${minutes(wall)} on the clock, ${minutes(sum(rows))} of test time across the workers.\n`)
console.log('Test time per project:')
for (const p of by('project')) console.log(`  ${p.k.padEnd(16)} ${minutes(p.ms).padStart(9)}  (${p.n} tests)`)
console.log(`\nSlowest spec files (all projects):`)
for (const f of by('file').slice(0, top || 15)) console.log(`  ${minutes(f.ms).padStart(9)}  ${f.k}  (${f.n} tests)`)
console.log(`\nSlowest tests:`)
for (const r of [...rows].sort((a, b) => b.ms - a.ms).slice(0, top || 20))
  console.log(`  ${seconds(r.ms).padStart(8)}  [${r.project}] ${r.file} › ${r.title.slice(0, 110)}`)
