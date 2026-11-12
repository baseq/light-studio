// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { addNode } from '../core/scene/edit'
import { createCamera, createEmptyScene } from '../core/schema/factory'
import { liveViewsOf, setLiveViews } from '../engine/views/viewState'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { CameraViewOverlay } from './CameraViewOverlay'

const S = () => useDocumentStore.getState()

/** A stacked split of an 800 by 600 canvas at pixel ratio 2, as the view renderer publishes it. */
const split = () =>
  liveViewsOf({ arrangement: 'stacked', editor: { x: 0, y: 600, width: 1600, height: 600 }, camera: { x: 0, y: 0, width: 1600, height: 600 }, gate: null }, 2)

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS, viewLayout: 'split' })
  S().load(createEmptyScene('t', 0))
  S().setReadOnly(false)
  setLiveViews(split())
})
afterEach(() => setLiveViews(null))

it('with no camera, shows "No camera" over the camera view, in CSS pixels, with an Add camera button', () => {
  render(<CameraViewOverlay />)
  const region = screen.getByRole('region', { name: 'Camera view' })
  expect(region).toHaveTextContent('No camera')
  expect(region.style.left).toBe('0px')
  expect(region.style.top).toBe('0px')
  expect(region.style.width).toBe('800px')
  expect(region.style.height).toBe('300px')
  expect(screen.getByRole('button', { name: 'Add camera' })).toBeEnabled()
  // The line between the views, at the boundary.
  expect(screen.getByTestId('view-divider').style.top).toBe('299.5px')
})

it('Add camera adds a camera that is the active camera, in one undo step, and the notice goes', async () => {
  render(<CameraViewOverlay />)
  await userEvent.click(screen.getByRole('button', { name: 'Add camera' }))
  const id = S().doc.activeCameraId
  expect(id).not.toBeNull()
  expect(S().doc.nodes[id!]?.kind).toBe('camera')
  expect(screen.queryByRole('region', { name: 'Camera view' })).toBeNull()
  S().undo()
  expect(S().doc.activeCameraId).toBeNull()
  expect(Object.keys(S().doc.nodes)).toHaveLength(0)
})

it('shows nothing over a camera view that has a camera, and nothing at all in the editor layout', () => {
  S().apply((d) => {
    const c = createCamera('C')
    addNode(d, c)
    d.activeCameraId = c.id
  })
  const { unmount } = render(<CameraViewOverlay />)
  expect(screen.queryByRole('region', { name: 'Camera view' })).toBeNull()
  unmount()
  S().apply((d) => void (d.activeCameraId = null))
  act(() => useEditorStore.getState().setViewLayout('editor'))
  render(<CameraViewOverlay />)
  expect(screen.queryByRole('region', { name: 'Camera view' })).toBeNull()
  expect(screen.queryByTestId('view-divider')).toBeNull()
})

it('in the camera layout it fills the viewport; read-only disables the button', () => {
  useEditorStore.setState({ viewLayout: 'camera' })
  setLiveViews(liveViewsOf({ arrangement: 'single', editor: null, camera: { x: 0, y: 0, width: 1600, height: 1200 }, gate: null }, 2))
  S().setReadOnly(true)
  render(<CameraViewOverlay />)
  const region = screen.getByRole('region', { name: 'Camera view' })
  expect([region.style.width, region.style.height]).toEqual(['800px', '600px'])
  expect(screen.getByRole('button', { name: 'Add camera' })).toBeDisabled()
  expect(screen.queryByTestId('view-divider')).toBeNull()
})
