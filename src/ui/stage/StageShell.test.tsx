// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor, within } from '@testing-library/react'
import { addNode, setActiveCamera } from '../../core/scene/edit'
import { createCamera, createEmptyScene, createProp } from '../../core/schema/factory'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { setLiveViews } from '../../engine/views/viewState'
import { cameraGridInsets } from '../../engine/views/gridInsets'
import { ringArea, stageGeometry } from './geometry'
import { BOTTOM_CONTROLS_ROW_PX, StageShell } from './StageShell'

const S = () => useDocumentStore.getState()
const E = () => useEditorStore.getState()

function setWindow(width: number, height: number) {
  Object.defineProperty(window, 'innerWidth', { configurable: true, value: width })
  Object.defineProperty(window, 'innerHeight', { configurable: true, value: height })
  window.dispatchEvent(new Event('resize'))
}

beforeEach(() => {
  setWindow(1024, 768)
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, { ...createProp('box', 'Box 1'), id: 'b' }))
  S().load(S().doc)
})

const shell = () => render(<StageShell viewport={<div data-testid="viewport" />} />)
const drawer = () => screen.queryByRole('complementary', { name: 'Settings' })
const openRing = (nodeId: string | null, at = { x: 300, y: 300 }) =>
  act(() => E().openRing({ kind: nodeId === null ? 'add' : 'object', at, nodeId, floorPoint: null, pointerId: null }))

