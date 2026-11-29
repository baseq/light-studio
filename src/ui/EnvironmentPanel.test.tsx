// @vitest-environment jsdom
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { evForAverageLuminance } from '../core/optics/exposure'
import { addAsset, setEnvironment } from '../core/scene/edit'
import { createEmptyScene } from '../core/schema/factory'
import { setEnvironmentStatus } from '../engine/assets/environmentStatus'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { EnvironmentPanel, NOTHING_TO_METER } from './EnvironmentPanel'

const metering = vi.hoisted(() => ({ average: vi.fn<(view?: string) => number | null>(), pending: [] as (() => void)[], probe: true }))
vi.mock('../engine/metering', () => ({
  meterAverageLuminance: (view: string) => metering.average(view),
  hasMeterProbe: () => metering.probe,
  afterNextFrame: (cb: () => void) => {
    if (!metering.probe) return false
    metering.pending.push(cb)
    return true
  },
}))
const frame = () => act(() => metering.pending.splice(0).forEach((cb) => cb()))

const S = () => useDocumentStore.getState()
const BUNDLED = [
  { name: 'interior', label: 'Interior', defaultLux: 300 },
  { name: 'overcast', label: 'Overcast sky', defaultLux: 10000 },
  { name: 'sunny', label: 'Sunny sky', defaultLux: 100000 },
]
const ID = 'b'.repeat(64)

const undoDepth = () => {
  let n = 0
  while (S().canUndo) {
    S().undo()
    n++
  }
  return n
}

beforeEach(() => {
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  metering.average.mockReset()
  metering.pending = []
  metering.probe = true
  useEditorStore.setState({ ...EDITOR_DEFAULTS, viewMode: 'lit' })
  setEnvironmentStatus('none')
})

it('lists None, the bundled HDRIs by label, imported ones by name, and Import', () => {
  S().apply((d) => addAsset(d, { id: ID, kind: 'hdri', name: 'studio.hdr', ext: 'hdr', bytes: 1 }))
  render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
  expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['None', 'Interior', 'Overcast sky', 'Sunny sky', 'studio.hdr'])
  expect(screen.getByRole('radio', { name: 'None' })).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByLabelText('Import HDRI')).toBeDisabled() // no storage
})

it('with nothing bundled lists only None and Import', () => {
  render(<EnvironmentPanel bundled={[]} onImportHdri={async () => ({ ok: true, assetId: ID })} />)
  expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['None'])
  expect(screen.getByLabelText('Import HDRI')).toBeEnabled()
})

it('choosing a bundled source sets it, and at 0 lux the default illuminance of that sky, in one edit; choosing None clears it', async () => {
  render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
  await userEvent.click(screen.getByRole('radio', { name: 'Overcast sky' }))
  expect(S().doc.environment.source).toEqual({ kind: 'builtin', name: 'overcast' })
  expect(S().doc.environment.illuminanceLux).toBe(10000)
  expect(screen.getByRole('radio', { name: 'Overcast sky' })).toHaveAttribute('aria-checked', 'true')
  await userEvent.click(screen.getByRole('radio', { name: 'None' }))
  expect(S().doc.environment.source).toEqual({ kind: 'none' })
  expect(undoDepth()).toBe(2)
})

it.each([['Interior', 300], ['Overcast sky', 10000], ['Sunny sky', 100000]] as const)('%s gives %i lux when there was none, and keeps a set illuminance', async (label, lux) => {
  render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
  await userEvent.click(screen.getByRole('radio', { name: label }))
  expect(S().doc.environment.illuminanceLux).toBe(lux)
  S().apply((d) => setEnvironment(d, { illuminanceLux: 42 }))
  await userEvent.click(screen.getByRole('radio', { name: 'None' }))
  await userEvent.click(screen.getByRole('radio', { name: label }))
  expect(S().doc.environment.illuminanceLux).toBe(42)
})

it('lux presets commit one edit each', async () => {
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  for (const [name, lux] of [['Night 1 lux', 1], ['Interior 300 lux', 300], ['Overcast 10000 lux', 10000], ['Sunny 100000 lux', 100000]] as const) {
    await userEvent.click(screen.getByRole('button', { name }))
    expect(S().doc.environment.illuminanceLux).toBe(lux)
  }
  expect(undoDepth()).toBe(4)
})

