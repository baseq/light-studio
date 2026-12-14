import * as THREE from 'three'
import { cappedPickRaycast, LIGHT_PICK_MAX_M, LIGHT_PICK_MIN_M, pickRadiusM, PICK_TARGET_HALF_PX } from './pickRadius'

const perspective = (at: [number, number, number]) => {
  const c = new THREE.PerspectiveCamera(50, 1.5, 0.05, 100)
  c.position.set(...at)
  c.lookAt(0, 0, 0)
  c.updateMatrixWorld()
  return c
}
const ORIGIN = new THREE.Vector3()

describe('pickRadiusM (hit-areas design, rule 1)', () => {
  it('22 px on screen at the light’s distance, between the body and 0.25 m', () => {
    const h = 800
    // 4 m away: one pixel is 2·4·tan(25°)/800 m; 22 px of it.
    const at4 = (PICK_TARGET_HALF_PX * 2 * 4 * Math.tan((25 * Math.PI) / 180)) / h
    expect(pickRadiusM(perspective([0, 0, 4]), ORIGIN, h)).toBeCloseTo(at4, 6)
    expect(pickRadiusM(perspective([0, 0, 0.5]), ORIGIN, h)).toBe(LIGHT_PICK_MIN_M) // close by: the body
    expect(pickRadiusM(perspective([0, 0, 60]), ORIGIN, h)).toBe(LIGHT_PICK_MAX_M) // far off: 0.25 m, as before
  })

  it('an orthographic view (the plan): 22 px of its metres per pixel', () => {
    const c = new THREE.OrthographicCamera(-6, 6, 4, -4, 0.1, 100)
    c.position.set(0, 20, 0)
    c.lookAt(0, 0, 0)
    c.updateMatrixWorld()
    expect(pickRadiusM(c, ORIGIN, 1000)).toBeCloseTo((PICK_TARGET_HALF_PX * 8) / 1000, 6)
  })

  it('without a known view size: 0.25 m', () => {
    expect(pickRadiusM(perspective([0, 0, 1]), ORIGIN, null)).toBe(LIGHT_PICK_MAX_M)
    expect(pickRadiusM(perspective([0, 0, 1]), ORIGIN, 0)).toBe(LIGHT_PICK_MAX_M)
  })
})

describe('a light’s pick sphere found through cappedPickRaycast', () => {
  it('from 1 m away it is found at its centre, not 0.2 m beside it (the old 0.25 m sphere was)', () => {
    const camera = perspective([0, 0, 1])
    const mesh = new THREE.Mesh(new THREE.SphereGeometry(LIGHT_PICK_MAX_M, 8, 6), new THREE.MeshBasicMaterial({ visible: false }))
    mesh.raycast = cappedPickRaycast(() => 800)
    mesh.updateMatrixWorld()
    const ray = new THREE.Raycaster()
    const hits = (x: number) => {
      ray.setFromCamera(new THREE.Vector2(0, 0), camera)
      ray.ray.origin.set(x, 0, 1)
      return ray.intersectObject(mesh).length
    }
    expect(hits(0)).toBe(1)
    expect(hits(0.2)).toBe(0)
  })
})
