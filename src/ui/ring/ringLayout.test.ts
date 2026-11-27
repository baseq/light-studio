import { ringBesideButton, ringLayout } from './ringLayout'

const area = { x: 100, y: 50, width: 1000, height: 700 }

it('spaces the items evenly at the radius, clockwise from straight above the centre', () => {
  const c = { x: 600, y: 400 }
  const { centre, positions } = ringLayout(8, c, area, 120)
  expect(positions).toHaveLength(8)
  for (const p of positions) expect(Math.hypot(p.x - centre.x, p.y - centre.y)).toBeCloseTo(120, 9)
  expect(positions[0]!.x).toBeCloseTo(600, 9)
  expect(positions[0]!.y).toBeCloseTo(280, 9)
  // Clockwise on the page (y down): the second item is up and to the right, the third straight to the right.
  expect(positions[1]!.x).toBeCloseTo(600 + 120 * Math.SQRT1_2, 9)
  expect(positions[1]!.y).toBeCloseTo(400 - 120 * Math.SQRT1_2, 9)
  expect(positions[2]!.x).toBeCloseTo(720, 9)
  expect(positions[2]!.y).toBeCloseTo(400, 9)
})

it('moves a centre near the left edge inwards, so a circle of the radius plus 32 lies inside the area', () => {
  const { centre } = ringLayout(8, { x: area.x + 20, y: 400 }, area, 120)
  expect(centre).toEqual({ x: area.x + 152, y: 400 })
})

it('moves a centre near the other edges inwards too', () => {
  expect(ringLayout(8, { x: area.x + area.width - 5, y: area.y + 3 }, area, 120).centre).toEqual({ x: area.x + area.width - 152, y: area.y + 152 })
  expect(ringLayout(8, { x: 600, y: area.y + area.height + 40 }, area, 120).centre).toEqual({ x: 600, y: area.y + area.height - 152 })
})

it('leaves a centre in the middle of the area where it is', () => {
  const c = { x: area.x + area.width / 2, y: area.y + area.height / 2 }
  expect(ringLayout(8, c, area, 120).centre).toEqual(c)
})

it('centres the ring in an area too small to hold it', () => {
  const small = { x: 0, y: 0, width: 200, height: 1000 }
  expect(ringLayout(4, { x: 10, y: 500 }, small, 120).centre).toEqual({ x: 100, y: 500 })
})

describe('ringBesideButton: the "+" button’s ring, beside the button', () => {
  const R = 120
  const reach = R + 32
  /** The shortest distance from a point to a rectangle (0 inside it). */
  const toRect = (p: { x: number; y: number }, r: { x: number; y: number; width: number; height: number }) =>
    Math.hypot(Math.max(r.x - p.x, 0, p.x - (r.x + r.width)), Math.max(r.y - p.y, 0, p.y - (r.y + r.height)))
  const inside = (c: { x: number; y: number }, a: typeof area) => c.x - reach >= a.x - 1e-9 && c.x + reach <= a.x + a.width + 1e-9 && c.y - reach >= a.y - 1e-9 && c.y + reach <= a.y + a.height + 1e-9

  it('in the bottom right corner: up and to the left of the button, every item 16 px clear of it, the whole ring just clear of it', () => {
    const scene = { x: 0, y: 70, width: 1194, height: 834 - 70 }
    const button = { x: 1194 - 16 - 56, y: 834 - 16 - 56, width: 56, height: 56 }
    const c = ringBesideButton(8, R, button, scene)
    expect(c.x).toBeLessThan(button.x)
    expect(c.y).toBeLessThan(button.y)
    expect(inside(c, scene)).toBe(true)
    const { positions } = ringLayout(8, c, scene, R)
    for (const p of positions) expect(toRect(p, button) - 32).toBeGreaterThanOrEqual(16)
    // Beside it, not far off: the ring's edge 16 to 20 px from the button.
    expect(toRect(c, button) - reach).toBeGreaterThanOrEqual(16)
    expect(toRect(c, button) - reach).toBeLessThanOrEqual(20)
  })
  it('left of an open drawer the same way (the area ends at the drawer)', () => {
    const scene = { x: 0, y: 70, width: 814, height: 764 }
    const button = { x: 814 - 16 - 56, y: 834 - 16 - 56, width: 56, height: 56 }
    const c = ringBesideButton(10, R, button, scene)
    expect(inside(c, scene)).toBe(true)
    expect(toRect(c, button) - reach).toBeGreaterThanOrEqual(16)
  })
  it('in an area too short for the ring above the button, it goes to the left of it instead', () => {
    const scene = { x: 0, y: 70, width: 1194, height: 340 }
    const button = { x: 1194 - 16 - 56, y: 70 + 340 - 16 - 56, width: 56, height: 56 }
    const c = ringBesideButton(8, R, button, scene)
    expect(inside(c, scene)).toBe(true)
    expect(toRect(c, button) - reach).toBeGreaterThanOrEqual(16)
    expect(c.x).toBeLessThan(button.x)
  })
  it('where nothing fits, the ring still lies inside the area', () => {
    const scene = { x: 0, y: 0, width: 320, height: 320 }
    const button = { x: 248, y: 248, width: 56, height: 56 }
    const c = ringBesideButton(8, R, button, scene)
    expect(Number.isFinite(c.x) && Number.isFinite(c.y)).toBe(true)
    expect(c).toEqual(ringLayout(8, c, scene, R).centre)
  })
})
