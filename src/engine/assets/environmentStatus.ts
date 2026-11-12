import { create } from 'zustand'

/** What the viewport knows about the document's environment image: the panel shows it beside the source. */
export type EnvironmentStatus = 'none' | 'loading' | 'ready' | 'missing' | 'unreadable'

const useStatusStore = create<{ status: EnvironmentStatus }>()(() => ({ status: 'none' }))

export const setEnvironmentStatus = (status: EnvironmentStatus): void => useStatusStore.setState({ status })

export const useEnvironmentStatus = (): EnvironmentStatus => useStatusStore((s) => s.status)

export const getEnvironmentStatus = (): EnvironmentStatus => useStatusStore.getState().status