describe('the stage switch', () => {
  it('is a radio group named Stage whose radios switch the stage', () => {
    shell()
    const group = screen.getByRole('radiogroup', { name: 'Stage' })
    const radios = within(group).getAllByRole('radio')
    expect(radios.map((r) => r.textContent)).toEqual(['Set', 'Light', 'Camera'])
    expect(within(group).getByRole('radio', { name: 'Set' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(within(group).getByRole('radio', { name: 'Light' }))
    expect(E().stage).toBe('light')
    expect(within(group).getByRole('radio', { name: 'Light' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(within(group).getByRole('radio', { name: 'Camera' }))
    expect(E().stage).toBe('camera')
  })
  it('the keys 1, 2 and 3 choose the stages', () => {
    shell()
    fireEvent.keyDown(window, { key: '2' })
    expect(E().stage).toBe('light')
    fireEvent.keyDown(window, { key: '3' })
    expect(E().stage).toBe('camera')
    fireEvent.keyDown(window, { key: '1' })
    expect(E().stage).toBe('set')
  })
  it('switching stage changes neither the scene nor the selection', () => {
    shell()
    act(() => E().select('b'))
    const doc = S().doc
    fireEvent.click(screen.getByRole('radio', { name: 'Camera' }))
    expect(E().selectedId).toBe('b')
    expect(S().doc).toBe(doc)
  })
})

describe('the top right', () => {
  it('a View switch with 3D on; Plan (enabled since M3 Task 3) shows the plan and its overlay, kept when the stage changes', () => {
    shell()
    const view = screen.getByRole('radiogroup', { name: 'View' })
    expect(within(view).getByRole('radio', { name: '3D' })).toHaveAttribute('aria-checked', 'true')
    const plan = within(view).getByRole('radio', { name: 'Plan' })
    expect(plan).toBeEnabled()
    expect(screen.queryByTestId('plan-overlay')).toBeNull()
    fireEvent.click(plan)
    expect(E().editorProjection).toBe('plan')
    expect(plan).toHaveAttribute('aria-checked', 'true')
    expect(screen.getByTestId('plan-overlay')).toBeInTheDocument()
    // Owner checkpoint 2: lights and cameras are added in the plan too, so changing the stage keeps the plan.
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
    expect(E().editorProjection).toBe('plan')
    fireEvent.click(screen.getByRole('radio', { name: 'Set' }))
    expect(E().editorProjection).toBe('plan')
  })
  it('Objects opens the hierarchy in a sheet; choosing an object there selects it and closes the sheet', () => {
    shell()
    expect(screen.queryByRole('tree', { name: 'Hierarchy' })).toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Objects' }))
    const tree = screen.getByRole('tree', { name: 'Hierarchy' })
    fireEvent.click(within(tree).getByRole('treeitem', { name: 'Box 1' }))
    expect(E().selectedId).toBe('b')
    expect(screen.queryByRole('tree', { name: 'Hierarchy' })).toBeNull()
  })
})

describe('the drawer', () => {
  it('selecting a node opens it with the node’s Name field', () => {
    shell()
    expect(drawer()).toBeNull()
    act(() => E().select('b'))
    expect(within(drawer()!).getByLabelText('Name')).toHaveValue('Box 1')
  })
  it('tucking it away leaves the selection; its handle brings it back', () => {
    shell()
    act(() => E().select('b'))
    fireEvent.click(screen.getByRole('button', { name: 'Tuck settings away' }))
    expect(drawer()).toBeNull()
    expect(E().selectedId).toBe('b')
    fireEvent.click(screen.getByRole('button', { name: 'Settings' }))
    expect(within(drawer()!).getByLabelText('Name')).toHaveValue('Box 1')
  })
  it('a swipe to the right on it tucks it away', () => {
    shell()
    act(() => E().select('b'))
    const header = within(drawer()!).getByTestId('drawer-header')
    fireEvent.pointerDown(header, { pointerId: 1, clientX: 700, clientY: 100, isPrimary: true })
    fireEvent.pointerMove(header, { pointerId: 1, clientX: 760, clientY: 105 })
    fireEvent.pointerMove(header, { pointerId: 1, clientX: 820, clientY: 108 })
    fireEvent.pointerUp(header, { pointerId: 1, clientX: 820, clientY: 108 })
    expect(drawer()).toBeNull()
    expect(E().selectedId).toBe('b')
  })
  it('with nothing selected in the Set stage there is no drawer and no handle', () => {
    shell()
    expect(drawer()).toBeNull()
    expect(screen.queryByRole('button', { name: 'Settings' })).toBeNull()
  })
  it('with nothing selected in the Light stage there is an Environment entry, which shows the environment', () => {
    shell()
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
    fireEvent.click(screen.getByRole('button', { name: 'Environment' }))
    expect(within(drawer()!).getByRole('region', { name: 'Environment panel' })).toBeInTheDocument()
  })
  it('with nothing selected in the Camera stage it shows the active camera, when there is one', () => {
    shell()
    fireEvent.click(screen.getByRole('radio', { name: 'Camera' }))
    expect(screen.queryByRole('button', { name: 'Camera settings' })).toBeNull()
    act(() => {
      S().apply((d) => addNode(d, { ...createCamera('Camera 1'), id: 'c' }))
      S().apply((d) => setActiveCamera(d, 'c'))
    })
    fireEvent.click(screen.getByRole('button', { name: 'Camera settings' }))
    expect(within(drawer()!).getByRole('group', { name: 'Camera' })).toBeInTheDocument()
    expect(within(drawer()!).getByLabelText('Name')).toHaveValue('Camera 1')
  })
  it('is a side drawer on a landscape window and a bottom sheet on any portrait one, an iPad in portrait included (UX review m8)', () => {
    shell()
    act(() => E().select('b'))
    expect(drawer()).toHaveAttribute('data-mode', 'side')
    act(() => setWindow(600, 900))
    expect(drawer()).toHaveAttribute('data-mode', 'sheet')
    act(() => setWindow(834, 1194))
    expect(drawer()).toHaveAttribute('data-mode', 'sheet')
    act(() => setWindow(900, 600))
    expect(drawer()).toHaveAttribute('data-mode', 'side')
  })
})

describe('the drawer state follows what there is to show', () => {
  it('an Environment drawer left open on switching to Set closes; a tool picked on an object ring later does not pop it open', () => {
    shell()
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
    fireEvent.click(screen.getByRole('button', { name: 'Environment' }))
    expect(E()).toMatchObject({ selectedId: null, drawer: 'open' })
    fireEvent.click(screen.getByRole('radio', { name: 'Set' }))
    expect(drawer()).toBeNull()
    expect(E().drawer).toBe('closed')
    // In the plan Move and Rotate only select (Scale opens the drawer on purpose: see stageRings.ts); the tools' 3D behaviour is checked in 3D.
    fireEvent.click(screen.getByRole('radio', { name: 'Plan' }))
    expect(E().editorProjection).toBe('plan')
    for (const tool of ['Move', 'Rotate']) {
      openRing('b')
      fireEvent.click(within(screen.getByRole('menu', { name: 'Box 1' })).getByRole('menuitem', { name: tool }))
      expect(E().selectedId).toBe('b')
      expect(drawer()).toBeNull()
      expect(E().drawer).toBe('closed')
    }
    fireEvent.click(screen.getByRole('radio', { name: '3D' }))
    for (const tool of ['Move', 'Rotate', 'Scale']) {
      openRing('b')
      fireEvent.click(within(screen.getByRole('menu', { name: 'Box 1' })).getByRole('menuitem', { name: tool }))
      expect(E().selectedId).toBe('b')
      expect(drawer()).toBeNull()
      expect(E().drawer).toBe('closed')
    }
  })
  it('a Camera-stage drawer on the active camera closes when that camera is deleted', () => {
    act(() => {
      S().apply((d) => addNode(d, { ...createCamera('Camera 1'), id: 'c' }))
      S().apply((d) => setActiveCamera(d, 'c'))
    })
    shell()
    fireEvent.click(screen.getByRole('radio', { name: 'Camera' }))
    fireEvent.click(screen.getByRole('button', { name: 'Camera settings' }))
    expect(drawer()).not.toBeNull()
    act(() => S().undo())
    act(() => S().undo())
    expect(drawer()).toBeNull()
    expect(E().drawer).toBe('closed')
  })
})

describe('snap settings', () => {
  it('Options’ Snap settings opens them: the Snap toggle and the Move step and Rotate step choices', () => {
    // Snapping is off by default (fine transform): on explicitly.
    useEditorStore.setState({ snapEnabled: true })
    shell()
    fireEvent.click(screen.getByRole('button', { name: 'Options' }))
    fireEvent.click(within(screen.getByRole('menu', { name: 'Options' })).getByRole('menuitem', { name: 'Snap settings' }))
    expect(screen.queryByRole('menu', { name: 'Options' })).toBeNull()
    const sheet = screen.getByRole('region', { name: 'Snap settings' })
    const snap = within(sheet).getByRole('button', { name: 'Snap' })
    expect(snap).toHaveAttribute('aria-pressed', 'true')
    fireEvent.click(snap)
    expect(E().snapEnabled).toBe(false)
    expect(snap).toHaveAttribute('aria-pressed', 'false')
    fireEvent.change(within(sheet).getByLabelText('Move step'), { target: { value: '0.5' } })
    expect(E().translateStep).toBe(0.5)
    fireEvent.change(within(sheet).getByLabelText('Rotate step'), { target: { value: '45' } })
    expect(E().rotateStepDeg).toBe(45)
    fireEvent.click(within(sheet).getByRole('button', { name: 'Close snap settings' }))
    expect(screen.queryByRole('region', { name: 'Snap settings' })).toBeNull()
    expect(E().selectedId).toBeNull()
  })
})

describe('the Transform bar and the drag readout', () => {
  it('the bar (Fine and Snap) is shown left of the Add button while an object is selected; its Snap is the Snap settings’ toggle', () => {
    shell()
    expect(screen.queryByRole('group', { name: 'Transform' })).toBeNull()
    act(() => E().select('b'))
    const bar = screen.getByRole('group', { name: 'Transform' })
    const add = screen.getByRole('button', { name: 'Add' })
    expect(Number.parseFloat(bar.style.right)).toBeGreaterThanOrEqual(Number.parseFloat(add.style.right) + 56)
    fireEvent.click(within(bar).getByRole('button', { name: 'Snap' }))
    expect(E().snapEnabled).toBe(true)
    fireEvent.click(within(bar).getByRole('button', { name: 'Fine' }))
    expect(E().fineEnabled).toBe(true)
  })
  it('the readout shows while a drag sets it', () => {
    shell()
    act(() => E().setDragReadout('+3.5° · Snap', { x: 300, y: 300 }))
    expect(screen.getByTestId('drag-readout')).toHaveTextContent('+3.5° · Snap')
    act(() => E().setDragReadout(null))
    expect(screen.queryByTestId('drag-readout')).toBeNull()
  })
})

describe('rings', () => {
  it('the Add button opens the stage’s add ring; an item runs its action and closes the ring', () => {
    shell()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    const ring = screen.getByRole('menu', { name: 'Add' })
    expect(within(ring).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Box', 'Sphere', 'Cylinder', 'Plane', 'Wall', 'Import model', 'Grey ball', 'Chrome ball'])
    expect(within(ring).queryAllByRole('menuitemcheckbox')).toEqual([])
    fireEvent.click(within(ring).getByRole('menuitem', { name: 'Sphere' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(Object.values(S().doc.nodes).some((n) => n.name === 'Sphere 1')).toBe(true)
  })
  it('the Add button says it opens a menu and whether its ring is open (as the toolbar’s Add did)', () => {
    shell()
    const add = screen.getByRole('button', { name: 'Add' })
    expect(add).toHaveAttribute('aria-haspopup', 'menu')
    expect(add).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(add)
    expect(add).toHaveAttribute('aria-expanded', 'true')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(add).toHaveAttribute('aria-expanded', 'false')
    // A ring opened by a hold is not the button's.
    openRing(null)
    expect(add).toHaveAttribute('aria-expanded', 'false')
  })
  it('Escape or a tap outside closes the Add button’s ring and puts focus back on the button (as the menus do); a pick does not', () => {
    shell()
    const add = screen.getByRole('button', { name: 'Add' })
    fireEvent.click(add)
    ;(document.activeElement as HTMLElement | null)?.blur()
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu')).toBeNull()
    expect(add).toHaveFocus()
    add.blur()
    fireEvent.click(add)
    fireEvent.click(screen.getByTestId('menu-backdrop'))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(add).toHaveFocus()
    add.blur()
    fireEvent.click(add)
    fireEvent.click(within(screen.getByRole('menu', { name: 'Add' })).getByRole('menuitem', { name: 'Box' }))
    expect(add).not.toHaveFocus()
    // A hold's ring gives focus to nothing on its close.
    add.blur()
    openRing(null)
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(add).not.toHaveFocus()
  })
  it('the Light stage’s add ring', () => {
    shell()
    fireEvent.click(screen.getByRole('radio', { name: 'Light' }))
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(within(screen.getByRole('menu', { name: 'Add' })).getByRole('menuitem', { name: 'Fresnel spot' })).toBeInTheDocument()
  })
  it('an object ring is named after its node and acts on it', () => {
    shell()
    openRing('b')
    const ring = screen.getByRole('menu', { name: 'Box 1' })
    fireEvent.click(within(ring).getByRole('menuitem', { name: 'Delete' }))
    expect(S().doc.nodes.b).toBeUndefined()
    expect(screen.queryByRole('menu')).toBeNull()
  })
  it('a ring that replaces another starts afresh: its items can be picked', () => {
    shell()
    openRing(null, { x: 300, y: 300 })
    act(() => {
      fireEvent.click(screen.getByRole('menuitem', { name: 'Box' }))
      E().openRing({ kind: 'add', at: { x: 500, y: 400 }, nodeId: null, floorPoint: null, pointerId: null })
    })
    fireEvent.click(screen.getByRole('menuitem', { name: 'Cylinder' }))
    expect(Object.values(S().doc.nodes).map((n) => n.name)).toContain('Cylinder 1')
  })
  it('a ring opened under the open drawer lies wholly left of it, and below the top bar', () => {
    shell()
    act(() => E().select('b'))
    openRing(null, { x: 1010, y: 10 })
    const menu = screen.getByRole('menu', { name: 'Add' })
    const g = stageGeometry(1024, 768)
    const left = parseFloat(menu.style.left)
    const top = parseFloat(menu.style.top)
    expect(left + parseFloat(menu.style.width)).toBeLessThanOrEqual(g.drawer.x + 0.5)
    expect(top).toBeGreaterThanOrEqual(g.bar - 0.5)
  })
})

describe('the "+" ring', () => {
  /** Puts the Add button where it is on a 1024 x 768 window: 56 px round, 16 px from the bottom right corner. */
  function placeAddButton() {
    const button = screen.getByRole('button', { name: 'Add' })
    vi.spyOn(button, 'getBoundingClientRect').mockReturnValue(DOMRect.fromRect({ x: 1024 - 16 - 56, y: 768 - 16 - 56, width: 56, height: 56 }))
    return button
  }
  const ringBox = () => {
    const m = screen.getByRole('menu', { name: 'Add' })
    return { x: parseFloat(m.style.left), y: parseFloat(m.style.top), width: parseFloat(m.style.width), height: parseFloat(m.style.height) }
  }
  afterEach(() => setLiveViews(null))

  it('opens beside the button, not on it: the whole ring at least 16 px clear of the button, inside the window below the bar', () => {
    shell()
    fireEvent.click(placeAddButton())
    const r = ringBox()
    const g = stageGeometry(1024, 768)
    const centre = { x: r.x + r.width / 2, y: r.y + r.height / 2 }
    const button = { x: 952, y: 696, width: 56, height: 56 }
    const gap = Math.hypot(Math.max(button.x - centre.x, 0), Math.max(button.y - centre.y, 0)) - r.width / 2
    expect(gap).toBeGreaterThanOrEqual(16 - 1e-6)
    expect(gap).toBeLessThanOrEqual(20)
    expect(r.x).toBeGreaterThanOrEqual(0)
    expect(r.y).toBeGreaterThanOrEqual(g.bar)
    expect(r.x + r.width).toBeLessThanOrEqual(1024)
    expect(r.y + r.height).toBeLessThanOrEqual(768)
  })
  it('in split view it goes beside the button over the camera view, not into the editor view', () => {
    // Side by side: the editor view on the left half, the camera view on the right.
    const editor = { x: 0, y: 0, width: 512, height: 768 }
    const camera = { x: 512, y: 0, width: 512, height: 768 }
    setLiveViews({ device: { editor, camera, gate: camera, legend: null, arrangement: 'side-by-side' } as never, css: { editor, camera, gate: camera, legend: null }, arrangement: 'side-by-side', pixelRatio: 1 })
    shell()
    fireEvent.click(placeAddButton())
    const r = ringBox()
    expect(r.x + r.width).toBeGreaterThan(editor.width)
    expect(r.x + r.width).toBeLessThanOrEqual(1024)
    // A hold's ring still stays in the editor view.
    act(() => E().closeRing())
    openRing(null, { x: 1000, y: 400 })
    expect(ringBox().x + ringBox().width).toBeLessThanOrEqual(editor.width + 0.5)
  })
})

describe('closing the camera view', () => {
  const editor = { x: 0, y: 0, width: 512, height: 768 }
  const camera = { x: 512, y: 0, width: 512, height: 768 }
  const split = () => setLiveViews({ device: {} as never, css: { editor, camera, gate: camera, legend: null }, arrangement: 'side-by-side', pixelRatio: 1 })
  afterEach(() => setLiveViews(null))
  const close = () => screen.queryByRole('button', { name: 'Close camera view' })

  it('a 44 px button on the camera view’s visible top right corner (below the bar, clear of the drawer) returns to the editor view alone', () => {
    split()
    act(() => E().setViewLayout('split'))
    shell()
    const button = close()!
    const g = stageGeometry(1024, 768)
    expect(parseFloat(button.style.left)).toBe(1024 - 8 - 44)
    expect(parseFloat(button.style.top)).toBe(g.bar + 8)
    expect(button.className).toMatch(/size-11/)
    // With the drawer open, it moves left of it.
    act(() => E().select('b'))
    expect(parseFloat(close()!.style.left)).toBe(g.drawer.x - 8 - 44)
    fireEvent.click(close()!)
    expect(E().viewLayout).toBe('editor')
    expect(close()).toBeNull()
  })
  // Fix round 1, ruling R6-1: each stage keeps its own layout, so a camera view chosen in one stage is not shown in the others.
  it('is there in any stage whose layout shows the camera view, and not in the editor layout', () => {
    split()
    shell()
    expect(close()).toBeNull()
    act(() => E().setViewLayout('camera'))
    expect(close()).not.toBeNull()
    for (const stage of ['Light', 'Camera']) {
      fireEvent.click(screen.getByRole('radio', { name: stage }))
      // Light: the editor alone (its own layout); Camera: the inset (its own).
      if (stage === 'Light') expect(close()).toBeNull()
      else expect(close()).not.toBeNull()
    }
    fireEvent.click(screen.getByRole('radio', { name: 'Set' }))
    expect(close()).not.toBeNull()
  })
})

describe('geometry', () => {
  it('a side drawer on the right below the top bar; a bottom sheet in portrait', () => {
    const wide = stageGeometry(1194, 834)
    expect(wide.mode).toBe('side')
    expect(wide.drawer).toEqual({ x: 1194 - 380, y: wide.bar, width: 380, height: 834 - wide.bar })
    const narrow = stageGeometry(600, 900)
    expect(narrow.mode).toBe('sheet')
    expect(narrow.drawer.x).toBe(0)
    expect(narrow.drawer.width).toBe(600)
    expect(narrow.drawer.y + narrow.drawer.height).toBe(900)
  })
  it('a bottom sheet over the lower half of any portrait window: an iPad (834 x 1194), a large window; landscape and square keep the side drawer', () => {
    const ipad = stageGeometry(834, 1194)
    expect(ipad.mode).toBe('sheet')
    expect(ipad.drawer).toEqual({ x: 0, y: 597, width: 834, height: 1194 - 597 })
    const large = stageGeometry(1100, 1400)
    expect(large.mode).toBe('sheet')
    expect(large.drawer.y).toBe(700)
    expect(stageGeometry(600, 1000).drawer.y).toBe(500)
    // At least 320 px of scene under the bar: a short portrait window's sheet starts lower than half way.
    const short = stageGeometry(500, 600)
    expect(short.drawer.y).toBe(short.bar + 320)
    expect(stageGeometry(900, 900).mode).toBe('side')
    expect(stageGeometry(1194, 834).mode).toBe('side')
  })
  it('the ring area: the editor rectangle below the bar, minus the open drawer', () => {
    const g = stageGeometry(1194, 834)
    const editor = { x: 0, y: 0, width: 1194, height: 834 }
    expect(ringArea(editor, g, false)).toEqual({ x: 0, y: g.bar, width: 1194, height: 834 - g.bar })
    expect(ringArea(editor, g, true)).toEqual({ x: 0, y: g.bar, width: 1194 - 380, height: 834 - g.bar })
    const s = stageGeometry(600, 900)
    expect(ringArea({ x: 0, y: 0, width: 600, height: 900 }, s, true)).toEqual({ x: 0, y: s.bar, width: 600, height: s.drawer.y - s.bar })
  })
})

describe('wall mode (M3 Task 5)', () => {
  it('"Wall" in the Set ring shows the wall banner over the plan; Done ends it', () => {
    shell()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    fireEvent.click(within(screen.getByRole('menu', { name: 'Add' })).getByRole('menuitem', { name: 'Wall' }))
    expect(useEditorStore.getState()).toMatchObject({ wallMode: true, editorProjection: 'plan' })
    expect(screen.getByRole('status')).toHaveTextContent('Drawing walls · double-tap to finish')
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(useEditorStore.getState().wallMode).toBe(false)
    expect(screen.queryByText('Drawing walls · double-tap to finish')).toBeNull()
  })
})

describe('the Camera stage layout (M3 Task 6)', () => {
  // 1024 x 768 at ratio 1: the camera view fills it; the editor inset 307.2 x 230.4 at (16, 521.6).
  const full = { x: 0, y: 0, width: 1024, height: 768 }
  const corner = { x: 16, y: 521.6, width: 307.2, height: 230.4 }
  const inset = (small: 'editor' | 'camera', tiles: { cameraId: string; rect: typeof full; gate: typeof full }[] | null = null) => {
    const editor = small === 'editor' ? corner : full
    const camera = small === 'editor' ? full : corner
    act(() => setLiveViews({ device: {} as never, css: { editor, camera, gate: null, legend: null }, arrangement: 'inset', inset: small, tiles, pixelRatio: 1 }))
  }
  afterEach(() => setLiveViews(null))

  it('entering the Camera stage shows the inset layout', () => {
    shell()
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Stage' })).getByRole('radio', { name: 'Camera' }))
    expect(E().viewLayout).toBe('inset')
  })
  it('"Swap views": a 44 px button on the inset’s top right corner, over whichever view is small; it exchanges them', () => {
    act(() => E().setViewLayout('inset'))
    inset('editor')
    shell()
    const swap = screen.getByRole('button', { name: 'Swap views' })
    expect(parseFloat(swap.style.left)).toBeCloseTo(corner.x + corner.width - 8 - 44, 6)
    expect(parseFloat(swap.style.top)).toBeCloseTo(corner.y + 8, 6)
    expect(swap.className).toContain('size-11')
    expect(screen.getByTestId('inset-frame').dataset.inset).toBe('editor')
    fireEvent.click(swap)
    expect(E().insetSwapped).toBe(true)
    // The camera view as the inset: the close button sits left of Swap views, on the camera inset's top right.
    inset('camera')
    const close = screen.getByRole('button', { name: 'Close camera view' })
    expect(parseFloat(close.style.left)).toBeCloseTo(corner.x + corner.width - 8 - 44 - 8 - 44, 6)
    expect(parseFloat(close.style.top)).toBeCloseTo(corner.y + 8, 6)
    expect(screen.getByTestId('inset-frame').dataset.inset).toBe('camera')
  })
  it('a hold in the small editor inset opens its ring at the finger, anywhere in the visible scene (the inset is too small for it)', () => {
    act(() => E().setViewLayout('inset'))
    inset('editor')
    shell()
    // Near the inset's top right corner: kept to the inset, the ring (over 300 px across) would be pushed far left and down.
    openRing(null, { x: 310, y: 530 })
    const m = screen.getByRole('menu', { name: 'Add' })
    const centre = { x: parseFloat(m.style.left) + parseFloat(m.style.width) / 2, y: parseFloat(m.style.top) + parseFloat(m.style.height) / 2 }
    expect(centre).toEqual({ x: 310, y: 530 })
  })
  it('the camera grid: a tile per camera; tapping one selects its camera and opens its drawer; the selected tile has a 2 px outline', () => {
    S().apply((d) => {
      addNode(d, { ...createCamera('Camera 1'), id: 'c1' })
      addNode(d, { ...createCamera('Camera 2'), id: 'c2' })
      setActiveCamera(d, 'c1')
    })
    act(() => E().setViewLayout('camera'))
    const left = { x: 0, y: 0, width: 512, height: 768 }
    const right = { x: 512, y: 0, width: 512, height: 768 }
    act(() =>
      setLiveViews({
        device: {} as never,
        css: { editor: null, camera: full, gate: null, legend: null },
        arrangement: 'single',
        tiles: [
          { cameraId: 'c1', rect: left, gate: left },
          { cameraId: 'c2', rect: right, gate: right },
        ],
        pixelRatio: 1,
      }),
    )
    shell()
    const tiles = screen.getAllByTestId('camera-tile')
    expect(tiles.map((t) => t.getAttribute('aria-label'))).toEqual(['Select Camera 1', 'Select Camera 2'])
    fireEvent.click(screen.getByRole('button', { name: 'Select Camera 2' }))
    expect(E().selectedId).toBe('c2')
    expect(E().drawer).toBe('open')
    // The saved active camera is not changed, and no undo step is made.
    expect(S().doc.activeCameraId).toBe('c1')
    expect(screen.getByRole('button', { name: 'Select Camera 2' })).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByRole('button', { name: 'Select Camera 2' }).style.outline).toMatch(/^2px solid/)
    expect(screen.getByRole('button', { name: 'Select Camera 1' }).style.outline).not.toMatch(/2px/)
    // A long press's menu is prevented on a tile.
    const menu = new MouseEvent('contextmenu', { bubbles: true, cancelable: true })
    screen.getByRole('button', { name: 'Select Camera 1' }).dispatchEvent(menu)
    expect(menu.defaultPrevented).toBe(true)
  })
})

// Fix round 1, ruling R6-2.
describe('the Camera stage drawer with nothing selected', () => {
  it('shows the camera the view shows (the first added), not the saved active camera', () => {
    S().apply((d) => {
      addNode(d, { ...createCamera('Camera 1'), id: 'c1' })
      addNode(d, { ...createCamera('Camera 2'), id: 'c2' })
      setActiveCamera(d, 'c2')
    })
    shell()
    fireEvent.click(within(screen.getByRole('radiogroup', { name: 'Stage' })).getByRole('radio', { name: 'Camera' }))
    fireEvent.click(screen.getByRole('button', { name: 'Camera settings' }))
    expect(within(drawer()!).getByRole('heading').textContent).toBe('Camera 1')
  })
})

// Fix round 1, ruling R6-3: the camera grid fits the visible scene area.
describe('the visible scene area for the camera grid', () => {
  it('is published to the engine: below the top bar, clear of the open drawer; cleared when the screen goes', () => {
    setWindow(1194, 834)
    const g = stageGeometry(1194, 834)
    const { unmount } = shell()
    expect(cameraGridInsets()).toEqual({ top: g.bar, right: 0, bottom: 0, left: 0, controls: BOTTOM_CONTROLS_ROW_PX })
    act(() => E().select('b'))
    expect(cameraGridInsets()).toEqual({ top: g.bar, right: g.drawer.width, bottom: 0, left: 0, controls: BOTTOM_CONTROLS_ROW_PX })
    unmount()
    expect(cameraGridInsets()).toBeNull()
  })
})

describe('a grid tile takes taps only (review M3)', () => {
  const tiles = () =>
    act(() =>
      setLiveViews({
        device: {} as never,
        css: { editor: null, camera: { x: 0, y: 0, width: 1024, height: 768 }, gate: null, legend: null },
        arrangement: 'single',
        tiles: [
          { cameraId: 'c1', rect: { x: 0, y: 0, width: 512, height: 768 }, gate: { x: 0, y: 0, width: 512, height: 768 } },
          { cameraId: 'c2', rect: { x: 512, y: 0, width: 512, height: 768 }, gate: { x: 512, y: 0, width: 512, height: 768 } },
        ],
        pixelRatio: 1,
      }),
    )
  beforeEach(() => {
    S().apply((d) => {
      addNode(d, { ...createCamera('Camera 1'), id: 'c1' })
      addNode(d, { ...createCamera('Camera 2'), id: 'c2' })
    })
    act(() => E().setViewLayout('camera'))
  })
  afterEach(() => {
    setLiveViews(null)
    vi.useRealTimers()
  })
  it('a press held past the hold time, then released, selects nothing', () => {
    vi.useFakeTimers({ toFake: ['Date', 'performance'] })
    shell()
    tiles()
    const tile = screen.getByRole('button', { name: 'Select Camera 2' })
    fireEvent.pointerDown(tile, { clientX: 700, clientY: 300, pointerId: 1 })
    vi.advanceTimersByTime(600)
    fireEvent.pointerUp(tile, { clientX: 700, clientY: 300, pointerId: 1 })
    fireEvent.click(tile, { clientX: 700, clientY: 300 })
    expect(E().selectedId).toBeNull()
  })
  it('a press that moves (a drag), then released, selects nothing; a quick still tap selects', () => {
    shell()
    tiles()
    const tile = screen.getByRole('button', { name: 'Select Camera 2' })
    fireEvent.pointerDown(tile, { clientX: 700, clientY: 300, pointerId: 1 })
    fireEvent.pointerMove(tile, { clientX: 760, clientY: 300, pointerId: 1 })
    fireEvent.pointerUp(tile, { clientX: 760, clientY: 300, pointerId: 1 })
    fireEvent.click(tile, { clientX: 760, clientY: 300 })
    expect(E().selectedId).toBeNull()
    fireEvent.pointerDown(tile, { clientX: 700, clientY: 300, pointerId: 2 })
    fireEvent.pointerUp(tile, { clientX: 701, clientY: 300, pointerId: 2 })
    fireEvent.click(tile, { clientX: 701, clientY: 300 })
    expect(E().selectedId).toBe('c2')
  })
})

describe('importing a model (the Set ring’s Import model opens this picker)', () => {
  it('logs an unexpected failure and shows the generic message', async () => {
    const boom = new Error('boom')
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<StageShell viewport={<div data-testid="viewport" />} onImportModel={() => Promise.reject(boom)} />)
    fireEvent.change(screen.getByLabelText('Import model'), { target: { files: [new File(['x'], 'a.glb')] } })
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('That file could not be read as a 3D model.'))
    expect(log).toHaveBeenCalledWith(boom)
    log.mockRestore()
  })
  it('"Importing model…" lets taps through to the scene under it; a failure, with its OK button, takes them', async () => {
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    let fail: (e: Error) => void = () => {}
    render(<StageShell viewport={<div data-testid="viewport" />} onImportModel={() => new Promise((_, reject) => (fail = reject))} />)
    fireEvent.change(screen.getByLabelText('Import model'), { target: { files: [new File(['x'], 'a.glb')] } })
    const box = (await screen.findByText('Importing model…')).parentElement!
    expect(box).toHaveClass('pointer-events-none')
    act(() => fail(new Error('x')))
    expect((await screen.findByRole('alert')).parentElement).not.toHaveClass('pointer-events-none')
    log.mockRestore()
  })
  it('is disabled without an import callback (no storage yet)', () => {
    render(<StageShell viewport={<div data-testid="viewport" />} onImportModel={null} />)
    expect(screen.getByLabelText('Import model')).toBeDisabled()
  })
})

describe('in portrait, notices stand above the bottom sheet, not over its fields (old minor D8)', () => {
  /** How far up from the window's bottom the open sheet reaches. */
  const sheetReach = () => window.innerHeight - parseFloat(drawer()!.style.top)
  const bottomOf = (el: HTMLElement) => parseFloat(el.closest<HTMLElement>('[style*="bottom"]')!.style.bottom)
  it('a notice, and the import message, clear the open sheet; with the sheet closed they sit low again', async () => {
    setWindow(834, 1194)
    const log = vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<StageShell viewport={<div data-testid="viewport" />} onImportModel={() => Promise.reject(new Error('x'))} />)
    act(() => E().select('b'))
    expect(drawer()).toHaveAttribute('data-mode', 'sheet')
    act(() => E().showNotice('Hello'))
    expect(bottomOf(screen.getByRole('status', { name: 'Notice' }))).toBeGreaterThanOrEqual(sheetReach())
    fireEvent.change(screen.getByLabelText('Import model'), { target: { files: [new File(['x'], 'a.glb')] } })
    const alert = await screen.findByRole('alert')
    expect(bottomOf(alert)).toBeGreaterThanOrEqual(sheetReach())
    act(() => E().select(null))
    expect(drawer()).toBeNull()
    expect(bottomOf(screen.getByRole('alert'))).toBeLessThan(100)
    log.mockRestore()
  })
})

describe('the Options menu (rings-add-only design, rule 2)', () => {
  it('in Light lists the stage’s settings, marks the one on, and a pick runs it and closes the menu', () => {
    useEditorStore.setState({ stage: 'light', viewMode: 'lit', clay: false })
    shell()
    const button = screen.getByRole('button', { name: 'Options' })
    expect(button).toHaveAttribute('aria-haspopup', 'menu')
    expect(button).toHaveAttribute('aria-expanded', 'false')
    fireEvent.click(button)
    expect(button).toHaveAttribute('aria-expanded', 'true')
    const menu = screen.getByRole('menu', { name: 'Options' })
    expect([...menu.querySelectorAll('[role^="menuitem"]')].map((i) => i.textContent)).toEqual(['Layout view', 'Lit view', 'Clay view', 'Environment', 'Snap settings'])
    expect(within(menu).getByRole('menuitemcheckbox', { name: 'Lit view' })).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(within(menu).getByRole('menuitemcheckbox', { name: 'Clay view' }))
    expect(E()).toMatchObject({ viewMode: 'lit', clay: true })
    expect(screen.queryByRole('menu', { name: 'Options' })).toBeNull()
  })
  it('after a pick that opens nothing, focus goes back to the Options button; a pick that opens a sheet leaves focus in it (old minor E7)', async () => {
    useEditorStore.setState({ stage: 'light', viewMode: 'lit', clay: false })
    shell()
    const button = screen.getByRole('button', { name: 'Options' })
    fireEvent.click(button)
    const clay = within(screen.getByRole('menu', { name: 'Options' })).getByRole('menuitemcheckbox', { name: 'Clay view' })
    clay.focus()
    fireEvent.click(clay)
    await waitFor(() => expect(button).toHaveFocus())
    fireEvent.click(button)
    const snap = within(screen.getByRole('menu', { name: 'Options' })).getByRole('menuitem', { name: 'Snap settings' })
    snap.focus()
    fireEvent.click(snap)
    const sheet = await screen.findByRole('region', { name: 'Snap settings' })
    await new Promise((r) => setTimeout(r, 20))
    expect(button).not.toHaveFocus()
    expect(sheet.contains(document.activeElement)).toBe(true)
  })
  it('in Camera a disabled item says why; Escape closes the menu and puts focus back on the button', () => {
    useEditorStore.setState({ stage: 'camera', viewLayout: 'split', falseColourUnavailable: true })
    shell()
    const button = screen.getByRole('button', { name: 'Options' })
    fireEvent.click(button)
    const menu = screen.getByRole('menu', { name: 'Options' })
    const fc = within(menu).getByRole('menuitemcheckbox', { name: 'False colour' })
    expect(fc).toBeDisabled()
    expect(fc).toHaveAccessibleDescription('Not available on this device')
    fireEvent.keyDown(document, { key: 'Escape' })
    expect(screen.queryByRole('menu', { name: 'Options' })).toBeNull()
    expect(button).toHaveFocus()
  })
})

describe('the Camera stage’s Add button (rings-add-only design, rule 3)', () => {
  const cameras = () => Object.values(S().doc.nodes).filter((n) => n.kind === 'camera')
  it('adds a camera at once, with no ring; it does not say it opens a menu', () => {
    useEditorStore.setState({ stage: 'camera' })
    shell()
    expect(screen.getByRole('button', { name: 'Add' })).not.toHaveAttribute('aria-haspopup')
    expect(screen.getByRole('button', { name: 'Add' })).not.toHaveAttribute('aria-expanded')
    const before = cameras().length
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(cameras().length).toBe(before + 1)
  })
  it('at the camera limit adds none and says why', () => {
    useEditorStore.setState({ stage: 'camera' })
    for (let i = cameras().length; i < 4; i++) S().apply((d) => addNode(d, { ...createCamera(`Camera ${i + 1}`), id: `cam${i}` }))
    shell()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(cameras().length).toBe(4)
    expect(E().notice?.text).toBe('At most 4 cameras')
  })
  it('in a read-only scene adds none and says why, not nothing (old minor D5)', () => {
    useEditorStore.setState({ stage: 'camera' })
    S().setReadOnly(true)
    shell()
    const before = cameras().length
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    expect(cameras().length).toBe(before)
    expect(E().notice?.text).toBe('This scene is read-only')
  })
})
