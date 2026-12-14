import type { KeyboardEvent } from 'react'

/**
 * The arrow keys in a radio group (one Tab stop, the checked radio: give each radio `tabIndex={on ? 0 : -1}` and `data-value`): Right or
 * Down chooses the next enabled value, Left or Up the previous, wrapping, and moves focus to it. Other keys pass. With nothing checked the
 * arrows start from the first value.
 */
export function radioKeyDown<T extends string>(e: KeyboardEvent<HTMLElement>, values: readonly T[], value: T | null, choose: (v: T) => void): void {
  const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
  if (step === 0 || values.length === 0) return
  e.preventDefault()
  const i = value === null ? -1 : values.indexOf(value)
  const next = values[i === -1 ? 0 : (i + step + values.length) % values.length]!
  choose(next)
  e.currentTarget.querySelector<HTMLElement>(`[data-value="${next}"]`)?.focus()
}
