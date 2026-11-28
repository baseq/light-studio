import { useEffect, useRef } from 'react'
import { bindGestureInput } from './gestureInput'

/**
 * Native colour picker. `input` fires on every drag inside the picker and `change` once when it
 * closes, so the colour previews live and the whole pick is one history entry (a store gesture).
 * The input element is never replaced (no `key`): the listeners below live on it for its lifetime.
 */
export function ColourField({ label = 'Colour', value, disabled, onCommit }: { label?: string; value: string; disabled: boolean; onCommit: (v: string) => void }) {
  const ref = useRef<HTMLInputElement>(null)
  const commitRef = useRef(onCommit)
  useEffect(() => {
    commitRef.current = onCommit
  })
  // Show the document's colour (another node selected, undo, redo) without remounting the input.
  useEffect(() => {
    const el = ref.current
    if (el && el.value !== value) el.value = value
  }, [value])
  useEffect(() => {
    const el = ref.current
    if (!el) return
    return bindGestureInput(el, (v) => commitRef.current(v))
  }, [])
  return <input ref={ref} type="color" aria-label={label} disabled={disabled} defaultValue={value} className="h-11 w-16 rounded-md border border-input bg-background p-1 disabled:opacity-40" />
}
