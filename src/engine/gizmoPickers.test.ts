import * as THREE from 'three'
import { TransformControls } from 'three-stdlib'
import { NEAR_MISS_PX, PICKER_WIDTH, nearMissProbes, widenPickers } from './gizmoPickers'

type Picker = Record<'translate' | 'rotate' | 'scale', THREE.Object3D>

/** A real three-stdlib gizmo (no renderer, no element). */
function gizmo(): { picker: Picker } {
  const controls = new TransformControls(new THREE.PerspectiveCamera(), undefined as unknown as HTMLElement)
  return (controls as unknown as { gizmo: { picker: Picker } }).gizmo
}

const mesh = (g: { picker: Picker }, mode: keyof Picker, name: string) => g.picker[mode].children.find((c) => c.name === name) as THREE.Mesh
const params = (m: THREE.Mesh) => (m.geometry as THREE.BufferGeometry & { parameters: Record<string, number> }).parameters
/** The picker's extent (its geometry's bounding box). */
const extent = (m: THREE.Mesh) => {
  m.geometry.computeBoundingBox()
  return m.geometry.boundingBox!.clone()
}

describe('widenPickers', () => {
  it('widens the arrows and rings by k: the translate X arrow radius 0.5, the rotate X ring tube 0.25 at k = 2.5', () => {
    const g = gizmo()
    widenPickers(g, 2.5)
    expect(params(mesh(g, 'translate', 'X')).radiusTop).toBe(0.5)
    expect(params(mesh(g, 'rotate', 'X')).tube).toBe(0.25)
  })

  it('changes nothing more when called twice', () => {
    const g = gizmo()
    widenPickers(g, 2.5)
    const arrow = mesh(g, 'translate', 'X').geometry
    const box = extent(mesh(g, 'translate', 'X'))
    widenPickers(g, 2.5)
    expect(mesh(g, 'translate', 'X').geometry).toBe(arrow)
    expect(params(mesh(g, 'translate', 'X')).radiusTop).toBe(0.5)
    expect(params(mesh(g, 'rotate', 'X')).tube).toBe(0.25)
    expect(extent(mesh(g, 'translate', 'X')).equals(box)).toBe(true)
  })

  it('keeps each picker where three-stdlib puts it: the X arrow along +X from 0.1 to 1.1, the X ring about X', () => {
    const g = gizmo()
    const before = { arrow: extent(mesh(g, 'translate', 'X')), ring: extent(mesh(g, 'rotate', 'X')) }
    widenPickers(g, 2.5)
    const arrow = extent(mesh(g, 'translate', 'X'))
    expect(arrow.min.x).toBeCloseTo(before.arrow.min.x, 6)
    expect(arrow.max.x).toBeCloseTo(before.arrow.max.x, 6)
    expect(arrow.max.y).toBeCloseTo(0.5, 6)
    const ring = extent(mesh(g, 'rotate', 'X'))
    // A ring about X lies in the YZ plane: thickened along X by the tube, its radius unchanged.
    expect(ring.max.x).toBeCloseTo(0.25, 6)
    expect(ring.max.y).toBeCloseTo(before.ring.max.y + 0.15, 6)
  })

  it('makes the plane squares min(k, 1.5) times larger, their inner corner still on the centre', () => {
    const g = gizmo()
    widenPickers(g, 2.5)
    const xy = extent(mesh(g, 'translate', 'XY'))
    expect(xy.min.x).toBeCloseTo(0, 6)
    expect(xy.min.y).toBeCloseTo(0, 6)
    expect(xy.max.x).toBeCloseTo(0.6, 6)
    expect(xy.max.y).toBeCloseTo(0.6, 6)
  })

  it('applies a new factor in place of the old one, not on top of it', () => {
    const g = gizmo()
    widenPickers(g, 2.5)
    widenPickers(g, 1.5)
    expect(params(mesh(g, 'translate', 'X')).radiusTop).toBeCloseTo(0.3, 9)
    expect(params(mesh(g, 'scale', 'X')).radiusTop).toBeCloseTo(0.3, 9)
    expect(params(mesh(g, 'rotate', 'E')).tube).toBeCloseTo(0.15, 9)
  })

  it('has the touch and mouse factors and radii of the spec', () => {
    expect(PICKER_WIDTH).toEqual({ touch: 2.5, mouse: 1.5 })
    expect(NEAR_MISS_PX).toEqual({ touch: 24, mouse: 10 })
  })
})

describe('nearMissProbes', () => {
  it('starts at the press point and goes outward, ring by ring, to the radius: 37 probes for 24 px', () => {
    const probes = nearMissProbes(24)
    expect(probes[0]).toEqual({ dx: 0, dy: 0 })
    const d = probes.map((p) => Math.hypot(p.dx, p.dy))
    for (let i = 1; i < d.length; i++) expect(d[i]!).toBeGreaterThanOrEqual(d[i - 1]! - 1e-9)
    expect(d[d.length - 1]).toBeCloseTo(24, 9)
    expect(probes).toHaveLength(37)
  })

  it('has 8, 12 and 16 directions on the rings at a third, two thirds and the whole radius', () => {
    const d = nearMissProbes(24).map((p) => Math.round(Math.hypot(p.dx, p.dy) * 1e6) / 1e6)
    expect(d.filter((r) => r === 8)).toHaveLength(8)
    expect(d.filter((r) => r === 16)).toHaveLength(12)
    expect(d.filter((r) => r === 24)).toHaveLength(16)
  })
})
