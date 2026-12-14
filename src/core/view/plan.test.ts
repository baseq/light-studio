import { describe, expect, it } from 'vitest'
import {
  boundsFloorBox,
  diffusionFan,
  FAN_SPREAD_DEG,
  planBoundsRect,
  segmentDistance,
  boxGap,
  clampPlanZoom,
  convexHull,
  directionOfYaw,
  fitPlan,
  fitPlanAround,
  planFitTarget,
  planViewShows,
  type FloorBox,
  MAX_PLAN_MPP,
  MIN_PLAN_MPP,
  planFrustum,
  planToScreen,
  planViewAbout,
  planViewForPinch,
  planViewForWheel,
  planWedge,
  movedOnPlan,
  scaleBarLength,
  screenToPlan,
  turnedOnPlan,
  yawFromHandle,
  type PlanView,
} from './plan'
import { angleTracker, dragScaler } from '../math/fineDrag'

/** A small deterministic generator (mulberry32), so the "random" points are the same on every run. */
function random(seed: number): () => number {
  let a = seed >>> 0
  return () => {
    a = (a + 0x6d2b79f5) >>> 0
    let t = a
    t = Math.imul(t ^ (t >>> 15), t | 1)
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61)
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

const rect = { x: 0, y: 0, width: 800, height: 600 }

describe('planToScreen and screenToPlan', () => {
  it('are exact inverses for random points and views', () => {
    const r = random(7)
    for (let i = 0; i < 200; i++) {
      const view: PlanView = { centre: { x: (r() - 0.5) * 40, z: (r() - 0.5) * 40 }, metresPerPixel: MIN_PLAN_MPP + r() * (MAX_PLAN_MPP - MIN_PLAN_MPP) }
      const box = { x: r() * 300, y: r() * 200, width: 200 + r() * 1200, height: 200 + r() * 900 }
      const p = { x: (r() - 0.5) * 60, z: (r() - 0.5) * 60 }
      const back = screenToPlan(view, box, planToScreen(view, box, p))
      expect(Math.abs(back.x - p.x)).toBeLessThan(1e-9)
      expect(Math.abs(back.z - p.z)).toBeLessThan(1e-9)
      const s = { x: box.x + r() * box.width, y: box.y + r() * box.height }
      const again = planToScreen(view, box, screenToPlan(view, box, s))
      expect(Math.abs(again.x - s.x)).toBeLessThan(1e-9)
      expect(Math.abs(again.y - s.y)).toBeLessThan(1e-9)
    }
  })
  it('puts +X to the right and +Z down the screen, the centre in the middle of the rectangle', () => {
    const view: PlanView = { centre: { x: 1, z: 2 }, metresPerPixel: 0.01 }
    const r = { x: 100, y: 50, width: 800, height: 600 }
    expect(planToScreen(view, r, { x: 1, z: 2 })).toEqual({ x: 500, y: 350 })
    expect(planToScreen(view, r, { x: 2, z: 2 })).toEqual({ x: 600, y: 350 })
    expect(planToScreen(view, r, { x: 1, z: 3 })).toEqual({ x: 500, y: 450 })
  })
})

describe('fitPlan', () => {
  it('fits one 2 m box in 800 x 600 so that it spans 600 - 96 px (the height binds), centred', () => {
    const v = fitPlan([{ minX: 3, maxX: 5, minZ: -1, maxZ: 1 }], rect)
    expect(v.centre).toEqual({ x: 4, z: 0 })
    expect(v.metresPerPixel).toBeCloseTo(2 / 504, 12)
    const a = planToScreen(v, rect, { x: 3, z: -1 })
    const b = planToScreen(v, rect, { x: 5, z: 1 })
    expect(b.y - a.y).toBeCloseTo(504, 9)
    expect(b.x - a.x).toBeCloseTo(504, 9)
  })
  it('lets the width bind for a wide scene', () => {
    const v = fitPlan([{ minX: 0, maxX: 10, minZ: 0, maxZ: 1 }], rect)
    expect(v.metresPerPixel).toBeCloseTo(10 / (800 - 96), 12)
  })
  it('takes the union of several boxes', () => {
    const v = fitPlan(
      [
        { minX: -2, maxX: -1, minZ: 0, maxZ: 1 },
        { minX: 3, maxX: 4, minZ: 2, maxZ: 3 },
      ],
      rect,
    )
    expect(v.centre).toEqual({ x: 1, z: 1.5 })
    expect(v.metresPerPixel).toBeCloseTo(6 / 704, 12)
  })
  it('an empty scene gives a 10 m wide view centred on the origin', () => {
    const v = fitPlan([], rect)
    expect(v.centre).toEqual({ x: 0, z: 0 })
    expect(v.metresPerPixel * rect.width).toBeCloseTo(10, 12)
  })
  it('a scene of one point (a lone light) gives a 10 m wide view centred on it', () => {
    const v = fitPlan([{ minX: 2, maxX: 2, minZ: 3, maxZ: 3 }], rect)
    expect(v.centre).toEqual({ x: 2, z: 3 })
    expect(v.metresPerPixel * rect.width).toBeCloseTo(10, 12)
  })
  it('keeps the zoom within its limits', () => {
    expect(fitPlan([{ minX: 0, maxX: 0.01, minZ: 0, maxZ: 0.01 }], rect).metresPerPixel).toBe(MIN_PLAN_MPP)
    expect(fitPlan([{ minX: 0, maxX: 1000, minZ: 0, maxZ: 1 }], rect).metresPerPixel).toBe(MAX_PLAN_MPP)
  })
})

describe('clampPlanZoom', () => {
  it('holds metres per pixel between 0.002 and 0.2', () => {
    expect(MIN_PLAN_MPP).toBe(0.002)
    expect(MAX_PLAN_MPP).toBe(0.2)
    expect(clampPlanZoom(0.0001)).toBe(0.002)
    expect(clampPlanZoom(0.05)).toBe(0.05)
    expect(clampPlanZoom(3)).toBe(0.2)
  })
})

describe('planViewAbout', () => {
  it('puts the world point under the screen point at the new zoom', () => {
    const v: PlanView = { centre: { x: 1, z: -2 }, metresPerPixel: 0.02 }
    const world = { x: 3.3, z: 0.7 }
    const at = { x: 123.5, y: 456.25 }
    const next = planViewAbout(rect, at, world, 0.005)
    expect(next.metresPerPixel).toBe(0.005)
    const s = planToScreen(next, rect, world)
    expect(s.x).toBeCloseTo(at.x, 9)
    expect(s.y).toBeCloseTo(at.y, 9)
    // The zoom is clamped, and the point still stays under the finger.
    const far = planViewAbout(rect, at, world, 5)
    expect(far.metresPerPixel).toBe(MAX_PLAN_MPP)
    expect(planToScreen(far, rect, world).x).toBeCloseTo(at.x, 9)
    expect(v.metresPerPixel).toBe(0.02)
  })
})

describe('yawFromHandle', () => {
  const c = { x: 1, z: 2 }
  it('is -pi/2 for a handle due east (+X), 0 due north (-Z), pi/2 due west, pi due south', () => {
    expect(yawFromHandle(c, { x: 3, z: 2 })).toBeCloseTo(-Math.PI / 2, 12)
    expect(yawFromHandle(c, { x: 1, z: 0 })).toBeCloseTo(0, 12)
    expect(yawFromHandle(c, { x: -1, z: 2 })).toBeCloseTo(Math.PI / 2, 12)
    expect(Math.abs(yawFromHandle(c, { x: 1, z: 4 }))).toBeCloseTo(Math.PI, 12)
  })
  it('is continuous with where the handle is drawn: R_y(yaw) applied to (0, 0, -1) points at the handle', () => {
    for (const deg of [-170, -95, -30, 0, 10, 60, 135, 179]) {
      const yaw = (deg * Math.PI) / 180
      const d = directionOfYaw(yaw)
      expect(d.x).toBeCloseTo(-Math.sin(yaw), 12)
      expect(d.z).toBeCloseTo(-Math.cos(yaw), 12)
      expect(yawFromHandle(c, { x: c.x + 2 * d.x, z: c.z + 2 * d.z })).toBeCloseTo(yaw, 12)
    }
  })
  it('gives 0 for a handle on the centre (no direction), never NaN', () => {
    expect(yawFromHandle(c, c)).toBe(0)
  })
})

describe('scaleBarLength', () => {
  it('is 1 m at 100 px for 0.01 m per pixel within 150 px', () => {
    expect(scaleBarLength(0.01, 150)).toEqual({ metres: 1, px: 100 })
  })
  it('picks the longest 1, 2 or 5 x 10^n metres that fits', () => {
    expect(scaleBarLength(0.01, 250)).toEqual({ metres: 2, px: 200 })
    expect(scaleBarLength(0.01, 520)).toEqual({ metres: 5, px: 500 })
    const small = scaleBarLength(0.002, 150)
    expect(small.metres).toBeCloseTo(0.2, 12)
    expect(small.px).toBeCloseTo(100, 9)
    const big = scaleBarLength(0.2, 150)
    expect(big.metres).toBe(20)
    expect(big.px).toBeCloseTo(100, 9)
  })
})

describe('boxGap', () => {
  it('is the gap between two floor boxes, with the nearest points', () => {
    const g = boxGap({ minX: 0, maxX: 1, minZ: 0, maxZ: 1 }, { minX: 3, maxX: 4, minZ: 0.5, maxZ: 2 })
    expect(g.distance).toBeCloseTo(2, 12)
    expect(g.from).toEqual({ x: 1, z: 0.75 })
    expect(g.to).toEqual({ x: 3, z: 0.75 })
  })
  it('measures corner to corner diagonally, and 0 for overlapping boxes', () => {
    expect(boxGap({ minX: 0, maxX: 1, minZ: 0, maxZ: 1 }, { minX: 4, maxX: 5, minZ: 5, maxZ: 6 }).distance).toBeCloseTo(5, 12)
    expect(boxGap({ minX: 0, maxX: 2, minZ: 0, maxZ: 2 }, { minX: 1, maxX: 3, minZ: 1, maxZ: 3 }).distance).toBe(0)
  })
  it('works for points (lights and cameras)', () => {
    expect(boxGap({ minX: 0, maxX: 0, minZ: 0, maxZ: 0 }, { minX: 3, maxX: 3, minZ: 4, maxZ: 4 }).distance).toBeCloseTo(5, 12)
  })
})

describe('convexHull', () => {
  it('keeps the outer points of a rotated square, counter-clockwise, without the inner ones', () => {
    const h = convexHull([
      { x: 0, z: -1 },
      { x: 1, z: 0 },
      { x: 0, z: 1 },
      { x: -1, z: 0 },
      { x: 0, z: 0 },
      { x: 0.2, z: 0.1 },
      { x: 1, z: 0 },
    ])
    expect(h).toHaveLength(4)
    expect(h).toEqual(expect.arrayContaining([{ x: 0, z: -1 }, { x: 1, z: 0 }, { x: 0, z: 1 }, { x: -1, z: 0 }]))
  })
})

describe('planFrustum', () => {
  it('spans the rectangle at the zoom, about the camera', () => {
    expect(planFrustum({ centre: { x: 5, z: 5 }, metresPerPixel: 0.01 }, 800, 600)).toEqual({ left: -4, right: 4, top: 3, bottom: -3 })
  })
})

describe('planWedge', () => {
  it('opens symmetrically about the heading, by the field of view', () => {
    const fov = (39.6 * Math.PI) / 180
    const w = planWedge({ x: 0, z: 0 }, -Math.PI / 2, fov, 2)
    // Heading east: the edges are 19.8° either side of +X.
    expect(Math.atan2(-w.left.z, w.left.x)).toBeCloseTo(fov / 2, 12)
    expect(Math.atan2(-w.right.z, w.right.x)).toBeCloseTo(-fov / 2, 12)
    expect(Math.hypot(w.left.x, w.left.z)).toBeCloseTo(2, 12)
  })
})

describe('planViewForPinch', () => {
  it('keeps the floor point under the fingers\' first midpoint under their midpoint, zoomed by the change in their spread', () => {
    const start: PlanView = { centre: { x: 2, z: -1 }, metresPerPixel: 0.02 }
    const a0 = { x: 300, y: 300 }
    const b0 = { x: 400, y: 340 }
    const a = { x: 250, y: 290 }
    const b = { x: 490, y: 390 }
    const v = planViewForPinch(rect, start, a0, b0, a, b)
    const spread0 = Math.hypot(b0.x - a0.x, b0.y - a0.y)
    const spread = Math.hypot(b.x - a.x, b.y - a.y)
    expect(v.metresPerPixel).toBeCloseTo((0.02 * spread0) / spread, 12)
    const world = screenToPlan(start, rect, { x: (a0.x + b0.x) / 2, y: (a0.y + b0.y) / 2 })
    const s = planToScreen(v, rect, world)
    expect(s.x).toBeCloseTo((a.x + b.x) / 2, 9)
    expect(s.y).toBeCloseTo((a.y + b.y) / 2, 9)
  })
  it('fingers that meet change nothing (no division by zero)', () => {
    const start: PlanView = { centre: { x: 0, z: 0 }, metresPerPixel: 0.02 }
    const p = { x: 10, y: 10 }
    expect(planViewForPinch(rect, start, p, p, p, p).metresPerPixel).toBe(0.02)
  })
})

describe('planViewForWheel', () => {
  it('zooms out for a wheel turned towards the user, in for one turned away, about the cursor', () => {
    const v: PlanView = { centre: { x: 0, z: 0 }, metresPerPixel: 0.02 }
    const at = { x: 100, y: 500 }
    const world = screenToPlan(v, rect, at)
    const out = planViewForWheel(rect, v, at, 100)
    const back = planViewForWheel(rect, out, at, -100)
    expect(out.metresPerPixel).toBeGreaterThan(0.02)
    expect(back.metresPerPixel).toBeCloseTo(0.02, 12)
    const s = planToScreen(out, rect, world)
    expect(s.x).toBeCloseTo(at.x, 9)
    expect(s.y).toBeCloseTo(at.y, 9)
  })
})

describe('movedOnPlan', () => {
  const scale = () => ({ x: dragScaler(), z: dragScaler() })
  const plain = () => ({ snapStep: null, scale: scale(), fine: false })
  it('moves by the pointer’s travel times the zoom, exactly', () => {
    const p = movedOnPlan({ x: 1, z: 2 }, { x: 300, y: 200 }, { x: 400, y: 200 }, 0.004, plain())
    expect(p.x).toBe(1 + 100 * 0.004)
    expect(p.z).toBe(2)
  })
  it('a 100 px drag at 0.01 m/px moves 1 m; with Fine, 0.1 m', () => {
    expect(movedOnPlan({ x: 0, z: 0 }, { x: 0, y: 0 }, { x: 100, y: 0 }, 0.01, plain()).x).toBeCloseTo(1, 12)
    const p = movedOnPlan({ x: 0, z: 0 }, { x: 0, y: 0 }, { x: 100, y: 100 }, 0.01, { snapStep: null, scale: scale(), fine: true })
    expect(p.x).toBeCloseTo(0.1, 12)
    expect(p.z).toBeCloseTo(0.1, 12)
  })
  it('Fine turned on mid-drag continues from where the object is (no jump)', () => {
    const opts = { snapStep: null, scale: scale(), fine: false }
    expect(movedOnPlan({ x: 0, z: 0 }, { x: 0, y: 0 }, { x: 50, y: 0 }, 0.01, opts).x).toBeCloseTo(0.5, 12)
    opts.fine = true
    expect(movedOnPlan({ x: 0, z: 0 }, { x: 0, y: 0 }, { x: 50, y: 0 }, 0.01, opts).x).toBeCloseTo(0.5, 12)
    expect(movedOnPlan({ x: 0, z: 0 }, { x: 0, y: 0 }, { x: 150, y: 0 }, 0.01, opts).x).toBeCloseTo(0.6, 12)
  })
  it('snaps in steps of the move step from the start, not to a grid: 1.23 dragged 0.37 m at 0.1 is 1.63 (not 1.6)', () => {
    const p = movedOnPlan({ x: 1.23, z: 0.5 }, { x: 0, y: 0 }, { x: 37, y: 0 }, 0.01, { snapStep: 0.1, scale: scale(), fine: false })
    expect(p.x).toBe(1.63)
    expect(p.z).toBe(0.5)
    expect(movedOnPlan({ x: 1, z: 2 }, { x: 0, y: 0 }, { x: 33, y: -12 }, 0.01, { snapStep: 0.25, scale: scale(), fine: false })).toEqual({ x: 1.25, z: 2 })
  })
})

describe('turnedOnPlan (the rotate handle)', () => {
  const deg = (d: number) => (d * Math.PI) / 180
  const plain = (fine = false, snapStep: number | null = null) => ({ snapStep, scale: dragScaler(), fine })
  it('a 90° sweep turns the yaw by 90°; with Fine, 9°', () => {
    expect(turnedOnPlan(0, deg(90), plain()).yaw).toBeCloseTo(deg(90), 12)
    expect(turnedOnPlan(deg(10), deg(-90), plain()).yaw).toBeCloseTo(deg(-80), 12)
    const fine = turnedOnPlan(0, deg(90), plain(true))
    expect(fine.yaw).toBeCloseTo(deg(9), 12)
    expect(fine.turn).toBeCloseTo(deg(9), 12)
  })
  it('with Snap 15° from a start yaw of 7°, a 50° sweep gives 52°', () => {
    const r = turnedOnPlan(deg(7), deg(50), plain(false, deg(15)))
    expect(r.yaw).toBeCloseTo(deg(52), 6)
    expect(r.turn).toBeCloseTo(deg(45), 6)
  })
  it('the swept angle from the angle tracker: a quarter circle clockwise on the screen (north to east) is -90°', () => {
    const t = angleTracker({ x: 100, y: 100 }, { x: 100, y: 0 })
    t.move({ x: 170.7, y: 29.3 })
    const swept = t.move({ x: 200, y: 100 })
    expect(turnedOnPlan(0, swept, plain()).yaw).toBeCloseTo(deg(-90), 9)
  })
  it('the yaw is kept within (-pi, pi], and the turn is not (a turn past 180° reads as one)', () => {
    const r = turnedOnPlan(deg(170), deg(30), plain())
    expect(r.yaw).toBeCloseTo(deg(-160), 9)
    expect(r.turn).toBeCloseTo(deg(30), 9)
    expect(turnedOnPlan(0, deg(200), plain()).turn).toBeCloseTo(deg(200), 9)
    expect(Object.is(turnedOnPlan(0, 0, plain()).yaw, -0)).toBe(false)
  })
})

describe('segmentDistance', () => {
  const a = { x: 0, z: 0 }
  const b = { x: 2, z: 0 }
  it('is the perpendicular distance beside the segment', () => expect(segmentDistance({ x: 1, z: 0.3 }, a, b)).toBeCloseTo(0.3, 12))
  it('is the distance to the nearer end past either end', () => {
    expect(segmentDistance({ x: -0.3, z: 0.4 }, a, b)).toBeCloseTo(0.5, 12)
    expect(segmentDistance({ x: 2.3, z: -0.4 }, a, b)).toBeCloseTo(0.5, 12)
  })
  it('is the distance to the point for a segment of no length', () => expect(segmentDistance({ x: 3, z: 4 }, a, a)).toBeCloseTo(5, 12))
})

describe('the bounds on the plan (M3 Task 5b)', () => {
  const rect = { x: 100, y: 50, width: 800, height: 600 }
  it('draws the bounds as a rectangle whose corners are where the plan draws their floor points', () => {
    const view = { centre: { x: 1, z: -0.5 }, metresPerPixel: 0.02 }
    const r = planBoundsRect(view, rect, { width: 6, depth: 4, height: 3 })
    // (-3, -2) is (100 + 400 + (-3 - 1) / 0.02, 50 + 300 + (-2 + 0.5) / 0.02) = (300, 275); (3, 2) is (600, 475).
    expect(r.left).toBeCloseTo(300, 9)
    expect(r.top).toBeCloseTo(275, 9)
    expect(r.right).toBeCloseTo(600, 9)
    expect(r.bottom).toBeCloseTo(475, 9)
    const nw = planToScreen(view, rect, { x: -3, z: -2 })
    const se = planToScreen(view, rect, { x: 3, z: 2 })
    expect([r.left, r.top, r.right, r.bottom]).toEqual([nw.x, nw.y, se.x, se.y])
  })
  it('gives the floor box of the bounds, which an empty scene fits', () => {
    expect(boundsFloorBox({ width: 6, depth: 4, height: 3 })).toEqual({ minX: -3, maxX: 3, minZ: -2, maxZ: 2 })
    const v = fitPlan([boundsFloorBox({ width: 20, depth: 20, height: 8 })], rect)
    expect(v.centre).toEqual({ x: 0, z: 0 })
    expect(v.metresPerPixel).toBeCloseTo(20 / (600 - 2 * 48), 12)
  })
})

describe('a diffused beam (M3 Task 5c-2)', () => {
  it('the fan beyond a frame spreads from its edges at 60° each side of its normal, out to the given length', () => {
    // A frame from (-1, 0) to (1, 0), the light to the north: its light goes south (+z).
    const fan = diffusionFan({ x: -1, z: 0 }, { x: 1, z: 0 }, { x: 0, z: 1 }, 2)
    expect(fan[0]).toEqual({ x: -1, z: 0 })
    expect(fan[1]).toEqual({ x: 1, z: 0 })
    const right = fan[2]!
    expect(right.x).toBeCloseTo(1 + 2 * Math.sin(Math.PI / 3), 12)
    expect(right.z).toBeCloseTo(2 * Math.cos(Math.PI / 3), 12)
    expect(fan[fan.length - 1]!.x).toBeCloseTo(-1 - 2 * Math.sin(Math.PI / 3), 12)
    // The far edge is an arc of points between them, each `length` from the nearer edge or straight ahead of the middle.
    for (const p of fan.slice(3, -1)) expect(p.z).toBeGreaterThan(1)
    expect(FAN_SPREAD_DEG).toBe(60)
  })
  it('the side the frame is passed through does not matter: the normal says which way the fan goes', () => {
    const fan = diffusionFan({ x: 1, z: 0 }, { x: -1, z: 0 }, { x: 0, z: -1 }, 1)
    for (const p of fan.slice(2)) expect(p.z).toBeLessThan(0)
  })
})

describe('fitPlanAround: the fit kept clear of the camera view drawn over the plan (plan-fit final review)', () => {
  const set: FloorBox = { minX: -10, maxX: 10, minZ: -10, maxZ: 10 }
  const shown = { x: 0, y: 70, width: 1194, height: 764 }
  it('with nothing over the plan, is fitPlan in the shown area', () => {
    const r = fitPlanAround([set], shown, null)
    expect(r.area).toEqual(shown)
    expect(r.view).toEqual(fitPlan([set], shown))
  })
  it('with the camera view as the bottom-left inset, fits beside or above it, whichever shows the set larger; no part under it', () => {
    const hole = { x: 16, y: 568, width: 358, height: 250 }
    const r = fitPlanAround([set], shown, hole)
    // Right of the inset: 1194 - 374 = 820 px wide, 764 tall; above it: 1194 wide, 498 tall. Beside is larger for a square set.
    expect(r.area).toEqual({ x: 374, y: 70, width: 820, height: 764 })
    expect(r.view).toEqual(fitPlan([set], r.area))
  })
  it('a hole outside the shown area changes nothing', () => {
    const r = fitPlanAround([set], shown, { x: 2000, y: 0, width: 100, height: 100 })
    expect(r.area).toEqual(shown)
  })
})

describe('planFitTarget: what a fit frames (plan-fit design; camera-placement design, rule 7)', () => {
  const bounds = { width: 20, depth: 12, height: 8 }
  const table: FloorBox = { minX: 1, maxX: 2, minZ: -1, maxZ: 0 }
  it('the full-size plan frames the set’s boundary, objects or none', () => {
    expect(planFitTarget(false, [table], bounds)).toEqual([boundsFloorBox(bounds)])
    expect(planFitTarget(false, [], bounds)).toEqual([boundsFloorBox(bounds)])
  })
  it('the small inset plan frames the objects, at least 4 m across about their middle; an empty scene its boundary', () => {
    const boxes = planFitTarget(true, [table], bounds)
    const minX = Math.min(...boxes.map((b) => b.minX))
    const maxX = Math.max(...boxes.map((b) => b.maxX))
    const minZ = Math.min(...boxes.map((b) => b.minZ))
    const maxZ = Math.max(...boxes.map((b) => b.maxZ))
    expect([minX, maxX, minZ, maxZ]).toEqual([-0.5, 3.5, -2.5, 1.5])
    expect(planFitTarget(true, [], bounds)).toEqual([boundsFloorBox(bounds)])
  })
})

describe('planViewShows: whether a floor point is in the plan, clear of its edge (old minor D7)', () => {
  const rect = { x: 100, y: 50, width: 200, height: 100 }
  const view = { centre: { x: 1, z: 2 }, metresPerPixel: 0.05 } // 10 m by 5 m about (1, 2)
  it('a point inside the margin is shown; one beyond it, or outside, is not', () => {
    expect(planViewShows(view, rect, { x: 1, z: 2 }, 20)).toBe(true)
    expect(planViewShows(view, rect, { x: 5, z: 2 }, 20)).toBe(true) // 80 px right of centre: 20 px in
    expect(planViewShows(view, rect, { x: 5.5, z: 2 }, 20)).toBe(false) // 90 px: inside the 20 px margin
    expect(planViewShows(view, rect, { x: 1, z: -1 }, 0)).toBe(false) // 60 px up of a 50 px half-height
    expect(planViewShows(view, rect, { x: -3.9, z: 4.4 }, 0)).toBe(true)
  })
})
