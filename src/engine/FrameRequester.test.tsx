// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { useDocumentStore } from '../store/documentStore'
import { FrameRequester } from './FrameRequester'

const three = vi.hoisted(() => {
  const state = { invalidate: vi.fn() as (frames?: number) => void, set: (p: Record<string, unknown>) => void Object.assign(state, p), get: () => state }
  return { invalidate: state.invalidate as ReturnType<typeof vi.fn>, canvas: null as unknown as HTMLCanvasElement, state }
})
vi.mock('@react-three/fiber', () => ({
  useThree: (select: (s: unknown) => unknown) => select({ ...three.state, invalidate: three.invalidate, gl: { domElement: three.canvas }, size: { width: 100, height: 50 } }),
}))

beforeEach(() => {
  three.canvas = document.createElement('canvas')
  three.invalidate.mockClear()
  three.state.invalidate = three.invalidate as unknown as (frames?: number) => void
})

it('react-three-fiber\u2019s own invalidate, as every component reads it from the store, marks the camera view to be drawn again', async () => {
  const { requestEditorFrame, takeFrameCause } = await import('./frames')
  const { unmount } = render(<FrameRequester />)
  expect(three.state.invalidate).not.toBe(three.invalidate)
  takeFrameCause()
  requestEditorFrame()
  expect(takeFrameCause()).toBe(true)
  requestEditorFrame()
  three.state.invalidate()
  expect(three.invalidate).toHaveBeenCalled()
  expect(takeFrameCause()).toBe(false)
  // Put back as it was on unmount.
  unmount()
  expect(three.state.invalidate).toBe(three.invalidate)
})

it('asks for a frame when the WebGL context is restored (the drawing buffer is empty again)', () => {
  render(<FrameRequester />)
  three.invalidate.mockClear()
  three.canvas.dispatchEvent(new Event('webglcontextrestored'))
  expect(three.invalidate).toHaveBeenCalledTimes(1)
})

it('stops listening for it when it unmounts', () => {
  const { unmount } = render(<FrameRequester />)
  unmount()
  three.invalidate.mockClear()
  three.canvas.dispatchEvent(new Event('webglcontextrestored'))
  expect(three.invalidate).not.toHaveBeenCalled()
})

it('asks for a frame when the appearance turns dark or light (the plan is drawn in its palette: dark-appearance design)', async () => {
  const { useAppearanceStore } = await import('../store/appearanceStore')
  render(<FrameRequester />)
  three.invalidate.mockClear()
  const was = useAppearanceStore.getState().dark
  useAppearanceStore.setState({ dark: !was })
  expect(three.invalidate).toHaveBeenCalled()
  useAppearanceStore.setState({ dark: was })
})

it('asks for a frame on a document change', () => {
  render(<FrameRequester />)
  three.invalidate.mockClear()
  useDocumentStore.getState().apply((d) => void (d.metadata.title = 'changed'))
  expect(three.invalidate).toHaveBeenCalled()
})

it('asks for a frame when false colour changes, and none for the frame-guide overlays (drawn in the DOM, not in the canvas)', async () => {
  const { useEditorStore } = await import('../store/editorStore')
  render(<FrameRequester />)
  three.invalidate.mockClear()
  useEditorStore.getState().setActionSafe(true)
  useEditorStore.getState().setTitleSafe(true)
  useEditorStore.getState().setCentreCross(true)
  expect(three.invalidate).not.toHaveBeenCalled()
  useEditorStore.getState().setFalseColour(true)
  expect(three.invalidate).toHaveBeenCalledTimes(1)
})

it('asks for no frame when the camera view itself reports its state for the DOM ("Blur limited", depth of field pending)', async () => {
  const { useEditorStore } = await import('../store/editorStore')
  render(<FrameRequester />)
  three.invalidate.mockClear()
  useEditorStore.setState({ blurLimited: !useEditorStore.getState().blurLimited })
  useEditorStore.setState({ dofPending: !useEditorStore.getState().dofPending })
  expect(three.invalidate).not.toHaveBeenCalled()
})

it('a change to the viewer exposure alone asks for an editor-only frame (the camera view keeps its image); any other change, a full one', async () => {
  const { takeFrameCause } = await import('./frames')
  const { setEnvironment } = await import('../core/scene/edit')
  render(<FrameRequester />)
  takeFrameCause()
  three.invalidate.mockClear()
  const ev = useDocumentStore.getState().doc.environment.exposureEv
  useDocumentStore.getState().apply((d) => setEnvironment(d, { exposureEv: ev - 1 }))
  expect(three.invalidate).toHaveBeenCalledTimes(1)
  expect(takeFrameCause()).toBe(true)
  useDocumentStore.getState().apply((d) => setEnvironment(d, { exposureEv: ev, illuminanceLux: 3 }))
  expect(takeFrameCause()).toBe(false)
  useDocumentStore.getState().apply((d) => setEnvironment(d, { exposureEv: ev - 2 }))
  useDocumentStore.getState().apply((d) => void (d.metadata.title = 'again'))
  expect(takeFrameCause()).toBe(false)
})

it("asks for no frame for a camera's last Auto reading or note (DOM only), and a full frame when the lights are mounted for a reading", async () => {
  const { useEditorStore } = await import('../store/editorStore')
  const { takeFrameCause } = await import('./frames')
  render(<FrameRequester />)
  three.invalidate.mockClear()
  useEditorStore.setState({ cameraReading: { cameraId: 'c', stops: 0 }, cameraNote: { cameraId: 'c', text: 'n' } })
  useEditorStore.setState({ cameraReading: null, cameraNote: null })
  expect(three.invalidate).not.toHaveBeenCalled()
  takeFrameCause()
  useEditorStore.setState({ meterLights: true })
  expect(three.invalidate).toHaveBeenCalledTimes(1)
  expect(takeFrameCause()).toBe(false)
  useEditorStore.setState({ meterLights: false })
})

it('an editor-state write that changes nothing asks for no frame', async () => {
  const { useEditorStore } = await import('../store/editorStore')
  render(<FrameRequester />)
  three.invalidate.mockClear()
  useEditorStore.setState({ cameraNote: null })
  useEditorStore.setState({ viewMode: useEditorStore.getState().viewMode })
  expect(three.invalidate).not.toHaveBeenCalled()
})
