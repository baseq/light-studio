import { useEffect } from 'react'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore, type Stage } from '../store/editorStore'
import { deleteSelected, duplicateSelected } from './actions'
import { isModalOpen } from './Modal'

/** Input types that take no typed text: a slider, a checkbox, a radio, a colour well or a button keeps the shortcuts working. */
const NON_TEXT_INPUTS = new Set(['range', 'checkbox', 'radio', 'color', 'button', 'submit', 'reset', 'image', 'file'])

/** True when the key belongs to a field the user types into: a text-entry input, a textarea, a select or editable content. */
function typingInField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  if (target instanceof HTMLInputElement) return !NON_TEXT_INPUTS.has(target.type)
  if (target instanceof HTMLTextAreaElement || target instanceof HTMLSelectElement) return true
  return target.isContentEditable || target.closest('[contenteditable]:not([contenteditable="false"])') !== null
}

/** The stage keys. */
const STAGE_KEYS: Record<string, Stage> = { '1': 'set', '2': 'light', '3': 'camera' }

/**
 * Keyboard shortcuts. Ignored while a text field has focus or a modal dialog is open. The keys 1, 2 and 3 choose the Set, Light and
 * Camera stages, except while a menu is open.
 */
export function useShortcuts(): void {
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (typingInField(e.target) || isModalOpen()) return
      const editor = useEditorStore.getState()
      const doc = useDocumentStore.getState()
      const mod = e.ctrlKey || e.metaKey
      const key = e.key.toLowerCase()
      if (mod) {
        if (key === 'z') {
          if (e.shiftKey) doc.redo()
          else doc.undo()
        } else if (key === 'd') duplicateSelected()
        else return
        e.preventDefault()
        return
      }
      if (e.altKey) return
      // A light or a camera has no Scale tool and a sun no Rotate tool (their object rings offer none): those keys do nothing for them.
      const id = editor.selectedId
      const selected = id !== null && Object.hasOwn(doc.doc.nodes, id) ? doc.doc.nodes[id] : undefined
      const light = selected?.kind === 'light'
      // A wall is shaped by its corners: neither scaled nor turned.
      const wall = selected?.kind === 'wall'
      const unscalable = light || wall || selected?.kind === 'camera' || selected?.kind === 'board' || selected?.kind === 'frame'
      const sun = light && selected.lightType === 'sun'
      if (key === 'w') editor.setGizmoMode('translate')
      else if (key === 'e') {
        if (!sun && !wall) editor.setGizmoMode('rotate')
      } else if (key === 'r') {
        if (!unscalable) editor.setGizmoMode('scale')
      }
      else if (key === 'delete' || key === 'backspace') deleteSelected()
      else if (key === 'escape') {
        // Escape also leaves wall mode (desktop).
        if (editor.wallMode) editor.setWallMode(false)
        editor.select(null)
      }
      // Not while a menu (Options, a ring) is open: its items belong to the stage it opened on (old minor D6).
      else if (Object.hasOwn(STAGE_KEYS, key)) {
        if (document.querySelector('[role="menu"]') === null) editor.setStage(STAGE_KEYS[key]!)
      }
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
