import { addNode, duplicateNode, removeNode, setTransform } from '../core/scene/edit'
import { LIGHT_PRESETS } from '../core/light/presets'
import { sunRotation } from '../core/light/sunAngles'
import { createLight, createProp, newId } from '../core/schema/factory'
import type { PropShape, Transform } from '../core/schema/types'
import { getObject, SCENE_ROOT_ID } from '../engine/objectRegistry'
import { dropHeight } from '../engine/placement'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { activeShot } from '../store/resolvedNode'
import * as THREE from 'three'

export const SHAPE_LABELS: Record<PropShape, string> = { box: 'Box', sphere: 'Sphere', cylinder: 'Cylinder', plane: 'Plane' }

const doc = () => useDocumentStore.getState()
const editor = () => useEditorStore.getState()

/** Adds a prop named by shape with the next free counter ("Box 1", "Box 2") and selects it. */
export function addProp(shape: PropShape): void {
  if (doc().readOnly) return
  const label = SHAPE_LABELS[shape]
  const pattern = new RegExp(`^${label} (\\d+)$`)
  let created = ''
  doc().apply((draft) => {
    let max = 0
    for (const n of Object.values(draft.nodes)) max = Math.max(max, Number(pattern.exec(n.name)?.[1] ?? 0))
    const prop = createProp(shape, `${label} ${max + 1}`)
    addNode(draft, prop)
    created = prop.id
  })
  if (created) editor().select(created)
}

/** Where addLight points a new sun: the source is 45 degrees up, to the south-east. */
const NEW_SUN = { elevationDeg: 45, azimuthDeg: 135 }

/**
 * Adds a light from a preset, named by its label with the next free counter, 2 m above the floor at the origin, selects it
 * and switches to Lit view. The document changes in one undo step; the view switch is editor state.
 */
export function addLight(presetId: string): void {
  if (doc().readOnly) return
  const preset = LIGHT_PRESETS.find((p) => p.id === presetId)
  if (!preset) throw new Error(`Unknown light preset: ${presetId}`)
  const prefix = `${preset.label} `
  let created = ''
  // One gesture around everything the document gets, so anything added to this action later joins the same undo step.
  doc().beginGesture()
  try {
    doc().apply((draft) => {
      let max = 0
      for (const n of Object.values(draft.nodes)) {
        const rest = n.name.startsWith(prefix) ? n.name.slice(prefix.length) : ''
        if (/^\d+$/.test(rest)) max = Math.max(max, Number(rest))
      }
      const light = { ...createLight(preset.lightType, `${preset.label} ${max + 1}`), ...preset.patch }
      if (preset.lightType === 'sun') light.transform = { ...light.transform, rotation: sunRotation(NEW_SUN.elevationDeg, NEW_SUN.azimuthDeg) }
      addNode(draft, light)
      created = light.id
    })
  } finally {
    doc().endGesture()
  }
  if (!created) return
  editor().select(created)
  editor().setViewMode('lit')
}

export function duplicateSelected(): void {
  const id = editor().selectedId
  if (id === null || doc().readOnly) return
  let copy = ''
  doc().apply((draft) => {
    copy = duplicateNode(draft, id, newId)
  })
  if (copy) editor().select(copy)
}

export function deleteSelected(): void {
  const id = editor().selectedId
  if (id === null) return
  doc().apply((draft) => removeNode(draft, id))
}

/** Rests the selected node on the floor or the surface below it. `current` is its shown transform. */
export function dropSelectedToFloor(current: Transform): void {
  const id = editor().selectedId
  if (id === null) return
  const object = getObject(id)
  const root = getObject(SCENE_ROOT_ID)
  if (!object || !root) return
  const dy = dropHeight(object, root)
  if (dy === 0) return
  const world = object.getWorldPosition(new THREE.Vector3())
  world.y += dy
  const local = object.parent ? object.parent.worldToLocal(world) : world
  const next: Transform = { ...current, position: { x: local.x, y: local.y, z: local.z } }
  doc().apply((draft) => setTransform(draft, activeShot(), id, next))
}
