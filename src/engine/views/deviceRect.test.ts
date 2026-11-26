import { cssForDevicePx } from './deviceRect'

// three.js takes viewport and scissor rectangles in CSS pixels and turns them into device pixels by multiplying by the pixel ratio and then
// rounding (setViewport, setScissor) or flooring (setRenderTarget(null), which also runs after every shadow-map pass). Both must give the
// integer device-pixel edge back exactly.
const RATIOS = [1, 1.1, 1.25, 1.5, 1.75, 2, 2.25]
const EDGES = 4000

it('every integer device-pixel edge 0..4000 round-trips through three at ratios 1, 1.1, 1.25, 1.5, 1.75, 2 and 2.25, by round and by floor', () => {
  for (const ratio of RATIOS) {
    const wrong: number[] = []
    for (let edge = 0; edge <= EDGES; edge++) {
      const v = cssForDevicePx(edge, ratio) * ratio
      if (Math.round(v) !== edge || Math.floor(v) !== edge) wrong.push(edge)
    }
    expect(wrong, `ratio ${ratio}`).toEqual([])
  }
})

it('the plain division it replaces loses a device pixel on many edges at non-dyadic ratios (by floor)', () => {
  const lost = (ratio: number) => {
    let n = 0
    for (let edge = 0; edge <= EDGES; edge++) if (Math.floor((edge / ratio) * ratio) !== edge) n++
    return n
  }
  expect(lost(1)).toBe(0)
  expect(lost(2)).toBe(0)
  expect(lost(1.1)).toBeGreaterThan(0)
  expect(lost(1.75)).toBeGreaterThan(0)
})
