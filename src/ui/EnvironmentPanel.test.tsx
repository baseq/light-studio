// @vitest-environment jsdom
import { fireEvent, render, screen, waitFor } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { evForAverageLuminance } from '../core/light/exposure'
import { addAsset, setEnvironment } from '../core/scene/edit'
import { createEmptyScene } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EnvironmentPanel, NOTHING_TO_METER } from './EnvironmentPanel'

const metering = vi.hoisted(() => ({ average: vi.fn<() => number | null>() }))
vi.mock('../engine/metering', () => ({ meterAverageLuminance: () => metering.average() }))

const S = () => useDocumentStore.getState()
const BUNDLED = [
  { name: 'interior', label: 'Interior sky' },
  { name: 'overcast', label: 'Overcast sky' },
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
})

it('lists None, the bundled HDRIs by label, imported ones by name, and Import', () => {
  S().apply((d) => addAsset(d, { id: ID, kind: 'hdri', name: 'studio.hdr', ext: 'hdr', bytes: 1, upIrradiance: 2 }))
  render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
  expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['None', 'Interior sky', 'Overcast sky', 'studio.hdr'])
  expect(screen.getByRole('radio', { name: 'None' })).toHaveAttribute('aria-checked', 'true')
  expect(screen.getByLabelText('Import HDRI')).toBeDisabled() // no storage
})

it('with nothing bundled lists only None and Import', () => {
  render(<EnvironmentPanel bundled={[]} onImportHdri={async () => ({ ok: true, assetId: ID })} />)
  expect(screen.getAllByRole('radio').map((r) => r.textContent)).toEqual(['None'])
  expect(screen.getByLabelText('Import HDRI')).toBeEnabled()
})

it('choosing a bundled source sets it (and a visible illuminance when there was none) in one edit; choosing None clears it', async () => {
  render(<EnvironmentPanel bundled={BUNDLED} onImportHdri={null} />)
  await userEvent.click(screen.getByRole('radio', { name: 'Overcast sky' }))
  expect(S().doc.environment.source).toEqual({ kind: 'builtin', name: 'overcast' })
  expect(S().doc.environment.illuminanceLux).toBe(10000)
  expect(screen.getByRole('radio', { name: 'Overcast sky' })).toHaveAttribute('aria-checked', 'true')
  await userEvent.click(screen.getByRole('radio', { name: 'None' }))
  expect(S().doc.environment.source).toEqual({ kind: 'none' })
  expect(undoDepth()).toBe(2)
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
  await type('Exposure value', '12.5')
  await userEvent.click(screen.getByLabelText('Show background'))
  expect(S().doc.environment).toMatchObject({ illuminanceLux: 2500, rotationDeg: 90, exposureEv: 12.5, showBackground: false })
  expect(undoDepth()).toBe(4)
})

it('Auto commits the metered value as one edit', async () => {
  metering.average.mockReturnValue(40)
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  await userEvent.click(screen.getByRole('button', { name: 'Auto' }))
  expect(S().doc.environment.exposureEv).toBe(evForAverageLuminance(40))
  expect(undoDepth()).toBe(1)
})

it('Auto with nothing to meter changes nothing and says so', async () => {
  const before = S().doc
  render(<EnvironmentPanel bundled={[]} onImportHdri={null} />)
  for (const reading of [0, null]) {
    metering.average.mockReturnValue(reading)
    await userEvent.click(screen.getByRole('button', { name: /^(Auto|Nothing to meter)$/ }))
    expect(screen.getByRole('button', { name: NOTHING_TO_METER })).toBeInTheDocument()
    expect(S().doc).toBe(before)
    expect(S().canUndo).toBe(false)
  }
  // The notice goes away when the environment changes.
  await userEvent.click(screen.getByRole('button', { name: 'Night 1 lux' }))
  expect(screen.getByRole('button', { name: 'Auto' })).toBeInTheDocument()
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
