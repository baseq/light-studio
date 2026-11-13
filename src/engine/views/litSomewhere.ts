import { useLayoutEffect } from 'react'
import { useEditorStore } from '../../store/editorStore'

/**
 * True when the scene lights are in the scene: some view on the canvas is Lit (the editor view in Lit view, or the camera view, shown in the
 * camera and split layouts, which is always Lit), or a camera's Auto has asked for them to meter with (`meterLights`). Scene lights, the Lit
 * ground and shadows exist while this holds; the editor view in Layout view does not see them (they are on `LIT_LAYER`).
 */
export function useLitSomewhere(): boolean {
  return useEditorStore(litSomewhere)
}

/** The same, read once (for code outside React). */
export function litSomewhere(s: { viewMode: string; viewLayout: string; meterLights?: boolean } = useEditorStore.getState()): boolean {
  return s.viewMode === 'lit' || s.viewLayout !== 'editor' || s.meterLights === true
}

let mounted = false

/**
 * True once the lights `litSomewhere` asks for are in the scene graph: set by `LitSceneMarker`, which is mounted with them, in the same commit
 * (its layout effect runs after every light of that commit is added). Between the editor state asking for the lights and that commit, a
 * reading of the camera view would be of an unlit scene.
 */
export function litSceneMounted(): boolean {
  return mounted
}

/** Mounted (inside the canvas) exactly while `useLitSomewhere()` holds; marks the lights as in the scene. */
export function LitSceneMarker() {
  useLayoutEffect(() => {
    mounted = true
    return () => {
      mounted = false
    }
  }, [])
  return null
}
