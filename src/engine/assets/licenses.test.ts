import { existsSync, readFileSync } from 'node:fs'

// The licence texts shipped with the bundled third-party files (see ASSETS.md). Served from public/licenses/, not precached.
const FONT = 'public/licenses/geist-font-OFL-1.1.txt'
const DRACO = 'public/licenses/draco-decoder-LICENSE.txt'
const BASIS = 'public/licenses/basis-universal-transcoder-LICENSE.txt'
const BASIS_NOTICE = 'public/licenses/basis-universal-transcoder-NOTICE.txt'
// Zstandard, compiled into three's Basis transcoder (its transcoderSupportsKTX2Zstd() returns true): BSD-3-Clause. Its own licence, with the
// Meta Platforms notice its source files carry, and the BSD texts basis_universal distributes for its zstd directory.
const ZSTD = 'public/licenses/zstd-BSD-3-Clause.txt'
const BASIS_ZSTD = 'public/licenses/basis-universal-zstd-BSD-3-Clause.txt'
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

it("ships Zstandard's own BSD licence, with the Meta Platforms notice of the code in the transcoder", () => {
  const text = readFileSync(ZSTD, 'utf8')
  expect(text).toMatch(/^BSD License\s+For Zstandard software/)
  expect(text).toContain('Copyright (c) Meta Platforms, Inc. and affiliates. All rights reserved.')
  expect(text).toContain('Redistributions in binary form must reproduce the above copyright notice')
})

it('keeps the BSD texts basis_universal distributes for its zstd directory', () => {
  const text = readFileSync(BASIS_ZSTD, 'utf8')
  expect(text).toContain('For Zstandard software')
  expect(text).toContain('Copyright (c) 2016-present, Facebook, Inc. All rights reserved.')
})

it.each([FONT, DRACO, BASIS, BASIS_NOTICE, ZSTD, BASIS_ZSTD])('links %s from ASSETS.md', (file) => {
  expect(existsSync(file)).toBe(true)
  expect(assetsMd).toContain(`(${file})`)
})
