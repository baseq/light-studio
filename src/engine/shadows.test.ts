import * as THREE from 'three'
import { fitDirectionalShadow, fitSpotShadow, pointShadowMapSize, SHADOW_BIAS, SHADOW_NEAR_MIN, SHADOW_NORMAL_BIAS } from './shadows'

const box = new THREE.Box3(new THREE.Vector3(-2, 0, -3), new THREE.Vector3(2, 1, 3))

function corners(b: THREE.Box3): THREE.Vector3[] {
  const out: THREE.Vector3[] = []
  for (const x of [b.min.x, b.max.x]) for (const y of [b.min.y, b.max.y]) for (const z of [b.min.z, b.max.z]) out.push(new THREE.Vector3(x, y, z))
  return out
}

/** A world point in the shadow camera's clip space, as the renderer will compute it. */
function clip(camera: THREE.Camera, p: THREE.Vector3): THREE.Vector3 {
  return p.clone().applyMatrix4(camera.matrixWorldInverse).applyMatrix4(camera.projectionMatrix)
}

/** A sun at `position` aiming at `target`, as LightObject builds it. */
function sun(position: [number, number, number], target: [number, number, number]): THREE.DirectionalLight {
  const light = new THREE.DirectionalLight()
  light.position.set(...position)
  light.target.position.set(...target)
  return light
}

function expectContained(light: THREE.DirectionalLight, b: THREE.Box3) {
  const camera = light.shadow.camera
  for (const c of corners(b)) {
    const v = clip(camera, c)
    for (const axis of ['x', 'y', 'z'] as const) {
      expect(v[axis], `${axis} of ${c.toArray()}`).toBeGreaterThanOrEqual(-1 - 1e-6)
      expect(v[axis], `${axis} of ${c.toArray()}`).toBeLessThanOrEqual(1 + 1e-6)
    }
  }
}

it('uses the brief\'s bias constants', () => {
  expect(SHADOW_BIAS).toBe(-0.0005)
  expect(SHADOW_NORMAL_BIAS).toBe(0.02)
})

it('fits a directional shadow camera around the bounds', () => {
  const light = sun([0, 10, 0], [0, 9, 0]) // straight down
  fitDirectionalShadow(light, box)
  expectContained(light, box)
  const c = light.shadow.camera
  // The frustum is at most 10% larger than the box: the box is 4 by 6 across and 1 deep when seen from above.
  const widths = [c.right - c.left, c.top - c.bottom].sort((a, b) => a - b)
  expect(widths[0]).toBeLessThanOrEqual(4 * 1.1)
  expect(widths[1]).toBeLessThanOrEqual(6 * 1.1)
  expect(widths[0]).toBeGreaterThanOrEqual(4)
  expect(widths[1]).toBeGreaterThanOrEqual(6)
  expect(c.far - c.near).toBeLessThanOrEqual(1 * 1.1)
  expect(c.far - c.near).toBeGreaterThanOrEqual(1)
})

it('fits for an oblique sun', () => {
  const e = (30 * Math.PI) / 180
  const light = sun([-5, 4, 0], [-5 + Math.cos(e), 4 - Math.sin(e), 0]) // elevation 30, shining toward +X
  fitDirectionalShadow(light, box)
  expectContained(light, box)
})

it('fits a sun whose position is inside the scene, and one aimed along the vertical', () => {
  const inside = sun([0, 0.5, 0], [1, 0, 0.5])
  fitDirectionalShadow(inside, box)
  expectContained(inside, box)
  const same = sun([0, 5, 0], [0, 5, 0]) // no direction: falls back to straight down
  fitDirectionalShadow(same, box)
  expectContained(same, box)
})

it('reaches the floor where the shadow of a raised box falls', () => {
  const raised = new THREE.Box3(new THREE.Vector3(-0.5, 2, -0.5), new THREE.Vector3(0.5, 3, 0.5))
  const e = (30 * Math.PI) / 180
  const light = sun([0, 10, 0], [Math.cos(e), 10 - Math.sin(e), 0])
  fitDirectionalShadow(light, raised)
  // The ground point where the ray through the box's lowest corner lands is inside the depth range.
  const landing = new THREE.Vector3(-0.5, 2, 0).add(new THREE.Vector3(Math.cos(e), -Math.sin(e), 0).multiplyScalar(2 / Math.sin(e)))
  expect(landing.y).toBeCloseTo(0, 6)
  expect(clip(light.shadow.camera, landing).z).toBeLessThanOrEqual(1)
})

