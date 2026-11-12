;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import ReactThreeTestRenderer from '@react-three/test-renderer'
import * as THREE from 'three'
import { horizontalFovDeg, verticalFovDeg } from '../core/optics/lens'
import { addNode, addShot, setActiveCamera, updateNode } from '../core/scene/edit'
import { createCamera, createEmptyScene } from '../core/schema/factory'
import type { CameraNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { ACTIVE_CAMERA_COLOUR, CAMERA_COLOUR } from './CameraObject'
import { EDITOR_ONLY } from './metering'
import { dropHeight } from './placement'
import { getObject, SCENE_ROOT_ID } from './objectRegistry'
import { SceneNodes } from './SceneNodes'

const S = () => useDocumentStore.getState()
const act = ReactThreeTestRenderer.act

function load(patch: Partial<CameraNode> = {}) {
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, { ...createCamera('C'), ...patch, id: 'C' }))
}

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
})

const helper = (): THREE.Group => {
  let found: THREE.Object3D | undefined
  getObject('C')?.traverse((o) => o.userData[EDITOR_ONLY] === true && (found ??= o))
  expect(found).toBeDefined()
  return found as THREE.Group
}
const frustumOf = (): THREE.LineSegments => {
  const lines = helper().children.filter((o): o is THREE.LineSegments => (o as THREE.LineSegments).isLineSegments && (o as THREE.LineSegments).frustumCulled === false)
  expect(lines).toHaveLength(1)
  return lines[0] as THREE.LineSegments
}
const corners = (g: THREE.BufferGeometry): THREE.Vector3[] => {
  const p = g.getAttribute('position')
  return [0, 1, 2, 3].map((i) => new THREE.Vector3().fromBufferAttribute(p, i * 2 + 1))
}

describe('the camera helper', () => {
  it('is registered under the node id, editor-only, unlit, not tone mapped, and never casts or receives shadows', async () => {
    load()
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    expect(getObject('C')).toBeDefined()
    const h = helper()
    h.traverse((o) => {
      const m = o as THREE.Mesh
      if (!m.isMesh && !(o as THREE.LineSegments).isLineSegments) return
      expect([o.type, m.castShadow]).toEqual([o.type, false])
      expect(m.receiveShadow).toBe(false)
      const mat = m.material as THREE.Material
      expect(mat.type === 'MeshBasicMaterial' || mat.type === 'LineBasicMaterial').toBe(true)
      expect(mat.toneMapped).toBe(false)
    })
    await r.unmount()
  })

  it('has an invisible pickable body, and its frustum lines are not pickable', async () => {
    load()
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const meshes = helper().children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).isMesh)
    expect(meshes.some((m) => (m.material as THREE.Material).visible === false)).toBe(true)
    expect(meshes.some((m) => (m.material as THREE.Material).visible)).toBe(true)
    const hits: THREE.Intersection[] = []
    frustumOf().raycast(new THREE.Raycaster(new THREE.Vector3(0, 0, 5), new THREE.Vector3(0, 0, -1)), hits)
    expect(hits).toHaveLength(0)
    await r.unmount()
  })

  it('draws the frustum corners at the focus distance where horizontalFovDeg and verticalFovDeg say, with the focus rectangle', async () => {
    load({ focalLength: 50, focusDistance: 3 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const f = frustumOf()
    const [c0] = corners(f.geometry)
    expect(f.geometry.getAttribute('position').count).toBe(16)
    expect(c0!.z).toBeCloseTo(-3, 6)
    expect(Math.abs(c0!.x)).toBeCloseTo(3 * Math.tan((horizontalFovDeg(36, 50) * Math.PI) / 360), 6)
    expect(Math.abs(c0!.y)).toBeCloseTo(3 * Math.tan((verticalFovDeg(24, 50) * Math.PI) / 360), 6)
    await r.unmount()
  })

  it('follows the focal length and the focus distance, and a longer focus is cut at 30 m without the rectangle', async () => {
    load({ focalLength: 50, focusDistance: 3 })
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const wide = Math.abs(corners(frustumOf().geometry)[0]!.x)
    await act(async () => S().apply((d) => updateNode(d, null, 'C', { focalLength: 135 })))
    expect(Math.abs(corners(frustumOf().geometry)[0]!.x)).toBeLessThan(wide)
    await act(async () => S().apply((d) => updateNode(d, null, 'C', { focusDistance: 100 })))
    const f = frustumOf()
    expect(f.geometry.getAttribute('position').count).toBe(8)
    expect(corners(f.geometry)[0]!.z).toBeCloseTo(-30, 6)
    await r.unmount()
  })

  it('follows a shot override of the focal length', async () => {
    load({ focalLength: 50, focusDistance: 3 })
    S().apply((d) => addShot(d, { id: 'shot', name: 'S', notes: '', cameraId: null, overrides: {} }, null))
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const base = Math.abs(corners(frustumOf().geometry)[0]!.x)
    await act(async () => {
      S().apply((d) => updateNode(d, 'shot', 'C', { focalLength: 18 }))
      useEditorStore.setState({ activeShotId: 'shot' })
    })
    expect(Math.abs(corners(frustumOf().geometry)[0]!.x)).toBeGreaterThan(base)
    await r.unmount()
  })

  it('is drawn in a distinct colour while it is the active camera', async () => {
    load()
    const r = await ReactThreeTestRenderer.create(<SceneNodes />)
    const colourOfFrustum = () => (frustumOf().material as THREE.LineBasicMaterial).color.getHexString()
    expect(colourOfFrustum()).toBe(new THREE.Color(CAMERA_COLOUR).getHexString())
    await act(async () => S().apply((d) => setActiveCamera(d, 'C')))
    expect(colourOfFrustum()).toBe(new THREE.Color(ACTIVE_CAMERA_COLOUR).getHexString())
    expect(ACTIVE_CAMERA_COLOUR).not.toBe(CAMERA_COLOUR)
    await r.unmount()
  })
})

