// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { gelOutputFactor } from '../core/light/gels'
import { fNumberFor, fStopLabel } from '../core/light/meter'
import { spotCandela } from '../core/light/photometry'
import { sunAnglesOfPosition, sunPositionFor } from '../core/light/sunAngles'
import { addNode, addShot, reparent, updateNode } from '../core/scene/edit'
import { createCamera, createEmptyScene, createLight, createProp } from '../core/schema/factory'
import type { LightNode, LightType } from '../core/schema/types'
import { resolveNode } from '../core/scene/resolve'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { SelectedSettings } from './testing/SelectedSettings'
import { LiveAnnouncer, resetAnnouncer } from './announcer'

const S = () => useDocumentStore.getState()
const light = () => S().doc.nodes.L as LightNode

function load(type: LightType) {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, { ...createLight(type, 'L'), id: 'L' }))
  S().load(S().doc) // a clean history
  useEditorStore.setState({ selectedId: 'L' })
}

async function typeInto(label: string, text: string) {
  const input = screen.getByLabelText(label)
  await userEvent.clear(input)
  await userEvent.type(input, `${text}{Enter}`)
}

const undoDepth = () => {
  let n = 0
  while (S().canUndo) {
    S().undo()
    n++
  }
  return n
}

it('shows lux for the sun and lumens for the others', () => {
  load('sun')
  const { unmount } = render(<SelectedSettings />)
  expect(screen.getByLabelText('Illuminance (lux)')).toBeInTheDocument()
  expect(screen.queryByLabelText('Output (lumens)')).toBeNull()
  unmount()
  for (const type of ['spot', 'point', 'panel'] as const) {
    load(type)
    const r = render(<SelectedSettings />)
    expect(screen.getByLabelText('Output (lumens)')).toBeInTheDocument()
    expect(screen.queryByLabelText('Illuminance (lux)')).toBeNull()
    r.unmount()
  }
})

it('shows the controls of each type and no Scale row for a light', () => {
  load('spot')
  const { unmount } = render(<SelectedSettings />)
  for (const l of ['On', 'Colour temperature', 'Cone angle', 'Edge softness', 'Position X', 'Rotation X', 'Visible', 'Name']) expect(screen.getByLabelText(l)).toBeInTheDocument()
  expect(screen.queryByLabelText('Scale X')).toBeNull()
  expect(screen.queryByLabelText('Width')).toBeNull()
  expect(screen.getByRole('button', { name: 'Duplicate' })).toBeInTheDocument()
  expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
  unmount()
  load('panel')
  render(<SelectedSettings />)
  expect(screen.getByLabelText('Width')).toBeInTheDocument()
  expect(screen.getByLabelText('Height')).toBeInTheDocument()
  expect(screen.getByText('Panels do not cast shadows in this version.')).toBeInTheDocument()
  expect(screen.queryByLabelText('Cone angle')).toBeNull()
})

it('a monolight shows a spot’s cone and edge softness and its shadow controls, and no panel size', () => {
  load('mono')
  render(<SelectedSettings />)
  for (const l of ['Cone angle', 'Edge softness']) expect(screen.getByLabelText(l)).toBeInTheDocument()
  expect(screen.getByLabelText('Beam centre')).toBeInTheDocument()
  expect(screen.getByLabelText('Cast shadows')).toBeInTheDocument()
  expect(screen.queryByLabelText('Width')).toBeNull()
  expect(screen.queryByText('Panels do not cast shadows in this version.')).toBeNull()
})

it('the On toggle writes enabled', async () => {
  load('point')
  render(<SelectedSettings />)
  await userEvent.click(screen.getByLabelText('On'))
  expect(light().enabled).toBe(false)
  expect(undoDepth()).toBe(1)
})

it('every colour temperature preset button sets its kelvin', async () => {
  load('point')
  render(<SelectedSettings />)
  for (const k of [2700, 3200, 4300, 5600, 6500]) {
    await userEvent.click(screen.getByRole('button', { name: `${k} K` }))
    expect(light().colorKelvin).toBe(k)
    expect(screen.getByRole('button', { name: `${k} K` })).toHaveAttribute('aria-pressed', 'true')
  }
})

it('colour temperature preset buttons commit one edit each', async () => {
  load('point')
  render(<SelectedSettings />)
  await userEvent.click(screen.getByRole('button', { name: '3200 K' }))
  expect(light().colorKelvin).toBe(3200)
  expect(undoDepth()).toBe(1)
  expect(light().colorKelvin).toBe(5600)
})

