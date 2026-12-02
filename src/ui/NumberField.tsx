import { useState } from 'react'
import { cn } from './lib/utils'

const defaultFormat = (n: number): string => String(Math.round(n * 1000) / 1000 + 0) // up to 3 decimals, never "-0"

/** Shown to at most `places` decimals (live-fields design, rule 2), never "-0": metres to 2 (1 cm), degrees to 1. */
export const toPlaces = (places: number) => (n: number): string => String(Math.round(n * 10 ** places) / 10 ** places + 0)
export const metresShown = toPlaces(2)
export const degreesShown = toPlaces(1)

export function NumberField(props: {
  label: string
  value: number
  parse: (text: string) => number | null
  onCommit: (value: number) => void
  unit?: string
  disabled?: boolean
  /** How the value is shown (up to 3 decimals by default). Leaving the shown text unchanged commits nothing, so a rounded value is kept. */
  format?: (n: number) => string
}) {
  const { label, value, parse, onCommit, unit, disabled, format = defaultFormat } = props
  const [text, setText] = useState(format(value))
  const [seen, setSeen] = useState(value)
  // Follow the value when it changes from outside (undo, gizmo, another field).
  if (seen !== value) {
    setSeen(value)
    setText(format(value))
  }

  const commit = () => {
    const shown = format(value)
    const parsed = text === shown ? null : parse(text)
    if (parsed !== null && parsed !== value) onCommit(parsed)
    setText(shown) // a committed value arrives through `value`; anything else reverts
  }

  return (
    <label className="flex items-center gap-1">
      <input
        aria-label={label}
        inputMode="decimal"
        disabled={disabled}
        value={text}
        onChange={(e) => setText(e.target.value)}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
        }}
        className={cn('h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm tabular-nums disabled:opacity-40')}
      />
      {unit && <span className="w-4 text-xs text-muted-foreground">{unit}</span>}
    </label>
  )
}
