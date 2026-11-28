import { describe, expect, it } from 'vitest'
import { gelFilter, gelledLightRgb, gelOutputFactor, gelSwatchHex, gelLabel, gelTint, gelTransmission, GELS, linearToSrgbHex, srgbHexToLinear, type Gel, type GelId } from './gels'
import { kelvinToLightRgb, kelvinToLinearRgb } from './kelvin'
import { luminanceOf } from './luminance'

const named = (id: (typeof GELS)[number]['id']): Gel => ({ kind: 'named', id })
const lum = (c: { r: number; g: number; b: number }) => luminanceOf(c.r, c.g, c.b)

describe('the gel catalogue', () => {
  it('lists every gel once, in order, with its label', () => {
    expect(GELS.map((g) => g.label)).toEqual([
      '¼ CTO', '½ CTO', 'Full CTO', '¼ CTB', '½ CTB', 'Full CTB',
      'Plus Green', 'Minus Green', 'Red', 'Amber', 'Yellow', 'Green', 'Cyan', 'Blue', 'Lavender', 'Magenta',
    ])
    expect(GELS.map((g) => g.id)).toEqual([
      'cto-quarter', 'cto-half', 'cto-full', 'ctb-quarter', 'ctb-half', 'ctb-full',
      'plus-green', 'minus-green', 'red', 'amber', 'yellow', 'green', 'cyan', 'blue', 'lavender', 'magenta',
    ])
    expect(new Set(GELS.map((g) => g.id)).size).toBe(GELS.length)
  })
  it('labels none, a named gel and a custom colour', () => {
    expect(gelLabel({ kind: 'none' })).toBe('None')
    expect(gelLabel(named('ctb-full'))).toBe('Full CTB')
    expect(gelLabel({ kind: 'custom', color: '#123456' })).toBe('Custom')
  })
})

describe('gelFilter', () => {
  it('none leaves the light alone', () => {
    expect(gelFilter(3200, { kind: 'none' })).toEqual({ kelvin: 3200, filter: { r: 1, g: 1, b: 1 } })
    expect(gelTransmission({ kind: 'none' })).toBe(1)
  })
  it('Full CTB on 3200 K gives 5509.6 K and lets through 36%', () => {
    const f = gelFilter(3200, named('ctb-full'))
    expect(f.kelvin).toBeCloseTo(5509.6, 1)
    expect(f.filter).toEqual({ r: 0.36, g: 0.36, b: 0.36 })
    expect(gelTransmission(named('ctb-full'))).toBe(0.36)
  })
  it('Full CTO on 5600 K gives 2962.3 K and lets through 55%', () => {
    const f = gelFilter(5600, named('cto-full'))
    expect(f.kelvin).toBeCloseTo(2962.3, 1)
    expect(gelTransmission(named('cto-full'))).toBe(0.55)
  })
  it('pins every colour-correction gel', () => {
    expect(gelFilter(5600, named('cto-quarter')).kelvin).toBeCloseTo(1e6 / (1e6 / 5600 + 42), 6)
    expect(gelFilter(5600, named('cto-half')).kelvin).toBeCloseTo(1e6 / (1e6 / 5600 + 81), 6)
    expect(gelFilter(3200, named('ctb-quarter')).kelvin).toBeCloseTo(1e6 / (1e6 / 3200 - 30), 6)
    expect(gelFilter(3200, named('ctb-half')).kelvin).toBeCloseTo(1e6 / (1e6 / 3200 - 68), 6)
    expect([0.81, 0.73, 0.55, 0.69, 0.52, 0.36]).toEqual(['cto-quarter', 'cto-half', 'cto-full', 'ctb-quarter', 'ctb-half', 'ctb-full'].map((id) => gelTransmission(named(id as 'cto-full'))))
  })
  it('clamps the shifted temperature to 2000..10000 K', () => {
    expect(gelFilter(2200, named('cto-full')).kelvin).toBe(2000)
    expect(gelFilter(9000, named('ctb-full')).kelvin).toBe(10000)
    // Past infinity (a negative mired) is the hot end too.
    expect(gelFilter(10000, named('ctb-full')).kelvin).toBe(10000)
  })
  it('a colour gel keeps the temperature and filters by its linear colour, whose luminance is its transmission', () => {
    const white = gelFilter(4300, { kind: 'custom', color: '#ffffff' })
    expect(white.kelvin).toBe(4300)
    expect(white.filter).toEqual({ r: 1, g: 1, b: 1 })
    expect(gelTransmission({ kind: 'custom', color: '#ffffff' })).toBe(1)
    expect(gelTransmission({ kind: 'custom', color: '#808080' })).toBeCloseTo(0.2159, 4)
    expect(gelTransmission({ kind: 'custom', color: '#000000' })).toBe(0)
    const red = gelFilter(5600, named('red'))
    expect(red.filter).toEqual(srgbHexToLinear('#e0202a'))
    expect(gelTransmission(named('red'))).toBeCloseTo(lum(srgbHexToLinear('#e0202a')), 12)
    for (const g of GELS) expect(lum(gelFilter(5600, named(g.id)).filter)).toBeCloseTo(gelTransmission(named(g.id)), 12)
  })
  it('reads an upper-case custom colour', () => {
    expect(gelTransmission({ kind: 'custom', color: '#FFFFFF' })).toBe(1)
  })
})