it('typing an intensity commits one edit; a drag of the log slider is one entry', () => {
  load('point')
  render(<SelectedSettings />)
  fireEvent.input(screen.getByLabelText('Output (lumens)'), { target: { value: '0.2' } })
  fireEvent.input(screen.getByLabelText('Output (lumens)'), { target: { value: '0.5' } })
  fireEvent.change(screen.getByLabelText('Output (lumens)'), { target: { value: '0.5' } })
  expect(light().intensity).toBeCloseTo(Math.pow(200000, 0.5), -1)
  expect(undoDepth()).toBe(1)
})

it('typing a value commits it through the document', async () => {
  load('spot')
  render(<SelectedSettings />)
  await typeInto('Cone angle value', '25')
  expect(light().coneDeg).toBe(25)
  await typeInto('Edge softness value', '0.5')
  expect(light().penumbra).toBe(0.5)
  await typeInto('Output (lumens) value', '5000')
  expect(light().intensity).toBe(5000)
  expect(undoDepth()).toBe(3)
})

it('writes to the active shot override, not the base light', async () => {
  load('point')
  S().apply((d) => addShot(d, { id: 's1', name: 'S', notes: '', cameraId: null, overrides: {} }, null))
  useEditorStore.setState({ activeShotId: 's1' })
  render(<SelectedSettings />)
  await typeInto('Colour temperature value', '3200')
  expect(light().colorKelvin).toBe(5600)
  expect((resolveNode(S().doc, 's1', 'L') as LightNode).colorKelvin).toBe(3200)
})

