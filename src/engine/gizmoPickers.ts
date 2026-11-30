import * as THREE from 'three'

/** How much wider the gizmo's invisible grab areas are than three-stdlib's: on a touch screen, and with a mouse (spec 4). */
export const PICKER_WIDTH = { touch: 2.5, mouse: 1.5 } as const
/** How far from a handle's grab area (CSS px) a press still grabs it: a finger, and a mouse (spec 4). */
export const NEAR_MISS_PX = { touch: 24, mouse: 10 } as const

type Mode = 'translate' | 'rotate' | 'scale'
type Euler = [number, number, number]

const HALF = Math.PI / 2
/** A picker geometry for widening factor k, and where three-stdlib's `setupGizmo` places it (baked into the geometry). */
type Shape = { geometry: (k: number) => THREE.BufferGeometry; position?: (k: number) => Euler; rotation?: Euler; scale?: (k: number) => Euler }

/** The arrows and rings take k; the plane squares take min(k, 1.5) (a larger square would crowd the arrows). */
const planeK = (k: number) => Math.min(k, 1.5)

// three-stdlib's picker shapes (TransformControlsGizmo: `pickerTranslate`, `pickerRotate`, `pickerScale`), with the arrows' radius (0.2),
// the rings' tube (0.1) and the planes' size as functions of k. At k = 1 each is exactly three-stdlib's. Shapes not listed (the centre
// octahedron, the trackball sphere, the scale cubes) are left as they are.
const arrow = (length: number) => (k: number) => new THREE.CylinderGeometry(0.2 * k, 0, length, 4, 1, false)
const ring = (radius: number, radial: number) => (k: number) => new THREE.TorusGeometry(radius, 0.1 * k, radial, 24)
const square = (k: number) => new THREE.PlaneGeometry(0.4 * planeK(k), 0.4 * planeK(k))
const SHAPES: Record<Mode, Record<string, Shape>> = {
  translate: {
    X: { geometry: arrow(1), position: () => [0.6, 0, 0], rotation: [0, 0, -HALF] },
    Y: { geometry: arrow(1), position: () => [0, 0.6, 0] },
    Z: { geometry: arrow(1), position: () => [0, 0, 0.6], rotation: [HALF, 0, 0] },
    // Grown from the gizmo's centre, so the square's inner corner stays on it, as three-stdlib's is.
    XY: { geometry: square, position: (k) => [0.2 * planeK(k), 0.2 * planeK(k), 0] },
    YZ: { geometry: square, position: (k) => [0, 0.2 * planeK(k), 0.2 * planeK(k)], rotation: [0, HALF, 0] },
    XZ: { geometry: square, position: (k) => [0.2 * planeK(k), 0, 0.2 * planeK(k)], rotation: [-HALF, 0, 0] },
  },
  rotate: {
    X: { geometry: ring(1, 4), rotation: [0, -HALF, -HALF] },
    Y: { geometry: ring(1, 4), rotation: [HALF, 0, 0] },
    Z: { geometry: ring(1, 4), rotation: [0, 0, -HALF] },
    E: { geometry: ring(1.25, 2) },
  },
  scale: {
    X: { geometry: arrow(0.8), position: () => [0.5, 0, 0], rotation: [0, 0, -HALF] },
    Y: { geometry: arrow(0.8), position: () => [0, 0.5, 0] },
    Z: { geometry: arrow(0.8), position: () => [0, 0, 0.5], rotation: [HALF, 0, 0] },
    // Scale's plane handles are flattened cubes: grown about their own centre (they sit out at the arrows' ends).
    XY: { geometry: () => new THREE.BoxGeometry(0.125, 0.125, 0.125), position: () => [0.85, 0.85, 0], scale: (k) => [3 * planeK(k), 3 * planeK(k), 0.2] },
    YZ: { geometry: () => new THREE.BoxGeometry(0.125, 0.125, 0.125), position: () => [0, 0.85, 0.85], scale: (k) => [0.2, 3 * planeK(k), 3 * planeK(k)] },
    XZ: { geometry: () => new THREE.BoxGeometry(0.125, 0.125, 0.125), position: () => [0.85, 0, 0.85], scale: (k) => [3 * planeK(k), 0.2, 3 * planeK(k)] },
  },
}

const WIDENED_BY = 'lightStudioPickerWidth'
const placement = new THREE.Object3D()

/** The shape's geometry for k with its placement baked in, as three-stdlib's `setupGizmo` bakes it. */
function bake(shape: Shape, k: number): THREE.BufferGeometry {
  const geometry = shape.geometry(k)
  placement.position.set(...(shape.position?.(k) ?? [0, 0, 0]))
  placement.rotation.set(...(shape.rotation ?? [0, 0, 0]))
  placement.scale.set(...(shape.scale?.(k) ?? [1, 1, 1]))
  placement.updateMatrix()
  return geometry.applyMatrix4(placement.matrix)
}

/**
 * Replaces the picker geometries of three-stdlib's TransformControlsGizmo (`gizmo.picker.translate|rotate|scale`) with widened ones:
 * arrow cylinders radius 0.2 × k, rotate tori tube 0.1 × k, plane pickers × min(k, 1.5). Idempotent per gizmo and factor.
 *
 * The pickers are the invisible meshes three-stdlib raycasts to find the handle under the pointer; the visible handles are separate. Each
 * picker is rebuilt from three-stdlib's own shape for k (never scaled from the current one), so a second call with another k replaces the
 * first.
 */
export function widenPickers(gizmo: { picker: Record<Mode, THREE.Object3D> }, k: number): void {
  for (const mode of Object.keys(SHAPES) as Mode[]) {
    const group = gizmo.picker[mode]
    if (group.userData[WIDENED_BY] === k) continue
    group.userData[WIDENED_BY] = k
    for (const child of group.children) {
      const shape = SHAPES[mode][child.name]
      const mesh = child as THREE.Mesh
      if (!shape || !mesh.isMesh) continue
      mesh.geometry.dispose()
      mesh.geometry = bake(shape, k)
    }
  }
}

/** Pixel offsets to try, nearest first: the press point itself, then rings at r/3, 2r/3 and r with 8, 12 and 16 directions. */
export function nearMissProbes(radiusPx: number): { dx: number; dy: number }[] {
  const probes = [{ dx: 0, dy: 0 }]
  for (const [fraction, directions] of [
    [1 / 3, 8],
    [2 / 3, 12],
    [1, 16],
  ] as const) {
    const r = radiusPx * fraction
    for (let i = 0; i < directions; i++) {
      const a = (2 * Math.PI * i) / directions
      probes.push({ dx: r * Math.cos(a), dy: r * Math.sin(a) })
    }
  }
  return probes
}
