import { create } from 'zustand'

/** What the viewport knows about the document's environment image: the panel shows it beside the source. */
export type EnvironmentStatus = 'none' | 'loading' | 'ready' | 'missing' | 'unreadable'

const useStatusStore = create<{ status: EnvironmentStatus; clipped: boolean }>()(() => ({ status: 'none', clipped: false }))

/** `clipped`: the image's brightest texels were limited to what a half-float texture holds (its total light is still exact). */
export const setEnvironmentStatus = (status: EnvironmentStatus, clipped = false): void => useStatusStore.setState({ status, clipped })

export const useEnvironmentStatus = (): EnvironmentStatus => useStatusStore((s) => s.status)

/** True while the image in use had its brightest part limited (see `setEnvironmentStatus`). */
export const useEnvironmentClipped = (): boolean => useStatusStore((s) => s.clipped)

/** The environment image's status, read once (for code outside React). */
export const environmentStatus = (): EnvironmentStatus => useStatusStore.getState().status