describe('a sun is aimed by where it is placed', () => {
  const place = (x: number, y: number, z: number) => act(() => S().apply((d) => updateNode(d, null, 'L', { transform: { ...light().transform, position: { x, y, z } } })))
  const distance = () => Math.hypot(light().transform.position.x, light().transform.position.y, light().transform.position.z)
  const angles = () => sunAnglesOfPosition(light().transform.position)

  it('reads Elevation and Azimuth from the position', () => {
    load('sun')
    render(<SelectedSettings />)
    place(4, 3, 0)
    expect(screen.getByLabelText('Elevation value')).toHaveValue('36.87') // atan(3 / 4), as the field shows it
    expect(screen.getByLabelText('Azimuth value')).toHaveValue('90')
    place(-2, 2, 0)
    expect(screen.getByLabelText('Elevation value')).toHaveValue('45')
    expect(screen.getByLabelText('Azimuth value')).toHaveValue('270')
  })

  it('writes the position, keeping the distance from the origin and the rotation, one undo step per edit', async () => {
    load('sun')
    render(<SelectedSettings />)
    place(4, 3, 0)
    S().load(S().doc) // a clean history
    const rotation = light().transform.rotation
    await typeInto('Elevation value', '30')
    expect(distance()).toBeCloseTo(5, 9)
    expect(angles().elevationDeg).toBeCloseTo(30, 6)
    expect(angles().azimuthDeg).toBeCloseTo(90, 6)
    await typeInto('Azimuth value', '200')
    expect(distance()).toBeCloseTo(5, 9)
    expect(angles().elevationDeg).toBeCloseTo(30, 6)
    expect(angles().azimuthDeg).toBeCloseTo(200, 6)
    const want = sunPositionFor(30, 200, 5)
    expect(light().transform.position.x).toBeCloseTo(want.x, 9)
    expect(light().transform.position.z).toBeCloseTo(want.z, 9)
    expect(screen.getByLabelText('Elevation value')).toHaveValue('30')
    expect(screen.getByLabelText('Azimuth value')).toHaveValue('200')
    expect(light().transform.rotation).toEqual(rotation)
    expect(undoDepth()).toBe(2)
  })

  it('moves a sun closer than 1 m to the origin out to 1 m', async () => {
    load('sun')
    render(<SelectedSettings />)
    place(0, 0.2, 0)
    await typeInto('Azimuth value', '90')
    expect(distance()).toBeCloseTo(1, 9)
    expect(angles().elevationDeg).toBeCloseTo(89.99, 6) // just off the vertical axis, so the position carries the azimuth
    expect(angles().azimuthDeg).toBeCloseTo(90, 6)
    await typeInto('Elevation value', '0')
    expect(distance()).toBeCloseTo(1, 9)
    expect(angles().elevationDeg).toBeCloseTo(0, 6)
  })

  it('keeps the azimuth through the highest elevation: the inspector never puts the sun on the vertical axis', async () => {
    load('sun')
    render(<SelectedSettings />)
    place(0, 0, -3)
    await typeInto('Azimuth value', '200')
    await typeInto('Elevation value', '89.99')
    expect(angles().elevationDeg).toBeCloseTo(89.99, 6)
    expect(screen.getByLabelText('Azimuth value')).toHaveValue('200')
    await typeInto('Elevation value', '30')
    expect(Math.abs(angles().azimuthDeg - 200)).toBeLessThan(0.01)
    expect(screen.getByLabelText('Azimuth value')).toHaveValue('200')
    // The light comes from elevation 30, azimuth 200: its direction is the one sunRotation(30, 200) gives.
    const want = sunPositionFor(30, 200, 1)
    const p = light().transform.position
    const d = distance()
    expect(p.x / d).toBeCloseTo(want.x, 6)
    expect(p.y / d).toBeCloseTo(want.y, 6)
    expect(p.z / d).toBeCloseTo(want.z, 6)
  })

  it('rejects a typed elevation of 90, like any value out of range; the slider and field end at 89.99', async () => {
    load('sun')
    render(<SelectedSettings />)
    place(0, 0, -3)
    S().load(S().doc)
    await typeInto('Elevation value', '90')
    expect(light().transform.position).toEqual({ x: 0, y: 0, z: -3 })
    expect(S().canUndo).toBe(false)
    expect(screen.getByLabelText('Elevation value')).toHaveValue('0')
    const slider = screen.getByLabelText('Elevation')
    expect(slider).toHaveAttribute('max', '89.99')
  })

  it('runs Elevation from -90 to 89.99 in the slider and the field, so a sun below the floor reads and writes a negative elevation', async () => {
    load('sun')
    render(<SelectedSettings />)
    place(0, -3, 3) // 45 degrees below the horizon, to the south
    expect(screen.getByLabelText('Elevation value')).toHaveValue('-45')
    const slider = screen.getByLabelText('Elevation')
    expect(slider).toHaveAttribute('min', '-90')
    expect(slider).toHaveAttribute('max', '89.99')
    expect(slider).toHaveValue('-45')
    await typeInto('Elevation value', '-30')
    expect(angles().elevationDeg).toBeCloseTo(-30, 6)
    expect(angles().azimuthDeg).toBeCloseTo(180, 6)
  })

  it('keeps the Position row, hides the Rotation row, and says how it is aimed; a spot keeps its Rotation row', () => {
    const HELP = 'The sun shines from where it is placed toward the centre of the grid.'
    load('sun')
    const r = render(<SelectedSettings />)
    for (const l of ['Position X', 'Position Y', 'Position Z', 'Elevation', 'Azimuth']) expect(screen.getByLabelText(l)).toBeInTheDocument()
    for (const l of ['Rotation X', 'Rotation Y', 'Rotation Z']) expect(screen.queryByLabelText(l)).toBeNull()
    expect(screen.getByText(HELP)).toBeInTheDocument()
    r.unmount()
    load('spot')
    render(<SelectedSettings />)
    for (const l of ['Rotation X', 'Rotation Y', 'Rotation Z', 'Position X']) expect(screen.getByLabelText(l)).toBeInTheDocument()
    expect(screen.queryByLabelText('Elevation')).toBeNull()
    expect(screen.queryByText(HELP)).toBeNull()
  })

  it('writes the angles to the active shot override, not the base light', async () => {
    load('sun')
    S().apply((d) => addShot(d, { id: 's1', name: 'S', notes: '', cameraId: null, overrides: {} }, null))
    useEditorStore.setState({ activeShotId: 's1' })
    render(<SelectedSettings />)
    await typeInto('Elevation value', '20')
    expect(light().transform.position).toEqual({ x: 0, y: 2, z: 0 })
    const shot = (resolveNode(S().doc, 's1', 'L') as LightNode).transform.position
    expect(sunAnglesOfPosition(shot).elevationDeg).toBeCloseTo(20, 6)
  })
})

it('rejects out-of-range typed values', async () => {
  load('spot')
  render(<SelectedSettings />)
  await typeInto('Colour temperature value', '500')
  expect(light().colorKelvin).toBe(5600)
  await typeInto('Cone angle value', '170')
  expect(light().coneDeg).toBe(40)
  expect(S().canUndo).toBe(false)
  expect(screen.getByLabelText('Cone angle value')).toHaveValue('40')
})

