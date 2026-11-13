import * as THREE from 'three'
import { describe, expect, it } from 'vitest'
import { FALSE_COLOUR_BANDS, SIGNAL_LUMA_WEIGHTS, type FalseColourBand } from '../../core/optics/falseColour'
import { createDisplayMaterial, DISPLAY_FRAGMENT, FALSE_COLOUR_GLSL, falseColourUniforms, MAX_BANDS } from './display'

describe('falseColourUniforms', () => {
  it('equal the core table: count, ranges and colours, in order, padded to the shader array size', () => {
    const u = falseColourUniforms()
    expect(u.bandCount.value).toBe(FALSE_COLOUR_BANDS.length)
    expect(u.bandRange.value).toHaveLength(MAX_BANDS)
    expect(u.bandColour.value).toHaveLength(MAX_BANDS)
    FALSE_COLOUR_BANDS.forEach((b, i) => {
      expect(u.bandRange.value[i]!.toArray()).toEqual([b.from, b.to])
      expect(u.bandColour.value[i]!.toArray()).toEqual([...b.rgb])
    })
  })

  it('follow the table they are given: a different table gives different uniforms', () => {
    const table: FalseColourBand[] = [
      { name: 'a', fromStops: -Infinity, toStops: -3, from: 0, to: 10, rgb: [1, 0, 0] },
      { name: 'b', fromStops: 1, toStops: Infinity, from: 50, to: 100, rgb: [0, 0, 1] },
    ]
    const u = falseColourUniforms(table)
    expect(u.bandCount.value).toBe(2)
    expect(u.bandRange.value[1]!.toArray()).toEqual([50, 100])
    expect(u.bandColour.value[0]!.toArray()).toEqual([1, 0, 0])
  })

  it('refuses a table longer than the shader holds', () => {
    const many = Array.from({ length: MAX_BANDS + 1 }, (_, i) => ({ name: `${i}`, fromStops: i, toStops: i + 0.5, from: i, to: i + 0.5, rgb: [0, 0, 0] as const }))
    expect(() => falseColourUniforms(many)).toThrow()
  })
})

describe('the display shader', () => {
  it('does not repeat the band table: none of its numbers or colours are written in the GLSL', () => {
    const source = `${DISPLAY_FRAGMENT}\n${FALSE_COLOUR_GLSL}`
    const numbers = new Set<number>()
    for (const b of FALSE_COLOUR_BANDS) {
      // 0, 0.5 and 1 are too common in any shader to look for (the uniforms test above holds the table itself); every other edge and
      // component is.
      for (const v of [b.from, b.to, ...b.rgb]) if (v !== 0 && v !== 0.5 && v !== 1 && v !== 100) numbers.add(v)
    }
    for (const v of numbers) {
      // A number as a literal: not part of a name (vec4) or of a longer number.
      const literal = new RegExp(`(^|[^0-9.A-Za-z_])${String(v).replace('.', '\\.')}(\\.0*)?([^0-9A-Za-z_.]|$)`)
      expect(source, `${v}`).not.toMatch(literal)
    }
  })

  it("uses three's own tone-mapping chunk (ACES Filmic is not retyped), with the camera's exposure as its own uniform", () => {
    expect(DISPLAY_FRAGMENT).toContain('#include <tonemapping_pars_fragment>')
    expect(DISPLAY_FRAGMENT).toContain('ACESFilmicToneMapping(')
    expect(DISPLAY_FRAGMENT).not.toContain('RRTAndODTFit')
    expect(DISPLAY_FRAGMENT).not.toMatch(/0\.59719|0\.0245786/)
  })

  it('one material per variant: three adds no tone mapping or colour conversion of its own, the luma weights and table are uniforms', () => {
    for (const dof of [false, true]) {
      const m = createDisplayMaterial(dof)
      expect(m.toneMapped).toBe(false)
      expect(m.uniforms.exposure).toBeDefined()
      expect(m.uniforms.falseColour!.value).toBe(false)
      expect((m.uniforms.lumaWeights!.value as THREE.Vector3).toArray()).toEqual([...SIGNAL_LUMA_WEIGHTS])
      expect(m.uniforms.bandCount!.value).toBe(FALSE_COLOUR_BANDS.length)
      expect('DEPTH_OF_FIELD' in m.defines).toBe(dof)
      m.dispose()
    }
  })
})
