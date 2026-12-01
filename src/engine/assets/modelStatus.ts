import { create } from 'zustand'
import type { LocalBox } from '../../core/scene/size'

/** What the viewport knows about a model node's file: the panels show it (a warning row, the Size fields). */
export type ModelStatus = { state: 'loading' } | { state: 'ready'; size: { x: number; y: number; z: number }; box: LocalBox } | { state: 'missing' }

type StatusStore = { byNode: Record<string, ModelStatus>; set(nodeId: string, status: ModelStatus | null): void }

const useStatusStore = create<StatusStore>()((set) => ({
  byNode: {},
  set: (nodeId, status) =>
    set((s) => {
      const byNode = { ...s.byNode }
      if (status) byNode[nodeId] = status
      else delete byNode[nodeId]
      return { byNode }
    }),
}))

export const setModelStatus = (nodeId: string, status: ModelStatus | null): void => useStatusStore.getState().set(nodeId, status)

/** A model node's load state now (outside React: the gizmo's Scale drag reads it). */
export function modelStatusOf(nodeId: string): ModelStatus | undefined {
  const byNode = useStatusStore.getState().byNode
  return Object.hasOwn(byNode, nodeId) ? byNode[nodeId] : undefined
}

export function useModelStatus(nodeId: string): ModelStatus | undefined {
  return useStatusStore((s) => (Object.hasOwn(s.byNode, nodeId) ? s.byNode[nodeId] : undefined))
}

/** True while some model node's file is still loading (what a camera's Auto waits for before it meters). */
export function modelsLoading(): boolean {
  return Object.values(useStatusStore.getState().byNode).some((s) => s.state === 'loading')
}

/** Calls `listener` whenever a model node's load state changes (a file starts or finishes loading, goes missing, or its node goes). */
export function subscribeModelStates(listener: () => void): () => void {
  return useStatusStore.subscribe((s, p) => {
    const a = s.byNode
    const b = p.byNode
    const keys = new Set([...Object.keys(a), ...Object.keys(b)])
    for (const k of keys) if (a[k]?.state !== b[k]?.state) return listener()
  })
}