/** A spot at `position` aimed at `target`, with its shadow camera set up as three does at render time. */
function spot(position: [number, number, number], target: [number, number, number], angleDeg = 60): THREE.SpotLight {
  const light = new THREE.SpotLight()
  light.angle = (angleDeg * Math.PI) / 180
  light.position.set(...position)
  light.target.position.set(...target)
  return light
}

/** The corners of `b` that lie inside the spot's cone, which the shadow map has to hold. */
function cornersInCone(light: THREE.SpotLight, b: THREE.Box3): THREE.Vector3[] {
  const axis = light.target.position.clone().sub(light.position).normalize()
  return corners(b).filter((c) => {
    const to = c.clone().sub(light.position)
    return to.dot(axis) > 0 && to.angleTo(axis) < light.angle
  })
}

function expectSpotDepthContained(light: THREE.SpotLight, b: THREE.Box3) {
  fitSpotShadow(light, b)
  light.updateMatrixWorld(true)
  light.target.updateMatrixWorld(true)
  light.shadow.updateMatrices(light)
  const inside = cornersInCone(light, b)
  expect(inside.length).toBeGreaterThan(0)
  for (const c of inside) {
    const z = clip(light.shadow.camera, c).z
    expect(z, `depth of ${c.toArray()}`).toBeGreaterThanOrEqual(-1)
    expect(z, `depth of ${c.toArray()}`).toBeLessThanOrEqual(1)
  }
}

it("keeps a spot's least near plane (a soft box's proxy set back at its apex): what is nearer, behind the face, casts no shadow", () => {
  const light = spot([0, 0, 0], [0, 0, -1])
  // Something 0.5 m in front of the spot (between the apex and the face, 2 m away) and the subject beyond the face.
  const bounds = new THREE.Box3(new THREE.Vector3(-1, -0.5, -5), new THREE.Vector3(1, 0.5, -0.5))
  fitSpotShadow(light, bounds)
  expect(light.shadow.camera.near).toBeLessThan(0.5)
  light.userData[SHADOW_NEAR_MIN] = 1.99
  fitSpotShadow(light, bounds)
  expect(light.shadow.camera.near).toBe(1.99)
  expect(light.shadow.camera.far).toBeGreaterThan(5)
  // A least near plane short of the scene changes nothing.
  light.userData[SHADOW_NEAR_MIN] = 0.01
  fitSpotShadow(light, bounds)
  expect(light.shadow.camera.near).toBeLessThan(0.5)
})

it('fits a spot near and far to the scene', () => {
  const light = spot([0, 0, 0], [0, 0, -1])
  const bounds = new THREE.Box3(new THREE.Vector3(-1, -0.5, -5), new THREE.Vector3(1, 0.5, -3))
  fitSpotShadow(light, bounds)
  const far = Math.max(...corners(bounds).map((c) => c.length()))
  expect(light.shadow.camera.near).toBeLessThanOrEqual(3)
  expect(light.shadow.camera.near).toBeGreaterThanOrEqual(0.05)
  expect(light.shadow.camera.far).toBeGreaterThanOrEqual(far)
  expect(light.shadow.camera.far).toBeLessThan(far * 1.1)
})

it('keeps every corner of an off-axis box inside the spot shadow depth range', () => {
  // The nearest point of the box is 2.5 m away, but its depth along the axis is 2 m: the near plane clips on depth.
  const light = spot([0, 3, 0], [0, 2, 0], 120)
  const bounds = new THREE.Box3(new THREE.Vector3(1.5, 0, -0.5), new THREE.Vector3(2.5, 1, 0.5))
  expectSpotDepthContained(light, bounds)
  expect(light.shadow.camera.near).toBeLessThanOrEqual(2)
})

