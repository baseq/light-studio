// Scenes for the depth-of-field tests, as whole scene documents (version 9) opened with `openSceneDocument`. Plain objects matching the
// schema (src/core/schema/types.ts): the e2e build resolves imports as Node does, which the app's factories do not support.

type Vec = { x: number; y: number; z: number }
type Quat = Vec & { w: number }

/** A camera rotation (YXZ, as the app turns cameras; a camera looks along its -Z) that looks from `from` toward `to`. */
export function lookRotation(from: Vec, to: Vec): Quat {
  const dx = to.x - from.x
  const dy = to.y - from.y
  const dz = to.z - from.z
  const yaw = Math.atan2(-dx, -dz)
  const pitch = Math.asin(dy / Math.hypot(dx, dy, dz))
  const [sy, cy, sx, cx] = [Math.sin(yaw / 2), Math.cos(yaw / 2), Math.sin(pitch / 2), Math.cos(pitch / 2)]
  return { x: cy * sx, y: sy * cx, z: -sy * sx, w: cy * cx }
}

export type Lens = { focalLength: number; fNumber: number; focusDistance: number; iso?: number; shutterAngle?: number; ndStops?: number; sensorWidth?: number; sensorHeight?: number }

type Doc = { metadata: { title: string; [k: string]: unknown }; nodes: Record<string, unknown>; nodeOrder: string[]; activeCameraId: string | null; [k: string]: unknown }

export type SceneBuilder = {
  doc: Doc
  /** Adds a prop centred at `at`, `size` metres along x, y and z. */
  prop(shape: 'box' | 'sphere' | 'cylinder' | 'plane', at: Vec, size: Vec, colour: string, surface?: 'paint' | 'chrome' | 'grey18', rotation?: Quat): void
}

const transform = (position: Vec, rotation: Quat = { x: 0, y: 0, z: 0, w: 1 }, scale: Vec = { x: 1, y: 1, z: 1 }) => ({ position, rotation, scale })

/** A scene with a sun at `sunFrom` (shining toward the origin; none when null) and a camera at `cameraAt` looking at `lookAt` through `lens`. */
export function dofScene(cameraAt: Vec, lookAt: Vec, lens: Lens, sunFrom: Vec | null = { x: 3, y: 6, z: 4 }): SceneBuilder {
  const nodes: Record<string, unknown> = {}
  const nodeOrder: string[] = []
  const add = (id: string, node: object) => {
    nodes[id] = { id, parentId: null, visible: true, ...node }
    nodeOrder.push(id)
  }
  if (sunFrom) {
    add('sun', {
      kind: 'light', name: 'Sun', transform: transform(sunFrom), lightType: 'sun', enabled: true, colorKelvin: 5600, intensity: 100000,
      coneDeg: 40, penumbra: 0.2, width: 1, height: 1, gel: { kind: 'none' }, castShadow: true, shadowMapSize: 1024, target: null,
    })
  }
  add('camera', {
    kind: 'camera', name: 'Camera 1', transform: transform(cameraAt, lookRotation(cameraAt, lookAt)), sensorPreset: lens.sensorWidth ? 'custom' : 'full-frame',
    sensorWidth: lens.sensorWidth ?? 36, sensorHeight: lens.sensorHeight ?? 24, focalLength: lens.focalLength, fNumber: lens.fNumber, focusDistance: lens.focusDistance,
    iso: lens.iso ?? 100, shutterAngle: lens.shutterAngle ?? 180, frameRate: 24, ndStops: lens.ndStops ?? 0, frameGuide: 'gate', target: null,
  })
  const doc: Doc = {
    version: 9,
    metadata: { title: 'Depth of field', author: '', created: 0, modified: 0 },
    nodes,
    nodeOrder,
    shots: {},
    shotOrder: [],
    assets: {},
    environment: { source: { kind: 'none' }, illuminanceLux: 0, rotationDeg: 0, showBackground: true, exposureEv: 14 },
    activeCameraId: 'camera',
    // The largest bounds (no object of these scenes is near them), and no bounce light (M3 Task 5c): these scenes measure the depth of
    // field of the direct light's picture, as they did before bounce existed.
    bounds: { width: 200, depth: 200, height: 50 },
    bounce: false,
  }
  let n = 0
  return {
    doc,
    prop(shape, at, size, colour, surface = 'paint', rotation) {
      add(`prop-${++n}`, { kind: 'prop', name: `${shape} ${n}`, transform: transform(at, rotation, size), shape, color: colour, surface, castShadow: true, receiveShadow: true })
    },
  }
}
