import { useEditorStore } from '../../store/editorStore'

/**
 * True when some view on the canvas is Lit: the editor view in Lit view, or the camera view (shown in the camera and split layouts), which
 * is always Lit. Scene lights, the Lit ground and shadows exist while this holds; the editor view in Layout view does not see them (they are
 * on `LIT_LAYER`).
 */
export function useLitSomewhere(): boolean {
  return useEditorStore(litSomewhere)
}

/** The same, read once (for code outside React). */
export function litSomewhere(s: { viewMode: string; viewLayout: string } = useEditorStore.getState()): boolean {
  return s.viewMode === 'lit' || s.viewLayout !== 'editor'
}
