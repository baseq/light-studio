import * as THREE from 'three'
import { fineDrag } from './fineGizmo'

const Y = new THREE.Vector3(0, 1, 0)
const ABOVE = new THREE.Vector3(0, 1, 0.3).normalize()
const BELOW = new THREE.Vector3(0, -1, 0.3).normalize()
const CENTRE = { x: 400, y: 300 }
const RADIUS = 100
const deg = (d: number) => (d * Math.PI) / 180

/** A point on the circle of RADIUS around CENTRE at a screen angle (degrees, counter-clockwise on screen from the right; screen y runs down). */
const onCircle = (d: number) => ({ x: CENTRE.x + RADIUS * Math.cos(deg(d)), y: CENTRE.y - RADIUS * Math.sin(deg(d)) })

type Ctx = Parameters<ReturnType<typeof fineDrag>['update']>[1]
const ctx = (over: Partial<Ctx> = {}): Ctx => ({
  pointerPx: { x: 0, y: 0 },
  fine: false,
  snap: false,
  moveStep: 0.1,
  turnStepRad: deg(15),
  axis: 'Y',
  rotationAxisWorld: Y,
  eyeWorld: ABOVE,
  ...over,
})

describe('a translate drag', () => {
  function translating(x = 1.23) {
    const object = new THREE.Object3D()
    object.position.set(x, 0, 0)
    const drag = fineDrag()
    drag.start(object, 'translate', { x: 0, y: 0 }, CENTRE)
    /** three applies its raw (unsnapped, full-speed) position; then `update` rewrites it. */
    const move = (rawX: number, over: Partial<Ctx> = {}) => {
      object.position.x = rawX
      return drag.update(object, ctx({ axis: 'X', ...over }))
    }
    return { object, move }
  }

  it('plain: leaves three’s position and reports the change from the start', () => {
    const { object, move } = translating()
    const change = move(1.53)
    expect(object.position.x).toBeCloseTo(1.53, 9)
    expect(change?.kind).toBe('move')
    if (change?.kind !== 'move') return
    expect(change.delta.x).toBeCloseTo(0.3, 9)
    expect(change.delta.y).toBe(0)
    expect(change.delta.z).toBe(0)
  })

  it('Fine from the start: a tenth of the raw change', () => {
    const { object, move } = translating()
    move(1.53, { fine: true })
    expect(object.position.x).toBeCloseTo(1.26, 9)
  })

  it('Snap 0.1: in steps from the start (1.23), not to a world grid', () => {
    const { object, move } = translating()
    move(1.29, { snap: true })
    expect(object.position.x).toBeCloseTo(1.33, 9)
    move(1.27, { snap: true })
    expect(object.position.x).toBeCloseTo(1.23, 9)
  })

  it('Fine toggled mid-drag: no jump, a tenth from there on', () => {
    const { object, move } = translating()
    move(1.43)
    expect(object.position.x).toBeCloseTo(1.43, 9)
    move(1.53, { fine: true })
    expect(object.position.x).toBeCloseTo(1.44, 9)
  })

  it('leaves the axes the drag does not change exactly as they were', () => {
    const object = new THREE.Object3D()
    object.position.set(1.23, 0.1234567891, -2.0000001)
    const drag = fineDrag()
    drag.start(object, 'translate', { x: 0, y: 0 }, CENTRE)
    object.position.x = 1.29
    drag.update(object, ctx({ axis: 'X', snap: true }))
    expect(object.position.y).toBe(0.1234567891)
    expect(object.position.z).toBe(-2.0000001)
  })
})

describe('a translate drag under a turned parent (the gizmo drags in world space)', () => {
  it('scales and snaps along the world axis, and reports world axes', () => {
    const parent = new THREE.Object3D()
    parent.quaternion.setFromAxisAngle(Y, deg(45))
    parent.position.set(0.5, 0, 0)
    const object = new THREE.Object3D()
    parent.add(object)
    parent.updateMatrixWorld(true)
    object.position.set(1, 0, 0) // world (0.5 + cos 45°, 0, −sin 45°)
    const start = object.getWorldPosition(new THREE.Vector3())
    const drag = fineDrag()
    drag.start(object, 'translate', { x: 0, y: 0 }, CENTRE)
    // three moves it 0.26 m along world X (its offset taken into the parent's space).
    object.position.copy(parent.worldToLocal(start.clone().add(new THREE.Vector3(0.26, 0, 0))))
    const change = drag.update(object, ctx({ axis: 'X', snap: true }))
    const now = object.getWorldPosition(new THREE.Vector3())
    // (snapRelative rounds the world value to a micrometre.)
    expect(now.x - start.x).toBeCloseTo(0.3, 6)
    expect(now.y - start.y).toBeCloseTo(0, 9)
    expect(now.z - start.z).toBeCloseTo(0, 9)
    expect(change).toEqual({ kind: 'move', delta: { x: expect.closeTo(0.3, 6) as number, y: 0, z: 0 } })
  })
})

