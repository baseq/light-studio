import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import type { HoldEvent } from './hold'
import { openHoldRing } from './holdRing'
import { claimTap, resetTapClaim } from './tap'

const E = () => useEditorStore.getState()
const hold = (nodeId: string | null): HoldEvent => ({ pointerId: 7, client: { x: 10, y: 20 }, nodeId, floorPoint: { x: 1, y: 0, z: 2 }, button: 'touch' })

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  resetTapClaim()
  E().select('a')
})
afterEach(() => resetTapClaim())

describe('a hold opens a ring (owner decision 2026-12-16: on empty floor it deselects, as a tap there does)', () => {
  it('on empty floor: the selection is dropped, so what is added is not aimed at it; the Add ring opens there', () => {
    openHoldRing(hold(null))
    expect(E().selectedId).toBeNull()
    expect(E().ring).toMatchObject({ kind: 'add', nodeId: null, at: { x: 10, y: 20 }, floorPoint: { x: 1, y: 0, z: 2 }, pointerId: 7 })
  })
  it('on an object: the selection stays; its ring opens', () => {
    openHoldRing(hold('b'))
    expect(E().selectedId).toBe('a')
    expect(E().ring).toMatchObject({ kind: 'object', nodeId: 'b' })
  })
  it('on a gizmo handle standing over empty floor: the selection stays, as after a tap on it', () => {
    claimTap()
    openHoldRing(hold(null))
    expect(E().selectedId).toBe('a')
    expect(E().ring).toMatchObject({ kind: 'add' })
  })
})
