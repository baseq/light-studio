import { markCameraViewDirty, requestEditorFrame, requestFrame, setFrameInvalidator, takeFrameCause } from './frames'

describe('what a frame was asked for: only frames asked for by editor-only sources alone may keep the camera view', () => {
  const asked = vi.fn()
  beforeEach(() => {
    setFrameInvalidator(asked)
    takeFrameCause()
    asked.mockClear()
  })
  afterEach(() => setFrameInvalidator(null))

  it('a frame nobody recorded asking for (an unknown origin) does not keep it', () => {
    expect(takeFrameCause()).toBe(false)
  })

  it('an editor-only request alone keeps it, and asks for a frame', () => {
    requestEditorFrame()
    expect(asked).toHaveBeenCalledTimes(1)
    expect(takeFrameCause()).toBe(true)
    // Taken: the next frame starts from nothing again.
    expect(takeFrameCause()).toBe(false)
  })

  it('any other request, or a change marked, with an editor-only one does not keep it, in either order', () => {
    requestEditorFrame()
    requestFrame()
    expect(takeFrameCause()).toBe(false)
    requestFrame()
    requestEditorFrame()
    expect(takeFrameCause()).toBe(false)
    requestEditorFrame()
    markCameraViewDirty()
    expect(takeFrameCause()).toBe(false)
  })
})
