import * as THREE from 'three'
import { TransformControls } from 'three-stdlib'
import {
  GIZMO_REACH,
  HANDLE_WIDTH_PX,
  MIN_UNIT_RADIUS_PX,
  OUTLINE_PX,
  fitGizmoSize,
  freeGizmoArea,
  gizmoUnitPx,
  perspectiveStretch,
  setGizmoSize,
  thickenGizmoLines,
} from './gizmoFit'

describe('gizmoUnitPx', () => {
  it('is size × 1.9 / 7 of the half height for a perspective camera at zoom 1', () => {
    const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
    expect(gizmoUnitPx(1.6, 700, cam)).toBeCloseTo(1.6 * (1.9 / 7) * 350, 6)
  })

  it('is larger off the view centre by the stretch given (an object nearer in depth than in distance)', () => {
    const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
    expect(gizmoUnitPx(1, 700, cam, 1.1)).toBeCloseTo(1.1 * (1.9 / 7) * 350, 6)
  })

  it('shrinks with zoom', () => {
    const cam = new THREE.PerspectiveCamera(50, 1, 0.1, 100)
    cam.zoom = 2
    expect(gizmoUnitPx(1, 700, cam)).toBeCloseTo((1.9 / 7) * 350 / 2, 6)
  })

  it('is size / 7 of the height for an orthographic camera', () => {
    const cam = new THREE.OrthographicCamera(-5, 5, 5, -5)
    expect(gizmoUnitPx(1, 700, cam)).toBeCloseTo(100, 6)
  })
})

describe('perspectiveStretch', () => {
  // A wide view (Android tablet in landscape) and a camera looking down at the floor, as the editor's does.
  const view = { width: 1280, height: 720 }
  const cam = new THREE.PerspectiveCamera(50, view.width / view.height, 0.1, 100)
  cam.position.set(0, 3, 6)
  cam.lookAt(0, 0, 0)
  cam.updateMatrixWorld()
  const toPx = (w: THREE.Vector3) => {
    const n = w.clone().project(cam)
    return { x: ((n.x + 1) / 2) * view.width, y: ((1 - n.y) / 2) * view.height }
  }
  /** How far from its centre's page point the outer ring (radius 1.25, facing the eye) is drawn at most, measured on 256 points (the stretch measures on 128: within 0.1 px). */
  function drawnReach(at: THREE.Vector3, size: number): number {
    const tan = Math.tan((Math.PI * cam.fov) / 360)
    const r = (at.distanceTo(cam.position) * Math.min(1.9 * tan, 7) * size) / 7
    const eye = cam.position.clone().sub(at).normalize()
    const u = new THREE.Vector3(0, 1, 0).cross(eye).normalize()
    const v = eye.clone().cross(u)
    const c = toPx(at)
    let far = 0
    for (let i = 0; i < 256; i++) {
      const a = (2 * Math.PI * i) / 256
      const p = toPx(at.clone().addScaledVector(u, 1.25 * r * Math.cos(a)).addScaledVector(v, 1.25 * r * Math.sin(a)))
      far = Math.max(far, Math.hypot(p.x - c.x, p.y - c.y))
    }
    return far
  }

  it('is 1 on the view axis', () => {
    expect(perspectiveStretch(cam, new THREE.Vector3(0, 0, 0), view, 1.6)).toBeCloseTo(1, 2)
  })

  for (const [name, at] of [
    ['high near the top edge', new THREE.Vector3(0, 2.6, 0)],
    ['far to the side', new THREE.Vector3(4, 1, 0)],
    ['high in a corner', new THREE.Vector3(-3.5, 2.4, 0.5)],
  ] as const) {
    it(`gives the outer ring's drawn reach for an object ${name}`, () => {
      const reach = 1.25 * gizmoUnitPx(1.6, view.height, cam, perspectiveStretch(cam, at, view, 1.6))
      expect(reach).toBeGreaterThanOrEqual(drawnReach(at, 1.6) - 0.1)
      expect(reach).toBeLessThan(drawnReach(at, 1.6) * 1.01)
    })
  }

  it('is 1 for an orthographic camera', () => {
    expect(perspectiveStretch(new THREE.OrthographicCamera(), new THREE.Vector3(0, 3, -4), view, 1)).toBe(1)
  })

  it('is 1 for an object at the eye (a camera set from the view) or behind it', () => {
    expect(perspectiveStretch(cam, cam.position.clone(), view, 1.6)).toBe(1)
    expect(perspectiveStretch(cam, new THREE.Vector3(0, 6, 12), view, 1.6)).toBe(1)
  })
})

