import { useEffect, useId, useState } from 'react'
import { parseFiniteNumber } from '../core/validate'
import { announce } from './announcer'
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
  /** The unit its notes name when `unit` is not given (one only its row title shows: a wall's Thickness, in metres: old minor F2). */
  noteUnit?: string
  disabled?: boolean
  /** How the value is shown (up to 3 decimals by default). Leaving the shown text unchanged commits nothing, so a rounded value is kept. */
  format?: (n: number) => string
  /** The values the field takes: a typed number outside them that `parse` holds at a limit, or refuses, is said so under the field. */
  limits?: { min: number; max: number }
  /** The note for a value held at a limit, given it as shown with its unit ("Kept inside the set: 10 m"). */
  heldNote?: (shown: string) => string
  /** The note for a refused value (`typed`: the number typed, or null), given the kept value as shown; null: the default note. */
  refusedNote?: (typed: number | null, kept: string) => string | null
  /** The id of text that describes the field (a reason it is disabled, shown nearby: old minor E2), read with its note. */
  describedBy?: string
}) {
  const { label, value, parse, onCommit, unit, disabled, format = defaultFormat, limits } = props
  const [text, setText] = useState(format(value))
  const [seen, setSeen] = useState(value)
  // What the field did with the last commit, when it did not take what was typed (UX review m10), and the value it speaks of: gone on
  // typing, or when the value changes to another (Undo, a preset); never by itself, which would move the fields below it under a tap (old
  // minor E8).
  const [note, setNote] = useState<{ text: string; about: number } | null>(null)
  const noteId = useId()
  useEffect(() => {
    if (note === null) return
    // Read out through the page's live region (old minor E1): the note mounts with its text, which many screen readers would not read.
    announce(note.text)
  }, [note])
  // Follow the value when it changes from outside (undo, gizmo, another field).
  if (seen !== value) {
    setSeen(value)
    setText(format(value))
    if (note !== null && note.about !== value) setNote(null)
  }

  const unitSaid = unit ?? props.noteUnit
  const withUnit = (n: number) => `${format(n)}${unitSaid ? ` ${unitSaid}` : ''}`
  /** Why the field did not take `typed` as typed (held at a limit, or refused), or null when it did, or nothing was typed. */
  const noteFor = (typed: string, parsed: number | null): string | null => {
    if (typed.trim() === '') return null
    const n = parseFiniteNumber(typed)
    if (parsed === null) {
      const kept = format(value)
      const own = props.refusedNote?.(n, kept)
      if (own) return own
      if (n === null) return `Type a number · kept ${withUnit(value)}`
      if (limits) return `Takes ${format(limits.min)} to ${withUnit(limits.max)} · kept ${withUnit(value)}`
      return `${format(n)} can’t be used here · kept ${withUnit(value)}`
    }
    if (n === null || !limits || (n <= limits.max && n >= limits.min)) return null
    if (props.heldNote) return props.heldNote(format(parsed))
    return `Held at ${withUnit(parsed)}, the ${n > limits.max ? 'most' : 'least'} it takes`
  }

  const commit = () => {
    const shown = format(value)
    const parsed = text === shown ? null : parse(text)
    if (parsed !== null && parsed !== value) onCommit(parsed)
    // Leaving the field after Return (the iPad's keyboard closing) commits the shown text again: the note stays.
    if (text !== shown) {
      const said = noteFor(text, parsed)
      setNote(said === null ? null : { text: said, about: parsed ?? value })
    }
    setText(shown) // a committed value arrives through `value`; anything else reverts
  }

  const field = (
    <label className="flex items-center gap-1">
      <input
        aria-label={label}
        aria-describedby={[props.describedBy, note !== null ? noteId : null].filter(Boolean).join(' ') || undefined}
        inputMode="decimal"
        disabled={disabled}
        value={text}
        onChange={(e) => {
          setText(e.target.value)
          setNote(null)
        }}
        onBlur={commit}
        onKeyDown={(e) => {
          if (e.key === 'Enter') commit()
        }}
        className={cn('h-11 min-w-0 flex-1 rounded-md border border-input bg-background px-2 text-sm tabular-nums disabled:opacity-40')}
      />
      {unit && <span className="w-4 text-xs text-muted-foreground">{unit}</span>}
    </label>
  )
  // Always the same wrapper: a note appearing must not replace the input (it would lose its focus and text).
  return (
    <div className="flex min-w-0 flex-col gap-0.5">
      {field}
      {note !== null && (
        <p id={noteId} role="status" aria-label={`${label} note`} aria-live="off" className="text-xs text-amber-700 dark:text-amber-400">
          {note.text}
        </p>
      )}
    </div>
  )
}
