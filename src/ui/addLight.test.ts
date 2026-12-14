import * as THREE from 'three'
import { evForAverageLuminance } from '../core/optics/exposure'
import { addAsset, setEnvironment } from '../core/scene/edit'
import { createEmptyScene, DEFAULT_ENVIRONMENT } from '../core/schema/factory'
import { setMeterProbe } from '../engine/metering'
import { registerObject } from '../engine/objectRegistry'
import { LIGHT_PRESETS, MONO_DEFAULTS } from '../core/light/presets'
import { SOFTBOX_DEFAULTS } from '../core/light/modifiers/softbox'
import { sunAnglesOfPosition, sunPositionFor } from '../core/light/sunAngles'
import type { LightNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { addLight, addModifier, removeModifier, replaceModifier, resetModifier, setModifier } from './actions'

const S = () => useDocumentStore.getState()
const lights = () => Object.values(S().doc.nodes).filter((n): n is LightNode => n.kind === 'light')

beforeEach(() => {
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
})

it.each(LIGHT_PRESETS)('adds the $label preset, selects it and switches to Lit view', (preset) => {
  addLight(preset.id)
  const [l] = lights()
  expect(lights()).toHaveLength(1)
  expect(l).toMatchObject({ name: `${preset.label} 1`, lightType: preset.lightType, ...preset.patch })
  expect(useEditorStore.getState().selectedId).toBe(l!.id)
  expect(useEditorStore.getState().viewMode).toBe('lit')
})

it.each(LIGHT_PRESETS.filter((p) => p.lightType !== 'sun'))('puts the $label preset 2 m above the origin', (preset) => {
  addLight(preset.id)
  expect(lights()[0]!.transform.position).toEqual({ x: 0, y: 2, z: 0 })
})

it.each(LIGHT_PRESETS.filter((p) => p.lightType === 'sun'))('places a new $label 5 m from the origin at elevation 45, azimuth 135, unrotated', (preset) => {
  addLight(preset.id)
  const t = lights()[0]!.transform
  const want = sunPositionFor(45, 135, 5)
  expect(t.position.x).toBeCloseTo(want.x, 9)
  expect(t.position.y).toBeCloseTo(want.y, 9)
  expect(t.position.z).toBeCloseTo(want.z, 9)
  const a = sunAnglesOfPosition(t.position)
  expect(a.elevationDeg).toBeCloseTo(45, 6)
  expect(a.azimuthDeg).toBeCloseTo(135, 6)
  expect(t.rotation).toEqual({ x: 0, y: 0, z: 0, w: 1 })
})

it('is one undo step that adds the light and nothing else', () => {
  const before = S().doc
  addLight('fresnel')
  expect(Object.keys(S().doc.nodes)).toHaveLength(1)
  S().undo()
  expect(S().doc).toEqual(before)
  expect(S().canUndo).toBe(false)
  // The view is editor state, not undone as such; but the undo leaves the scene without light, so Lit view falls back to Layout
  // (editorStore's light rule), and a redo brings both back.
  expect(useEditorStore.getState().viewMode).toBe('layout')
  S().redo()
  expect(useEditorStore.getState().viewMode).toBe('lit')
})

it('in a scene lit by a sky, undoing the add leaves Lit view as it is', () => {
  S().apply((d) => setEnvironment(d, { source: { kind: 'builtin', name: 'sunny' } }))
  addLight('fresnel')
  S().undo()
  expect(useEditorStore.getState().viewMode).toBe('lit')
})

it('numbers lights by label', () => {
  addLight('practical')
  addLight('practical')
  addLight('sun')
  expect(lights().map((l) => l.name)).toEqual(['Practical bulb 1', 'Practical bulb 2', 'Sun 1'])
})

it('does nothing in a read-only scene and rejects an unknown preset', () => {
  expect(() => addLight('nope')).toThrow('Unknown light preset')
  S().setReadOnly(true)
  addLight('sun')
  expect(lights()).toEqual([])
  expect(useEditorStore.getState().viewMode).toBe('layout')
})

describe('the first light sets the exposure', () => {
  const probe: { average: number | null; pending: (() => void)[] } = { average: 0, pending: [] }
  let unregister: (() => void)[] = []
  const frame = () => probe.pending.splice(0).forEach((cb) => cb())
  const lightId = () => lights().at(-1)!.id

  beforeEach(() => {
    probe.average = 40
    probe.pending = []
    setMeterProbe({ average: () => probe.average, afterNextFrame: (cb) => void probe.pending.push(cb) })
  })
  afterEach(() => {
    setMeterProbe(null)
    unregister.forEach((u) => u())
    unregister = []
    vi.useRealTimers()
  })

  it('meters on the next rendered frame and commits the exposure in the same undo step as the light', () => {
    S().load(S().doc) // a clean history
    addLight('sun')
    unregister.push(registerObject(lightId(), new THREE.Object3D()))
    expect(S().doc.environment.exposureEv).toBe(DEFAULT_ENVIRONMENT.exposureEv) // not metered until a frame has been drawn
    frame()
    expect(S().doc.environment.exposureEv).toBe(evForAverageLuminance(40))
    S().undo()
    expect(lights()).toHaveLength(0)
    expect(S().doc.environment.exposureEv).toBe(DEFAULT_ENVIRONMENT.exposureEv)
    expect(S().canUndo).toBe(false)
  })

  it('leaves the exposure alone when the view cannot be metered, and still adds the light', () => {
    probe.average = null
    addLight('sun')
    unregister.push(registerObject(lightId(), new THREE.Object3D()))
    frame()
    expect(lights()).toHaveLength(1)
    expect(S().doc.environment.exposureEv).toBe(DEFAULT_ENVIRONMENT.exposureEv)
    S().undo()
    expect(lights()).toHaveLength(0)
  })

  it('meters when the scene had no light source at all: no light nodes and the environment source is none', () => {
    expect(S().doc.environment.source).toEqual({ kind: 'none' })
    addLight('fresnel')
    unregister.push(registerObject(lightId(), new THREE.Object3D()))
    expect(probe.pending).toHaveLength(1)
    frame()
    expect(S().doc.environment.exposureEv).toBe(evForAverageLuminance(40))
  })

  it.each([
    ['a built-in sky', { kind: 'builtin' as const, name: 'sunny' }],
    ['an imported image', { kind: 'asset' as const, assetId: 'a'.repeat(64) }],
  ])('does not meter, and keeps a deliberate exposure, when the scene is already lit by %s', (_n, source) => {
    S().apply((d) => {
      addAsset(d, { id: 'a'.repeat(64), kind: 'hdri', name: 'sky.hdr', ext: 'hdr', bytes: 1 })
      setEnvironment(d, { source, illuminanceLux: 10000, exposureEv: 12.5 })
    })
    addLight('sun')
    unregister.push(registerObject(lightId(), new THREE.Object3D()))
    expect(probe.pending).toHaveLength(0) // no metering was asked for
    frame()
    expect(lights()).toHaveLength(1)
    expect(S().doc.environment.exposureEv).toBe(12.5)
    S().undo()
    expect(lights()).toHaveLength(0)
    expect(S().doc.environment.exposureEv).toBe(12.5) // the undo took only the light
  })

  it('does not meter for a second light', () => {
    addLight('sun')
    unregister.push(registerObject(lightId(), new THREE.Object3D()))
    frame()
    S().apply((d) => setEnvironment(d, { exposureEv: 3 }))
    addLight('sun')
    unregister.push(registerObject(lightId(), new THREE.Object3D()))
    frame()
    expect(probe.pending).toHaveLength(0)
    expect(S().doc.environment.exposureEv).toBe(3)
  })

  it('stays one undo step when another gesture ends in the gap: the late exposure is dropped, not made a second step', () => {
    S().load(S().doc)
    addLight('sun')
    unregister.push(registerObject(lightId(), new THREE.Object3D()))
    S().beginGesture() // e.g. a slider released elsewhere
    S().endGesture() // closes the add's gesture too
    frame()
    expect(S().doc.environment.exposureEv).toBe(DEFAULT_ENVIRONMENT.exposureEv)
    S().undo()
    expect(lights()).toHaveLength(0)
    expect(S().canUndo).toBe(false)
  })

  it('does not clear redo with a late exposure commit after an undo in the gap', () => {
    S().load(S().doc)
    addLight('sun')
    unregister.push(registerObject(lightId(), new THREE.Object3D()))
    S().undo() // the user undoes the add before the frame arrives
    expect(lights()).toHaveLength(0)
    expect(S().canRedo).toBe(true)
    frame()
    expect(S().doc.environment.exposureEv).toBe(DEFAULT_ENVIRONMENT.exposureEv)
    expect(S().canRedo).toBe(true)
    expect(S().canUndo).toBe(false)
    S().redo()
    expect(lights()).toHaveLength(1)
  })

  it('never writes the exposure into another scene loaded in the gap', () => {
    addLight('sun')
    unregister.push(registerObject(lightId(), new THREE.Object3D()))
    const other = createEmptyScene('Other', 0)
    S().load(other)
    frame()
    expect(S().doc).toBe(other)
    expect(S().doc.environment.exposureEv).toBe(DEFAULT_ENVIRONMENT.exposureEv)
    expect(S().canUndo).toBe(false)
  })

  it('does not close a gesture that belongs to someone else after the scene changed', () => {
    addLight('sun')
    unregister.push(registerObject(lightId(), new THREE.Object3D()))
    S().load(createEmptyScene('Other', 0))
    S().beginGesture() // another control's drag begins in the new scene
    frame()
    S().apply((d) => setEnvironment(d, { exposureEv: 3 }))
    S().endGesture()
    S().undo()
    expect(S().doc.environment.exposureEv).toBe(DEFAULT_ENVIRONMENT.exposureEv) // the drag was still open when the exposure edit joined it
  })

  it('closes the gesture after a timeout when no frame ever comes', () => {
    vi.useFakeTimers()
    addLight('sun')
    vi.advanceTimersByTime(2500)
    expect(lights()).toHaveLength(1)
    S().apply((d) => setEnvironment(d, { exposureEv: 3 })) // a new gesture of its own
    S().undo()
    expect(lights()).toHaveLength(1) // that undo took only the exposure edit, so the add's gesture was closed
  })
})

describe('the modifier actions on an added lamp (light modifiers, Task 8)', () => {
  it('a Large soft box: Remove leaves the bare monolight with its reflector; Add fits a new box; each is one undo step', () => {
    addLight('softbox')
    const id = lights()[0]!.id
    S().load(S().doc) // a clean history
    removeModifier(id)
    expect(lights()[0]).toMatchObject({ lightType: 'mono', modifier: null, coneDeg: MONO_DEFAULTS.coneDeg, penumbra: MONO_DEFAULTS.penumbra })
    expect(useEditorStore.getState().notice?.text).toBe('Removed the soft box from Large soft box 1')
    addModifier(id, 'softbox')
    expect(lights()[0]!.modifier).toEqual(SOFTBOX_DEFAULTS)
    setModifier(id, { grid: true, rollDeg: 30 })
    resetModifier(id)
    replaceModifier(id, 'softbox')
    expect(lights()[0]!.modifier).toEqual(SOFTBOX_DEFAULTS)
    let steps = 0
    while (S().canUndo) {
      S().undo()
      steps++
    }
    // Replace after Reset changed nothing (both are the defaults here), so it is no edit and no step.
    expect(steps).toBe(4)
    expect(lights()[0]!.modifier).toEqual(SOFTBOX_DEFAULTS)
  })

  it('Reset keeps a switched-off box off (owner decision, 2026-12-14)', () => {
    addLight('softbox')
    const id = lights()[0]!.id
    setModifier(id, { enabled: false, grid: true })
    resetModifier(id)
    expect(lights()[0]!.modifier).toMatchObject({ enabled: false, grid: SOFTBOX_DEFAULTS.grid })
  })

  it('does nothing for a lamp that cannot hold one, a second Add, or a read-only scene', () => {
    addLight('led-panel')
    const panel = lights()[0]!.id
    addLight('fresnel')
    const spot = lights().find((l) => l.id !== panel)!.id
    S().load(S().doc)
    addModifier(panel, 'softbox')
    removeModifier(panel)
    expect(S().canUndo).toBe(false)
    addModifier(spot, 'softbox')
    addModifier(spot, 'softbox')
    expect(S().canUndo).toBe(true)
    S().undo()
    expect(S().canUndo).toBe(false)
    S().setReadOnly(true)
    addModifier(spot, 'softbox')
    expect(lights().find((l) => l.id === spot)!.modifier).toBeNull()
  })
})
