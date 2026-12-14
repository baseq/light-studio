import * as THREE from 'three'
import { CLEAR_MARGIN_PX, PAN_GLIDE_MS, PanGlide, PanOnce, cameraShiftFor, clearShiftPx } from './clearPan'

describe('clearShiftPx', () => {
  const free = { x: 0, y: 132, width: 834, height: 385 } // iPad portrait: below the two-row bar, above the controls row over the sheet
  it('is null for a centre well inside the free area', () => {
    expect(clearShiftPx({ x: 417, y: 300 }, free)).toBeNull()
  })

  it('moves a centre within 48 px of the free area’s bottom to its middle', () => {
    expect(clearShiftPx({ x: 417, y: free.y + free.height - CLEAR_MARGIN_PX + 2 }, free)).toEqual({ dx: 0, dy: free.y + free.height - CLEAR_MARGIN_PX + 2 - (free.y + free.height / 2) })
  })

  it('moves a centre under the sheet, or off to a side, to the middle', () => {
    expect(clearShiftPx({ x: 417, y: 800 }, free)).toEqual({ dx: 0, dy: 800 - (132 + 385 / 2) })
    expect(clearShiftPx({ x: 20, y: 300 }, free)).toEqual({ dx: 20 - 417, dy: 300 - (132 + 385 / 2) })
  })

  it('is null when the free area is too small to hold a centre (an editor view under the sheet)', () => {
    expect(clearShiftPx({ x: 417, y: 900 }, { x: 0, y: 597, width: 834, height: 0 })).toBeNull()
    expect(clearShiftPx({ x: 417, y: 900 }, { x: 0, y: 500, width: 834, height: 2 * CLEAR_MARGIN_PX - 1 })).toBeNull()
  })

  it('is null for a point that is not a number (an object at the eye)', () => {
    expect(clearShiftPx({ x: Number.NaN, y: 300 }, free)).toBeNull()
  })
})

describe('cameraShiftFor', () => {
  it('moves the camera in its own plane so the object is drawn the given pixels up and left', () => {
    const view = { width: 834, height: 1194 }
    const camera = new THREE.PerspectiveCamera(50, view.width / view.height, 0.1, 100)
    camera.position.set(4, 3, 5)
    camera.lookAt(0, 0.5, 0)
    camera.updateMatrixWorld()
    const object = new THREE.Vector3(0.3, 0.5, -0.2)
    const toPx = (w: THREE.Vector3) => {
      const n = w.clone().project(camera)
      return { x: ((n.x + 1) / 2) * view.width, y: ((1 - n.y) / 2) * view.height }
    }
    const before = toPx(object)
    const shift = cameraShiftFor(camera, object, { dx: 40, dy: 250 }, view.height)
    // In the camera's plane: no change of depth, so no zoom.
    const forward = camera.getWorldDirection(new THREE.Vector3())
    expect(shift.dot(forward)).toBeCloseTo(0, 9)
    camera.position.add(shift)
    camera.updateMatrixWorld()
    const after = toPx(object)
    expect(after.x).toBeCloseTo(before.x - 40, 6)
    expect(after.y).toBeCloseTo(before.y - 250, 6)
  })
})

describe('PanOnce', () => {
  it('pans once per selection, on the first frame the sheet is open while it is selected', () => {
    const once = new PanOnce()
    expect(once.due('a', false)).toBe(false) // the sheet closed: not yet
    expect(once.due('a', true)).toBe(true)
    once.done('a')
    expect(once.due('a', true)).toBe(false)
    expect(once.due('b', true)).toBe(true)
    once.done('b')
    expect(once.due(null, true)).toBe(false)
    // Selected again after nothing: a new selection.
    expect(once.due('b', true)).toBe(true)
  })
})

describe('PanGlide (old minor F3)', () => {
  const total = new THREE.Vector3(2, -1, 4)
  const sum = (steps: (THREE.Vector3 | null)[]) => steps.reduce<THREE.Vector3>((a, s) => (s ? a.add(s) : a), new THREE.Vector3())
  it('takes the sheet’s slide time, 200 ms', () => {
    expect(PAN_GLIDE_MS).toBe(200)
  })
  it('moves the whole way over its time, easing out: most of it in the first half', () => {
    const g = new PanGlide(total, 1000)
    const half = sum([g.step(1000 + PAN_GLIDE_MS / 2)])
    expect(half.length() / total.length()).toBeCloseTo(0.875, 6) // 1 - (1 - 1/2)^3
    expect(g.done).toBe(false)
    const rest = sum([g.step(1000 + PAN_GLIDE_MS * 0.75), g.step(1000 + PAN_GLIDE_MS + 5)])
    expect(half.add(rest).distanceTo(total)).toBeLessThan(1e-9)
    expect(g.done).toBe(true)
    expect(g.step(1000 + PAN_GLIDE_MS * 2)).toBeNull()
  })
  it('moves nothing on its first frame’s time, and never back', () => {
    const g = new PanGlide(total, 1000)
    expect(g.step(1000)!.length()).toBe(0)
    expect(g.step(990)!.length()).toBe(0)
  })
  it('with no time (reduced motion asked for) moves the whole way on its first step', () => {
    const g = new PanGlide(total, 1000, 0)
    expect(g.step(1000)!.distanceTo(total)).toBeLessThan(1e-12)
    expect(g.done).toBe(true)
  })
  it('stopped, moves no further', () => {
    const g = new PanGlide(total, 1000)
    g.step(1050)
    g.stop()
    expect(g.done).toBe(true)
    expect(g.step(1100)).toBeNull()
  })
})