describe('the move the readout shows', () => {
  it('is where the object is after anything else moved it (a clamp at the scene’s bounds), not what update asked for', () => {
    const object = new THREE.Object3D()
    object.position.set(1.23, 0, 0)
    const drag = fineDrag()
    drag.start(object, 'translate', { x: 0, y: 0 }, CENTRE)
    object.position.x = 1.63
    expect(drag.update(object, ctx({ axis: 'X' }))).toEqual({ kind: 'move', delta: { x: expect.closeTo(0.4, 9) as number, y: 0, z: 0 } })
    object.position.x = 1.35 // held inside the bounds
    expect(drag.movedSoFar(object)).toEqual({ kind: 'move', delta: { x: expect.closeTo(0.12, 9) as number, y: 0, z: 0 } })
  })
  it('is null for a turn, a scale, and outside a drag', () => {
    const object = new THREE.Object3D()
    const drag = fineDrag()
    expect(drag.movedSoFar(object)).toBeNull()
    drag.start(object, 'rotate', onCircle(0), CENTRE)
    expect(drag.movedSoFar(object)).toBeNull()
    drag.start(object, 'scale', onCircle(0), CENTRE)
    expect(drag.movedSoFar(object)).toBeNull()
  })
})

describe('a rotate drag (a ring)', () => {
  /** An object at the start quaternion; the pointer pressed at screen angle 0 (right of the centre). */
  function turning(startQ = new THREE.Quaternion()) {
    const object = new THREE.Object3D()
    object.quaternion.copy(startQ)
    const drag = fineDrag()
    drag.start(object, 'rotate', onCircle(0), CENTRE)
    /** Sweeps the pointer counter-clockwise on screen in 10° moves up to `toDeg`; three's own (raw) turn is replaced. */
    const sweep = (toDeg: number, over: Partial<Ctx> = {}) => {
      let change = null
      const n = Math.max(1, Math.ceil(Math.abs(toDeg) / 10))
      for (let i = 1; i <= n; i++) {
        object.quaternion.setFromAxisAngle(new THREE.Vector3(1, 1, 1).normalize(), 2) // whatever three did: overwritten
        change = drag.update(object, ctx({ pointerPx: onCircle((toDeg * i) / n), ...over }))
      }
      return change
    }
    return { object, sweep }
  }
  const turnedBy = (object: THREE.Object3D, axis: THREE.Vector3, radians: number, startQ = new THREE.Quaternion()) =>
    object.quaternion.angleTo(new THREE.Quaternion().setFromAxisAngle(axis, radians).multiply(startQ))

  it('a +90° counter-clockwise sweep with the eye above turns +90° about +Y (counter-clockwise seen from above)', () => {
    const { object, sweep } = turning()
    const change = sweep(90)
    expect(turnedBy(object, Y, Math.PI / 2)).toBeLessThan(1e-6)
    // +X goes to −Z: counter-clockwise seen from above.
    const x = new THREE.Vector3(1, 0, 0).applyQuaternion(object.quaternion)
    expect(x.z).toBeCloseTo(-1, 6)
    expect(change).toEqual({ kind: 'turn', radians: expect.closeTo(Math.PI / 2, 6) as number })
  })

  it('with the eye below, the same sweep turns the other way', () => {
    const { object, sweep } = turning()
    const change = sweep(90, { eyeWorld: BELOW })
    expect(turnedBy(object, Y, -Math.PI / 2)).toBeLessThan(1e-6)
    expect(change?.kind === 'turn' && change.radians).toBeCloseTo(-Math.PI / 2, 6)
  })

  it('Fine from the start: a +90° sweep turns +9°', () => {
    const { object, sweep } = turning()
    sweep(90, { fine: true })
    expect(turnedBy(object, Y, deg(9))).toBeLessThan(1e-6)
  })

  it('Snap 15°: a +50° sweep turns +45°', () => {
    const { object, sweep } = turning()
    const change = sweep(50, { snap: true })
    expect(turnedBy(object, Y, deg(45))).toBeLessThan(1e-6)
    expect(change?.kind === 'turn' && change.radians).toBeCloseTo(deg(45), 6)
  })

  it('Fine toggled mid-turn does not jump: 40° plain, then 50° more with Fine is 45°', () => {
    const object = new THREE.Object3D()
    const drag = fineDrag()
    drag.start(object, 'rotate', onCircle(0), CENTRE)
    let last = 0
    for (let d = 5; d <= 90; d += 5) {
      const change = drag.update(object, ctx({ pointerPx: onCircle(d), fine: d > 40 }))
      const radians = change?.kind === 'turn' ? change.radians : NaN
      // No step larger than a plain 5° move (turns are rounded to a micro-radian).
      expect(Math.abs(radians - last)).toBeLessThanOrEqual(deg(5) + 2e-6)
      last = radians
    }
    expect(last).toBeCloseTo(deg(45), 6)
    expect(turnedBy(object, Y, deg(45))).toBeLessThan(1e-6)
  })

  it('a sweep past 180° keeps counting (no flip at the far side): 270° counter-clockwise is +270°', () => {
    const { object, sweep } = turning()
    const change = sweep(270)
    expect(change?.kind === 'turn' && change.radians).toBeCloseTo(deg(270), 6)
    expect(turnedBy(object, Y, deg(270))).toBeLessThan(1e-6)
  })

  it('a turn is counted from the start quaternion: an object turned 30° about X keeps its 30° tilt', () => {
    const tilted = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(1, 0, 0), deg(30))
    const { object, sweep } = turning(tilted)
    sweep(90)
    expect(turnedBy(object, Y, Math.PI / 2, tilted)).toBeLessThan(1e-6)
    // Its own up axis still leans 30° from the world's.
    const up = new THREE.Vector3(0, 1, 0).applyQuaternion(object.quaternion)
    expect((up.angleTo(Y) * 180) / Math.PI).toBeCloseTo(30, 6)
  })

  it('under a turned parent, the turn is still about the world axis', () => {
    const parent = new THREE.Object3D()
    parent.quaternion.setFromAxisAngle(new THREE.Vector3(0, 0, 1), deg(90))
    const object = new THREE.Object3D()
    parent.add(object)
    parent.updateMatrixWorld(true)
    const drag = fineDrag()
    drag.start(object, 'rotate', onCircle(0), CENTRE)
    for (let d = 10; d <= 90; d += 10) drag.update(object, ctx({ pointerPx: onCircle(d) }))
    const world = object.getWorldQuaternion(new THREE.Quaternion())
    const want = new THREE.Quaternion().setFromAxisAngle(Y, Math.PI / 2).multiply(parent.quaternion)
    expect(world.angleTo(want)).toBeLessThan(1e-6)
  })
})

