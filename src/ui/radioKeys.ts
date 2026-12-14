import type { KeyboardEvent } from 'react'

/**
 * The arrow keys in a radio group (one Tab stop, the checked radio: give each radio `tabIndex={on ? 0 : -1}` and `data-value`): Right or
 * Down chooses the next of `values` (the caller passes only the enabled ones), Left or Up the previous, wrapping, and moves focus to it.
 * Other keys, and arrows with a modifier, pass. With nothing checked the arrows start from the first value.
 */
export function radioKeyDown<T extends string>(e: KeyboardEvent<HTMLElement>, values: readonly T[], value: T | null, choose: (v: T) => void): void {
  // With a modifier the arrow is the browser's or the system's (Alt+Left: back), not the group's.
  if (e.altKey || e.metaKey || e.ctrlKey) return
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
  if (step === 0 || values.length === 0) return
  e.preventDefault()
  const i = value === null ? -1 : values.indexOf(value)
  const next = values[i === -1 ? 0 : (i + step + values.length) % values.length]!
  choose(next)
  e.currentTarget.querySelector<HTMLElement>(`[data-value="${next}"]`)?.focus()
}
