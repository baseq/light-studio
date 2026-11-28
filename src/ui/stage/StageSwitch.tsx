import type { KeyboardEvent } from 'react'
import { useEditorStore, type Stage } from '../../store/editorStore'
import { Button } from '../components/ui/button'

/** The look of every floating group on the stage screen: a rounded bar over the scene, legible on any background. */
export const FLOATING = 'pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-card/90 p-1 shadow-md backdrop-blur-sm'

const STAGES: [Stage, string][] = [
  ['set', 'Set'],
  ['light', 'Light'],
  ['camera', 'Camera'],
]

type Choice<T> = { value: T; label: string; disabled?: boolean; describedBy?: string }

/**
 * A row of radios in a floating bar: a `radiogroup` named `label`, one tab stop (the checked radio), arrow keys moving the choice along
 * the enabled radios.
 */
function RadioBar<T extends string>({ label, choices, value, onChange }: { label: string; choices: Choice<T>[]; value: T; onChange(v: T): void }) {
  const enabled = choices.filter((c) => !c.disabled)
  const onKeyDown = (e: KeyboardEvent) => {
    const step = e.key === 'ArrowRight' || e.key === 'ArrowDown' ? 1 : e.key === 'ArrowLeft' || e.key === 'ArrowUp' ? -1 : 0
    if (step === 0 || enabled.length === 0) return
    e.preventDefault()
    const i = enabled.findIndex((c) => c.value === value)
    const next = enabled[(i + step + enabled.length) % enabled.length]!
    onChange(next.value)
    e.currentTarget.querySelector<HTMLElement>(`[data-value="${next.value}"]`)?.focus()
  }
  return (
    <div role="radiogroup" aria-label={label} className={FLOATING} onKeyDown={onKeyDown}>
      {choices.map((c) => {
        const on = c.value === value
        return (
          <Button
            key={c.value}
            role="radio"
            aria-checked={on}
            aria-describedby={c.describedBy}
            data-value={c.value}
            tabIndex={on ? 0 : -1}
            disabled={c.disabled}
            variant={on ? 'active' : 'ghost'}
            className="rounded-full px-4"
            onClick={() => onChange(c.value)}
          >
            {c.label}
          </Button>
        )
      })}
    </div>
  )
}

/** The stage switch, top centre: Set · Light · Camera. Switching changes neither the scene nor the selection. */
export function StageSwitch() {
  const stage = useEditorStore((s) => s.stage)
  return <RadioBar label="Stage" choices={STAGES.map(([value, label]) => ({ value, label }))} value={stage} onChange={(s) => useEditorStore.getState().setStage(s)} />
}

/** The Plan / 3D switch, top right: how the editor view shows the scene (each stage remembers its own choice for the session). */
export function ViewSwitch() {
  const projection = useEditorStore((s) => s.editorProjection)
  return (
    <RadioBar
      label="View"
      choices={[
        { value: 'plan', label: 'Plan' },
        { value: 'perspective', label: '3D' },
      ]}
      value={projection}
      onChange={(p) => useEditorStore.getState().setEditorProjection(p)}
    />
  )
}