describe('sRGB conversion', () => {
  it('decodes and encodes', () => {
    expect(srgbHexToLinear('#808080').r).toBeCloseTo(0.2158605, 6)
    expect(linearToSrgbHex({ r: 1, g: 0.2158605, b: 0 })).toBe('#ff8000')
    expect(linearToSrgbHex(srgbHexToLinear('#3fd0e0'))).toBe('#3fd0e0')
  })
})

describe('gelTint', () => {
  it('with no gel is the temperature colour at full brightness', () => {
    expect(gelTint(3200, { kind: 'none' })).toEqual(kelvinToLinearRgb(3200))
  })
  it('a dark gel still has a channel at 1', () => {
    const t = gelTint(5600, named('blue'))
    expect(Math.max(t.r, t.g, t.b)).toBeCloseTo(1, 12)
    expect(t.b).toBeGreaterThan(t.r)
    const cto = gelTint(5600, named('cto-full'))
    expect(cto).toEqual(kelvinToLinearRgb(gelFilter(5600, named('cto-full')).kelvin))
  })
  it('a black gel shows the light without it, rather than nothing', () => {
    expect(gelTint(5600, { kind: 'custom', color: '#000000' })).toEqual(kelvinToLinearRgb(5600))
  })
})

describe('gelledLightRgb', () => {
  it('is the luminance-1 colour of the shifted temperature times the filter', () => {
    expect(gelledLightRgb(3200, { kind: 'none' })).toEqual(kelvinToLightRgb(3200))
    const ctb = gelledLightRgb(3200, named('ctb-full'))
    const c = kelvinToLightRgb(gelFilter(3200, named('ctb-full')).kelvin)
    expect(ctb).toEqual({ r: c.r * 0.36, g: c.g * 0.36, b: c.b * 0.36 })
    // A colour-correction gel dims the photometric output exactly by its transmission.
    expect(lum(ctb)).toBeCloseTo(0.36, 12)
    const red = gelledLightRgb(5600, named('red'))
    const f = srgbHexToLinear('#e0202a')
    const w = kelvinToLightRgb(5600)
    expect(red).toEqual({ r: w.r * f.r, g: w.g * f.g, b: w.b * f.b })
    expect(red.r).toBeGreaterThan(red.g * 5)
  })
})

describe('gelSwatchHex', () => {
  it('is a colour gel’s own colour, and for CTO/CTB the hue of the gel itself (what it does to the light’s colour)', () => {
    expect(gelSwatchHex(3200, named('lavender'))).toBe('#b9a6e8')
    expect(gelSwatchHex(3200, { kind: 'custom', color: '#12AB34' })).toBe('#12ab34')
    const from = kelvinToLinearRgb(3200)
    const to = kelvinToLinearRgb(gelFilter(3200, named('ctb-full')).kelvin)
    const ratio = { r: to.r / from.r, g: to.g / from.g, b: to.b / from.b }
    const m = Math.max(ratio.r, ratio.g, ratio.b)
    expect(gelSwatchHex(3200, named('ctb-full'))).toBe(linearToSrgbHex({ r: ratio.r / m, g: ratio.g / m, b: ratio.b / m }))
    // A CTB swatch is blue, a CTO swatch orange, whatever the light's temperature.
    for (const k of [2700, 3200, 5600]) {
      const blue = srgbHexToLinear(gelSwatchHex(k, named('ctb-full'))!)
      expect(blue.b).toBeGreaterThan(blue.r)
      const orange = srgbHexToLinear(gelSwatchHex(k, named('cto-full'))!)
      expect(orange.r).toBeGreaterThan(orange.b)
    }
    expect(gelSwatchHex(3200, { kind: 'none' })).toBeNull()
  })
})

describe('gelOutputFactor', () => {
  it('is the fraction of the light’s photometric output a gel lets through, as rendered', () => {
    expect(gelOutputFactor(3200, { kind: 'none' })).toBeCloseTo(1, 12)
    expect(gelOutputFactor(3200, named('ctb-full'))).toBeCloseTo(0.36, 12)
    expect(gelOutputFactor(5600, named('cto-full'))).toBeCloseTo(0.55, 12)
    expect(gelOutputFactor(4300, { kind: 'custom', color: '#ffffff' })).toBeCloseTo(1, 12)
    expect(gelOutputFactor(4300, { kind: 'custom', color: '#000000' })).toBe(0)
  })
  it('for a colour gel on a coloured light is the luminance of the product, not the gel’s own transmission', () => {
    const red = gelOutputFactor(3200, named('red'))
    expect(red).toBeCloseTo(lum(gelledLightRgb(3200, named('red'))), 12)
    // A tungsten light is rich in red: a red gel passes more of it than of white light, a blue gel less.
    expect(red).toBeGreaterThan(gelTransmission(named('red')))
    expect(red).toBeCloseTo(0.2753, 4)
    expect(gelOutputFactor(3200, named('blue'))).toBeLessThan(gelTransmission(named('blue')))
  })
})

describe('an unknown named gel (validation rejects it; this is the defensive fallback)', () => {
  it('acts as a clear gel and is labelled None', () => {
    const unknown: Gel = { kind: 'named', id: 'cto-double' as GelId }
    expect(gelFilter(3200, unknown)).toEqual({ kelvin: 3200, filter: { r: 1, g: 1, b: 1 } })
    expect(gelTransmission(unknown)).toBe(1)
    expect(gelLabel(unknown)).toBe('None')
    expect(gelOutputFactor(3200, unknown)).toBeCloseTo(1, 12)
  })
})
