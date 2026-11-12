;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import { useThree } from '@react-three/fiber'
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { useEffect } from 'react'
import type * as THREE from 'three'
import { exposureFromEv } from '../core/light/exposure'
import { setEnvironment } from '../core/scene/edit'
import { createEmptyScene } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { Exposure } from './Exposure'
import { hasMeterProbe } from './metering'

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
  expect(exposure()).toBeCloseTo(exposureFromEv(10), 10)
  await ReactThreeTestRenderer.act(async () => S().apply((d) => setEnvironment(d, { exposureEv: 4 })))
  expect(exposure()).toBeCloseTo(exposureFromEv(4), 10)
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
