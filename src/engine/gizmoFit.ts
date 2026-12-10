import * as THREE from 'three'
import type { GridInsets } from '../core/view/viewRects'

/** The gizmo's handles on screen (gizmo-fit design, UX review m5): a band this wide (CSS px), over a dark outline this much wider each side. */
export const HANDLE_WIDTH_PX = 4
export const OUTLINE_PX = 1.5
/** The smallest unit radius (the X, Y, Z rings, CSS px): rings 56 px across, a fingertip. */
export const MIN_UNIT_RADIUS_PX = 28
/** How far inside the free area the gizmo's reach ends (CSS px). */
export const EDGE_MARGIN_PX = 4
/** How far the gizmo reaches, in unit radii: the rotate ring that turns about the eye (1.25); the arrows' tips. */
export const GIZMO_REACH = { rotate: 1.25, translate: 1.15, scale: 1.15 } as const

type Rect = { x: number; y: number; width: number; height: number }
type Point = { x: number; y: number }

/**
 * The gizmo's unit radius on screen (CSS px) at `size` in a view `viewHeightPx` tall, as three-stdlib's TransformControlsGizmo scales its
 * handles: `factor × size / 7` world units, factor = distance × min(1.9 tan(fov/2) / zoom, 7) (perspective) or (top − bottom) / zoom.
 * `stretch` (perspective): how much larger the gizmo is drawn off the view's centre, see `perspectiveStretch`.
 */
export function gizmoUnitPx(size: number, viewHeightPx: number, camera: THREE.Camera, stretch = 1): number {
  const ortho = camera as THREE.OrthographicCamera
  if (ortho.isOrthographicCamera) return (size / 7) * viewHeightPx
  const cam = camera as THREE.PerspectiveCamera
  const tan = Math.tan((Math.PI * cam.fov) / 360)
  return stretch * (size / 7) * Math.min((1.9 * tan) / cam.zoom, 7) * (viewHeightPx / (2 * tan))
}

const STRETCH_SAMPLES = 128
const eye = new THREE.Vector3()
const across = new THREE.Vector3()
const upward = new THREE.Vector3()
const sample = new THREE.Vector3()
const projected = new THREE.Vector3()
/**
 * How much larger than `gizmoUnitPx` says a perspective camera draws the gizmo at `world` and `size`, in a view `view` CSS px: the outer
 * ring (radius 1.25, turned to face the eye) is projected at 128 points and its farthest from the centre's page point counts. Off the
 * view's centre the gizmo is nearer in depth than in distance, and drawn longer across the view still.
 */
export function perspectiveStretch(camera: THREE.Camera, world: THREE.Vector3, view: { width: number; height: number }, size: number): number {
  const cam = camera as THREE.PerspectiveCamera
  if (!cam.isPerspectiveCamera) return 1
  const camPos = new THREE.Vector3().setFromMatrixPosition(cam.matrixWorld)
  const tan = Math.tan((Math.PI * cam.fov) / 360)
  const radius = (1.25 * world.distanceTo(camPos) * Math.min((1.9 * tan) / cam.zoom, 7) * size) / 7
  // At the eye (a camera set from the view) or behind it nothing is drawn to measure.
  if (!(radius > 1e-9) || world.clone().applyMatrix4(cam.matrixWorldInverse).z >= 0) return 1
  eye.copy(camPos).sub(world).normalize()
  across.set(0, 1, 0).cross(eye)
  if (across.lengthSq() < 1e-9) across.set(1, 0, 0)
  across.normalize()
  upward.copy(eye).cross(across)
  const centre = projected.copy(world).project(cam)
  const cx = centre.x
  const cy = centre.y
  let far = 0
  for (let i = 0; i < STRETCH_SAMPLES; i++) {
    const a = (2 * Math.PI * i) / STRETCH_SAMPLES
    sample.copy(world).addScaledVector(across, radius * Math.cos(a)).addScaledVector(upward, radius * Math.sin(a)).project(cam)
    far = Math.max(far, Math.hypot(((sample.x - cx) / 2) * view.width, ((sample.y - cy) / 2) * view.height))
  }
  const plain = 1.25 * gizmoUnitPx(size, view.height, camera)
  const stretch = far / plain
  return Number.isFinite(stretch) && stretch > 0 ? stretch : 1
}

/** The part of the editor view (page CSS px) the screen leaves uncovered: less the top bar, an open drawer and the bottom controls' row. */
export function freeGizmoArea(editor: Rect, canvas: Rect, insets: GridInsets | null): Rect {
  if (!insets) return editor
  const left = Math.max(editor.x, canvas.x + insets.left)
  const top = Math.max(editor.y, canvas.y + insets.top)
  const right = Math.min(editor.x + editor.width, canvas.x + canvas.width - insets.right)
  const bottom = Math.min(editor.y + editor.height, canvas.y + canvas.height - insets.bottom - (insets.controls ?? 0))
  return { x: left, y: top, width: Math.max(0, right - left), height: Math.max(0, bottom - top) }
}

/**
 * The gizmo size that keeps its reach inside `free` around `centre`: `base` when it fits, else shrunk to end EDGE_MARGIN_PX inside the
 * nearest edge, but never a unit radius below MIN_UNIT_RADIUS_PX (and never above `base`).
 */
