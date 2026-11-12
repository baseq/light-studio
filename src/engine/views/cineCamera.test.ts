import * as THREE from 'three'
import { horizontalFovDeg, verticalFovDeg } from '../../core/optics/lens'
import { SENSOR_PRESETS } from '../../core/optics/sensors'
import { viewRects } from '../../core/view/viewRects'
import { applyLens, CAMERA_FAR, CAMERA_NEAR, createCineCamera, fitEditorCamera, LIT_LAYER, placeAt } from './cineCamera'

const deg = (rad: number) => (rad * 180) / Math.PI
/** The fields of view a projection matrix actually has (three stores it column-major: elements[0] and [5] are the x and y scales). */
const fovsOf = (c: THREE.PerspectiveCamera) => ({ h: deg(2 * Math.atan(1 / c.projectionMatrix.elements[0]!)), v: deg(2 * Math.atan(1 / c.projectionMatrix.elements[5]!)) })
const aspectOf = (c: THREE.PerspectiveCamera) => c.projectionMatrix.elements[5]! / c.projectionMatrix.elements[0]!

describe('the camera view camera', () => {
  it('has the full gate: 50 mm on full frame is 39.6 degrees across and 27.0 up', () => {
    const c = createCineCamera()
    applyLens(c, { sensorWidth: 36, sensorHeight: 24, focalLength: 50 })
    expect(fovsOf(c).h).toBeCloseTo(39.6, 1)
    expect(fovsOf(c).h).toBeCloseTo(horizontalFovDeg(36, 50), 9)
    expect(fovsOf(c).v).toBeCloseTo(verticalFovDeg(24, 50), 9)
    expect([c.near, c.far]).toEqual([CAMERA_NEAR, CAMERA_FAR])
  })

  it("its projection's aspect is the sensor's, and the gate rectangle it is drawn in has that aspect to within a pixel", () => {
    for (const [w, h] of [[36, 24], [SENSOR_PRESETS['super-35'].width, SENSOR_PRESETS['super-35'].height], [17.3, 13], [30, 10]] as const) {
      const c = createCineCamera()
      applyLens(c, { sensorWidth: w, sensorHeight: h, focalLength: 18 })
      expect(aspectOf(c)).toBeCloseTo(w / h, 9)
      expect(fovsOf(c).h).toBeCloseTo(horizontalFovDeg(w, 18), 9)
      for (const layout of ['camera', 'split'] as const) {
        for (const [cw, ch, dpr] of [[880, 741, 2], [1194, 600, 1.5], [578, 512, 2.625], [1600, 900, 1]] as const) {
          const r = viewRects({ layout, cssWidth: cw, cssHeight: ch, pixelRatio: dpr, bufferWidth: Math.floor(cw * dpr), bufferHeight: Math.floor(ch * dpr), sensorAspect: w / h })
          const gate = r.gate!
          // The gate is rounded to whole pixels: the rounded side is within half a pixel of the exact aspect.
          expect(Math.abs(gate.width - gate.height * aspectOf(c)) <= 0.5 + 1e-9 || Math.abs(gate.height - gate.width / aspectOf(c)) <= 0.5 + 1e-9).toBe(true)
        }
      }
    }
  })

  it('sees the Lit layer as well as the default one', () => {
    const c = createCineCamera()
    expect(c.layers.isEnabled(0)).toBe(true)
    expect(c.layers.isEnabled(LIT_LAYER)).toBe(true)
  })

  it("stands where the node's object is in the world, parents included, and ignores scale", () => {
    const parent = new THREE.Group()
    parent.position.set(1, 2, 3)
    parent.rotation.y = Math.PI / 2
    parent.scale.setScalar(2)
    const node = new THREE.Group()
    node.position.set(0, 0, -1)
    parent.add(node)
    const c = createCineCamera()
    placeAt(c, node)
    // The parent turns local -Z to world -X; the child's -1 m along it is scaled by 2.
    expect(c.position.x).toBeCloseTo(-1, 9)
    expect(c.position.y).toBeCloseTo(2, 9)
    expect(c.position.z).toBeCloseTo(3, 9)
    const forward = c.getWorldDirection(new THREE.Vector3())
    expect(forward.x).toBeCloseTo(-1, 9)
    expect(c.scale.toArray()).toEqual([1, 1, 1])
  })
})

describe('the editor camera', () => {
  it("takes its rectangle's aspect, in every layout and arrangement", () => {
    const c = new THREE.PerspectiveCamera(50, 1, 0.05, 500)
    for (const [cw, ch] of [[880, 741], [1600, 900], [578, 512]] as const) {
      for (const layout of ['editor', 'split'] as const) {
        const r = viewRects({ layout, cssWidth: cw, cssHeight: ch, pixelRatio: 2, bufferWidth: cw * 2, bufferHeight: ch * 2, sensorAspect: 1.5 })
        fitEditorCamera(c, r.editor!)
        expect(aspectOf(c)).toBeCloseTo(r.editor!.width / r.editor!.height, 9)
        expect(fovsOf(c).v).toBeCloseTo(50, 9) // the vertical field of view stays the editor's
      }
    }
  })
})
