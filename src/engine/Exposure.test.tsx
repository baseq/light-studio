;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { useThree } from '@react-three/fiber'
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { useEffect } from 'react'
import type * as THREE from 'three'
import { exposureScale } from '../core/optics/exposure'
import { setEnvironment } from '../core/scene/edit'
import { createCamera, createEmptyScene } from '../core/schema/factory'
import { Object3D } from 'three'
import { registerObject } from './objectRegistry'
import { setActiveCameraNode } from './views/activeCamera'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { Exposure } from './Exposure'
import { hasMeterProbe, meterAverageLuminance } from './metering'

const S = () => useDocumentStore.getState()

let renderer: THREE.WebGLRenderer | null = null
function CaptureRenderer() {
  const gl = useThree((s) => s.gl)
  useEffect(() => {
    renderer = gl
  }, [gl])
  return null
}

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().load(createEmptyScene('t', 0))
  S().apply((d) => setEnvironment(d, { exposureEv: 10 }))
})

it('applies the document exposure in Lit view and 1 in Layout view', async () => {
  useEditorStore.setState({ viewMode: 'layout' })
  const r = await ReactThreeTestRenderer.create(
    <>
      <Exposure />
      <CaptureRenderer />
    </>,
  )
  const exposure = () => renderer!.toneMappingExposure
  expect(exposure()).toBe(1)
  await ReactThreeTestRenderer.act(async () => useEditorStore.setState({ viewMode: 'lit' }))
  expect(exposure()).toBeCloseTo(exposureScale(10), 10)
  await ReactThreeTestRenderer.act(async () => S().apply((d) => setEnvironment(d, { exposureEv: 4 })))
  expect(exposure()).toBeCloseTo(exposureScale(4), 10)
  await ReactThreeTestRenderer.act(async () => useEditorStore.setState({ viewMode: 'layout' }))
  expect(exposure()).toBe(1)
  await r.unmount()
})

it('offers metering while mounted and withdraws it on unmount', async () => {
  const r = await ReactThreeTestRenderer.create(<Exposure />)
  expect(hasMeterProbe()).toBe(true)
  await r.unmount()
  expect(hasMeterProbe()).toBe(false)
})

it('gives no camera-view reading (null, never a dark one) while no view is Lit, so the scene lights are not in the scene', async () => {
  // An active camera with its object in the scene: only the missing lights can make the reading null.
  const camera = createCamera('C')
  setActiveCameraNode(camera)
  const unregister = registerObject(camera.id, new Object3D())
  const r = await ReactThreeTestRenderer.create(<Exposure />)
  useEditorStore.setState({ viewMode: 'layout', viewLayout: 'editor' })
  expect(meterAverageLuminance('camera')).toBeNull()
  await r.unmount()
  unregister()
  setActiveCameraNode(null)
})