it('rejects a zero panel width', async () => {
  load('panel')
  render(<SelectedSettings />)
  await typeInto('Width value', '0')
  expect(light().width).toBe(1)
  expect(S().canUndo).toBe(false)
})

it('shows the spot beam centre in candela and follows cone and edge softness', async () => {
  load('spot')
  render(<SelectedSettings />)
  const shown = () => screen.getByLabelText('Beam centre').textContent
  expect(shown()).toBe(`${Number(spotCandela(1000, 40, 0.2).toPrecision(3))} cd`)
  await typeInto('Edge softness value', '1')
  expect(shown()).toBe(`${Number(spotCandela(1000, 40, 1).toPrecision(3))} cd`)
  await typeInto('Cone angle value', '20')
  expect(shown()).toBe(`${Number(spotCandela(1000, 20, 1).toPrecision(3))} cd`)
})

it('the beam centre is dimmed by the gel: Full CTB to 0.36 of it, a colour gel by what it lets through of this light', async () => {
  load('spot')
  S().apply((d) => updateNode(d, null, 'L', { colorKelvin: 3200 }))
  render(<SelectedSettings />)
  const shown = () => screen.getByLabelText('Beam centre').textContent
  const cd = spotCandela(1000, 40, 0.2)
  expect(shown()).toBe(`${Number(cd.toPrecision(3))} cd`)
  await userEvent.selectOptions(screen.getByLabelText('Gel'), 'Full CTB')
  expect(shown()).toBe(`${Number((cd * 0.36).toPrecision(3))} cd`)
  await userEvent.selectOptions(screen.getByLabelText('Gel'), 'Red')
  expect(shown()).toBe(`${Number((cd * gelOutputFactor(3200, { kind: 'named', id: 'red' })).toPrecision(3))} cd`)
  expect(gelOutputFactor(3200, { kind: 'named', id: 'red' })).toBeCloseTo(0.2753, 4)
})

describe('shadows', () => {
  const MESSAGE = 'Only four lights can cast shadows at once. Turn shadows off on another light first.'
  const addSpots = (ids: string[], patch: Partial<LightNode> = {}) => S().apply((d) => ids.forEach((id) => addNode(d, { ...createLight('spot', id), ...patch, id })))

  it('shows Cast shadows and Shadow quality, and writes them', async () => {
    load('spot')
    render(<SelectedSettings />)
    expect(screen.getByLabelText('Cast shadows')).toBeChecked()
    await userEvent.click(screen.getByLabelText('Cast shadows'))
    expect(light().castShadow).toBe(false)
    expect(undoDepth()).toBe(1)
    expect(screen.getByRole('button', { name: 'Medium' })).toHaveAttribute('aria-pressed', 'true')
    await userEvent.click(screen.getByRole('button', { name: 'Very high' }))
    expect(light().shadowMapSize).toBe(4096)
    expect(screen.queryByText(MESSAGE)).toBeNull()
  })

  it.each([['Low', 512], ['Medium', 1024], ['High', 2048], ['Very high', 4096]] as const)('%s is %i', async (name, size) => {
    load('sun')
    render(<SelectedSettings />)
    await userEvent.click(screen.getByRole('button', { name }))
    expect(light().shadowMapSize).toBe(size)
  })

  it('a point light explains its smaller shadow maps; the other lights do not', () => {
    const NOTE = 'Point lights use smaller shadow maps: they render six directions.'
    load('point')
    const r = render(<SelectedSettings />)
    expect(screen.getByText(NOTE)).toBeInTheDocument()
    r.unmount()
    load('spot')
    render(<SelectedSettings />)
    expect(screen.queryByText(NOTE)).toBeNull()
  })

  it('a panel has no toggle and keeps its note', () => {
    load('panel')
    render(<SelectedSettings />)
    expect(screen.queryByLabelText('Cast shadows')).toBeNull()
    expect(screen.queryByRole('button', { name: 'Medium' })).toBeNull()
    expect(screen.getByText('Panels do not cast shadows in this version.')).toBeInTheDocument()
  })

  it('refuses turning shadows on for a fifth light, and says why', async () => {
    load('spot')
    addSpots(['b', 'c', 'd'])
    addSpots(['e'], { castShadow: false })
    S().load(S().doc)
    useEditorStore.setState({ selectedId: 'e' })
    render(<SelectedSettings />)
    expect(screen.getByLabelText('Cast shadows')).not.toBeChecked()
    expect(screen.getByText(MESSAGE)).toBeInTheDocument()
    await userEvent.click(screen.getByLabelText('Cast shadows'))
    expect((S().doc.nodes.e as LightNode).castShadow).toBe(false)
    expect(S().canUndo).toBe(false)
  })

  it('shows a light that is over the limit as off, and allows it once another light stops casting', async () => {
    load('spot')
    addSpots(['b', 'c', 'd', 'e']) // 'e' is the fifth in document order, though its own setting is on
    S().load(S().doc)
    useEditorStore.setState({ selectedId: 'e' })
    render(<SelectedSettings />)
    expect(screen.getByLabelText('Cast shadows')).not.toBeChecked()
    expect(screen.getByText(MESSAGE)).toBeInTheDocument()
    act(() => S().apply((d) => updateNode(d, null, 'b', { castShadow: false })))
    expect(screen.getByLabelText('Cast shadows')).toBeChecked()
    expect(screen.queryByText(MESSAGE)).toBeNull()
  })

  it('does not count a disabled light toward the limit', () => {
    load('spot')
    addSpots(['b', 'c', 'd'], { enabled: false })
    addSpots(['e'])
    S().load(S().doc)
    useEditorStore.setState({ selectedId: 'e' })
    render(<SelectedSettings />)
    expect(screen.getByLabelText('Cast shadows')).toBeChecked()
    expect(screen.queryByText(MESSAGE)).toBeNull()
  })
})

