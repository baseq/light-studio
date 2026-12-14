import { readFileSync } from 'node:fs'
import { PLAN_INK } from './planInk'

const css = readFileSync(new URL('../../index.css', import.meta.url), 'utf-8')
/** The declarations of the first rule whose selector is exactly `selector`. */
function block(selector: string): Record<string, string> {
  const at = css.search(new RegExp(`(^|\\n)${selector.replace('.', '\\.')}\\s*\\{`))
  expect(at).toBeGreaterThanOrEqual(0)
  const body = css.slice(css.indexOf('{', at) + 1, css.indexOf('}', at))
  return Object.fromEntries([...body.matchAll(/(--[\w-]+)\s*:\s*([^;]+);/g)].map((m) => [m[1]!, m[2]!.trim()]))
}
const name = (v: string) => /^var\((--plan-[\w-]+)\)$/.exec(v)![1]!

describe('the plan overlay’s inks (dark-appearance design, rule 4)', () => {
  it('each ink is a theme variable with a light and a dark value', () => {
    const light = block(':root')
    const dark = block('.dark')
    for (const v of Object.values(PLAN_INK)) {
      expect(light[name(v)], name(v)).toBeTruthy()
      expect(dark[name(v)], name(v)).toBeTruthy()
      if (v !== PLAN_INK.lightFill) expect(dark[name(v)], name(v)).not.toBe(light[name(v)])
    }
  })

  it('in light the plan looks exactly as before', () => {
    const light = block(':root')
    const was = { ink: '#1f2328', paper: '#f4f2ec', light: '#b45309', lightFill: '#fcd34d', camera: '#0369a1', activeCamera: '#c2410c', selection: '#2563eb', edgeOn: '#262626', floor: '#6b6b6b', bounds: '#a8a08e', outsideOpacity: '0.04' }
    for (const [k, hex] of Object.entries(was)) expect(light[name(PLAN_INK[k as keyof typeof PLAN_INK])], k).toBe(hex)
  })
})
