import { existsSync, readFileSync } from 'node:fs'

// The licence texts shipped with the bundled third-party files (see ASSETS.md). Served from public/licenses/, not precached.
const FONT = 'public/licenses/geist-font-OFL-1.1.txt'
const DRACO = 'public/licenses/draco-decoder-LICENSE.txt'
const BASIS = 'public/licenses/basis-universal-transcoder-LICENSE.txt'
const BASIS_NOTICE = 'public/licenses/basis-universal-transcoder-NOTICE.txt'
const assetsMd = readFileSync('ASSETS.md', 'utf8')

it('ships the UI font licence exactly as its npm package has it', () => {
  expect(readFileSync(FONT, 'utf8')).toBe(readFileSync('node_modules/@fontsource-variable/geist/LICENSE', 'utf8'))
  expect(readFileSync(FONT, 'utf8')).toContain('SIL OPEN FONT LICENSE Version 1.1')
})

it.each([DRACO, BASIS])('ships %s as the Apache License 2.0 text', (file) => {
  const text = readFileSync(file, 'utf8')
  expect(text).toMatch(/^\s*Apache License\s+Version 2\.0, January 2004/)
  expect(text).toContain('END OF TERMS AND CONDITIONS')
})

it("ships Basis Universal's NOTICE file", () => {
  expect(readFileSync(BASIS_NOTICE, 'utf8')).toContain('Copyright © 2016–2026 Binomial LLC')
})

it.each([FONT, DRACO, BASIS, BASIS_NOTICE])('links %s from ASSETS.md', (file) => {
  expect(existsSync(file)).toBe(true)
  expect(assetsMd).toContain(`(${file})`)
})