it('says when the quality tier draws the shadow map smaller than chosen, and nothing otherwise', async () => {
  load('sun')
  render(<SelectedSettings />)
  await userEvent.click(screen.getByRole('button', { name: 'Very high' }))
  expect(screen.queryByText(/^Drawn at/)).toBeNull()
  act(() => useEditorStore.setState({ qualityTier: 'medium' }))
  expect(screen.getByText('Drawn at 2048 px at Medium quality')).toBeTruthy()
  act(() => useEditorStore.setState({ qualityTier: 'low' }))
  expect(screen.getByText('Drawn at 1024 px at Low quality')).toBeTruthy()
  await userEvent.click(screen.getByRole('button', { name: 'Medium' }))
  expect(screen.queryByText(/^Drawn at/)).toBeNull()
})

it('a point light: the note counts its half size per face (4096 chosen is 1024 per face at High and Medium, 512 at Low)', async () => {
  load('point')
  render(<SelectedSettings />)
  await userEvent.click(screen.getByRole('button', { name: 'Very high' }))
  act(() => useEditorStore.setState({ qualityTier: 'medium' }))
  expect(screen.queryByText(/^Drawn at/)).toBeNull()
  act(() => useEditorStore.setState({ qualityTier: 'low' }))
  expect(screen.getByText('Drawn at 512 px per face at Low quality')).toBeTruthy()
})

it('no note while the light casts no shadow', async () => {
  load('sun')
  render(<SelectedSettings />)
  await userEvent.click(screen.getByRole('button', { name: 'Very high' }))
  act(() => useEditorStore.setState({ qualityTier: 'low' }))
  expect(screen.getByText('Drawn at 1024 px at Low quality')).toBeTruthy()
  await userEvent.click(screen.getByLabelText('Cast shadows'))
  expect(screen.queryByText(/^Drawn at/)).toBeNull()
})