it('a typed illuminance is one edit, rotation and exposure and background commit to the document', async () => {
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  const type = async (label: string, text: string) => {
    const input = screen.getByLabelText(label)
    await userEvent.clear(input)
    await userEvent.type(input, `${text}{Enter}`)
  }
  await type('Illuminance value', '2500')
  await type('Rotation value', '90')
  await type('Viewer exposure value', '12.5')
  await userEvent.click(screen.getByLabelText('Show background'))
  expect(S().doc.environment).toMatchObject({ illuminanceLux: 2500, rotationDeg: 90, exposureEv: 12.5, showBackground: false })
  expect(undoDepth()).toBe(4)
})

it('Auto waits for the next rendered frame, then commits the metered value as one edit', async () => {
  metering.average.mockReturnValue(40)
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  await userEvent.click(screen.getByRole('button', { name: 'Auto' }))
  expect(metering.average).not.toHaveBeenCalled() // not before the frame that shows the last edit
  expect(S().canUndo).toBe(false)
  await frame()
  expect(S().doc.environment.exposureEv).toBe(evForAverageLuminance(40))
  expect(undoDepth()).toBe(1)
})

it('Auto drops its commit when another scene is loaded between the click and the frame', async () => {
  metering.average.mockReturnValue(40)
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  await userEvent.click(screen.getByRole('button', { name: 'Auto' }))
  const other = createEmptyScene('other', 0)
  act(() => S().load(other))
  await frame()
  expect(metering.average).not.toHaveBeenCalled()
  expect(S().doc).toBe(other)
  expect(S().canUndo).toBe(false)
})

it('Auto gives up when no frame arrives within the bounded wait, and a late frame commits nothing', async () => {
  vi.useFakeTimers({ shouldAdvanceTime: true })
  try {
    metering.average.mockReturnValue(40)
    render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
    await userEvent.click(screen.getByRole('button', { name: 'Auto' }))
    await act(async () => void vi.advanceTimersByTime(2500))
    await frame() // a hidden tab shows up much later
    expect(metering.average).not.toHaveBeenCalled()
    expect(S().canUndo).toBe(false)
  } finally {
    vi.useRealTimers()
  }
})

it('Auto with nothing to meter changes nothing and says so', async () => {
  const before = S().doc
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  for (const reading of [0, null]) {
    metering.average.mockReturnValue(reading)
    await userEvent.click(screen.getByRole('button', { name: /^(Auto|Nothing to meter)$/ }))
    await frame()
    expect(screen.getByRole('button', { name: NOTHING_TO_METER })).toBeInTheDocument()
    expect(S().doc).toBe(before)
    expect(S().canUndo).toBe(false)
  }
  // The notice goes away when the environment changes.
  await userEvent.click(screen.getByRole('button', { name: 'Night 1 lux' }))
  expect(screen.getByRole('button', { name: 'Auto' })).toBeInTheDocument()
})

it('Auto without a canvas says there is nothing to meter', async () => {
  metering.probe = false
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  await userEvent.click(screen.getByRole('button', { name: 'Auto' }))
  expect(screen.getByRole('button', { name: NOTHING_TO_METER })).toBeInTheDocument()
})

it('Auto is disabled in Layout view, with a hint', () => {
  useEditorStore.setState({ viewMode: 'layout' })
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  expect(screen.getByRole('button', { name: 'Auto' })).toBeDisabled()
  expect(screen.getByText('Switch to Lit view to meter')).toBeInTheDocument()
})

it('says "Missing file" beside the source when the stored image is missing, and keeps the source', () => {
  S().apply((d) => {
    addAsset(d, { id: ID, kind: 'hdri', name: 'studio.hdr', ext: 'hdr', bytes: 1 })
    setEnvironment(d, { source: { kind: 'asset', assetId: ID } })
  })
  setEnvironmentStatus('missing')
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  expect(screen.getByRole('status')).toHaveTextContent('Missing file')
  expect(screen.getByRole('radio', { name: 'studio.hdr' })).toHaveAttribute('aria-checked', 'true')
})

it('says beside the source when the brightest part of the image was limited, and not otherwise', () => {
  S().apply((d) => setEnvironment(d, { source: { kind: 'builtin', name: 'sunny' }, illuminanceLux: 100000 }))
  const notice = 'The brightest part of this image was limited. Total light is correct; the sun is slightly less intense than in the file.'
  setEnvironmentStatus('ready', true)
  const { unmount } = render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
  expect(screen.getByRole('status')).toHaveTextContent(notice)
  act(() => setEnvironmentStatus('ready', false))
  expect(screen.queryByText(notice)).not.toBeInTheDocument()
  unmount()
})