/** A 1 m box 3 m up, added to the scene root: dropped, it should fall to the floor, not onto a helper. */
function droppedBox(): THREE.Mesh {
  const m = new THREE.Mesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshBasicMaterial())
  m.position.set(0, 3, 0)
  getObject(SCENE_ROOT_ID)!.add(m)
  return m
}

it('a box dropped over a camera falls past its body to the floor', async () => {
  load({ transform: { position: { x: 0, y: 1, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } })
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  const box = droppedBox()
  expect(dropHeight(box, getObject(SCENE_ROOT_ID)!)).toBeCloseTo(-2.5, 9)
  await r.unmount()
})

it('the pickable volume is the body and lens barrel bounds plus at most 5 cm on each side', async () => {
  load()
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  const meshes = helper().children.filter((o): o is THREE.Mesh => (o as THREE.Mesh).isMesh)
  const bounds = (list: THREE.Mesh[]) => {
    const b = new THREE.Box3()
    for (const m of list) {
      m.geometry.computeBoundingBox()
      b.union(m.geometry.boundingBox!.clone().applyMatrix4(m.matrix.clone().compose(m.position, m.quaternion, m.scale)))
    }
    return b
  }
  const pick = bounds(meshes.filter((m) => (m.material as THREE.Material).visible === false))
  const body = bounds(meshes.filter((m) => (m.material as THREE.Material).visible))
  for (const axis of ['x', 'y', 'z'] as const) {
    expect(body.min[axis] - pick.min[axis]).toBeGreaterThanOrEqual(-1e-9)
    expect(body.min[axis] - pick.min[axis]).toBeLessThanOrEqual(0.05 + 1e-6)
    expect(pick.max[axis] - body.max[axis]).toBeGreaterThanOrEqual(-1e-9)
    expect(pick.max[axis] - body.max[axis]).toBeLessThanOrEqual(0.05 + 1e-6)
  }
  await r.unmount()
})
