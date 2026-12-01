import ReactThreeTestRenderer from '@react-three/test-renderer'
import * as THREE from 'three'
import { addNode, setTarget } from '../core/scene/edit'
import { createEmptyScene, createLight } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { EDITOR_ONLY } from './metering'
import { TargetMarker } from './TargetMarker'

const S = () => useDocumentStore.getState()
const E = () => useEditorStore.getState()

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().load(createEmptyScene('t', 0))
  S().apply((d) => {
    addNode(d, { ...createLight('spot', 'Key'), id: 'l' })
    setTarget(d, null, 'l', { x: 1, y: 0.75, z: -2 })
    addNode(d, { ...createLight('spot', 'Free'), id: 'f' })
  })
})

const marker = (scene: THREE.Object3D) => scene.getObjectByName('target-marker')

describe('TargetMarker (aim-lock design, rule 10)', () => {
  it('shows the selected aimed light’s target: a marker at the target, editor-only (not in camera views or the plan)', async () => {
    E().select('l')
    const r = await ReactThreeTestRenderer.create(<TargetMarker />)
    const m = marker(r.scene.instance)
    expect(m).toBeDefined()
    expect(m!.userData[EDITOR_ONLY]).toBe(true)
    const dot = m!.getObjectByName('target-marker-dot')!
    expect(dot.position.toArray()).toEqual([1, 0.75, -2])
    expect(m!.getObjectByName('target-marker-line')).toBeDefined()
  })
  it('shows nothing with nothing selected, or for a free light', async () => {
    const r = await ReactThreeTestRenderer.create(<TargetMarker />)
    expect(marker(r.scene.instance)).toBeUndefined()
    await ReactThreeTestRenderer.act(async () => E().select('f'))
    expect(marker(r.scene.instance)).toBeUndefined()
  })
  it('frees the line’s GPU geometry when the marker goes (no leak while nothing aimed is selected)', async () => {
    E().select('l')
    const r = await ReactThreeTestRenderer.create(<TargetMarker />)
    const line = marker(r.scene.instance)!.getObjectByName('target-marker-line') as THREE.Line
    const disposed = vi.fn()
    line.geometry.addEventListener('dispose', disposed)
    await ReactThreeTestRenderer.act(async () => E().select('f'))
    expect(marker(r.scene.instance)).toBeUndefined()
    expect(disposed).toHaveBeenCalledTimes(1)
  })
})
