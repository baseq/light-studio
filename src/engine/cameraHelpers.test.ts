import * as THREE from 'three'
import { CAMERA_PICK_BOX, cameraOutlineShown, HELPER_HIDE_MARGIN_M, hideCameraHelpersAround, insideCameraHelper, registerCameraHelper } from './cameraHelpers'

const ONE = { x: 1, y: 1, z: 1 }
const { centreZ, halfSize } = CAMERA_PICK_BOX

describe('insideCameraHelper: the editor camera inside a camera helper\'s pick volume plus the margin', () => {
  it('at the camera node itself (where Set from view puts it) is inside', () => {
    expect(insideCameraHelper({ x: 0, y: 0, z: 0 }, ONE)).toBe(true)
  })

  it('the margin is 0.3 m beyond the pick volume on every side, inclusive', () => {
    expect(HELPER_HIDE_MARGIN_M).toBe(0.3)
    const e = 1e-9
    const reach = { x: halfSize.x + 0.3, y: halfSize.y + 0.3, z: halfSize.z + 0.3 }
    for (const sign of [1, -1]) {
      expect(insideCameraHelper({ x: sign * (reach.x - e), y: 0, z: centreZ }, ONE)).toBe(true)
      expect(insideCameraHelper({ x: sign * (reach.x + e), y: 0, z: centreZ }, ONE)).toBe(false)
      expect(insideCameraHelper({ x: 0, y: sign * (reach.y - e), z: centreZ }, ONE)).toBe(true)
      expect(insideCameraHelper({ x: 0, y: sign * (reach.y + e), z: centreZ }, ONE)).toBe(false)
      expect(insideCameraHelper({ x: 0, y: 0, z: centreZ + sign * (reach.z - e) }, ONE)).toBe(true)
      expect(insideCameraHelper({ x: 0, y: 0, z: centreZ + sign * (reach.z + e) }, ONE)).toBe(false)
    }
    // A corner region: inside on each axis alone is not enough, all three must hold (a box, not a sphere).
    expect(insideCameraHelper({ x: reach.x - e, y: reach.y - e, z: centreZ + reach.z - e }, ONE)).toBe(true)
    expect(insideCameraHelper({ x: reach.x - e, y: reach.y + e, z: centreZ }, ONE)).toBe(false)
  })

  it('the margin stays in metres when the camera node is scaled (local units shrink or grow with the scale)', () => {
    const scale = { x: 2, y: 0.5, z: 4 }
    // At scale 2 along x, the pick volume's local half-size covers 2 × halfSize metres and the margin is 0.3 m = 0.15 local units.
    expect(insideCameraHelper({ x: halfSize.x + 0.15 - 1e-9, y: 0, z: centreZ }, scale)).toBe(true)
    expect(insideCameraHelper({ x: halfSize.x + 0.15 + 1e-9, y: 0, z: centreZ }, scale)).toBe(false)
    expect(insideCameraHelper({ x: 0, y: halfSize.y + 0.6 - 1e-9, z: centreZ }, scale)).toBe(true)
    expect(insideCameraHelper({ x: 0, y: halfSize.y + 0.6 + 1e-9, z: centreZ }, scale)).toBe(false)
    expect(insideCameraHelper({ x: 0, y: 0, z: centreZ - halfSize.z - 0.075 + 1e-9 }, scale)).toBe(true)
    expect(insideCameraHelper({ x: 0, y: 0, z: centreZ - halfSize.z - 0.075 - 1e-9 }, scale)).toBe(false)
  })

  it('a degenerate scale never counts as inside', () => {
    expect(insideCameraHelper({ x: 0, y: 0, z: 0 }, { x: 0, y: 1, z: 1 })).toBe(false)
    expect(insideCameraHelper({ x: Number.NaN, y: 0, z: 0 }, ONE)).toBe(false)
  })
})

describe('hideCameraHelpersAround: hides the helpers the editor camera is inside, shows them again when it leaves', () => {
  function cameraNode(position: THREE.Vector3, rotationY = 0) {
    const node = new THREE.Group()
    node.position.copy(position)
    node.rotation.y = rotationY
    const helper = new THREE.Group()
    node.add(helper)
    const scene = new THREE.Scene()
    scene.add(node)
    return { node, helper, unregister: registerCameraHelper(helper) }
  }

  it('follows the editor camera and the camera node; a helper someone else hid is left alone', () => {
    const a = cameraNode(new THREE.Vector3(2, 1, 0), Math.PI / 2)
    const b = cameraNode(new THREE.Vector3(-3, 1, 0))
    try {
      // At camera A's node (its matrices not yet updated: the call brings them up to date).
      expect(hideCameraHelpersAround(new THREE.Vector3(2, 1, 0))).toBe(1)
      expect(a.helper.visible).toBe(false)
      expect(b.helper.visible).toBe(true)
      // Orbiting away 2 m: shown again.
      expect(hideCameraHelpersAround(new THREE.Vector3(2, 1, 2))).toBe(0)
      expect(a.helper.visible).toBe(true)
      // Camera A moves onto the editor camera (Set from view): hidden.
      a.node.position.set(2, 1, 2)
      expect(hideCameraHelpersAround(new THREE.Vector3(2, 1, 2))).toBe(1)
      expect(a.helper.visible).toBe(false)
      // A rotated camera: its lens points along local -Z, which camera A's rotation turns to world -X. 0.5 m in front of the lens front
      // (local z = lens front − 0.5) is outside even with the margin; 0.2 m in front is inside.
      const lensFrontZ = centreZ - halfSize.z
      expect(hideCameraHelpersAround(new THREE.Vector3(2 + (lensFrontZ - 0.5), 1, 2))).toBe(0)
      expect(hideCameraHelpersAround(new THREE.Vector3(2 + (lensFrontZ - 0.2), 1, 2))).toBe(1)
      // A helper hidden by someone else (not by this rule) is never shown by it.
      b.helper.visible = false
      expect(hideCameraHelpersAround(new THREE.Vector3(10, 1, 10))).toBe(0)
      expect(b.helper.visible).toBe(false)
      expect(a.helper.visible).toBe(true)
    } finally {
      a.unregister()
      b.unregister()
    }
  })

  it('an unregistered helper is not touched', () => {
    const a = cameraNode(new THREE.Vector3(0, 0, 0))
    a.unregister()
    expect(hideCameraHelpersAround(new THREE.Vector3(0, 0, 0))).toBe(0)
    expect(a.helper.visible).toBe(true)
  })
})

describe('cameraOutlineShown (camera-outlines design, UX review p2)', () => {
  it('in the Camera stage every camera’s outline; in Set only the selected camera’s; in Light the selected and the active camera’s', () => {
    for (const selected of [false, true]) for (const active of [false, true]) expect(cameraOutlineShown('camera', selected, active)).toBe(true)
    expect(cameraOutlineShown('set', false, false)).toBe(false)
    expect(cameraOutlineShown('set', false, true)).toBe(false)
    expect(cameraOutlineShown('set', true, false)).toBe(true)
    expect(cameraOutlineShown('light', false, false)).toBe(false)
    expect(cameraOutlineShown('light', false, true)).toBe(true)
    expect(cameraOutlineShown('light', true, false)).toBe(true)
  })
})
