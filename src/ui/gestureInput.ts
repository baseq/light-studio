import { useDocumentStore } from '../store/documentStore'

/**
 * Wires a native input to a store gesture. `input` fires on every step of a drag and previews inside
 * the gesture; `change` commits the final value and ends it (a `change` with no `input` before it still
 * commits); `blur` and the returned cleanup end an open gesture. An empty gesture adds no history entry.
 * The input element is never replaced, so the listeners live on it for its lifetime. `hooks` hear when a gesture opens and ends.
 */
export function bindGestureInput(el: HTMLInputElement, onValue: (value: string) => void, hooks: { onBegin?(): void; onEnd?(): void } = {}): () => void {
  let open = false
  const preview = () => {
    if (!open) {
      open = true
      useDocumentStore.getState().beginGesture()
      hooks.onBegin?.()
    }
    onValue(el.value)
  }
  const end = () => {
    if (!open) return
    open = false
    useDocumentStore.getState().endGesture()
    hooks.onEnd?.()
  }
  const done = () => {
    preview()
    end()
  }
  el.addEventListener('input', preview)
  el.addEventListener('change', done)
  el.addEventListener('blur', end)
  return () => {
    el.removeEventListener('input', preview)
    el.removeEventListener('change', done)
    el.removeEventListener('blur', end)
    end()
  }
}
