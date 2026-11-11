import { addNode, duplicateNode, removeNode, setTransform } from '../core/scene/edit'
import { createProp, newId } from '../core/schema/factory'
import type { PropShape, Transform } from '../core/schema/types'
import { getObject, SCENE_ROOT_ID } from '../engine/objectRegistry'
import { dropHeight } from '../engine/placement'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import * as THREE from 'three'

export const SHAPE_LABELS: Record<PropShape, string> = { box: 'Box', sphere: 'Sphere', cylinder: 'Cylinder', plane: 'Plane' }

const doc = () => useDocumentStore.getState()
const editor = () => useEditorStore.getState()

/** The shot id edits should target; an id that no longer exists falls back to the base scene. */
export function activeShot(): string | null {
  const id = editor().activeShotId
  return id !== null && Object.hasOwn(doc().doc.shots, id) ? id : null
}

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