describe('freeGizmoArea', () => {
  const canvas = { x: 0, y: 0, width: 1000, height: 800 }
  it('is the editor view less the top bar, an open side drawer and the bottom controls row', () => {
    expect(freeGizmoArea(canvas, canvas, { top: 60, right: 300, bottom: 0, left: 0, controls: 80 })).toEqual({ x: 0, y: 60, width: 700, height: 660 })
  })

  it('counts a bottom sheet with the controls row above it', () => {
    expect(freeGizmoArea(canvas, canvas, { top: 60, right: 0, bottom: 300, left: 0, controls: 80 })).toEqual({ x: 0, y: 60, width: 1000, height: 360 })
  })

  it('keeps to the editor view when it is part of the canvas (split view)', () => {
    const editor = { x: 0, y: 0, width: 500, height: 800 }
    expect(freeGizmoArea(editor, canvas, { top: 60, right: 0, bottom: 0, left: 0, controls: 80 })).toEqual({ x: 0, y: 60, width: 500, height: 660 })
  })

  it('is the editor view when nothing has set insets', () => {
    expect(freeGizmoArea(canvas, canvas, null)).toEqual(canvas)
  })
})

describe('fitGizmoSize', () => {
  const free = { x: 0, y: 60, width: 1000, height: 660 }
  // At size 1 the unit radius is 100 px: at 1.6 the rotate gizmo reaches 1.6 × 100 × 1.25 = 200 px.
  const fit = (x: number, y: number, mode: keyof typeof GIZMO_REACH = 'rotate') => fitGizmoSize({ base: 1.6, unitPxAtOne: 100, reach: GIZMO_REACH[mode], centre: { x, y }, free })

  it('keeps the normal size when the gizmo fits', () => {
    expect(fit(500, 400)).toBe(1.6)
  })

  // 150 px from the bar, less 4 px and the band's own half width and outline: the rings' centre line may reach 142.5 px.
  const room = 150 - 4 - (HANDLE_WIDTH_PX / 2 + OUTLINE_PX)
  it('shrinks a gizmo near the top bar so its drawn reach ends 4 px below it', () => {
    expect(fit(500, 210)).toBeCloseTo(room / 125, 6)
  })

  it('uses the Move reach of 1.15 in Move', () => {
    expect(fit(500, 210, 'translate')).toBeCloseTo(room / 115, 6)
  })

  it('never makes the rings smaller than 56 px across', () => {
    expect(fit(500, 70)).toBeCloseTo(MIN_UNIT_RADIUS_PX / 100, 6)
  })

  it('gives the smallest size to a centre under the top bar', () => {
    expect(fit(500, 20)).toBeCloseTo(MIN_UNIT_RADIUS_PX / 100, 6)
  })

  it('measures from the nearest edge: the left one', () => {
    expect(fit(150, 400)).toBeCloseTo(room / 125, 6)
  })

  it('keeps the normal size when the gizmo has no size on screen to go by', () => {
    for (const unitPxAtOne of [0, Number.NaN, Infinity]) expect(fitGizmoSize({ base: 1.6, unitPxAtOne, reach: 1.25, centre: { x: 500, y: 70 }, free })).toBe(1.6)
    expect(fitGizmoSize({ base: 1.6, unitPxAtOne: 100, reach: 1.25, centre: { x: Number.NaN, y: 70 }, free })).toBe(1.6)
  })

  it('never grows past the normal size, even when the minimum is larger', () => {
    expect(fitGizmoSize({ base: 0.2, unitPxAtOne: 100, reach: 1.25, centre: { x: 500, y: 70 }, free })).toBe(0.2)
  })
})

type Groups = Record<'translate' | 'rotate' | 'scale', THREE.Object3D>
function controls(): { gizmo: Groups } {
  const c = new TransformControls(new THREE.PerspectiveCamera(), undefined as unknown as HTMLElement)
  return (c as unknown as { gizmo: { gizmo: Groups } }).gizmo
}
const tube = (m: THREE.Object3D) => ((m as THREE.Mesh).geometry as THREE.TubeGeometry).parameters.radius
const bands = (g: THREE.Object3D, name: string) => g.children.filter((c) => c.name === name && (c as THREE.Mesh).isMesh && (c as THREE.Mesh).geometry.type === 'TubeGeometry') as THREE.Mesh[]