it('shows the message of a refused import and changes nothing', async () => {
  const before = S().doc
  render(<EnvironmentPanel bundled={[]} onImportHdri={async () => ({ ok: false, message: 'That file could not be read as an HDRI image.' })} />)
  fireEvent.change(screen.getByLabelText('Import HDRI'), { target: { files: [new File(['x'], 'a.hdr')] } })
  await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('That file could not be read as an HDRI image.'))
  expect(S().doc).toBe(before)
})

it('disables every control in a read-only scene', () => {
  S().setReadOnly(true)
  render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={async () => ({ ok: true, assetId: ID })} />)
  for (const r of screen.getAllByRole('radio')) expect(r).toBeDisabled()
  expect(screen.getByRole('button', { name: 'Auto' })).toBeDisabled()
  expect(screen.getByLabelText('Import HDRI')).toBeDisabled()
})

it('reflects the document: an environment set elsewhere is shown', () => {
  S().apply((d) => setEnvironment(d, { illuminanceLux: 300 }))
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  expect(screen.getByRole('button', { name: 'Interior 300 lux' })).toHaveAttribute('aria-pressed', 'true')
})

describe('importing an image', () => {
  const choose = () => fireEvent.change(screen.getByLabelText('Import HDRI'), { target: { files: [new File(['x'], 'a.hdr')] } })

  it('shows "Processing image…" and lets it paint before the heavy work starts, then clears it', async () => {
    const steps: string[] = []
    let finish!: (r: { ok: true; assetId: string }) => void
    const onImport = vi.fn(() => {
      steps.push(screen.queryByText('Processing image…') ? 'work started, message shown' : 'work started, no message')
      return new Promise<{ ok: true; assetId: string }>((r) => (finish = r))
    })
    render(<EnvironmentPanel bundled={[]} onImportHdri={onImport} />)
    choose()
    expect(screen.getByText('Processing image…')).toBeInTheDocument()
    expect(onImport).not.toHaveBeenCalled() // a frame is yielded first, so the message can be painted
    expect(screen.getByLabelText('Import HDRI')).toBeDisabled()
    await waitFor(() => expect(onImport).toHaveBeenCalledOnce())
    expect(steps).toEqual(['work started, message shown'])
    expect(screen.getByText('Processing image…')).toBeInTheDocument() // still there while the work runs
    await act(async () => finish({ ok: true, assetId: ID }))
    expect(screen.queryByText('Processing image…')).toBeNull()
    expect(screen.getByLabelText('Import HDRI')).toBeEnabled()
  })

  it('clears it when the import is refused, showing the refusal instead', async () => {
    render(<EnvironmentPanel bundled={[]} onImportHdri={async () => ({ ok: false, message: 'That file could not be read as an HDRI image.' })} />)
    choose()
    expect(screen.getByText('Processing image…')).toBeInTheDocument()
    await waitFor(() => expect(screen.getByRole('alert')).toHaveTextContent('could not be read'))
    expect(screen.queryByText('Processing image…')).toBeNull()
  })

  it('clears it when the import throws', async () => {
    vi.spyOn(console, 'error').mockImplementation(() => {})
    render(<EnvironmentPanel bundled={[]} onImportHdri={async () => Promise.reject(new Error('boom'))} />)
    choose()
    await waitFor(() => expect(screen.getByRole('alert')).toBeInTheDocument())
    expect(screen.queryByText('Processing image…')).toBeNull()
    expect(screen.getByLabelText('Import HDRI')).toBeEnabled()
  })

  it('starts the work even when the display never produces a frame (a hidden tab)', async () => {
    vi.spyOn(window, 'requestAnimationFrame').mockImplementation(() => 0)
    const onImport = vi.fn(async () => ({ ok: true as const, assetId: ID }))
    render(<EnvironmentPanel bundled={[]} onImportHdri={onImport} />)
    choose()
    await waitFor(() => expect(onImport).toHaveBeenCalledOnce())
  })
})

