import { LIGHT_PRESETS } from '../core/light/presets'
import { sunAnglesOf } from '../core/light/sunAngles'
import { createEmptyScene } from '../core/schema/factory'
import type { LightNode } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { addLight } from './actions'

const S = () => useDocumentStore.getState()
const lights = () => Object.values(S().doc.nodes).filter((n): n is LightNode => n.kind === 'light')

beforeEach(() => {
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
})

it.each(LIGHT_PRESETS)('adds the $label preset 2 m above the origin, selects it and switches to Lit view', (preset) => {
  addLight(preset.id)
  const [l] = lights()
  expect(lights()).toHaveLength(1)
  expect(l).toMatchObject({ name: `${preset.label} 1`, lightType: preset.lightType, ...preset.patch })
  expect(l!.transform.position).toEqual({ x: 0, y: 2, z: 0 })
  expect(useEditorStore.getState().selectedId).toBe(l!.id)
  expect(useEditorStore.getState().viewMode).toBe('lit')
})

it('points a new sun at elevation 45, azimuth 135', () => {
  addLight('sun')
  const a = sunAnglesOf(lights()[0]!.transform.rotation)
  expect(a.elevationDeg).toBeCloseTo(45, 6)
  expect(a.azimuthDeg).toBeCloseTo(135, 6)
})

it('is one undo step that adds the light and nothing else', () => {
  const before = S().doc
  addLight('fresnel')
  expect(Object.keys(S().doc.nodes)).toHaveLength(1)
  S().undo()
  expect(S().doc).toEqual(before)
  expect(S().canUndo).toBe(false)
  // Editor state is not undone.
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
