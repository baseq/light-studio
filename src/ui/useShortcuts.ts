import { useEffect } from 'react'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { deleteSelected, duplicateSelected } from './actions'
import { isModalOpen } from './Modal'

function typingInField(target: EventTarget | null): boolean {
  if (!(target instanceof HTMLElement)) return false
  return target.isContentEditable || ['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName)
}

/** Keyboard shortcuts. Ignored while a text field has focus or a modal dialog is open. */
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
      if (key === 'w') editor.setGizmoMode('translate')
      else if (key === 'e') editor.setGizmoMode('rotate')
      else if (key === 'r') editor.setGizmoMode('scale')
      else if (key === 'delete' || key === 'backspace') deleteSelected()
      else if (key === 'escape') editor.select(null)
      else return
      e.preventDefault()
    }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [])
}