export function fitGizmoSize(p: { base: number; unitPxAtOne: number; reach: number; centre: Point; free: Rect }): number {
  const { base, unitPxAtOne, reach, centre, free } = p
  // No size on screen to go by (an empty view, an object at the eye): the normal size.
  if (!(unitPxAtOne > 0 && Number.isFinite(unitPxAtOne) && Number.isFinite(centre.x) && Number.isFinite(centre.y))) return base
  // The reach is the handles' centre line: the band's half width and its outline lie beyond it.
  const room =
    Math.min(centre.x - free.x, free.x + free.width - centre.x, centre.y - free.y, free.y + free.height - centre.y) - EDGE_MARGIN_PX - (HANDLE_WIDTH_PX / 2 + OUTLINE_PX)
  const smallest = Math.min(base, MIN_UNIT_RADIUS_PX / unitPxAtOne)
  return Math.min(base, Math.max(smallest, room / (reach * unitPxAtOne)))
}

/**
 * Sizes the drawn gizmo (`controls.gizmo.size`, the only reader of the size in three-stdlib) without the controls' `size` setter, whose
 * change event would mark the camera view for drawing again on every frame the size follows an orbit. Set before the frame's render, so
 * no frame needs requesting. The pickers are scaled with the handles, so the frame pressed on picks at the size drawn.
 */
export function setGizmoSize(controls: { gizmo: { size: number } }, size: number): void {
  controls.gizmo.size = size
}

type Band = { band: THREE.Mesh; outline: THREE.Mesh; curve: THREE.Curve<THREE.Vector3>; segments: number; closed: boolean }
const BANDS = 'lightStudioBands'
const BUILT_AT = 'lightStudioBandsPx'
/** Drawn before every band (three-stdlib draws its handles at renderOrder Infinity). */
const OUTLINE_ORDER = 1e9

function bandGeometry(b: Band, radius: number): THREE.TubeGeometry {
  return new THREE.TubeGeometry(b.curve, b.segments, radius, 6, b.closed)
}

function bandMaterial(color: THREE.Color, opacity: number): THREE.MeshBasicMaterial {
  return new THREE.MeshBasicMaterial({ color, opacity, transparent: true, depthTest: false, depthWrite: false, side: THREE.DoubleSide, fog: false, toneMapped: false })
}

/** A line's points; a closed one (its last point on its first) without the repeat. */
function linePoints(line: THREE.Line): { points: THREE.Vector3[]; closed: boolean } {
  const pos = line.geometry.getAttribute('position')
  const points = Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i))
  const closed = points.length > 2 && points[0]!.distanceTo(points[points.length - 1]!) < 1e-6
  return { points: closed ? points.slice(0, -1) : points, closed }
}

/**
 * Replaces every `THREE.Line` of three-stdlib's visible gizmo (`gizmo.gizmo.translate|rotate|scale`), which WebGL draws 1 px wide, with
 * a band HANDLE_WIDTH_PX wide over a dark outline OUTLINE_PX wider each side, `unitPx` being the gizmo's unit radius on screen now. Both
 * keep the line's name and tag, so three-stdlib's update turns, flips, hides and highlights them as it did the line. Called every frame:
 * the bands are rebuilt only when `unitPx` has changed by more than 15% since they were built.
 */
export function thickenGizmoLines(gizmo: { gizmo: Record<'translate' | 'rotate' | 'scale', THREE.Object3D> }, unitPx: number): void {
  // Not a size (an empty view): the handles stay as they are.
  if (!(unitPx > 0 && Number.isFinite(unitPx))) return
  for (const group of Object.values(gizmo.gizmo)) {
    let bands = group.userData[BANDS] as Band[] | undefined
    if (!bands) {
      bands = []
      for (const child of [...group.children]) {
        const line = child as THREE.Line & { tag?: string }
        if (!line.isLine) continue
        const { points, closed } = linePoints(line)
        const material = line.material as THREE.LineBasicMaterial
        const curve = points.length === 2 ? new THREE.LineCurve3(points[0]!, points[1]!) : new THREE.CatmullRomCurve3(points, closed)
        const b: Band = {
          band: new THREE.Mesh(undefined, bandMaterial(material.color.clone(), material.opacity)),
          outline: new THREE.Mesh(undefined, bandMaterial(new THREE.Color(0x000000), 0.6 * material.opacity)),
          curve,
          segments: Math.max(1, points.length),
          closed,
        }
        for (const mesh of [b.outline, b.band]) {
          mesh.name = line.name
          ;(mesh as THREE.Mesh & { tag?: string }).tag = line.tag
        }
        b.band.renderOrder = line.renderOrder
        b.outline.renderOrder = OUTLINE_ORDER
        // three-stdlib's update greys every handle's material on highlight or dimming: the outline stays black, following only its band's
        // opacity (dimmed with it).
        const outlineMaterial = b.outline.material as THREE.MeshBasicMaterial
        const bandMaterialOf = b.band.material as THREE.MeshBasicMaterial
        b.outline.onBeforeRender = () => {
          outlineMaterial.color.setHex(0x000000)
          outlineMaterial.opacity = 0.6 * bandMaterialOf.opacity
        }
        group.remove(line)
        line.geometry.dispose()
        group.add(b.outline, b.band)
        bands.push(b)
      }
      group.userData[BANDS] = bands
    }
    const built = group.userData[BUILT_AT] as number | undefined
    if (built !== undefined && Math.abs(unitPx / built - 1) <= 0.15) continue
    group.userData[BUILT_AT] = unitPx
    for (const b of bands) {
      b.band.geometry.dispose()
      b.outline.geometry.dispose()
      b.band.geometry = bandGeometry(b, HANDLE_WIDTH_PX / 2 / unitPx)
      b.outline.geometry = bandGeometry(b, (HANDLE_WIDTH_PX / 2 + OUTLINE_PX) / unitPx)
    }
  }
}