describe('gel', () => {
  const gelSelect = () => screen.getByLabelText('Gel') as HTMLSelectElement

  it('offers None, the catalogue in order, and a custom colour; None by default with no transmission line', () => {
    load('spot')
    render(<SelectedSettings />)
    const options = [...gelSelect().options].map((o) => o.textContent)
    expect(options).toEqual(['None', '¼ CTO', '½ CTO', 'Full CTO', '¼ CTB', '½ CTB', 'Full CTB', 'Plus Green', 'Minus Green', 'Red', 'Amber', 'Yellow', 'Green', 'Cyan', 'Blue', 'Lavender', 'Magenta', 'Custom colour…'])
    expect(gelSelect().value).toBe('none')
    expect(screen.queryByText(/Lets through/)).toBeNull()
    expect(screen.queryByLabelText('Gel colour')).toBeNull()
  })

  it('choosing a named gel stores it in one undo step and says how much light it lets through', async () => {
    load('spot')
    render(<SelectedSettings />)
    await userEvent.selectOptions(gelSelect(), 'Full CTB')
    expect(light().gel).toEqual({ kind: 'named', id: 'ctb-full' })
    expect(gelSelect().value).toBe('ctb-full')
    expect(screen.getByText('Lets through 36% of the light')).toBeInTheDocument()
    expect(screen.getByTestId('gel-swatch')).toBeInTheDocument()
    expect(undoDepth()).toBe(1)
    expect(light().gel).toEqual({ kind: 'none' })
  })

  it('choosing a custom colour starts white, shows the colour input, and a picked colour updates the gel in one step', async () => {
    load('point')
    render(<SelectedSettings />)
    await userEvent.selectOptions(gelSelect(), 'Custom colour…')
    expect(light().gel).toEqual({ kind: 'custom', color: '#ffffff' })
    expect(screen.getByText('Lets through 100% of the light')).toBeInTheDocument()
    const input = screen.getByLabelText('Gel colour') as HTMLInputElement
    expect(input.value).toBe('#ffffff')
    // A drag inside the picker previews; closing it commits: one entry.
    fireEvent.input(input, { target: { value: '#00ff00' } })
    fireEvent.input(input, { target: { value: '#ff0000' } })
    fireEvent.change(input, { target: { value: '#ff0000' } })
    expect(light().gel).toEqual({ kind: 'custom', color: '#ff0000' })
    expect(screen.getByText('Lets through 21% of the light')).toBeInTheDocument()
    expect(undoDepth()).toBe(2)
  })

  it('choosing Custom again brings back this light’s last custom colour', async () => {
    load('point')
    S().apply((d) => updateNode(d, null, 'L', { gel: { kind: 'custom', color: '#123456' } }))
    render(<SelectedSettings />)
    expect((screen.getByLabelText('Gel colour') as HTMLInputElement).value).toBe('#123456')
    await userEvent.selectOptions(gelSelect(), 'Red')
    expect(light().gel).toEqual({ kind: 'named', id: 'red' })
    expect(screen.queryByLabelText('Gel colour')).toBeNull()
    await userEvent.selectOptions(gelSelect(), 'Custom colour…')
    expect(light().gel).toEqual({ kind: 'custom', color: '#123456' })
  })

  it('writes to the active shot override, as the other light fields do', async () => {
    load('point')
    S().apply((d) => addShot(d, { id: 's1', name: 'S', notes: '', cameraId: null, overrides: {} }, null))
    useEditorStore.setState({ activeShotId: 's1' })
    render(<SelectedSettings />)
    await userEvent.selectOptions(gelSelect(), 'Amber')
    expect(light().gel).toEqual({ kind: 'none' })
    expect((resolveNode(S().doc, 's1', 'L') as LightNode).gel).toEqual({ kind: 'named', id: 'amber' })
  })

  it('is disabled in a read-only scene', () => {
    load('point')
    S().apply((d) => updateNode(d, null, 'L', { gel: { kind: 'custom', color: '#123456' } }))
    S().setReadOnly(true)
    render(<SelectedSettings />)
    expect(gelSelect()).toBeDisabled()
    expect(screen.getByLabelText('Gel colour')).toBeDisabled()
    S().setReadOnly(false)
  })
})

