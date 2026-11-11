import { useEffect } from 'react'

/** What the hook needs of three-stdlib's TransformControls. */
export type DisposableControls = { connect(el: HTMLElement): void; dispose(): void }

/**
 * drei never disposes its controls, so every selection would leave the gizmo's geometries on the GPU and its listeners on
 * the element. Dispose when the controls go away; reconnect on a re-run (React StrictMode runs effects twice).
 */
export function useDisposeControls(controls: DisposableControls | null): void {
  useEffect(() => {
    // three-stdlib types `domElement` as private, but it is the element the listeners are on.
    const element = (controls as { domElement?: HTMLElement | null } | null)?.domElement
    if (!controls || !element) return
    // Reconnect to the element the controls already use (drei picks it): a different one would leave the first set of
    // listeners behind, because dispose() removes them only from the current element.
    controls.connect(element)
    return () => controls.dispose()
  }, [controls])
}
