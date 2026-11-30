import { describe, expect, it } from 'vitest'
import { angleTracker, CENTRE_DEAD_ZONE_PX, dragScaler, FINE_FACTOR, formatDragReadout, snapRelative, sweptAngle, TURN_GAIN } from './fineDrag'

const deg = (d: number) => (d * Math.PI) / 180

describe('the drag constants', () => {
  it('are a tenth for Fine, a 1:1 turn and an 8 px dead zone', () => {
    expect(FINE_FACTOR).toBe(0.1)
    expect(TURN_GAIN).toBe(1)
    expect(CENTRE_DEAD_ZONE_PX).toBe(8)
  })
})

describe('dragScaler', () => {
  it('scales by a tenth while Fine is on and re-bases at each toggle, so the value never jumps', () => {
    const s = dragScaler()
    expect(s.apply(10, false)).toBeCloseTo(10, 9)
    expect(s.apply(12, true)).toBeCloseTo(10.2, 9)
    expect(s.apply(22, true)).toBeCloseTo(11.2, 9)
    expect(s.apply(23, false)).toBeCloseTo(12.2, 9)
  })
  it('a drag with Fine on from the start is a tenth of the raw change', () => {
    const s = dragScaler()
    expect(s.apply(5, true)).toBeCloseTo(0.5, 9)
    expect(s.apply(-5, true)).toBeCloseTo(-0.5, 9)
  })
  it('reset starts a new drag from zero', () => {
    const s = dragScaler()
    s.apply(10, false)
    s.apply(20, true)
    s.reset()
    expect(s.apply(3, false)).toBeCloseTo(3, 9)
  })
})

describe('snapRelative', () => {
  it('steps from the start, not to a world grid', () => {
    // The brief's "snapRelative(1.23, 0.07, 0.1) → 1.23" contradicts its own formula and its 0.06 → 1.33 (0.7 of a step rounds up):
    // under a half step stays, from a half step goes on.
    expect(snapRelative(1.23, 0.04, 0.1)).toBe(1.23)
    expect(snapRelative(1.23, 0.07, 0.1)).toBe(1.33)
    expect(snapRelative(1.23, 0.06, 0.1)).toBe(1.33)
    expect(snapRelative(1.23, -0.16, 0.1)).toBe(1.03)
  })
  it('follows the change exactly with no step', () => {
    expect(snapRelative(1.23, 0.06, null)).toBe(1.29)
  })
})

describe('sweptAngle', () => {
  it('is counter-clockwise on screen positive (screen y down: up is counter-clockwise from the right)', () => {
    expect(sweptAngle({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: -1 })).toBeCloseTo(Math.PI / 2, 9)
    expect(sweptAngle({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: 0, y: 1 })).toBeCloseTo(-Math.PI / 2, 9)
  })
  it('lies in (−π, π]', () => {
    const a = sweptAngle({ x: 0, y: 0 }, { x: -1, y: 0.001 }, { x: -1, y: -0.001 })
    expect(Math.abs(a)).toBeLessThan(0.01)
    expect(sweptAngle({ x: 0, y: 0 }, { x: 1, y: 0 }, { x: -1, y: 0 })).toBeCloseTo(Math.PI, 9)
  })
})

describe('angleTracker', () => {
  const centre = { x: 100, y: 100 }
  const on = (a: number, r = 50) => ({ x: centre.x + r * Math.cos(a), y: centre.y - r * Math.sin(a) })
  it('totals a full circle in 16 steps as 2π, with no jump at ±π', () => {
    const t = angleTracker(centre, on(0))
    let total = 0
    let prev = 0
    for (let i = 1; i <= 16; i++) {
      total = t.move(on((i * 2 * Math.PI) / 16))
      expect(total - prev).toBeCloseTo((2 * Math.PI) / 16, 9)
      prev = total
    }
    expect(total).toBeCloseTo(2 * Math.PI, 9)
  })
  it('goes on past a full circle, both ways', () => {
    const t = angleTracker(centre, on(0))
    let total = 0
    for (let i = 1; i <= 24; i++) total = t.move(on((-i * 2 * Math.PI) / 16))
    expect(total).toBeCloseTo(-3 * Math.PI, 9)
  })
  it('adds nothing for a move within 8 px of the centre', () => {
    const t = angleTracker(centre, on(0))
    expect(t.move(on(deg(30)))).toBeCloseTo(deg(30), 9)
    expect(t.move({ x: centre.x + 3, y: centre.y + 7 })).toBeCloseTo(deg(30), 9)
    // Out again: counted from the last point outside the dead zone.
    expect(t.move(on(deg(60)))).toBeCloseTo(deg(60), 9)
  })
  it('a start within the dead zone counts from the first point outside it', () => {
    const t = angleTracker(centre, { x: centre.x + 2, y: centre.y })
    expect(t.move(on(deg(90)))).toBe(0)
    expect(t.move(on(deg(100)))).toBeCloseTo(deg(10), 9)
  })
})

describe('formatDragReadout', () => {
  const move = (x: number, y: number, z: number) => ({ kind: 'move' as const, delta: { x, y, z } })
  it('a single-axis move reads the distance along that axis, in units for its size', () => {
    expect(formatDragReadout(move(0.12, 0, 0), false, false)).toBe('+12 cm along X')
    expect(formatDragReadout(move(0.012, 0, 0), false, false)).toBe('+1.2 cm along X')
    expect(formatDragReadout(move(1.234, 0, 0), false, false)).toBe('+1.23 m along X')
    expect(formatDragReadout(move(0, -0.5, 0), false, false)).toBe('−50 cm along Y')
    expect(formatDragReadout(move(0, 0, 0.099), false, false)).toBe('+9.9 cm along Z')
    // Whole centimetres below 10 cm drop the ".0" (the brief's "Z −4 cm").
    expect(formatDragReadout(move(0.04, 0, 0), false, false)).toBe('+4 cm along X')
  })
  it('a multi-axis move lists its non-zero axes', () => {
    expect(formatDragReadout(move(0.12, 0, -0.04), false, false)).toBe('X +12 cm · Z −4 cm')
  })
  it('a turn reads degrees with one decimal', () => {
    expect(formatDragReadout({ kind: 'turn', radians: deg(3.5) }, false, false)).toBe('+3.5°')
    expect(formatDragReadout({ kind: 'turn', radians: deg(-90) }, false, false)).toBe('−90.0°')
  })
  it('no change reads zero, never minus zero', () => {
    expect(formatDragReadout(move(0, 0, 0), false, false)).toBe('+0 cm')
    expect(formatDragReadout({ kind: 'turn', radians: -1e-9 }, false, false)).toBe('+0.0°')
  })
  it('appends Fine and Snap when on', () => {
    expect(formatDragReadout(move(0.12, 0, 0), true, true)).toBe('+12 cm along X · Fine · Snap')
    expect(formatDragReadout({ kind: 'turn', radians: deg(3.5) }, true, false)).toBe('+3.5° · Fine')
    expect(formatDragReadout({ kind: 'turn', radians: deg(3.5) }, false, true)).toBe('+3.5° · Snap')
  })
})
