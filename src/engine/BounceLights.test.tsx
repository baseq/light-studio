;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { addNode } from '../core/scene/edit'
import { createEmptyScene, createFrame, createLight } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { BounceLights, bounceShadowLights, invalidateBounce } from './BounceLights'
import { shadowSourceCount } from './pcss'
import { SceneNodes } from './SceneNodes'

const S = () => useDocumentStore.getState()
const act = ReactThreeTestRenderer.act

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS, viewMode: 'lit', qualityTier: 'high' })
})

describe('BounceLights', () => {
  it("leaves no frame spot among pcss's shadow sources once it is unmounted", async () => {
    S().load(createEmptyScene('t', 0))
    const lamp = createLight('spot', 'L')
    S().apply((d) => addNode(d, { ...lamp, id: 'L', intensity: 20000, coneDeg: 60, transform: { ...lamp.transform, position: { x: 0, y: 1.3, z: 3 } } }))
    S().apply((d) => addNode(d, { ...createFrame('F'), id: 'F' }))
    invalidateBounce()
    const r = await ReactThreeTestRenderer.create(
      <>
        <SceneNodes />
        <BounceLights />
      </>,
    )
    await act(async () => r.advanceFrames(2, 1 / 60))
    expect(bounceShadowLights().length).toBeGreaterThan(0)
    expect(shadowSourceCount()).toBeGreaterThan(0)
    await act(async () => r.unmount())
    expect(shadowSourceCount()).toBe(0)
  })
})
