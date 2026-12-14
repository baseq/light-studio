import { useEffect, useRef, useState } from 'react'
import { parseFiniteNumber } from '../core/validate'
import { bindGestureInput } from './gestureInput'
import { NumberField } from './NumberField'

type Scale = 'linear' | 'log'

const RANGE_STEPS = 1000 // log scale: the range input runs 0..1 in this many steps

/** Range-input position (0 to 1) to the real value on a log scale between `min` and `max`. */
export function positionToValue(position: number, min: number, max: number): number {
  const p = Math.min(1, Math.max(0, position))
  return min * Math.pow(max / min, p)
}

export function valueToPosition(value: number, min: number, max: number): number {
  const v = Math.min(max, Math.max(min, value))
  return Math.log(v / min) / Math.log(max / min)
}

const decimals = (step: number): number => {
  const [mantissa = '', exp] = String(step).split('e')
  const fraction = (mantissa.split('.')[1] ?? '').length
  return Math.max(0, fraction - Number(exp ?? 0))
}

type Range = { min: number; max: number; step: number; scale: Scale }

/** Clamps to the range and snaps: to `step` when linear, to 3 significant figures when log (dragged values only; see `parse`). */
function normalise(v: number, { min, max, step, scale }: Range): number {
  const clamped = Math.min(max, Math.max(min, v))
  const snapped = scale === 'log' ? Number(clamped.toPrecision(3)) : Number((Math.round((clamped - min) / step) * step + min).toFixed(decimals(step)))
  return Math.min(max, Math.max(min, snapped))
}

/** The value a range input position stands for. */
function fromRangeValue(raw: string, r: Range): number {
  const n = Number(raw)
  return normalise(r.scale === 'log' ? positionToValue(n, r.min, r.max) : n, r)
}

const toRangeValue = (value: number, r: Range): string => String(r.scale === 'log' ? valueToPosition(value, r.min, r.max) : value)

/**
 * A range input and a number field showing one value. It does not touch the document: `onChange` gets each
 * previewed value inside the store gesture that `bindGestureInput` opens (so a drag is one history entry),
 * and each value typed into the number field (one entry per commit). The range input is named `label`, the number field
 * `fieldLabel` (`<label> value` by default). `label` is also shown above the range (final review I3), unless `caption` is false, for a
 * caller that already captions the field (the bounds' Width, Depth and Height, Position's X, Y and Z, a titled row).
 */
export function SliderField(props: {
  label: string
  value: number
  min: number
  max: number
  step: number
  unit?: string
  disabled?: boolean
  scale?: Scale
  /** A typed value is kept exactly (within the range) instead of snapping to `step`; a drag still snaps. */
  exactTyped?: boolean
  /** The number field's accessible name (default `<label> value`). */
  fieldLabel?: string
  /** How the number field shows the value (its default: up to 3 decimals). */
  format?: (n: number) => string
  /** A typed value outside the range is held to it, instead of refused ('max': only one above the range; one below is refused). */
  clampTyped?: boolean | 'max'
  /** False: a drag only calls `onChange` (no document gesture), for a field that edits no document (a dialog's). */
  gestures?: boolean
  /** False: `label` is not shown (the caller captions the field itself). Default true. */
  caption?: boolean
  /** The note when a typed value is held at the range's edge (`clampTyped`), given it as shown (UX review m10). */
  heldNote?: (shown: string) => string
  /** While a drag is open: a note on the change from the value it began at to the value now (named `<label> change`). */
  dragNote?: (from: number, now: number) => string
  onChange(value: number): void
}) {
  const { label, value, min, max, step, unit, disabled, scale = 'linear', exactTyped = false, clampTyped = false, gestures = true, caption = true } = props
  if (import.meta.env.DEV && scale === 'log' && !(min > 0)) throw new Error(`SliderField "${label}": a log scale needs min > 0, got ${min}`)
  const range: Range = { min, max, step, scale }
  const ref = useRef<HTMLInputElement>(null)
  const latest = useRef({ range, onChange: props.onChange, value })
  useEffect(() => {
    latest.current = { range, onChange: props.onChange, value }
  })
  const [dragFrom, setDragFrom] = useState<number | null>(null)
  // Show the document's value (typed in the number field, undo, another node) without replacing the input.
  // While dragging, the range already stands for this value; moving the thumb to it would make it jitter.
  useEffect(() => {
    const el = ref.current
    if (el && fromRangeValue(el.value, range) !== value) el.value = toRangeValue(value, range)
  })
  useEffect(() => {
    const el = ref.current
    if (!el) return undefined
    const onValue = (raw: string) => latest.current.onChange(fromRangeValue(raw, latest.current.range))
    if (gestures) return bindGestureInput(el, onValue, { onBegin: () => setDragFrom(latest.current.value), onEnd: () => setDragFrom(null) })
    const onInput = () => onValue(el.value)
    el.addEventListener('input', onInput)
    return () => el.removeEventListener('input', onInput)
  }, [gestures])

  // A typed value is kept as typed on a log scale (3 significant figures is only how a drag position is shown); a linear field snaps to its step.
  const parse = (text: string): number | null => {
    const parsed = parseFiniteNumber(text)
    const n = parsed === null || !clampTyped ? parsed : clampTyped === 'max' ? Math.min(max, parsed) : Math.min(max, Math.max(min, parsed))
    if (n === null || n < min || n > max) return null
    return scale === 'log' || exactTyped ? n : normalise(n, range)
  }

  // Top-aligned: a note under the number grows the row, and must not move the slider (old minor E8).
  const field = (
    <div className="flex items-start gap-2">
      <input
        ref={ref}
        type="range"
        aria-label={label}
        disabled={disabled}
        min={scale === 'log' ? 0 : min}
        max={scale === 'log' ? 1 : max}
        step={scale === 'log' ? 1 / RANGE_STEPS : step}
        defaultValue={toRangeValue(value, range)}
        className="h-11 min-w-0 flex-1 touch-none disabled:opacity-40"
      />
      <div className="w-28 shrink-0">
        <NumberField label={props.fieldLabel ?? `${label} value`} value={value} parse={parse} unit={unit} disabled={disabled} format={props.format} limits={{ min, max }} heldNote={props.heldNote} onCommit={props.onChange} />
      </div>
    </div>
  )
  const note =
    props.dragNote && dragFrom !== null ? (
      <output aria-label={`${label} change`} className="text-xs tabular-nums text-muted-foreground">
        {props.dragNote(dragFrom, value)}
      </output>
    ) : null
  // With a drag note the wrapper is always there: swapping the root mid-drag would replace the range input and drop its listeners.
  if (!caption)
    return props.dragNote ? (
      <div className="flex min-w-0 flex-col">
        {field}
        {note}
      </div>
    ) : (
      field
    )
  // The caption is what a sighted user reads; the range and the number field are named by their own labels (so it is hidden from them).
  return (
    <div className="flex min-w-0 flex-col">
      <span data-slot="slider-caption" className="text-xs font-medium text-muted-foreground" aria-hidden="true">
        {label}
      </span>
      {field}
      {note}
    </div>
  )
}
