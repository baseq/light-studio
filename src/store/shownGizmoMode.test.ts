import { setTarget, addNode } from '../core/scene/edit'
import { createCamera, createEmptyScene, createLight, createProp, createWall } from '../core/schema/factory'
import { shownGizmoMode } from './shownGizmoMode'

describe('shownGizmoMode: the handles the gizmo shows (shared with the Transform bar)', () => {
  it('a box shows every mode; a wall moves only; a light or camera shows move handles in Scale mode', () => {
    const box = createProp('box', 'B')
    for (const m of ['translate', 'rotate', 'scale'] as const) expect(shownGizmoMode(m, box)).toBe(m)
    expect(shownGizmoMode('rotate', createWall({ x: 0, z: 0 }, { x: 1, z: 0 }, 'W')!)).toBe('translate')
    expect(shownGizmoMode('scale', createLight('spot', 'L'))).toBe('translate')
    expect(shownGizmoMode('scale', createCamera('C'))).toBe('translate')
    expect(shownGizmoMode('rotate', createCamera('C'))).toBe('rotate')
  })
  it('a sun, and an aimed light, show move handles in Rotate mode', () => {
    expect(shownGizmoMode('rotate', createLight('sun', 'Sun'))).toBe('translate')
    const d = createEmptyScene('t', 0)
    addNode(d, { ...createLight('spot', 'L'), id: 'l' })
    setTarget(d, null, 'l', { x: 0, y: 1, z: 0 })
    expect(shownGizmoMode('rotate', d.nodes.l!)).toBe('translate')
    expect(shownGizmoMode('rotate', null)).toBe('rotate')
  })
})
