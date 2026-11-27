import type { KeyboardEvent, ReactNode } from 'react'
import { useEditorStore, type EditorProjection, type Stage } from '../../store/editorStore'
import { Button } from '../components/ui/button'
import { cn } from '../lib/utils'

/** The look of every floating group on the stage screen: a rounded bar over the scene, legible on any background. */
export const FLOATING = 'pointer-events-auto flex items-center gap-1 rounded-full border border-border bg-card/90 p-1 shadow-md backdrop-blur-sm'

const STAGES: [Stage, string][] = [
  ['set', 'Set'],
  ['light', 'Light'],
  ['camera', 'Camera'],
]

/** The Plan view arrives in M3 Task 3; until then its radio is disabled with this reason shown. */
export const PLAN_AVAILABLE = false
export const PLAN_REASON = 'Coming in this milestone'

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

/**
 * The Plan / 3D switch, top right. Until the plan view exists the 3D view is what is shown (whatever the stage remembers), and "Plan" is
 * disabled with its reason (`reason`, rendered by the caller where there is room, under the id `reasonId`).
 */
export function ViewSwitch({ reasonId }: { reasonId: string }) {
  const projection = useEditorStore((s) => s.editorProjection)
  const shown: EditorProjection = PLAN_AVAILABLE ? projection : 'perspective'
  return (
    <RadioBar
      label="View"
      choices={[
        { value: 'plan', label: 'Plan', disabled: !PLAN_AVAILABLE, describedBy: PLAN_AVAILABLE ? undefined : reasonId },
        { value: 'perspective', label: '3D' },
      ]}
      value={shown}
      onChange={(p) => useEditorStore.getState().setEditorProjection(p)}
    />
  )
}

/** The visible reason "Plan" is disabled, as a small caption over the scene. */
export function PlanReason({ id, className }: { id: string; className?: string }): ReactNode {
  if (PLAN_AVAILABLE) return null
  return (
    <span id={id} className={cn('pointer-events-auto whitespace-nowrap rounded-full bg-card/90 px-2 py-0.5 text-xs text-muted-foreground shadow-sm', className)}>
      {PLAN_REASON}
    </span>
  )
}
