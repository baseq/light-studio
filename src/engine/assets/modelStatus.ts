import { create } from 'zustand'

/** What the viewport knows about a model node's file: the panels show it (a warning row, the Size field). */
export type ModelStatus = { state: 'loading' } | { state: 'ready'; size: { x: number; y: number; z: number } } | { state: 'missing' }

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

export function useModelStatus(nodeId: string): ModelStatus | undefined {
  return useStatusStore((s) => (Object.hasOwn(s.byNode, nodeId) ? s.byNode[nodeId] : undefined))
}

/** True while some model node's file is still loading (what a camera's Auto waits for before it meters). */
export function modelsLoading(): boolean {
  return Object.values(useStatusStore.getState().byNode).some((s) => s.state === 'loading')
}
