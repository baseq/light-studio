// @vitest-environment jsdom
import { act, render, screen } from '@testing-library/react'
import { ACTION_SAFE, TITLE_SAFE } from '../core/optics/frame'
import { FALSE_COLOUR_BANDS } from '../core/optics/falseColour'
import { addNode, addShot } from '../core/scene/edit'
import { createCamera, createEmptyScene } from '../core/schema/factory'
import type { FrameGuide } from '../core/schema/types'
import { frameGuideRects } from '../core/view/frameGuides'
import { liveViewsOf, setLiveViews } from '../engine/views/viewState'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { FalseColourLegend, FrameGuides } from './FrameGuides'

const S = () => useDocumentStore.getState()
/** The gate in device pixels, at a pixel ratio of 2: 600 by 400 CSS px, 100 px from the camera view's left. */
const GATE = { x: 200, y: 0, width: 1200, height: 800 }
const RATIO = 2
const publish = (legend: { rect: { x: number; y: number; width: number; height: number }; placement: 'below' | 'side' } | null = null) =>
  setLiveViews(liveViewsOf({ arrangement: 'single', editor: null, camera: { x: 0, y: 0, width: 1600, height: 1000 }, gate: GATE, legend }, RATIO))

const box = (el: HTMLElement) => ({ x: parseFloat(el.style.left), y: parseFloat(el.style.top), width: parseFloat(el.style.width), height: parseFloat(el.style.height) })
const css = (r: { x: number; y: number; width: number; height: number }) => ({ x: r.x / RATIO, y: r.y / RATIO, width: r.width / RATIO, height: r.height / RATIO })

function setGuide(g: FrameGuide) {
  act(() => S().apply((d) => void Object.assign(d.nodes.C!, { frameGuide: g })))
}

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS, viewLayout: 'camera' })
  S().load(createEmptyScene('t', 0))
  S().setReadOnly(false)
  S().apply((d) => {
    addNode(d, { ...createCamera('C'), id: 'C' }) // full frame, 16:9 guide
    d.activeCameraId = 'C'
  })
  publish()
})
afterEach(() => setLiveViews(null))

describe('frame guides', () => {
  it('outline the gate, and draw the delivery frame of the camera node from the core maths, in CSS pixels, with the gate outside it dimmed', () => {
    render(<FrameGuides />)
    expect(box(screen.getByTestId('gate-outline'))).toEqual(css(GATE))
    const delivery = frameGuideRects(GATE, 36, 24, '16:9').delivery
    expect(box(screen.getByTestId('frame-guide-delivery'))).toEqual(css(delivery))
    // Letterbox: dimmed above and below the frame, nothing beside it.
    const dims = screen.getAllByTestId('frame-guide-dim').map(box)
    const area = dims.reduce((a, r) => a + r.width * r.height, 0)
    expect(area).toBeCloseTo((GATE.width * GATE.height - delivery.width * delivery.height) / RATIO ** 2, 6)
    for (const d of screen.getAllByTestId('frame-guide-dim')) expect(d.style.background).toMatch(/rgba\(0, 0, 0, 0\.6\)/)
    // Off by default.
    expect(screen.queryByTestId('frame-guide-action-safe')).toBeNull()
    expect(screen.queryByTestId('frame-guide-title-safe')).toBeNull()
    expect(screen.queryByTestId('frame-guide-centre')).toBeNull()
  })

  it('never takes a pointer: the whole overlay lets taps through', () => {
    render(<FrameGuides />)
    expect(screen.getByTestId('frame-guides').className).toContain('pointer-events-none')
  })

  it('action safe, title safe and the centre cross each follow their toggle', () => {
    render(<FrameGuides />)
    act(() => useEditorStore.setState({ actionSafe: true, titleSafe: true, centreCross: true }))
    const d = box(screen.getByTestId('frame-guide-delivery'))
    const a = box(screen.getByTestId('frame-guide-action-safe'))
    const t = box(screen.getByTestId('frame-guide-title-safe'))
    expect(Math.abs(a.width - d.width * ACTION_SAFE)).toBeLessThanOrEqual(0.5)
    expect(Math.abs(t.height - d.height * TITLE_SAFE)).toBeLessThanOrEqual(0.5)
    const cross = screen.getByTestId('frame-guide-centre')
    expect(cross.children).toHaveLength(2)
  })

  it('"Whole gate" draws only the gate outline: no delivery frame and nothing dimmed', () => {
    setGuide('gate')
    render(<FrameGuides />)
    expect(screen.getByTestId('gate-outline')).toBeTruthy()
    expect(screen.queryByTestId('frame-guide-delivery')).toBeNull()
    expect(screen.queryAllByTestId('frame-guide-dim')).toHaveLength(0)
  })

  it('a pillarbox guide (4:3 on full frame) dims beside the frame', () => {
    setGuide('4:3')
    render(<FrameGuides />)
    const delivery = frameGuideRects(GATE, 36, 24, '4:3').delivery
    expect(box(screen.getByTestId('frame-guide-delivery'))).toEqual(css(delivery))
    expect(delivery.height).toBe(GATE.height)
    expect(screen.getAllByTestId('frame-guide-dim').map(box).every((r) => r.height === GATE.height / RATIO)).toBe(true)
  })

  it('the guide comes from the camera node as resolved for the active shot', () => {
    act(() =>
      S().apply((d) => {
        addShot(d, { id: 's', name: 'Shot', notes: '', cameraId: null, overrides: { C: { frameGuide: '2.39:1' } } }, null)
      }),
    )
    act(() => useEditorStore.setState({ activeShotId: 's' }))
    render(<FrameGuides />)
    expect(box(screen.getByTestId('frame-guide-delivery'))).toEqual(css(frameGuideRects(GATE, 36, 24, '2.39:1').delivery))
  })

  it('lines are whole device pixels thick: 1 CSS px at a ratio of 2', () => {
    render(<FrameGuides />)
    expect(screen.getByTestId('frame-guide-delivery').style.borderWidth).toBe('1px')
  })

  it('follow the gate when the views change', () => {
    render(<FrameGuides />)
    const moved = { x: 0, y: 100, width: 900, height: 600 }
    act(() => setLiveViews(liveViewsOf({ arrangement: 'stacked', editor: null, camera: { x: 0, y: 0, width: 900, height: 800 }, gate: moved }, 1)))
    expect(box(screen.getByTestId('gate-outline'))).toEqual(moved)
    expect(box(screen.getByTestId('frame-guide-delivery'))).toEqual(frameGuideRects(moved, 36, 24, '16:9').delivery)
  })

  it('show nothing in the editor layout, without a gate, or without an active camera', () => {
    const { rerender } = render(<FrameGuides />)
    act(() => useEditorStore.setState({ viewLayout: 'editor' }))
    rerender(<FrameGuides />)
    expect(screen.queryByTestId('frame-guides')).toBeNull()
    act(() => useEditorStore.setState({ viewLayout: 'camera' }))
    act(() => setLiveViews(liveViewsOf({ arrangement: 'single', editor: null, camera: { x: 0, y: 0, width: 1600, height: 1000 }, gate: null }, RATIO)))
    expect(screen.queryByTestId('frame-guides')).toBeNull()
    publish()
    act(() => S().apply((d) => void (d.activeCameraId = null)))
    expect(screen.queryByTestId('frame-guides')).toBeNull()
  })
})