it('the exposure control is the viewer exposure, -6 to 24 EV, says it is the editor view only, and its Auto meters the editor view', async () => {
  metering.average.mockReturnValue(40)
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  const slider = screen.getByRole('slider', { name: 'Viewer exposure' })
  expect([slider.getAttribute('min'), slider.getAttribute('max')]).toEqual(['-6', '24'])
  expect(screen.getByLabelText('Viewer exposure value')).toBeInTheDocument()
  expect(screen.getByText('Brightness of the editor view only. Each camera has its own exposure.')).toBeInTheDocument()
  expect(screen.getByText('Viewer exposure (EV)')).toBeInTheDocument()
  expect(screen.queryByLabelText('Exposure')).toBeNull()
  await userEvent.click(screen.getByRole('button', { name: 'Auto' }))
  await frame()
  expect(metering.average).toHaveBeenCalledWith('editor')
})

describe('the Boundaries group (M3 Task 5b)', () => {
  const bounds = () => S().doc.bounds
  async function type(label: string, text: string) {
    const input = screen.getByLabelText(label)
    await userEvent.clear(input)
    await userEvent.type(input, `${text}{Enter}`)
  }

  it('shows Width, Depth and Height, each a slider and a number field over the limits', () => {
    render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
    const group = screen.getByRole('group', { name: 'Boundaries' })
    expect(group).toHaveTextContent('Boundaries')
    for (const [name, max, value] of [['width', 200, '20'], ['depth', 200, '20'], ['height', 50, '8']] as const) {
      const slider = screen.getByLabelText(`Boundary ${name}`)
      expect(slider).toHaveAttribute('type', 'range')
      expect(slider).toHaveAttribute('min', '2')
      expect(slider).toHaveAttribute('max', String(max))
      expect(screen.getByLabelText(`Boundary ${name} value`)).toHaveValue(value)
    }
    for (const visible of ['Width', 'Depth', 'Height']) expect(group).toHaveTextContent(visible)
  })

  it('a typed change is one undo step', async () => {
    render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
    await type('Boundary width value', '12')
    expect(bounds().width).toBe(12)
    expect(undoDepth()).toBe(1)
    expect(bounds().width).toBe(20)
  })

  it('a slider drag is one undo step', () => {
    render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
    const slider = screen.getByLabelText('Boundary depth')
    act(() => {
      for (const v of ['15', '12', '10']) fireEvent.input(slider, { target: { value: v } })
    })
    act(() => void fireEvent.change(slider, { target: { value: '10' } }))
    expect(bounds().depth).toBe(10)
    expect(undoDepth()).toBe(1)
  })

  it('raises a size below what the content needs to that, with a line saying so', async () => {
    S().load({ ...createEmptyScene('t', 0), nodes: {}, nodeOrder: [] })
    S().apply((d) => {
      d.nodes.b = { id: 'b', kind: 'prop', name: 'Box', parentId: null, visible: true, shape: 'box', color: '#b8b8b8', surface: 'paint', castShadow: true, receiveShadow: true, transform: { position: { x: 3.5, y: 0.5, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } } }
      d.nodeOrder.push('b')
    })
    S().load(S().doc)
    render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
    expect(screen.queryByText(/Contains objects up to/)).toBeNull()
    await type('Boundary width value', '4')
    expect(bounds().width).toBe(7)
    expect(screen.getByLabelText('Boundary width value')).toHaveValue('7')
    expect(screen.getByText('Contains objects up to 7 m')).toBeInTheDocument()
    expect(undoDepth()).toBe(1)
  })

  it('clamps a typed size to the limits', async () => {
    render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
    await type('Boundary height value', '80')
    expect(bounds().height).toBe(50)
  })
})

describe('Bounce light (M3 Task 5c)', () => {
  beforeEach(() => {
    useEditorStore.setState({ ...EDITOR_DEFAULTS })
    S().load(createEmptyScene('t', 0))
  })

  it('is on by default, says what it approximates, and turning it off and on is one undo step each', () => {
    render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
    const box = screen.getByRole('checkbox', { name: 'Bounce light' })
    expect(box).toBeChecked()
    expect(screen.getByText('Approximate: one bounce, no bounce shadows')).toBeInTheDocument()
    expect(box.className).toMatch(/\bsize-11\b/)
    fireEvent.click(box)
    expect(S().doc.bounce).toBe(false)
    expect(screen.getByRole('checkbox', { name: 'Bounce light' })).not.toBeChecked()
    fireEvent.click(box)
    expect(S().doc.bounce).toBe(true)
    expect(undoDepth()).toBe(2)
    expect(S().doc.bounce).toBe(true)
  })

  it('is disabled in a read-only scene', () => {
    S().setReadOnly(true)
    render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
    expect(screen.getByRole('checkbox', { name: 'Bounce light' })).toBeDisabled()
    S().setReadOnly(false)
  })
})
