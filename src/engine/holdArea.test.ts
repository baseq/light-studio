// @vitest-environment jsdom
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { createHoldDetector, HOLD_MS, type HoldEvent } from './hold'
import { editorHoldAccepts } from './holdArea'

/** The viewport's root with an 800 x 600 canvas at the page's top left. */
function viewport() {
  document.body.innerHTML = ''
  const root = document.createElement('div')
  const canvas = document.createElement('canvas')
  canvas.getBoundingClientRect = () => ({ left: 0, top: 0, width: 800, height: 600, x: 0, y: 0, right: 800, bottom: 600, toJSON: () => ({}) })
  root.append(canvas)
  document.body.append(root)
  return { root, canvas }
}

const press = (el: Element, type: string, x: number, y: number) =>
  el.dispatchEvent(new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: 1, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: 0 }))

beforeEach(() => {
  vi.useFakeTimers()
  useEditorStore.setState({ ...EDITOR_DEFAULTS, editorProjection: 'plan' })
})
afterEach(() => vi.useRealTimers())

describe('editorHoldAccepts', () => {
  it('takes holds in the editor view, and none in wall mode (M3 Task 5, ruling 3)', () => {
    const { root } = viewport()
    const accepts = editorHoldAccepts(root)
    expect(accepts(400, 300)).toBe(true)
    useEditorStore.getState().setWallMode(true)
    expect(accepts(400, 300)).toBe(false)
    useEditorStore.getState().setWallMode(false)
    expect(accepts(400, 300)).toBe(true)
  })

  it('in wall mode a finger held still opens no ring, and a right-click shows no browser menu and opens none', () => {
    const { root, canvas } = viewport()
    const onHold = vi.fn<(e: HoldEvent) => void>()
    const stop = createHoldDetector(root, () => ({ nodeId: null, floorPoint: null }), onHold, () => {}, { accepts: editorHoldAccepts(root) })
    useEditorStore.getState().setWallMode(true)
    press(canvas, 'pointerdown', 400, 300)
    vi.advanceTimersByTime(HOLD_MS + 100)
    press(canvas, 'pointerup', 400, 300)
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true, clientX: 400, clientY: 300 })
    canvas.dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
    expect(onHold).not.toHaveBeenCalled()
    // Out of wall mode the same hold opens a ring.
    useEditorStore.getState().setWallMode(false)
    press(canvas, 'pointerdown', 400, 300)
    vi.advanceTimersByTime(HOLD_MS + 100)
    expect(onHold).toHaveBeenCalledTimes(1)
    stop()
  })
})