describe('thickenGizmoLines', () => {
  it('leaves no 1 px line in the visible gizmo', () => {
    const g = controls()
    thickenGizmoLines(g, 100)
    for (const group of Object.values(g.gizmo)) expect(group.children.some((c) => (c as THREE.Line).isLine)).toBe(false)
  })

  it('draws each rotate ring as a 4 px band over an outline 1.5 px wider each side, both keeping the ring name', () => {
    const g = controls()
    thickenGizmoLines(g, 100)
    const x = bands(g.gizmo.rotate, 'X')
    expect(x).toHaveLength(2)
    const [band, outline] = [...x].sort((a, b) => tube(a) - tube(b))
    expect(tube(band!)).toBeCloseTo(HANDLE_WIDTH_PX / 2 / 100, 6)
    expect(tube(outline!)).toBeCloseTo((HANDLE_WIDTH_PX / 2 + OUTLINE_PX) / 100, 6)
    // The band keeps the ring's red; the outline is dark and drawn first.
    expect((band!.material as THREE.MeshBasicMaterial).color.getHex()).toBe(0xff0000)
    expect((outline!.material as THREE.MeshBasicMaterial).color.getHex()).toBe(0x000000)
    expect(outline!.renderOrder).toBeLessThan(band!.renderOrder)
  })

  it('keeps the band on the ring: the X ring reaches radius 1', () => {
    const g = controls()
    thickenGizmoLines(g, 100)
    const band = bands(g.gizmo.rotate, 'X').sort((a, b) => tube(a) - tube(b))[0]!
    const pos = band.geometry.getAttribute('position')
    const far = Math.max(...Array.from({ length: pos.count }, (_, i) => new THREE.Vector3().fromBufferAttribute(pos, i).length()))
    expect(far).toBeCloseTo(1 + HANDLE_WIDTH_PX / 2 / 100, 2)
  })

  it('rebuilds the bands only when the scale changes by more than 15%', () => {
    const g = controls()
    thickenGizmoLines(g, 100)
    const before = bands(g.gizmo.rotate, 'Y')[0]!.geometry
    thickenGizmoLines(g, 110)
    expect(bands(g.gizmo.rotate, 'Y')[0]!.geometry).toBe(before)
    thickenGizmoLines(g, 50)
    const after = bands(g.gizmo.rotate, 'Y')
    expect(after).toHaveLength(2)
    expect(Math.min(...after.map(tube))).toBeCloseTo(HANDLE_WIDTH_PX / 2 / 50, 6)
  })

  it('keeps the bands it has when the scale is not a size (0, NaN): no NaN geometry', () => {
    const g = controls()
    thickenGizmoLines(g, 100)
    const before = bands(g.gizmo.rotate, 'Y')[0]!.geometry
    for (const unitPx of [0, Number.NaN, Infinity]) thickenGizmoLines(g, unitPx)
    expect(bands(g.gizmo.rotate, 'Y')[0]!.geometry).toBe(before)
    const fresh = controls()
    thickenGizmoLines(fresh, Number.NaN)
    for (const group of Object.values(fresh.gizmo))
      for (const child of group.children) {
        const pos = (child as THREE.Mesh).geometry?.getAttribute('position')
        if (pos) expect(Array.from(pos.array).some(Number.isNaN)).toBe(false)
      }
  })

  it('thickens the Move arrows’ shafts too', () => {
    const g = controls()
    thickenGizmoLines(g, 100)
    expect(bands(g.gizmo.translate, 'X')).toHaveLength(2)
  })
})

describe('setGizmoSize', () => {
  it('sizes the drawn gizmo without a change event (which would draw the camera view again each frame)', () => {
    const c = new TransformControls(new THREE.PerspectiveCamera(), undefined as unknown as HTMLElement)
    const changes = vi.fn()
    ;(c as unknown as THREE.EventDispatcher<{ change: object }>).addEventListener('change', changes)
    setGizmoSize(c as unknown as Parameters<typeof setGizmoSize>[0], 0.7)
    expect(changes).not.toHaveBeenCalled()
    expect((c as unknown as { gizmo: { size: number } }).gizmo.size).toBe(0.7)
  })
})

describe('the outline while a handle is grabbed', () => {
  it('stays black, at 0.6 of its band’s opacity, when three-stdlib highlights or dims the handles', () => {
    const camera = new THREE.PerspectiveCamera()
    camera.position.set(0, 2, 5)
    camera.lookAt(0, 0, 0)
    camera.updateMatrixWorld()
    const c = new TransformControls(camera, undefined as unknown as HTMLElement)
    const target = new THREE.Object3D()
    new THREE.Scene().add(target, c)
    c.attach(target)
    c.setMode('rotate')
    const g = (c as unknown as { gizmo: { gizmo: Groups } }).gizmo
    thickenGizmoLines(g, 100)
    ;(c as unknown as { axis: string }).axis = 'X'
    c.updateMatrixWorld()
    for (const name of ['X', 'Y']) {
      const [band, outline] = bands(g.gizmo.rotate, name).sort((a, b) => tube(a) - tube(b))
      outline!.onBeforeRender(undefined as never, undefined as never, camera, outline!.geometry, outline!.material as THREE.Material, null as never)
      const m = outline!.material as THREE.MeshBasicMaterial
      expect(m.color.getHex()).toBe(0x000000)
      expect(m.opacity).toBeCloseTo(0.6 * (band!.material as THREE.MeshBasicMaterial).opacity, 6)
    }
  })
})