// Brightness in stops (docs/superpowers/specs/2026-12-07-brightness-in-stops-design.md).
describe('brightness in stops', () => {
  const at = (n: number) => Number(n.toPrecision(3))
  /** The point light L, 1000 lm at (0, 2, 0) aimed at the origin; with `camera`, a camera C (ISO 800, 180° at 24 fps, no ND). */
  function aimed(camera: boolean) {
    load('point')
    S().apply((d) => {
      updateNode(d, null, 'L', { intensity: 1000, transform: { ...light().transform, position: { x: 0, y: 2, z: 0 } }, target: { x: 0, y: 0, z: 0 } })
      if (camera) addNode(d, { ...createCamera('Camera 1'), id: 'C', transform: { ...createCamera('x').transform, position: { x: 0, y: 1.6, z: 4 } } })
    })
    S().load(S().doc)
  }
  const reading = () => screen.queryByRole('status', { name: 'At target' })

  it('the reading does not announce every step of a drag: it is read once, after it holds still (old minor E6)', () => {
    resetAnnouncer() // an earlier test's reading may have been said
    vi.useFakeTimers()
    try {
      aimed(false)
      render(
        <>
          <LiveAnnouncer />
          <SelectedSettings />
        </>,
      )
      const said = screen.getByTestId('live-announcer')
      expect(reading()).toHaveAttribute('aria-live', 'off')
      for (const intensity of [1200, 1500, 1800]) {
        act(() => S().apply((d) => void updateNode(d, null, 'L', { intensity })))
        act(() => vi.advanceTimersByTime(100))
      }
      expect(said.textContent).toBe('')
      act(() => vi.advanceTimersByTime(1000))
      expect(said.textContent).toBe(`At target: ${reading()!.textContent}`)
    } finally {
      vi.useRealTimers()
      resetAnnouncer()
    }
  })

  it('+1 stop doubles the output, −⅓ stop takes a third off; one undo step each (rule 1)', async () => {
    aimed(false)
    render(<SelectedSettings />)
    await userEvent.click(screen.getByRole('button', { name: '+1 stop' }))
    expect(light().intensity).toBeCloseTo(2000, 9)
    await userEvent.click(screen.getByRole('button', { name: '−⅓ stop' }))
    // Rounded to 3 significant figures (old minor D3): 1587.4 lm is 1590.
    expect(light().intensity).toBe(1590)
    await userEvent.click(screen.getByRole('button', { name: '+⅓ stop' }))
    await userEvent.click(screen.getByRole('button', { name: '−1 stop' }))
    expect(light().intensity).toBe(1000)
    expect(undoDepth()).toBe(4)
  })

  it('steps leave no drift: +⅓ then −⅓ is back where it was (old minor D3)', async () => {
    load('point')
    S().apply((d) => void updateNode(d, null, 'L', { intensity: 1000 }))
    S().load(S().doc)
    render(<SelectedSettings />)
    await userEvent.click(screen.getByRole('button', { name: '+⅓ stop' }))
    expect(light().intensity).toBe(1260)
    await userEvent.click(screen.getByRole('button', { name: '−⅓ stop' }))
    expect(light().intensity).toBe(1000)
  })

  it('a step down never brightens a light at 0 lm (an older or imported scene: the slider starts at 1) (old minor D3)', async () => {
    load('point')
    S().apply((d) => void updateNode(d, null, 'L', { intensity: 0 }))
    S().load(S().doc)
    render(<SelectedSettings />)
    await userEvent.click(screen.getByRole('button', { name: '−1 stop' }))
    await userEvent.click(screen.getByRole('button', { name: '−⅓ stop' }))
    expect(light().intensity).toBe(0)
    expect(S().canUndo).toBe(false)
  })


  it('a stop button is held to the range, and adds no step when nothing changes; read-only disables them', async () => {
    load('point')
    S().apply((d) => void updateNode(d, null, 'L', { intensity: 1 }))
    S().load(S().doc)
    const r = render(<SelectedSettings />)
    await userEvent.click(screen.getByRole('button', { name: '−⅓ stop' }))
    expect(light().intensity).toBe(1)
    expect(S().canUndo).toBe(false)
    S().apply((d) => void updateNode(d, null, 'L', { intensity: 150000 }))
    await userEvent.click(screen.getByRole('button', { name: '+1 stop' }))
    expect(light().intensity).toBe(200000)
    r.unmount()
    act(() => S().setReadOnly(true))
    render(<SelectedSettings />)
    for (const name of ['−1 stop', '−⅓ stop', '+⅓ stop', '+1 stop']) expect(screen.getByRole('button', { name })).toBeDisabled()
  })

  it('a lamp above the usual range is never lowered by a step up, and its slider holds its output', async () => {
    load('point')
    S().apply((d) => void updateNode(d, null, 'L', { intensity: 300000 }))
    S().load(S().doc)
    render(<SelectedSettings />)
    await userEvent.click(screen.getByRole('button', { name: '+1 stop' }))
    expect(light().intensity).toBe(300000)
    expect(S().canUndo).toBe(false)
    await userEvent.click(screen.getByRole('button', { name: '+⅓ stop' }))
    expect(light().intensity).toBe(300000)
    await userEvent.click(screen.getByRole('button', { name: '−1 stop' }))
    expect(light().intensity).toBe(150000)
    act(() => S().apply((d) => void updateNode(d, null, 'L', { intensity: 300000 })))
    // Its slider's top is its own output: a drag near the top stays above the usual range's 200 000.
    fireEvent.input(screen.getByLabelText('Output (lumens)'), { target: { value: '0.999' } })
    fireEvent.change(screen.getByLabelText('Output (lumens)'), { target: { value: '0.999' } })
    expect(light().intensity).toBeGreaterThan(290000)
    expect(light().intensity).toBeLessThan(300000)
  })

  it('dragging Output shows the change in stops since the drag began, gone on release (rule 2)', () => {
    aimed(false)
    render(<SelectedSettings />)
    const range = screen.getByLabelText('Output (lumens)')
    const pos = (lm: number) => String(Math.log(lm) / Math.log(200000))
    act(() => void fireEvent.input(range, { target: { value: pos(4000) } }))
    expect(screen.getByRole('status', { name: 'Output (lumens) change' })).toHaveTextContent('+2 stops')
    act(() => void fireEvent.change(range, { target: { value: pos(4000) } }))
    expect(screen.queryByRole('status', { name: 'Output (lumens) change' })).toBeNull()
  })

  it('an aimed light reads lux and the f-stop at its target, for the scene’s camera, and names its settings (rule 3)', () => {
    aimed(true)
    render(<SelectedSettings />)
    const lux = 1000 / (4 * Math.PI) / 4
    const n = fNumberFor(lux, 800, 1 / 48, 0)!
    expect(reading()).toHaveTextContent(`${at(lux)} lux · ${fStopLabel(n)}`)
    expect(screen.getByText('For Camera 1: ISO 800, 1/48 s, no ND. This light alone, no bounce.')).toBeInTheDocument()
  })

  it('the reading follows the shot’s ISO', () => {
    aimed(true)
    S().apply((d) => addShot(d, { id: 's1', name: 'S', notes: '', cameraId: 'C', overrides: { C: { iso: 3200 } } }, null))
    useEditorStore.setState({ activeShotId: 's1' })
    render(<SelectedSettings />)
    const n = fNumberFor(1000 / (4 * Math.PI) / 4, 3200, 1 / 48, 0)!
    expect(reading()).toHaveTextContent(fStopLabel(n))
    expect(screen.getByText(/ISO 3200/)).toBeInTheDocument()
  })

  it('the help line writes ISO as a whole number, as the ISO field shows it (old minor F5)', () => {
    aimed(true)
    S().apply((d) => addShot(d, { id: 's1', name: 'S', notes: '', cameraId: 'C', overrides: { C: { iso: 812.7 } } }, null))
    useEditorStore.setState({ activeShotId: 's1' })
    render(<SelectedSettings />)
    expect(screen.getByText(/ISO 813,/)).toBeInTheDocument()
  })

  it('with no camera it reads lux only and says how to get an f-stop', () => {
    aimed(false)
    render(<SelectedSettings />)
    expect(reading()).toHaveTextContent(`${at(1000 / (4 * Math.PI) / 4)} lux`)
    expect(reading()).not.toHaveTextContent('f/')
    expect(screen.getByText('Add a camera to read an f-stop. This light alone, no bounce.')).toBeInTheDocument()
  })

  it('a light with no target, or switched off, shows no reading; a sun reads its lux', () => {
    load('point')
    const r = render(<SelectedSettings />)
    expect(reading()).toBeNull()
    r.unmount()
    aimed(false)
    S().apply((d) => void updateNode(d, null, 'L', { enabled: false }))
    const r2 = render(<SelectedSettings />)
    expect(reading()).toBeNull()
    r2.unmount()
    load('sun')
    render(<SelectedSettings />)
    expect(reading()).toHaveTextContent(`${at(light().intensity * gelOutputFactor(light().colorKelvin, light().gel))} lux`)
  })

  it('a light inside a parent is measured in the world', () => {
    aimed(false)
    S().apply((d) => {
      addNode(d, { ...createProp('box', 'P'), id: 'P', transform: { ...createProp('box', 'P').transform, position: { x: 0, y: 2, z: 0 } } })
      reparent(d, 'L', 'P', { ...(d.nodes.L as LightNode).transform, position: { x: 0, y: 2, z: 0 } })
      updateNode(d, null, 'L', { target: { x: 0, y: -2, z: 0 } })
    })
    render(<SelectedSettings />)
    // World: the light at (0, 4, 0), its target at the origin, 4 m apart.
    expect(reading()).toHaveTextContent(`${at(1000 / (4 * Math.PI) / 16)} lux`)
  })
})
