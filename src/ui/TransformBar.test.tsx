// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { addNode, addShot, setTarget } from '../core/scene/edit'
import { createEmptyScene, createLight, createProp } from '../core/schema/factory'
import { setLiveViews } from '../engine/views/viewState'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { DragReadout } from './DragReadout'
import { SnapControls } from './SnapControls'
import { ADD_BUTTON_PX, TRANSFORM_BAR_COLUMN_WIDTH_PX, TRANSFORM_BAR_GAP_PX, TRANSFORM_BAR_WIDTH_PX, TransformBar, transformBarWidthPx } from './TransformBar'
import { AIMED_ROTATE_REASON } from './aimLock'

const S = () => useDocumentStore.getState()
const E = () => useEditorStore.getState()

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, { ...createProp('box', 'Box 1'), id: 'b' }))
  S().load(S().doc)
})
afterEach(() => setLiveViews(null))

const bar = (props: Partial<{ right: number; bottom: number; windowWidth: number }> = {}) =>
  render(<TransformBar right={props.right ?? 16} bottom={props.bottom ?? 16} windowWidth={props.windowWidth ?? 1024} />)
const group = () => screen.queryByRole('group', { name: 'Transform' })
const button = (name: 'Fine' | 'Snap') => within(group()!).getByRole('button', { name })

