// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import { addNode } from '../../core/scene/edit'
import { createEmptyScene, createWall } from '../../core/schema/factory'
import type { WallNode } from '../../core/schema/types'
import { planTool, type PlanTool } from '../../engine/plan/planScene'
import { setLiveViews } from '../../engine/views/viewState'
import { useDocumentStore } from '../../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../../store/editorStore'
import { DOUBLE_TAP_MS, WallTool } from './WallTool'

const S = () => useDocumentStore.getState()
const E = () => useEditorStore.getState()
const RECT = { x: 0, y: 0, width: 1000, height: 700 }
const walls = () => S().doc.nodeOrder.map((id) => S().doc.nodes[id]).filter((n): n is WallNode => n?.kind === 'wall')
const ends = (w: WallNode) => [w.start.x, w.start.z, w.end.x, w.end.z].map((v) => Math.round(v * 1e9) / 1e9 + 0)

let now = 1000
const tool = (): PlanTool => {
  const t = planTool()
  if (!t) throw new Error('no plan tool')
  return t
}
/** A press-drag-lift from `a` to `b` (floor points), through their middle; `fine` as the plan gives it (Fine on, or Shift held). */
const drag = (a: { x: number; z: number }, b: { x: number; z: number }, fine = false) =>
  act(() => {
    tool().press(a)
    tool().drag({ x: (a.x + b.x) / 2, z: (a.z + b.z) / 2 }, fine)
    tool().drag(b, fine)
    tool().release(b, false, fine)
  })
/** A tap at floor point `p`, `after` ms after the last. */
const tap = (p: { x: number; z: number }, after = 1000, fine = false) =>
  act(() => {
    now += after
    tool().press(p)
    tool().release(p, true, fine)
  })

beforeEach(() => {
  now = 1000
  vi.spyOn(performance, 'now').mockImplementation(() => now)
  useEditorStore.setState({ ...EDITOR_DEFAULTS, editorProjection: 'plan', snapEnabled: false })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  setLiveViews({ device: { editor: RECT, camera: null, gate: null, legend: null, arrangement: 'single' }, css: { editor: RECT, camera: null, gate: null, legend: null }, arrangement: 'single', pixelRatio: 1 })
})

afterEach(() => {
  setLiveViews(null)
  vi.restoreAllMocks()
})

