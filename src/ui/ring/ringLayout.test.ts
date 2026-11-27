import { ringLayout } from './ringLayout'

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
