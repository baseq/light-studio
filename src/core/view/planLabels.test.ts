import { describe, it, expect } from 'vitest'
import { LABEL_HEIGHT_PX, labelBox, labelTextPx, nameSpots, placeLabels, type LabelRequest } from './planLabels'

const spot = (x: number, y: number, anchor: 'start' | 'middle' | 'end' = 'start') => ({ x, y, anchor })
const req = (key: string, owner: string, text: string, spots: ReturnType<typeof spot>[], keep = false): LabelRequest => ({ key, owner, text, spots, keep })

describe('labelBox', () => {
  it('spans the text from its anchor, about a line high around its baseline', () => {
    const w = labelTextPx('Camera 1')
    expect(labelBox(spot(100, 50, 'start'), 'Camera 1')).toMatchObject({ x: 100, width: w, height: LABEL_HEIGHT_PX })
    expect(labelBox(spot(100, 50, 'end'), 'Camera 1').x).toBeCloseTo(100 - w, 9)
    expect(labelBox(spot(100, 50, 'middle'), 'Camera 1').x).toBeCloseTo(100 - w / 2, 9)
    const b = labelBox(spot(100, 50), 'x')
    expect(b.y).toBeLessThan(50)
    expect(b.y + b.height).toBeGreaterThan(50)
  })
})

describe('placeLabels', () => {
  it('puts each label at its first spot when nothing is in the way', () => {
    const out = placeLabels([req('a', 'A', 'Spot 1', [spot(0, 0)]), req('b', 'B', 'Spot 2', [spot(0, 100)])], [])
    expect(out.get('a')).toEqual(spot(0, 0))
    expect(out.get('b')).toEqual(spot(0, 100))
  })
  it('a label that would cover one already placed takes its next free spot', () => {
    const out = placeLabels([req('a', 'A', 'Camera 2', [spot(0, 0)]), req('b', 'B', 'Camera 3', [spot(10, 4), spot(10, 40)])], [])
    expect(out.get('b')).toEqual(spot(10, 40))
  })
  it('a label with no free spot is left out', () => {
    const out = placeLabels([req('a', 'A', 'Camera 2', [spot(0, 0)]), req('b', 'B', 'Camera 3', [spot(10, 4), spot(0, 2)])], [])
    expect(out.get('b')).toBeNull()
  })
  it('a kept label (the selection’s) is never left out: at its first spot when none is free', () => {
    const out = placeLabels([req('a', 'A', 'Camera 2', [spot(0, 0)]), req('b', 'B', 'Camera 3', [spot(10, 4), spot(0, 2)], true)], [])
    expect(out.get('b')).toEqual(spot(10, 4))
  })
  it('keeps clear of other objects’ symbols, but not of its own', () => {
    const symbols = [
      { owner: 'A', box: { x: -15, y: -15, width: 30, height: 30 } },
      { owner: 'B', box: { x: 100, y: -15, width: 30, height: 30 } },
    ]
    const out = placeLabels([req('a', 'A', 'Key', [spot(0, 4), spot(0, 60)]), req('b', 'B', 'Fill', [spot(-10, -15), spot(90, 60)])], symbols)
    expect(out.get('a')).toEqual(spot(0, 4))
    expect(out.get('b')).toEqual(spot(90, 60))
  })
  it('places in the order given: an earlier label keeps its spot, a later one moves', () => {
    const out = placeLabels([req('b', 'B', 'Camera 3', [spot(10, 4), spot(10, 40)]), req('a', 'A', 'Camera 2', [spot(0, 0), spot(0, 80)])], [])
    expect(out.get('b')).toEqual(spot(10, 4))
    expect(out.get('a')).toEqual(spot(0, 80))
  })
})

describe('labelTextPx (old minor F1)', () => {
  it('counts a character by its kind: capitals and the widest letters wider, narrow letters and spaces narrower', () => {
    expect(labelTextPx('KEY LIGHT')).toBeGreaterThan(labelTextPx('key light'))
    expect(labelTextPx('MW')).toBeGreaterThan(labelTextPx('KE'))
    expect(labelTextPx('iiii')).toBeLessThan(labelTextPx('aaaa'))
    expect(labelTextPx('a b')).toBeLessThan(labelTextPx('abb'))
  })
  it('is never narrower than 12 px semibold capitals are drawn (about 8 px each, M and W about 11)', () => {
    expect(labelTextPx('KEY')).toBeGreaterThanOrEqual(3 * 8)
    expect(labelTextPx('MW')).toBeGreaterThanOrEqual(2 * 11)
  })
})

describe('nameSpots (old minor F1)', () => {
  const slots = (facing?: { x: number; y: number }) => nameSpots({ x: 0, y: 0 }, facing).map((s) => s.slot)
  it('with no heading: right, left, above, below', () => {
    expect(slots()).toEqual(['right', 'left', 'above', 'below'])
  })
  it('never on the side its symbol faces (within 45° of the heading on screen): a name never covers its own beam', () => {
    expect(slots({ x: 1, y: 0 })).toEqual(['left', 'above', 'below'])
    expect(slots({ x: -1, y: 0 })).toEqual(['right', 'above', 'below'])
    expect(slots({ x: 0, y: 1 })).toEqual(['right', 'left', 'above'])
    expect(slots({ x: 0, y: -1 })).toEqual(['right', 'left', 'below'])
    expect(slots({ x: Math.SQRT1_2, y: Math.SQRT1_2 })).toEqual(['left', 'above'])
  })
})

describe('placeLabels keeps a label where it was (old minor F1)', () => {
  const at = (x: number, y: number, slot: string) => ({ x, y, anchor: 'start' as const, slot })
  it('goes back to the slot it had last when that is still free, over an earlier free spot', () => {
    const r = req('a', 'A', 'Key', [at(0, 0, 'right'), at(0, 50, 'below')])
    expect(placeLabels([r], [], new Map([['a', 'below']])).get('a')).toEqual(at(0, 50, 'below'))
  })
  it('takes its first free spot when its last slot is taken or no longer offered', () => {
    const r = req('a', 'A', 'Key', [at(0, 0, 'right'), at(0, 50, 'below')])
    const blocker = req('b', 'B', 'Fill', [at(0, 50, 'right')])
    expect(placeLabels([blocker, r], [], new Map([['a', 'below']])).get('a')).toEqual(at(0, 0, 'right'))
    expect(placeLabels([r], [], new Map([['a', 'left']])).get('a')).toEqual(at(0, 0, 'right'))
  })
})

describe('a kept label with no free spot stays in its last slot (round F review)', () => {
  it('does not jump to its first spot while every spot is taken', () => {
    const at = (x: number, y: number, slot: string) => ({ x, y, anchor: 'start' as const, slot })
    const blockers = [req('b', 'B', 'Fill', [at(0, 0, 'x')]), req('c', 'C', 'Rim', [at(0, 50, 'x')])]
    const kept = req('a', 'A', 'Key', [at(0, 0, 'right'), at(0, 50, 'left')], true)
    expect(placeLabels([...blockers, kept], [], new Map([['a', 'left']])).get('a')).toEqual(at(0, 50, 'left'))
  })
})