describe('WallTool', () => {
  it('outside wall mode is nothing and takes no presses', () => {
    render(<WallTool />)
    expect(screen.queryByRole('status')).toBeNull()
    expect(planTool()).toBeNull()
  })

  it('in wall mode shows its banner with Done, and takes the plan’s presses until Done ends it', () => {
    act(() => E().setWallMode(true))
    render(<WallTool />)
    expect(screen.getByRole('status')).toHaveTextContent('Drawing walls · double-tap to finish')
    expect(planTool()).not.toBeNull()
    fireEvent.click(screen.getByRole('button', { name: 'Done' }))
    expect(E().wallMode).toBe(false)
    expect(planTool()).toBeNull()
    expect(screen.queryByRole('status')).toBeNull()
  })

  it('a press-drag-lift draws one wall, 2.5 m high and 0.1 m thick, in one undo step; nothing is selected', () => {
    act(() => E().setWallMode(true))
    render(<WallTool />)
    drag({ x: 0, z: 0 }, { x: 3, z: 0 })
    expect(walls().map(ends)).toEqual([[0, 0, 3, 0]])
    expect(walls()[0]).toMatchObject({ name: 'Wall 1', height: 2.5, thickness: 0.1 })
    expect(E().selectedId).toBeNull()
    expect(E().wallMode).toBe(true)
    S().undo()
    expect(walls()).toEqual([])
    expect(S().canUndo).toBe(false)
  })

  it('shows the wall being drawn while dragging, and nothing once it is drawn or cancelled', () => {
    act(() => E().setWallMode(true))
    render(<WallTool />)
    act(() => {
      tool().press({ x: 0, z: 0 })
      tool().drag({ x: 2, z: 0 }, false)
    })
    expect(screen.getByTestId('wall-preview')).toBeInTheDocument()
    expect(screen.getByTestId('wall-preview-length')).toHaveTextContent('2.00 m')
    act(() => tool().cancel())
    expect(screen.queryByTestId('wall-preview')).toBeNull()
    expect(walls()).toEqual([])
  })

  it('a tap after a wall continues the chain from its end; each wall is its own undo step', () => {
    act(() => E().setWallMode(true))
    render(<WallTool />)
    drag({ x: 0, z: 0 }, { x: 4, z: 0 })
    tap({ x: 4, z: 3 })
    tap({ x: 1, z: 3 })
    expect(walls().map(ends)).toEqual([
      [0, 0, 4, 0],
      [4, 0, 4, 3],
      [4, 3, 1, 3],
    ])
    S().undo()
    expect(walls()).toHaveLength(2)
  })

  it('a double-tap ends wall mode (its first tap still places the chain’s last wall)', () => {
    act(() => E().setWallMode(true))
    render(<WallTool />)
    drag({ x: 0, z: 0 }, { x: 4, z: 0 })
    tap({ x: 4, z: 3 })
    tap({ x: 4, z: 3 }, DOUBLE_TAP_MS - 50)
    expect(E().wallMode).toBe(false)
    expect(walls().map(ends)).toEqual([
      [0, 0, 4, 0],
      [4, 0, 4, 3],
    ])
  })

  it('two taps far apart or slow are not a double-tap', () => {
    act(() => E().setWallMode(true))
    render(<WallTool />)
    drag({ x: 0, z: 0 }, { x: 4, z: 0 })
    tap({ x: 4, z: 3 })
    tap({ x: 1, z: 3 }, DOUBLE_TAP_MS - 50)
    tap({ x: 1, z: 1 }, DOUBLE_TAP_MS + 50)
    expect(E().wallMode).toBe(true)
    expect(walls()).toHaveLength(4)
  })

  it('a bare tap (no wall drawn yet) creates nothing; nor does a tap on the chain’s own end', () => {
    act(() => E().setWallMode(true))
    render(<WallTool />)
    tap({ x: 1, z: 1 })
    tap({ x: 2, z: 2 })
    expect(walls()).toEqual([])
    expect(S().canUndo).toBe(false)
    drag({ x: 0, z: 0 }, { x: 4, z: 0 })
    tap({ x: 4.05, z: 0 })
    expect(walls()).toHaveLength(1)
  })

  it('a chain that crosses itself is kept', () => {
    act(() => E().setWallMode(true))
    render(<WallTool />)
    drag({ x: 0, z: 0 }, { x: 4, z: 0 })
    tap({ x: 4, z: 2 })
    // With Fine, so the angle is free (walls snap to 15 degrees otherwise, ruling R5).
    tap({ x: 2, z: -2 }, 1000, true)
    expect(walls().map(ends)).toEqual([
      [0, 0, 4, 0],
      [4, 0, 4, 2],
      [4, 2, 2, -2],
    ])
  })

  it('snaps a drawn end onto another wall’s end within 15 cm, and to 15 degrees with snapping on', () => {
    S().apply((d) => addNode(d, { ...createWall({ x: 5, z: 5 }, { x: 6, z: 5 }, 'Old')!, id: 'old' }))
    useEditorStore.setState({ snapEnabled: true })
    act(() => E().setWallMode(true))
    render(<WallTool />)
    drag({ x: 5.1, z: 4.9 }, { x: 5, z: 2 })
    expect(ends(walls()[1]!)).toEqual([5, 5, 5, 2])
    // From (5, 2), 3 m at 10 degrees below +X on the screen: snapped to 15 degrees.
    const a = (10 * Math.PI) / 180
    tap({ x: 5 + 3 * Math.cos(a), z: 2 + 3 * Math.sin(a) })
    const w = walls()[2]!
    expect(w.end.x).toBeCloseTo(5 + 3 * Math.cos(Math.PI / 12), 9)
    expect(w.end.z).toBeCloseTo(2 + 3 * Math.sin(Math.PI / 12), 9)
  })

  it('snaps to 15 degrees with Snap off too; Fine frees the angle, and ends still snap onto other walls’ ends (ruling R5)', () => {
    S().apply((d) => addNode(d, { ...createWall({ x: 5, z: 5 }, { x: 6, z: 5 }, 'Old')!, id: 'old' }))
    useEditorStore.setState({ snapEnabled: false })
    act(() => E().setWallMode(true))
    render(<WallTool />)
    const a = (10 * Math.PI) / 180
    const off = { x: 3 * Math.cos(a), z: 3 * Math.sin(a) }
    drag({ x: 0, z: 0 }, off)
    expect(walls()[1]!.end.x).toBeCloseTo(3 * Math.cos(Math.PI / 12), 9)
    expect(walls()[1]!.end.z).toBeCloseTo(3 * Math.sin(Math.PI / 12), 9)
    // Fine: where the finger lifted.
    drag({ x: 0, z: -3 }, { x: off.x, z: off.z - 3 }, true)
    expect(walls()[2]!.end.x).toBeCloseTo(off.x, 9)
    expect(walls()[2]!.end.z).toBeCloseTo(off.z - 3, 9)
    // A tap with Fine continues the chain at a free angle too.
    tap({ x: off.x + 1, z: off.z - 2.9 }, 1000, true)
    expect(walls()[3]!.end.x).toBeCloseTo(off.x + 1, 9)
    expect(walls()[3]!.end.z).toBeCloseTo(off.z - 2.9, 9)
    // With Fine, an end within 15 cm of another wall's end still joins it.
    drag({ x: 5.1, z: 4.9 }, { x: 5, z: 2 }, true)
    expect(ends(walls()[4]!)).toEqual([5, 5, 5, 2])
  })

  it('a chain whose last wall was undone starts again: a tap then creates nothing', () => {
    act(() => E().setWallMode(true))
    render(<WallTool />)
    drag({ x: 0, z: 0 }, { x: 4, z: 0 })
    act(() => S().undo())
    tap({ x: 4, z: 3 })
    expect(walls()).toEqual([])
  })

  it('the chain-end marker goes when the last wall is undone, and comes back on a redo (final review M7)', () => {
    act(() => E().setWallMode(true))
    render(<WallTool />)
    drag({ x: 0, z: 0 }, { x: 4, z: 0 })
    expect(screen.getByTestId('wall-chain-end')).toBeInTheDocument()
    act(() => S().undo())
    expect(screen.queryByTestId('wall-chain-end')).toBeNull()
    act(() => S().redo())
    expect(screen.getByTestId('wall-chain-end')).toBeInTheDocument()
  })

  it('a read-only scene takes no walls', () => {
    act(() => E().setWallMode(true))
    S().setReadOnly(true)
    render(<WallTool />)
    drag({ x: 0, z: 0 }, { x: 4, z: 0 })
    expect(walls()).toEqual([])
  })

  describe('a drag in progress when wall mode ends adds no wall and no undo step', () => {
    const ways: [string, () => void][] = [
      ['Done', () => fireEvent.click(screen.getByRole('button', { name: 'Done' }))],
      ['leaving the Set stage', () => E().setStage('light')],
      ['switching to 3D', () => E().setEditorProjection('perspective')],
      ['loading a scene', () => S().load(createEmptyScene('Other', 2))],
      ['Escape-like setWallMode(false)', () => E().setWallMode(false)],
    ]
    it.each(ways)('%s', (_name, end) => {
      act(() => E().setWallMode(true))
      render(<WallTool />)
      const stale = tool()
      act(() => {
        stale.press({ x: 0, z: 0 })
        stale.drag({ x: 2, z: 0 }, false)
      })
      act(() => end())
      expect(E().wallMode).toBe(false)
      act(() => {
        stale.drag({ x: 3, z: 0 }, false)
        stale.release({ x: 3, z: 0 }, false, false)
        stale.release({ x: 3, z: 1 }, true, false)
      })
      expect(walls()).toEqual([])
      expect(S().canUndo).toBe(false)
      expect(screen.queryByTestId('wall-preview')).toBeNull()
    })
  })
})