describe('false-colour legend', () => {
  const legendRect = { x: 0, y: 800, width: 1600, height: 128 }
  beforeEach(() => {
    useEditorStore.setState({ falseColour: true })
    publish({ rect: legendRect, placement: 'below' })
  })

  it('lists every band of the core table with its name, range and a swatch of exactly its colour, and says what the signal is', () => {
    render(<FalseColourLegend />)
    const legend = screen.getByRole('region', { name: 'False colour legend' })
    expect(box(legend)).toEqual(css(legendRect))
    const rows = screen.getAllByRole('listitem')
    expect(rows).toHaveLength(FALSE_COLOUR_BANDS.length)
    FALSE_COLOUR_BANDS.forEach((b, i) => {
      const row = rows[i]!
      expect(row.textContent).toContain(b.name)
      expect(row.textContent).toContain(`${b.from}–${b.to}%`)
      const swatch = row.querySelector('[data-swatch]') as HTMLElement
      const [r, g, bl] = b.rgb.map((v) => Math.round(v * 255))
      expect(swatch.style.background).toBe(`rgb(${r}, ${g}, ${bl})`)
    })
    expect(legend.textContent).toContain('Percent of display signal after tone mapping')
    // Black (and empty space) is 0%: the lowest band's colour when that band includes 0.
    expect(legend.textContent).toMatch(/black.*0%/i)
    expect(legend.textContent).toMatch(/clipped/i)
  })

  it('is shown only while false colour is on, available, and the camera view has a place for it', () => {
    const { rerender } = render(<FalseColourLegend />)
    expect(screen.getByRole('region', { name: 'False colour legend' })).toBeTruthy()
    act(() => useEditorStore.setState({ falseColour: false }))
    rerender(<FalseColourLegend />)
    expect(screen.queryByRole('region', { name: 'False colour legend' })).toBeNull()
    act(() => useEditorStore.setState({ falseColour: true, falseColourUnavailable: true }))
    expect(screen.queryByRole('region', { name: 'False colour legend' })).toBeNull()
    act(() => useEditorStore.setState({ falseColourUnavailable: false }))
    act(() => publish(null))
    expect(screen.queryByRole('region', { name: 'False colour legend' })).toBeNull()
  })

  it('beside the gate it is a column', () => {
    publish({ rect: { x: 1420, y: 300, width: 368, height: 400 }, placement: 'side' })
    render(<FalseColourLegend />)
    expect(screen.getByRole('list').className).toContain('flex-col')
  })
})
