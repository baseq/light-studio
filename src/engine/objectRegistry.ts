import type * as THREE from 'three'

/** Registry key of the group that holds every node object (never a node id: those are UUIDs). */
export const SCENE_ROOT_ID = '__scene-root__'

const objects = new Map<string, THREE.Object3D>()
const listeners = new Set<() => void>()

function notify() {
  for (const l of [...listeners]) l()
}

/** Registers the three.js object for a node id. Returns the unregister function. */
export function registerObject(id: string, object: THREE.Object3D): () => void {
  objects.set(id, object)
  notify()
  return () => {
    // Only remove our own entry: a replacement may already be registered under the same id.
    if (objects.get(id) === object) {
      objects.delete(id)
      notify()
    }
  }
}

export function getObject(id: string): THREE.Object3D | undefined {
  return objects.get(id)
}

export function subscribeRegistry(listener: () => void): () => void {
  listeners.add(listener)
  return () => {
    listeners.delete(listener)
  }
}
