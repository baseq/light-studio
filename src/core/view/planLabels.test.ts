import { describe, it, expect } from 'vitest'
import { LABEL_CHAR_PX, LABEL_HEIGHT_PX, labelBox, placeLabels, type LabelRequest } from './planLabels'

const spot = (x: number, y: number, anchor: 'start' | 'middle' | 'end' = 'start') => ({ x, y, anchor })
const req = (key: string, owner: string, text: string, spots: ReturnType<typeof spot>[], keep = false): LabelRequest => ({ key, owner, text, spots, keep })

describe('labelBox', () => {
  it('spans the text from its anchor, about a line high around its baseline', () => {
    const w = 'Camera 1'.length * LABEL_CHAR_PX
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