it('keeps the corners in front of the light inside the depth range when part of the box is behind it', () => {
  const light = spot([0, 1, 0], [0, 0, 0], 90)
  const bounds = new THREE.Box3(new THREE.Vector3(-1, 0.2, -1), new THREE.Vector3(1, 1.8, 1))
  expectSpotDepthContained(light, bounds)
  expect(light.shadow.camera.near).toBeGreaterThanOrEqual(0.05)
})

it('gives a point light a fixed 0.1 m near plane and a far plane past the farthest corner', () => {
  const light = new THREE.PointLight()
  light.position.set(0, 3, 0)
  const bounds = new THREE.Box3(new THREE.Vector3(1.5, 0, -0.5), new THREE.Vector3(2.5, 1, 0.5))
  fitSpotShadow(light, bounds)
  expect(light.shadow.camera.near).toBe(0.1)
  const far = Math.max(...corners(bounds).map((c) => c.distanceTo(light.position)))
  expect(light.shadow.camera.far).toBeGreaterThanOrEqual(far)
})

it('uses half the selected size per point-light cube face, at most 1024', () => {
  expect([512, 1024, 2048, 4096].map(pointShadowMapSize)).toEqual([256, 512, 1024, 1024])
})

it('keeps a spot\'s near plane at 0.05 m when the light is inside the bounds', () => {
  const light = new THREE.SpotLight()
  light.position.set(0, 1, 0)
  fitSpotShadow(light, box)
  expect(light.shadow.camera.near).toBe(0.05)
  expect(light.shadow.camera.far).toBeGreaterThan(light.shadow.camera.near)
})

it('uses a default 10 m box when there is nothing to shadow', () => {
  const light = sun([0, 10, 0], [0, 9, 0])
  fitDirectionalShadow(light, new THREE.Box3())
  expectContained(light, new THREE.Box3(new THREE.Vector3(-5, -5, -5), new THREE.Vector3(5, 5, 5)))
  const spot = new THREE.SpotLight()
  spot.position.set(0, 8, 0)
  fitSpotShadow(spot, new THREE.Box3())
  expect(spot.shadow.camera.far).toBeGreaterThanOrEqual(new THREE.Vector3(5, 5, 5).distanceTo(spot.position))
  expect(Number.isFinite(spot.shadow.camera.near)).toBe(true)
})

describe('a spot\'s far plane follows the floor shadow of objects as tall as the light', () => {
  // The owner's scene: a spot at (3, 0.6, 0) aimed along -X at a 1 m box and a 1 m sphere standing on the floor.
  const bounds = new THREE.Box3(new THREE.Vector3(-0.8, 0, -1.8), new THREE.Vector3(1.1, 1, 0.5))

  it('keeps a floor point 6 m behind the objects, on the light\'s axis, inside the depth range', () => {
    const light = spot([3, 0.6, 0], [2, 0.6, 0])
    fitSpotShadow(light, bounds)
    light.updateMatrixWorld(true)
    light.target.updateMatrixWorld(true)
    light.shadow.updateMatrices(light)
    const z = clip(light.shadow.camera, new THREE.Vector3(-6, 0, 0)).z
    expect(z).toBeGreaterThanOrEqual(-1)
    expect(z).toBeLessThanOrEqual(1)
  })

  it('does the same for a point light', () => {
    const light = new THREE.PointLight()
    light.position.set(3, 0.6, 0)
    fitSpotShadow(light, bounds)
    expect(light.shadow.camera.far).toBeGreaterThanOrEqual(new THREE.Vector3(-6, 0, 0).distanceTo(light.position))
  })

  it('still fits far tightly to the corners when the bounds\' top is below the light', () => {
    const light = spot([0, 3, 0], [0, 2, 0], 120)
    const low = new THREE.Box3(new THREE.Vector3(1.5, 0, -0.5), new THREE.Vector3(2.5, 1, 0.5))
    fitSpotShadow(light, low)
    // The farthest floor landing is the ray through a top corner: its distance scaled by 3 / (3 - 1).
    const reach = Math.max(...corners(low).filter((c) => c.y === 1).map((c) => (c.distanceTo(light.position) * 3) / 2))
    expect(light.shadow.camera.far).toBeCloseTo(reach * 1.05, 6)
  })
})
