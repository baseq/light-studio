// @vitest-environment jsdom
import { act, fireEvent, render, screen, within } from '@testing-library/react'
import { addNode, setActiveCamera } from '../../core/scene/edit'
import { createCamera, createEmptyScene, createProp } from '../../core/schema/factory'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { setLiveViews } from '../../engine/views/viewState'
import { ringArea, stageGeometry } from './geometry'
import { StageShell } from './StageShell'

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
  it('is a side drawer on a wide window and a bottom sheet on a portrait window narrower than 700 px', () => {
    shell()
    act(() => E().select('b'))
    expect(drawer()).toHaveAttribute('data-mode', 'side')
    act(() => setWindow(600, 900))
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
  it('the Set ring’s Snap opens them: the Snap toggle and the Move step and Rotate step choices, as in the toolbar', () => {
    shell()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    const item = within(screen.getByRole('menu', { name: 'Add' })).getByRole('menuitemcheckbox', { name: 'Snap' })
    expect(item).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(item)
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

describe('rings', () => {
  it('the Add button opens the stage’s add ring; an item runs its action and closes the ring', () => {
    shell()
    fireEvent.click(screen.getByRole('button', { name: 'Add' }))
    const ring = screen.getByRole('menu', { name: 'Add' })
    expect(within(ring).getAllByRole('menuitem').map((i) => i.textContent)).toEqual(['Box', 'Sphere', 'Cylinder', 'Plane', 'Wall', 'Import model', 'Grey ball', 'Chrome ball'])
    expect(within(ring).getByRole('menuitemcheckbox', { name: 'Snap' })).toBeInTheDocument()
    fireEvent.click(within(ring).getByRole('menuitem', { name: 'Sphere' }))
    expect(screen.queryByRole('menu')).toBeNull()
    expect(Object.values(S().doc.nodes).some((n) => n.name === 'Sphere 1')).toBe(true)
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
  it('is there in every stage and in the camera layout, and not in the editor layout', () => {
    split()
    shell()
    expect(close()).toBeNull()
    act(() => E().setViewLayout('camera'))
    for (const stage of ['Set', 'Light', 'Camera']) {
      fireEvent.click(screen.getByRole('radio', { name: stage }))
      expect(close()).not.toBeNull()
    }
  })
})

describe('geometry', () => {
  it('a side drawer on the right below the top bar; a bottom sheet in narrow portrait', () => {
    const wide = stageGeometry(1194, 834)
    expect(wide.mode).toBe('side')
    expect(wide.drawer).toEqual({ x: 1194 - 380, y: wide.bar, width: 380, height: 834 - wide.bar })
    const narrow = stageGeometry(600, 900)
    expect(narrow.mode).toBe('sheet')
    expect(narrow.drawer.x).toBe(0)
    expect(narrow.drawer.width).toBe(600)
    expect(narrow.drawer.y + narrow.drawer.height).toBe(900)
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
