// @vitest-environment jsdom
import { act, fireEvent, render, screen } from '@testing-library/react'
import userEvent from '@testing-library/user-event'
import { autoIso, cameraEv100, shutterSeconds, stopsFromMidGrey, THIRD_STOP_ISOS } from '../core/optics/exposure'
import { formatExposureOffset } from '../core/optics/format'
import { autoIsoNote, viewerCopyNote } from '../core/optics/format'
import { setMeterProbe } from '../engine/metering'
import { LitSceneMarker } from '../engine/views/litSomewhere'
import { formatInFocus, formatMetres } from '../core/optics/format'
import { circleOfConfusion, focusLimitsM, horizontalFovDeg, hyperfocalM, minFocusM, verticalFovDeg } from '../core/optics/lens'
import { addNode, addShot } from '../core/scene/edit'
import { createCamera, createEmptyScene } from '../core/schema/factory'
import type { CameraNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { SelectedSettings } from './testing/SelectedSettings'

const S = () => useDocumentStore.getState()
const cam = () => S().doc.nodes.C as CameraNode

function load(patch: Partial<CameraNode> = {}) {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  S().apply((d) => addNode(d, { ...createCamera('C'), ...patch, id: 'C' }))
  S().load(S().doc) // a clean history
  useEditorStore.setState({ selectedId: 'C' })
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
const press = (name: string) => userEvent.click(screen.getByRole('button', { name }))
const out = (name: string) => screen.getByLabelText(name).textContent

describe('read-outs equal the core functions', () => {
  it('50 mm f/2.8 on full frame focused at 3 m: 39.6 and 27.0 degrees, hyperfocal 31 m, in focus from 2.74 m to 3.32 m', () => {
    load({ focalLength: 50, fNumber: 2.8, focusDistance: 3 })
    render(<SelectedSettings />)
    expect(out('Field of view')).toBe('39.6° horizontal, 27.0° vertical')
    expect(horizontalFovDeg(36, 50)).toBeCloseTo(39.598, 3)
    expect(verticalFovDeg(24, 50)).toBeCloseTo(26.991, 3)
    const coc = circleOfConfusion(36, 24)
    expect(out('Hyperfocal')).toBe(formatMetres(hyperfocalM(50, 2.8, coc)))
    expect(out('Hyperfocal')).toBe('31.0 m')
    const l = focusLimitsM(50, 2.8, coc, 3)
    expect(out('In focus')).toBe(formatInFocus(l.nearM, l.farM))
    expect(out('In focus')).toBe('from 2.74 m to 3.32 m')
  })
  it('says "to ∞" when the far limit is infinite', () => {
    load({ focalLength: 50, fNumber: 2.8, focusDistance: 40 })
    render(<SelectedSettings />)
    expect(out('In focus')).toMatch(/^from [\d.]+ m to ∞$/)
  })
  it('EV at ISO 100 is cameraEv100 of the settings, to one decimal', () => {
    load({ fNumber: 2.8, iso: 800, shutterAngle: 180, frameRate: 24, ndStops: 0 })
    render(<SelectedSettings />)
    expect(out('EV at ISO 100')).toBe(cameraEv100(2.8, shutterSeconds(180, 24), 800, 0).toFixed(1))
    expect(out('EV at ISO 100')).toBe('5.6')
  })
  it('the field of view follows the sensor', async () => {
    load({ focalLength: 35 })
    render(<SelectedSettings />)
    await userEvent.selectOptions(screen.getByLabelText('Sensor'), 'micro-four-thirds')
    expect(out('Field of view')).toBe(`${horizontalFovDeg(17.3, 35).toFixed(1)}° horizontal, ${verticalFovDeg(13, 35).toFixed(1)}° vertical`)
  })
})

describe('read-outs at the edges', () => {
  it('EV at ISO 100 never reads -0.0: f/1, 1 s (360 degrees at 1 fps), ISO 102', () => {
    load({ fNumber: 1, shutterAngle: 360, frameRate: 1, iso: 102, ndStops: 0 })
    render(<SelectedSettings />)
    expect(out('EV at ISO 100')).toBe('0.0')
  })
  it('slow shutters read as decimal seconds: 0.8 s at 360 degrees and 1.25 fps', () => {
    load({ shutterAngle: 360, frameRate: 1.25 })
    render(<SelectedSettings />)
    expect(out('Shutter speed')).toBe('0.8 s')
  })
  it('a long fast lens at minimum focus shows a visible range, not the same distance twice', () => {
    load({ focalLength: 400, fNumber: 0.95, focusDistance: minFocusM(400) })
    render(<SelectedSettings />)
    const [near, far] = out('In focus')!.replace('from ', '').split(' to ')
    expect(near).not.toBe(far)
  })
})

describe('read-only', () => {
  it('disables every control', () => {
    load()
    S().setReadOnly(true)
    render(<SelectedSettings />)
    const controls = [...document.querySelectorAll<HTMLElement>('input, select, button')]
    expect(controls.length).toBeGreaterThan(30)
    for (const c of controls) expect([c.getAttribute('aria-label') ?? c.textContent, (c as HTMLButtonElement).disabled]).toEqual([c.getAttribute('aria-label') ?? c.textContent, true])
  })
})

describe('shutter', () => {
  it('shows the speed beside the angle: 1/48 s at 180 degrees and 24 fps, 1/50 s at 172.8, and 1.0 s from one second up', async () => {
    load()
    render(<SelectedSettings />)
    expect(out('Shutter speed')).toBe('1/48 s')
    await press('Shutter 172.8°')
    expect(cam().shutterAngle).toBe(172.8)
    expect(out('Shutter speed')).toBe('1/50 s')
    await typeInto('Frame rate', '1')
    await press('Shutter 360°')
    expect(out('Shutter speed')).toBe('1.0 s')
  })
  it('each preset sets its angle in one undo step', async () => {
    load()
    render(<SelectedSettings />)
    for (const a of [45, 90, 172.8, 180, 360]) {
      await press(`Shutter ${a}°`)
      expect(cam().shutterAngle).toBe(a)
    }
    expect(undoDepth()).toBe(5)
  })
})

describe('presets', () => {
  it('focal length presets set the length: 18, 24, 35, 50, 85, 135', async () => {
    load()
    render(<SelectedSettings />)
    for (const f of [18, 24, 35, 50, 85, 135]) {
      await press(`${f} mm`)
      expect(cam().focalLength).toBe(f)
    }
  })
  it('frame-rate presets set the rate, and a typed rate is kept', async () => {
    load()
    render(<SelectedSettings />)
    for (const r of [23.976, 24, 25, 29.97, 30, 48, 50, 59.94, 60]) {
      await press(`${r} fps`)
      expect(cam().frameRate).toBe(r)
    }
    await typeInto('Frame rate', '37.5')
    expect(cam().frameRate).toBe(37.5)
  })
  it('the sensor preset sets the size and editing a side makes it custom', async () => {
    load()
    render(<SelectedSettings />)
    await userEvent.selectOptions(screen.getByLabelText('Sensor'), 'super-35')
    expect(cam()).toMatchObject({ sensorPreset: 'super-35', sensorWidth: 24.89, sensorHeight: 18.66 })
    await typeInto('Sensor width', '20')
    expect(cam()).toMatchObject({ sensorPreset: 'custom', sensorWidth: 20, sensorHeight: 18.66 })
  })
  it('the frame guide is chosen from a select', async () => {
    load()
    render(<SelectedSettings />)
    await userEvent.selectOptions(screen.getByLabelText('Frame guide'), '2.39:1')
    expect(cam().frameGuide).toBe('2.39:1')
  })
})

describe('steppers use the standard third-stop series', () => {
  it('aperture steps f/2.8 -> 3.2 -> 2.8 -> 2.5, and a typed value between steps is kept exactly', async () => {
    load()
    render(<SelectedSettings />)
    await press('Narrower aperture')
    expect(cam().fNumber).toBe(3.2)
    await press('Wider aperture')
    await press('Wider aperture')
    expect(cam().fNumber).toBe(2.5)
    await typeInto('Aperture', '3')
    expect(cam().fNumber).toBe(3)
    await press('Narrower aperture')
    expect(cam().fNumber).toBe(3.2)
  })
  it('the aperture stepper stops at both ends', async () => {
    load({ fNumber: 0.95 })
    render(<SelectedSettings />)
    expect(screen.getByRole('button', { name: 'Wider aperture' })).toBeDisabled()
    await typeInto('Aperture', '32')
    expect(screen.getByRole('button', { name: 'Narrower aperture' })).toBeDisabled()
  })
  it('ISO steps 800 -> 1000 -> 800 -> 640, and a typed 900 is kept', async () => {
    load()
    render(<SelectedSettings />)
    await press('Higher ISO')
    expect(cam().iso).toBe(1000)
    await press('Lower ISO')
    await press('Lower ISO')
    expect(cam().iso).toBe(640)
    await typeInto('ISO', '900')
    expect(cam().iso).toBe(900)
    await press('Lower ISO')
    expect(cam().iso).toBe(800)
  })
  it('a stepper press is one undo step', async () => {
    load()
    render(<SelectedSettings />)
    await press('Higher ISO')
    await press('Narrower aperture')
    expect(undoDepth()).toBe(2)
  })
})

describe('out-of-range input is rejected and the previous value kept', () => {
  it.each([
    ['Aperture', '0.5', 'fNumber', 2.8],
    ['Aperture', '40', 'fNumber', 2.8],
    ['ISO', '40', 'iso', 800],
    ['ISO', '30000', 'iso', 800],
    ['Shutter angle', '0', 'shutterAngle', 180],
    ['Shutter angle', '400', 'shutterAngle', 180],
    ['Frame rate', '0', 'frameRate', 24],
    ['Frame rate', '200', 'frameRate', 24],
    ['Sensor width', '3', 'sensorWidth', 36],
    ['Sensor height', '80', 'sensorHeight', 24],
    ['Focal length value', '7', 'focalLength', 35],
    ['Focal length value', '500', 'focalLength', 35],
    ['Focus distance value', '2000', 'focusDistance', 3],
    ['Focus distance value', 'abc', 'focusDistance', 3],
  ] as const)('%s = %s', async (label, text, key, kept) => {
    load()
    render(<SelectedSettings />)
    await typeInto(label, text)
    expect(cam()[key]).toBe(kept)
    expect(S().canUndo).toBe(false)
    expect((screen.getByLabelText(label) as HTMLInputElement).value).toBe(String(kept))
  })
})

describe('focus distance never goes below the lens minimum', () => {
  it('the field rejects a value under minFocusM(focalLength)', async () => {
    load({ focalLength: 200, focusDistance: 3 })
    render(<SelectedSettings />)
    expect(minFocusM(200)).toBeCloseTo(0.24, 12)
    await typeInto('Focus distance value', '0.2')
    expect(cam().focusDistance).toBe(3)
    await typeInto('Focus distance value', '0.24')
    expect(cam().focusDistance).toBeCloseTo(0.24, 12)
  })
  it('the slider cannot go below the minimum either', () => {
    load({ focalLength: 400, focusDistance: 5 })
    render(<SelectedSettings />)
    const slider = screen.getByLabelText('Focus distance') as HTMLInputElement
    fireEvent.input(slider, { target: { value: '0' } })
    fireEvent.change(slider, { target: { value: '0' } })
    expect(cam().focusDistance).toBeGreaterThanOrEqual(minFocusM(400))
    expect(cam().focusDistance).toBeCloseTo(0.48, 12)
  })
  it('raising the focal length past the focus distance raises the focus to the minimum in the same undo step', async () => {
    load({ focalLength: 50, focusDistance: 0.3 })
    render(<SelectedSettings />)
    await typeInto('Focal length value', '300')
    expect(cam().focalLength).toBe(300)
    expect(cam().focusDistance).toBe(minFocusM(300))
    expect(undoDepth()).toBe(1)
    expect(cam()).toMatchObject({ focalLength: 50, focusDistance: 0.3 })
  })
  it('a focal length change that leaves the focus above the minimum leaves it alone', async () => {
    load({ focalLength: 50, focusDistance: 3 })
    render(<SelectedSettings />)
    await press('135 mm')
    expect(cam().focusDistance).toBe(3)
  })
  it('in a shot the raised focus goes to the same override as the focal length', async () => {
    load({ focalLength: 50, focusDistance: 0.3 })
    S().apply((d) => addShot(d, { id: 'shot', name: 'S', notes: '', cameraId: null, overrides: {} }, null))
    useEditorStore.setState({ activeShotId: 'shot' })
    render(<SelectedSettings />)
    await typeInto('Focal length value', '300')
    expect(S().doc.shots.shot?.overrides.C).toEqual({ focalLength: 300, focusDistance: minFocusM(300) })
    expect(cam()).toMatchObject({ focalLength: 50, focusDistance: 0.3 })
  })
  it('says where focus is measured from, and what Focus on target sets (review M-5)', () => {
    load()
    render(<SelectedSettings />)
    expect(screen.getByText("Measured from the camera's position, along the way it looks: Focus on target sets it to the target's distance along that axis.")).toBeInTheDocument()
  })
})

describe('the focal length slider', () => {
  it('is logarithmic from 8 to 400 mm and a drag is one undo step', () => {
    load()
    render(<SelectedSettings />)
    const slider = screen.getByLabelText('Focal length') as HTMLInputElement
    expect(slider.min).toBe('0')
    expect(slider.max).toBe('1')
    // the half-way position of a log scale between 8 and 400 is sqrt(8 * 400) = 56.6
    for (const v of ['0.2', '0.35', '0.5']) fireEvent.input(slider, { target: { value: v } })
    expect(cam().focalLength).toBeCloseTo(56.6, 1)
    fireEvent.change(slider, { target: { value: '0.5' } })
    expect(cam().focalLength).toBeCloseTo(56.6, 1)
    expect(undoDepth()).toBe(1)
  })
})

describe('actions', () => {
  it('Make active and Look through make the camera active; Look through says so in its description', async () => {
    load()
    S().apply((d) => addNode(d, { ...createCamera('Other'), id: 'O' }))
    S().apply((d) => void (d.activeCameraId = 'O'))
    render(<SelectedSettings />)
    expect(screen.getByRole('button', { name: 'Look through' })).toHaveAccessibleDescription('Makes this the active camera and shows its view')
    await press('Make active')
    expect(S().doc.activeCameraId).toBe('C')
    expect(screen.getByRole('button', { name: 'Make active' })).toBeDisabled()
    S().apply((d) => void (d.activeCameraId = 'O'))
    await press('Look through')
    expect(S().doc.activeCameraId).toBe('C')
  })
  it('Look through shows the camera view: the editor layout becomes split, the camera layout stays; making it active is one undo step', async () => {
    load()
    S().apply((d) => addNode(d, { ...createCamera('Other'), id: 'O' }))
    S().apply((d) => void (d.activeCameraId = 'O'))
    render(<SelectedSettings />)
    expect(useEditorStore.getState().viewLayout).toBe('editor')
    await press('Look through')
    expect(useEditorStore.getState().viewLayout).toBe('split')
    expect(S().doc.activeCameraId).toBe('C')
    S().undo()
    expect(S().doc.activeCameraId).toBe('O')
    useEditorStore.getState().setViewLayout('camera')
    await press('Look through')
    expect(useEditorStore.getState().viewLayout).toBe('camera')
    expect(S().doc.activeCameraId).toBe('C')
    // Already active: no new undo step, and split stays split.
    const doc = S().doc
    useEditorStore.getState().setViewLayout('split')
    await press('Look through')
    expect(S().doc).toBe(doc)
    expect(useEditorStore.getState().viewLayout).toBe('split')
  })
  it('shows Duplicate and Delete, Name, Position and Rotation, and no Scale row', () => {
    load()
    render(<SelectedSettings />)
    for (const l of ['Name', 'Position X', 'Rotation Y']) expect(screen.getByLabelText(l)).toBeInTheDocument()
    expect(screen.queryByLabelText('Scale X')).toBeNull()
    expect(screen.getByRole('button', { name: 'Duplicate' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Set from view' })).toBeInTheDocument()
  })
  it('a typed ND is kept exactly, even between thirds of a stop, and out of range is refused', async () => {
    load()
    render(<SelectedSettings />)
    await typeInto('ND value', '2')
    expect(cam().ndStops).toBeCloseTo(2, 9)
    await typeInto('ND value', '0.45')
    expect(cam().ndStops).toBe(0.45)
    const depth = () => {
      let n = 0
      while (S().canUndo) {
        S().undo()
        n++
      }
      return n
    }
    await typeInto('ND value', '11')
    expect(cam().ndStops).toBe(0.45)
    await typeInto('ND value', '-1')
    expect(cam().ndStops).toBe(0.45)
    expect(depth()).toBe(2) // the two accepted edits only: the refused values added no history entry
  })
})

describe('the exposure group', () => {
  let average: number | null = 40
  const metered: unknown[] = []
  beforeEach(() => {
    average = 40
    metered.length = 0
    setMeterProbe({ average: (_v, c) => (metered.push(c), average), afterNextFrame: (cb) => void setTimeout(cb, 0), supported: () => true })
  })
  afterEach(() => setMeterProbe(null))
  /** The inspector with the scene lights in the scene, as a split view has them. */
  const show = () => {
    useEditorStore.setState({ viewLayout: 'split' })
    return render(
      <>
        <SelectedSettings />
        <LitSceneMarker />
      </>,
    )
  }
  const auto = () => userEvent.click(screen.getByRole('button', { name: 'Auto ISO' }))
  const status = () => screen.getByRole('status', { name: 'Camera exposure note' })

  it('lists, top to bottom: aperture, shutter angle, frame rate, ISO, ND, EV at ISO 100, Exposure, Auto and Copy to viewer', () => {
    load()
    show()
    const group = screen.getByRole('group', { name: 'Camera exposure' })
    const order = ['Aperture', 'Shutter angle', 'Shutter speed', 'Frame rate', 'ISO', 'ND', 'EV at ISO 100', 'Exposure', 'Auto ISO', 'Copy to viewer']
    const els = order.map((name) => (name === 'Auto ISO' || name === 'Copy to viewer' ? screen.getByRole('button', { name }) : screen.getByLabelText(name, { selector: 'input, output' })))
    for (const el of els) expect(group.contains(el)).toBe(true)
    for (let i = 1; i < els.length; i++) expect(els[i - 1]!.compareDocumentPosition(els[i]!) & Node.DOCUMENT_POSITION_FOLLOWING, `${order[i - 1]} before ${order[i]}`).toBeTruthy()
    // The buttons' accessible names contain what they show.
    expect(screen.getByRole('button', { name: 'Auto ISO' }).textContent).toBe('Auto ISO')
    // One name for the group, the one it shows.
    expect(screen.getByText('Camera exposure', { selector: 'span' }).id).toBe(group.getAttribute('aria-labelledby'))
    expect(screen.getByRole('button', { name: 'Copy to viewer' }).textContent).toBe('Copy to viewer')
    // It says how Auto meters.
    expect(group.textContent).toMatch(/18% grey/)
    expect(group.textContent).toMatch(/empty space/i)
  })

  it('Exposure reads "–" until Auto has been used', () => {
    load()
    show()
    expect(out('Exposure')).toBe('–')
    expect(status().textContent).toBe('')
  })

  it('Auto meters this camera once and sets only its ISO, a real third-stop value, in one undo step; Exposure reads the small difference left', async () => {
    load({ fNumber: 2.8, shutterAngle: 180, frameRate: 24, ndStops: 0, iso: 800 })
    show()
    const before = cam()
    await auto()
    const expected = autoIso(40, 2.8, shutterSeconds(180, 24), 0)!
    await vi.waitFor(() => expect(cam().iso).toBe(expected.iso))
    expect(THIRD_STOP_ISOS).toContain(cam().iso)
    expect({ ...cam(), iso: before.iso }).toEqual(before)
    expect(metered).toEqual([before])
    expect((screen.getByLabelText('ISO') as HTMLInputElement).value).toBe(String(expected.iso))
    // Within 1/6 stop of 18% grey, and the reading says by how much.
    const off = stopsFromMidGrey(40, cameraEv100(2.8, shutterSeconds(180, 24), cam().iso, 0))
    expect(Math.abs(off)).toBeLessThanOrEqual(1 / 6 + 1e-9)
    expect(out('Exposure')).toBe(formatExposureOffset(off))
    expect(status().textContent).toBe('')
    expect(useEditorStore.getState().meterLights).toBe(false)
    expect(undoDepth()).toBe(1)
  })

  it('in a shot, Auto writes the ISO to the shot override like any other camera edit', async () => {
    load()
    S().apply((d) => addShot(d, { id: 'shot', name: 'S', notes: '', cameraId: null, overrides: {} }, null))
    S().load(S().doc)
    useEditorStore.setState({ activeShotId: 'shot' })
    show()
    await auto()
    await vi.waitFor(() => expect(S().doc.shots.shot!.overrides.C?.iso).toBeDefined())
    expect(cam().iso).toBe(800)
  })

  it('clamped: a sunlit 18% ground at f/1.4 and 180 degrees needs ISO 0.2, so ISO 50 and a note saying how far over and what to change', async () => {
    average = (100_000 * 0.18) / Math.PI
    load({ fNumber: 1.4, shutterAngle: 180, frameRate: 24, ndStops: 0 })
    show()
    await auto()
    await vi.waitFor(() => expect(cam().iso).toBe(50))
    const r = autoIso(average, 1.4, shutterSeconds(180, 24), 0)!
    expect(status().textContent).toBe(autoIsoNote(r.clampedStops, 50, 0))
    expect(status().textContent).toBe('Still 7.9 stops over at ISO 50. Close the aperture or add ND (ND 7.9 would do it).')
    expect(out('Exposure')).toBe('7.9 stops over')
    // Any exposure control clears the note and the read-out.
    await typeInto('ND value', '3')
    expect(status().textContent).toBe('')
    expect(out('Exposure')).toBe('–')
  })

  it('with nothing covered or lit it changes nothing and says why', async () => {
    average = null
    load()
    show()
    await auto()
    await vi.waitFor(() => expect(status().textContent).toBe('Nothing to meter: the camera sees no lit surface.'))
    expect(cam().iso).toBe(800)
    expect(S().canUndo).toBe(false)
    expect(out('Exposure')).toBe('–')
  })

  it("Copy to viewer sets the viewer exposure to the camera's EV100 in one undo step, and keeps the Auto read-out (the camera's view is unchanged)", async () => {
    load({ fNumber: 4, shutterAngle: 180, frameRate: 24, iso: 400, ndStops: 1 })
    show()
    act(() => useEditorStore.setState({ cameraReading: { cameraId: 'C', stops: 0 } }))
    expect(out('Exposure')).toBe('+0.0 stops')
    await press('Copy to viewer')
    expect(S().doc.environment.exposureEv).toBe(cameraEv100(4, shutterSeconds(180, 24), 400, 1))
    expect(out('Exposure')).toBe('+0.0 stops')
    expect(status().textContent).toBe('')
    expect(undoDepth()).toBe(1)
  })

  it('Copy to viewer clamps a camera beyond the viewer range (f/22, 1 degree at 120 fps, ISO 50, ND 3: EV100 27) and says so', async () => {
    load({ fNumber: 22, shutterAngle: 1, frameRate: 120, iso: 50, ndStops: 3 })
    show()
    await press('Copy to viewer')
    const ev100 = cameraEv100(22, shutterSeconds(1, 120), 50, 3)
    expect(ev100).toBeGreaterThan(24)
    expect(S().doc.environment.exposureEv).toBe(24)
    expect(status().textContent).toBe(viewerCopyNote(ev100, 24))
  })

  it('read-only: Auto and Copy to viewer are disabled', () => {
    load()
    S().setReadOnly(true)
    show()
    expect(screen.getByRole('button', { name: 'Auto ISO' })).toBeDisabled()
    expect(screen.getByRole('button', { name: 'Copy to viewer' })).toBeDisabled()
  })
})

describe('Focus on target (M3 Task 4)', () => {
  it('is disabled without a target', () => {
    load()
    render(<SelectedSettings />)
    expect(screen.getByRole('button', { name: 'Focus on target' })).toBeDisabled()
  })
  it('sets the focus distance to the target along the lens axis, in one undo step', () => {
    // At (0, 1.6, 4) looking along -Z (unaimed rotation kept for the test): a target 3 m ahead and 2 m aside is 3 m along the axis.
    load({ target: { x: 2, y: 1.6, z: 1 }, focusDistance: 7 })
    render(<SelectedSettings />)
    fireEvent.click(screen.getByRole('button', { name: 'Focus on target' }))
    expect(cam().focusDistance).toBeCloseTo(3, 9)
    expect(undoDepth()).toBe(1)
  })
})

describe('the frame-guide overlays (the stage screen has no toolbar: they sit under the frame guide)', () => {
  it('Action safe, Title safe and Centre cross toggle the overlays, not undoable; disabled without a camera view', async () => {
    load()
    useEditorStore.setState({ viewLayout: 'split' })
    render(<SelectedSettings />)
    for (const [name, key] of [['Action safe', 'actionSafe'], ['Title safe', 'titleSafe'], ['Centre cross', 'centreCross']] as const) {
      const toggle = screen.getByRole('button', { name })
      expect(toggle).toHaveAttribute('aria-pressed', 'false')
      await userEvent.click(toggle)
      expect(useEditorStore.getState()[key]).toBe(true)
      expect(toggle).toHaveAttribute('aria-pressed', 'true')
    }
    expect(S().canUndo).toBe(false)
    act(() => useEditorStore.setState({ viewLayout: 'editor' }))
    for (const name of ['Action safe', 'Title safe', 'Centre cross']) {
      expect(screen.getByRole('button', { name })).toBeDisabled()
      expect(screen.getByRole('button', { name })).toHaveAttribute('aria-pressed', 'false')
    }
  })
})
