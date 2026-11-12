// @vitest-environment jsdom
import { render } from '@testing-library/react'
import { useDocumentStore } from '../store/documentStore'
import { FrameRequester } from './FrameRequester'

const three = vi.hoisted(() => ({ invalidate: vi.fn(), canvas: null as unknown as HTMLCanvasElement }))
vi.mock('@react-three/fiber', () => ({
  useThree: (select: (s: unknown) => unknown) => select({ invalidate: three.invalidate, gl: { domElement: three.canvas }, size: { width: 100, height: 50 } }),
}))

beforeEach(() => {
  three.canvas = document.createElement('canvas')
  three.invalidate.mockClear()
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