describe('a trackball (XYZE) drag', () => {
  it('keeps three’s turn, scaled by Fine from the start, and never snaps', () => {
    const object = new THREE.Object3D()
    const drag = fineDrag()
    drag.start(object, 'rotate', onCircle(0), CENTRE)
    const axis = new THREE.Vector3(1, 2, 3).normalize()
    object.quaternion.setFromAxisAngle(axis, 0.5)
    const plain = drag.update(object, ctx({ axis: 'XYZE', snap: true, pointerPx: onCircle(40) }))
    expect(object.quaternion.angleTo(new THREE.Quaternion().setFromAxisAngle(axis, 0.5))).toBeLessThan(1e-6)
    expect(plain?.kind === 'turn' && plain.radians).toBeCloseTo(0.5, 6)

    const fine = fineDrag()
    const other = new THREE.Object3D()
    fine.start(other, 'rotate', onCircle(0), CENTRE)
    other.quaternion.setFromAxisAngle(axis, 0.5)
    fine.update(other, ctx({ axis: 'XYZE', fine: true, pointerPx: onCircle(40) }))
    expect(other.quaternion.angleTo(new THREE.Quaternion().setFromAxisAngle(axis, 0.05))).toBeLessThan(1e-6)
  })
})

describe('a scale drag', () => {
  it('is left as three set it, with no readout change', () => {
    const object = new THREE.Object3D()
    const drag = fineDrag()
    drag.start(object, 'scale', { x: 0, y: 0 }, CENTRE)
    object.scale.set(1.37, 1, 1)
    expect(drag.update(object, ctx({ fine: true, snap: true }))).toBeNull()
    expect(object.scale.x).toBe(1.37)
  })
})

describe('outside a drag', () => {
  it('update does nothing before start and after end', () => {
    const object = new THREE.Object3D()
    const drag = fineDrag()
    object.position.x = 2
    expect(drag.update(object, ctx())).toBeNull()
    drag.start(object, 'translate', { x: 0, y: 0 }, CENTRE)
    drag.end()
    object.position.x = 3
    expect(drag.update(object, ctx({ fine: true }))).toBeNull()
    expect(object.position.x).toBe(3)
  })
})