describe('the Transform bar', () => {
  it('is not shown with nothing selected', () => {
    bar()
    expect(group()).toBeNull()
  })
  it('is shown while an object is selected: Fine and Snap toggles, both off by default', () => {
    bar()
    act(() => E().select('b'))
    expect(group()).not.toBeNull()
    expect(button('Fine')).toHaveAttribute('aria-pressed', 'false')
    expect(button('Snap')).toHaveAttribute('aria-pressed', 'false')
    act(() => E().select(null))
    expect(group()).toBeNull()
  })
  it('is shown while the wall tool draws, with nothing selected, so Fine can free a wall’s angle on a tablet (ruling R12)', () => {
    bar()
    act(() => {
      E().setEditorProjection('plan')
      E().setWallMode(true)
    })
    expect(E().selectedId).toBeNull()
    expect(group()).not.toBeNull()
    fireEvent.click(button('Fine'))
    expect(E().fineEnabled).toBe(true)
    act(() => E().setWallMode(false))
    expect(group()).toBeNull()
    act(() => E().setWallMode(true))
    act(() => S().setReadOnly(true))
    expect(group()).toBeNull()
  })
  it('is not shown while the scene is read-only', () => {
    bar()
    act(() => E().select('b'))
    act(() => S().setReadOnly(true))
    expect(group()).toBeNull()
  })
  it('is shown in every stage, in the plan and in 3D', () => {
    bar()
    act(() => E().select('b'))
    for (const stage of ['set', 'light', 'camera'] as const) {
      for (const projection of ['perspective', 'plan'] as const) {
        act(() => {
          E().setStage(stage)
          E().setEditorProjection(projection)
        })
        expect(group(), `${stage} ${projection}`).not.toBeNull()
      }
    }
  })
  it('the toggles turn Fine and Snap on and off, without touching the document or its history', () => {
    bar()
    act(() => E().select('b'))
    const doc = S().doc
    fireEvent.click(button('Fine'))
    expect(E().fineEnabled).toBe(true)
    expect(button('Fine')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(button('Snap'))
    expect(E().snapEnabled).toBe(true)
    expect(button('Snap')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(button('Fine'))
    fireEvent.click(button('Snap'))
    expect(E()).toMatchObject({ fineEnabled: false, snapEnabled: false })
    expect(S().doc).toBe(doc)
    expect(S().canUndo).toBe(false)
  })
  it('its Snap and the Snap settings act on the same setting', () => {
    render(
      <>
        <TransformBar right={16} bottom={16} windowWidth={1024} />
        <div role="region" aria-label="Snap settings">
          <SnapControls />
        </div>
      </>,
    )
    act(() => E().select('b'))
    const settings = screen.getByRole('region', { name: 'Snap settings' }).querySelector('button')!
    fireEvent.click(button('Snap'))
    expect(settings).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(settings)
    expect(button('Snap')).toHaveAttribute('aria-pressed', 'false')
  })
  it('its buttons are at least 44 px', () => {
    bar()
    act(() => E().select('b'))
    for (const name of ['Fine', 'Snap'] as const) expect(button(name).className).toMatch(/\bmin-h-11\b.*\bmin-w-11\b|\bmin-w-11\b.*\bmin-h-11\b/)
  })
  it('sits left of the Add button, beside it, on its level', () => {
    bar({ right: 400, bottom: 16 })
    act(() => E().select('b'))
    const g = group()!
    expect(g.style.right).toBe(`${400 + ADD_BUTTON_PX + TRANSFORM_BAR_GAP_PX}px`)
    // Centred on the Add button's height (the bar is 54 px, the button 56).
    expect(g.style.bottom).toBe(`${16 + 1}px`)
  })
  it('goes above the Add button, as a column in its width, where beside it would reach the inset', () => {
    const windowWidth = 700
    const right = 16 + 320
    // The camera view as the inset, bottom left: 16 px in, 30% wide.
    const small = { x: 16, y: 500, width: 210, height: 150 }
    setLiveViews({ device: {} as never, css: { editor: { x: 0, y: 0, width: 700, height: 700 }, camera: small, gate: small, legend: null }, arrangement: 'inset', inset: 'camera', pixelRatio: 1 })
    bar({ right, bottom: 16, windowWidth })
    act(() => E().select('b'))
    const g = group()!
    // Beside the button it would have reached the inset.
    expect(windowWidth - (right + ADD_BUTTON_PX + TRANSFORM_BAR_GAP_PX) - TRANSFORM_BAR_WIDTH_PX).toBeLessThan(small.x + small.width + 8)
    expect(g.dataset.place).toBe('above')
    const left = windowWidth - Number.parseFloat(g.style.right) - TRANSFORM_BAR_COLUMN_WIDTH_PX
    expect(left).toBeGreaterThanOrEqual(small.x + small.width + 8)
    expect(g.style.right).toBe(`${right + 1}px`)
    expect(g.style.bottom).toBe(`${16 + ADD_BUTTON_PX + TRANSFORM_BAR_GAP_PX}px`)
  })
  it('stays beside the Add button where there is room clear of the inset', () => {
    const small = { x: 16, y: 600, width: 307, height: 230 }
    setLiveViews({ device: {} as never, css: { editor: small, camera: { x: 0, y: 0, width: 1024, height: 768 }, gate: null, legend: null }, arrangement: 'inset', inset: 'editor', pixelRatio: 1 })
    bar({ right: 16, bottom: 16, windowWidth: 1024 })
    act(() => E().select('b'))
    expect(group()!.dataset.place).toBe('beside')
    expect(group()!.style.right).toBe(`${16 + ADD_BUTTON_PX + TRANSFORM_BAR_GAP_PX}px`)
  })
})

describe('the Transform bar’s mode buttons (findable-tools design, rules 1-3)', () => {
  const names = () => within(group()!).getAllByRole('button').map((b) => b.textContent)
  const mode = (name: string) => within(group()!).getByRole('button', { name })
  it('a selected box shows Move, Rotate and Scale before Fine and Snap; Move is pressed; tapping Rotate sets rotate mode', () => {
    bar()
    act(() => E().select('b'))
    expect(names()).toEqual(['Move', 'Rotate', 'Scale', 'Fine', 'Snap'])
    expect(mode('Move')).toHaveAttribute('aria-pressed', 'true')
    expect(mode('Rotate')).toHaveAttribute('aria-pressed', 'false')
    fireEvent.click(mode('Rotate'))
    expect(E().gizmoMode).toBe('rotate')
    expect(mode('Rotate')).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(mode('Scale'))
    expect(E().gizmoMode).toBe('scale')
    expect(S().canUndo).toBe(false)
  })
  it('an aimed light shows Move and Rotate (disabled, saying why) and no Scale; tapping Rotate does nothing', () => {
    S().apply((d) => {
      addNode(d, { ...createLight('spot', 'Key'), id: 'l' })
      setTarget(d, null, 'l', { x: 0, y: 1, z: 0 })
    })
    bar()
    act(() => E().select('l'))
    expect(names()).toEqual(['Move', 'Rotate', 'Fine', 'Snap'])
    expect(mode('Rotate')).toHaveAttribute('aria-disabled', 'true')
    expect(mode('Rotate')).toHaveAccessibleDescription(AIMED_ROTATE_REASON)
    fireEvent.click(mode('Rotate'))
    expect(E().gizmoMode).toBe('translate')
  })
  it('a tap on a mode disabled with a reason says the reason (a touch screen shows no tooltip: old minor E3)', () => {
    S().apply((d) => {
      addNode(d, { ...createLight('spot', 'Key'), id: 'l' })
      setTarget(d, null, 'l', { x: 0, y: 1, z: 0 })
    })
    bar()
    act(() => E().select('l'))
    fireEvent.click(mode('Rotate'))
    expect(E().gizmoMode).toBe('translate')
    expect(E().notice?.text).toBe(AIMED_ROTATE_REASON)
  })
  it('follows a shot switch: a light aimed only in a shot has Rotate disabled there, and enabled again back in the base (old minor D2)', () => {
    S().apply((d) => {
      addNode(d, { ...createLight('spot', 'Key'), id: 'l' })
      addShot(d, { id: 'sh', name: 'Shot', notes: '', cameraId: null, overrides: {} }, null)
      setTarget(d, 'sh', 'l', { x: 0, y: 1, z: 0 })
    })
    bar()
    act(() => E().select('l'))
    expect(mode('Rotate')).not.toHaveAttribute('aria-disabled')
    act(() => useEditorStore.setState({ activeShotId: 'sh' }))
    expect(mode('Rotate')).toHaveAttribute('aria-disabled', 'true')
    act(() => useEditorStore.setState({ activeShotId: null }))
    expect(mode('Rotate')).not.toHaveAttribute('aria-disabled')
  })
  it('in the plan, and while drawing walls, only Fine and Snap', () => {
    bar()
    act(() => {
      E().select('b')
      E().setEditorProjection('plan')
    })
    expect(names()).toEqual(['Fine', 'Snap'])
    act(() => {
      E().select(null)
      E().setWallMode(true)
    })
    expect(names()).toEqual(['Fine', 'Snap'])
  })
  it('is no wider than its buttons: two in the plan, five for a box in 3D', () => {
    expect(TRANSFORM_BAR_WIDTH_PX).toBe(transformBarWidthPx(2))
    expect(transformBarWidthPx(5)).toBe(5 * 64 + 4 * 4 + 2 * 4 + 2)
  })
  it('with five buttons, goes above the Add button where beside it would reach the inset (a portrait iPad)', () => {
    const windowWidth = 834
    const small = { x: 16, y: 900, width: 420, height: 300 }
    setLiveViews({ device: {} as never, css: { editor: { x: 0, y: 0, width: 834, height: 1100 }, camera: small, gate: small, legend: null }, arrangement: 'inset', inset: 'camera', pixelRatio: 1 })
    bar({ right: 16, bottom: 16, windowWidth })
    act(() => E().select('b'))
    // Two buttons would fit beside; five would reach the inset.
    expect(windowWidth - (16 + ADD_BUTTON_PX + TRANSFORM_BAR_GAP_PX) - transformBarWidthPx(2)).toBeGreaterThanOrEqual(small.x + small.width + 8)
    expect(windowWidth - (16 + ADD_BUTTON_PX + TRANSFORM_BAR_GAP_PX) - transformBarWidthPx(5)).toBeLessThan(small.x + small.width + 8)
    expect(group()!.dataset.place).toBe('above')
  })
})

describe('the Transform bar after the final review', () => {
  const mode = (name: string) => within(group()!).getByRole('button', { name })
  it('presses the mode the gizmo shows: a light selected in Scale mode shows move handles, so Move is pressed', () => {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Key'), id: 'l' }))
    bar()
    act(() => {
      E().select('b')
      E().setGizmoMode('scale')
    })
    expect(mode('Scale')).toHaveAttribute('aria-pressed', 'true')
    act(() => E().select('l'))
    expect(mode('Move')).toHaveAttribute('aria-pressed', 'true')
    expect(mode('Rotate')).toHaveAttribute('aria-pressed', 'false')
  })
  it('an aimed light in Rotate mode: Move is pressed, not the disabled Rotate', () => {
    S().apply((d) => {
      addNode(d, { ...createLight('spot', 'Key'), id: 'l' })
      setTarget(d, null, 'l', { x: 0, y: 1, z: 0 })
    })
    bar()
    act(() => {
      E().select('l')
      E().setGizmoMode('rotate')
    })
    expect(mode('Move')).toHaveAttribute('aria-pressed', 'true')
    expect(mode('Rotate')).toHaveAttribute('aria-pressed', 'false')
  })
  it('with no inset, where beside the Add button would run off the window’s left edge, it is a column above the button', () => {
    bar({ right: 16, bottom: 16, windowWidth: 375 })
    act(() => E().select('b'))
    expect(375 - (16 + ADD_BUTTON_PX + TRANSFORM_BAR_GAP_PX) - transformBarWidthPx(5)).toBeLessThan(8)
    expect(group()!.dataset.place).toBe('above')
  })
})

describe('the drag readout', () => {
  const readout = () => screen.queryByRole('status')
  const setWindow = (width: number, height: number) => {
    Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
    Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
  }
  beforeEach(() => setWindow(1024, 768))
  it('shows nothing while no drag sets it', () => {
    render(<DragReadout />)
    expect(readout()).toBeNull()
  })
  it('shows the text in a status pill 64 px above the last pointer position, and goes when cleared', () => {
    render(<DragReadout />)
    act(() => E().setDragReadout('+12 cm along X · Fine', { x: 500, y: 400 }))
    const r = readout()!
    expect(r).toHaveTextContent('+12 cm along X · Fine')
    // jsdom has no layout: the pill measures 0 by 0, so its top left is the point 64 px above the pointer.
    expect(r.style.left).toBe('500px')
    expect(r.style.top).toBe(`${400 - 64}px`)
    act(() => E().setDragReadout(null))
    expect(readout()).toBeNull()
  })
  it('stays on screen: clamped to the window, and below the pointer where there is no room above it', () => {
    render(<DragReadout />)
    act(() => E().setDragReadout('+3.5°', { x: 1020, y: 30 }))
    const r = readout()!
    expect(Number.parseFloat(r.style.left)).toBeLessThanOrEqual(1024 - 8)
    expect(r.style.top).toBe(`${30 + 64}px`)
    act(() => E().setDragReadout('+3.5°', { x: -40, y: 900 }))
    expect(Number.parseFloat(r.style.left)).toBeGreaterThanOrEqual(8)
    expect(Number.parseFloat(r.style.top)).toBeLessThanOrEqual(768 - 8)
  })
})

describe('"Aimed: move only" (aim-lock design, rules 4 and 10)', () => {
  const label = () => screen.queryByText('Aimed: move only')
  beforeEach(() => {
    S().apply((d) => addNode(d, { ...createLight('spot', 'Key'), id: 'l' }))
    S().apply((d) => setTarget(d, null, 'l', { x: 1, y: 1, z: 1 }))
    S().apply((d) => addNode(d, { ...createLight('spot', 'Free'), id: 'f' }))
    S().load(S().doc)
  })
  it('shows with Rotate mode and an aimed selection', () => {
    bar()
    act(() => {
      E().select('l')
      E().setGizmoMode('rotate')
    })
    expect(label()).not.toBeNull()
  })
  it('does not show in the plan, which has no gizmo (old minor F4)', () => {
    bar()
    act(() => {
      E().setEditorProjection('plan')
      E().select('l')
      E().setGizmoMode('rotate')
    })
    expect(group()).not.toBeNull()
    expect(label()).toBeNull()
  })
  it('does not show in Move mode, or for a free light, or for a prop', () => {
    bar()
    act(() => E().select('l'))
    expect(label()).toBeNull()
    act(() => {
      E().setGizmoMode('rotate')
      E().select('f')
    })
    expect(label()).toBeNull()
    act(() => E().select('b'))
    expect(label()).toBeNull()
  })
})

describe('an open ring hides the Transform bar (UX review m7)', () => {
  it('is hidden while a ring is open and shown again, unchanged, when it closes', () => {
    bar()
    act(() => {
      E().select('b')
      E().setFineEnabled(true)
    })
    expect(group()).not.toBeNull()
    act(() => E().openRing({ kind: 'add', at: { x: 500, y: 400 }, nodeId: null, floorPoint: null, pointerId: null, fromButton: true }))
    expect(group()).toBeNull()
    act(() => E().closeRing())
    expect(group()).not.toBeNull()
    expect(button('Fine')).toHaveAttribute('aria-pressed', 'true')
  })
  it('is hidden by a hold’s ring on an object too', () => {
    bar()
    act(() => E().select('b'))
    act(() => E().openRing({ kind: 'object', at: { x: 500, y: 700 }, nodeId: 'b', floorPoint: null, pointerId: 1 }))
    expect(group()).toBeNull()
  })
})
