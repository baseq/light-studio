// @vitest-environment jsdom
import { act, render, screen, within } from '@testing-library/react'
import { ACTION_SAFE, TITLE_SAFE } from '../core/optics/frame'
import { FALSE_COLOUR_BANDS, bandPercentText, bandStopsText } from '../core/optics/falseColour'
import { legendRoom, setLegendRoom } from '../engine/views/legendRoom'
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

  it.each([
    [1, 1],
    [2, 1],
    [1.5, 2 / 1.5],
    [2.25, 2 / 2.25],
  ])('lines are whole pixels of the screen: at a screen ratio of %s, %s CSS px', (screenRatio, width) => {
    const original = window.devicePixelRatio
    Object.defineProperty(window, 'devicePixelRatio', { value: screenRatio, configurable: true })
    try {
      render(<FrameGuides />)
      expect(parseFloat(screen.getByTestId('frame-guide-delivery').style.borderWidth)).toBeCloseTo(width, 4)
    } finally {
      Object.defineProperty(window, 'devicePixelRatio', { value: original, configurable: true })
    }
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

  it('lists every band of the core table with its name, range, stops and a swatch of exactly its colour, and says what the signal is', () => {
    render(<FalseColourLegend />)
    const legend = screen.getByRole('region', { name: 'False colour legend' })
    expect(box(legend)).toEqual(css(legendRect))
    const rows = within(legend).getAllByRole('listitem')
    expect(rows).toHaveLength(FALSE_COLOUR_BANDS.length)
    FALSE_COLOUR_BANDS.forEach((b, i) => {
      const row = rows[i]!
      expect(row.textContent).toContain(b.name)
      expect(row.textContent).toContain(bandPercentText(i))
      expect(row.textContent).toContain(bandStopsText(i))
      const swatch = row.querySelector('[data-swatch]') as HTMLElement
      const [r, g, bl] = b.rgb.map((v) => Math.round(v * 255))
      expect(swatch.style.background).toBe(`rgb(${r}, ${g}, ${bl})`)
    })
    expect(legend.textContent).toContain(
      "Percent of Rec. 709 video signal for the camera's exposure. 18% grey reads 41% (green). Each band is labelled in stops from 18% grey. Red: over Rec. 709 white, or beyond what the renderer can store. Empty space reads 0%.",
    )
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
    const legend = screen.getByRole('region', { name: 'False colour legend' })
    expect(within(legend).getByRole('list').className).toContain('flex-col')
  })

  it('measures its content (the strip at the camera view\'s width; the column at its own width) and tells the view renderer, also while false colour is off', () => {
    useEditorStore.setState({ falseColour: false })
    const widths: string[] = []
    const spy = vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (this: HTMLElement) {
      // The column: as wide as its rows (w-max); the strip: the camera view's width.
      const column = this.classList.contains('w-max')
      const w = column ? 236.2 : parseFloat(this.style.width) || 0
      const h = column ? 210 : w > 0 ? 57.4 : 0
      if (!column && w > 0) widths.push(this.style.width)
      return { x: 0, y: 0, width: w, height: h, top: 0, left: 0, right: w, bottom: h, toJSON: () => ({}) } as DOMRect
    })
    try {
      render(<FalseColourLegend />)
      expect(legendRoom()).toEqual({ strip: 58, side: { width: 237, height: 210 } })
      expect(widths).toContain('800px') // the camera view's width: 1600 device px at ratio 2
    } finally {
      spy.mockRestore()
      setLegendRoom(null)
    }
  })
})

describe('the camera grid and the inset (M3 Task 6)', () => {
  it('each tile has its own camera’s guides over its own gate', () => {
    act(() =>
      S().apply((d) => {
        addNode(d, { ...createCamera('D'), id: 'D', frameGuide: '2.39:1', sensorWidth: 32, sensorHeight: 18 })
      }),
    )
    const left = { x: 0, y: 0, width: 800, height: 1000 }
    const right = { x: 800, y: 0, width: 800, height: 1000 }
    const g1 = { x: 0, y: 233, width: 800, height: 533 }
    const g2 = { x: 800, y: 275, width: 800, height: 450 }
    act(() =>
      setLiveViews(
        liveViewsOf(
          { arrangement: 'single', editor: null, camera: { x: 0, y: 0, width: 1600, height: 1000 }, gate: null, tiles: [{ rect: left, gate: g1 }, { rect: right, gate: g2 }] },
          RATIO,
          null,
          ['C', 'D'],
        ),
      ),
    )
    render(<FrameGuides />)
    const tiles = screen.getAllByTestId('tile-guides')
    expect(tiles.map((t) => t.dataset.cameraId)).toEqual(['C', 'D'])
    expect(box(within(tiles[0]!).getByTestId('frame-guide-delivery'))).toEqual(css(frameGuideRects(g1, 36, 24, '16:9').delivery))
    expect(box(within(tiles[1]!).getByTestId('frame-guide-delivery'))).toEqual(css(frameGuideRects(g2, 32, 18, '2.39:1').delivery))
  })
  it('where the editor view is the inset over the camera view, the guides leave a hole for it', () => {
    act(() =>
      setLiveViews(
        liveViewsOf({ arrangement: 'inset', inset: 'editor', editor: { x: 32, y: 600, width: 480, height: 300 }, camera: { x: 0, y: 0, width: 1600, height: 1000 }, gate: GATE }, RATIO, 'C'),
      ),
    )
    render(<FrameGuides />)
    const clip = screen.getByTestId('frame-guides').style.clipPath
    expect(clip).toContain('evenodd')
    expect(clip).toContain('16px 300px')
    expect(clip).toContain('256px 450px')
  })
  it('the guides follow the camera chosen for the view: the selected one, not the active one; with nothing selected, the first added', () => {
    act(() => {
      S().apply((d) => {
        addNode(d, { ...createCamera('D'), id: 'D', frameGuide: '2.39:1' })
        // The active camera is a third one, E (4:3): neither the selected camera nor the first added.
        addNode(d, { ...createCamera('E'), id: 'E', frameGuide: '4:3' })
        d.activeCameraId = 'E'
      })
      useEditorStore.setState({ selectedId: 'D' })
    })
    render(<FrameGuides />)
    expect(box(screen.getByTestId('frame-guide-delivery'))).toEqual(css(frameGuideRects(GATE, 36, 24, '2.39:1').delivery))
    act(() => useEditorStore.setState({ selectedId: null }))
    expect(box(screen.getByTestId('frame-guide-delivery'))).toEqual(css(frameGuideRects(GATE, 36, 24, '16:9').delivery))
  })
})
