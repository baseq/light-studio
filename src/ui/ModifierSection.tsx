import { useState } from 'react'
import { MODIFIER_KINDS, MODIFIER_LABELS, type ModifierKind } from '../core/light/modifiers'
import type { LightNode } from '../core/schema/types'
import { addModifier, removeModifier, replaceModifier, resetModifier, setModifier } from './actions'
import { Button } from './components/ui/button'
import { SoftboxSettings } from './SoftboxSettings'

/** The modifier types to pick from (Add modifier, Replace): one button each, named by the type. */
function KindPicker({ readOnly, onPick }: { readOnly: boolean; onPick(kind: ModifierKind): void }) {
  return (
    <div className="flex flex-wrap gap-1">
      {MODIFIER_KINDS.map((kind) => (
        <Button key={kind} aria-label={MODIFIER_LABELS[kind]} disabled={readOnly} onClick={() => onPick(kind)}>
          {MODIFIER_LABELS[kind]}
        </Button>
      ))}
    </div>
  )
}

/**
 * The Modifier section of a monolight's or Fresnel's settings (light modifiers design, "Settings (UX)"). With none: Add modifier, which
 * lists the modifier types. With one: its name, an On toggle, Replace (lists the types; the pick replaces it at its defaults), Reset to
 * defaults, Remove (says what it did, with Undo), then the type's own settings. Each is one undo step, in the active shot. `node` is the
 * lamp as seen in the active shot.
 */
export function ModifierSection({ node, readOnly }: { node: LightNode; readOnly: boolean }) {
  const [picking, setPicking] = useState<'add' | 'replace' | null>(null)
  const modifier = node.modifier
  const id = node.id
  const toggle = (which: 'add' | 'replace') => setPicking((p) => (p === which ? null : which))
  return (
    <div role="group" aria-label="Modifier" className="flex flex-col gap-2 border-t border-border pt-2">
      <span className="text-xs font-medium text-muted-foreground">Modifier</span>
      {modifier === null ? (
        <>
          <Button aria-expanded={picking === 'add'} disabled={readOnly} onClick={() => toggle('add')}>
            Add modifier
          </Button>
          {picking === 'add' && (
            <KindPicker
              readOnly={readOnly}
              onPick={(kind) => {
                setPicking(null)
                addModifier(id, kind)
              }}
            />
          )}
        </>
      ) : (
        <>
          <div className="flex items-center justify-between gap-2">
            <span className="text-sm font-semibold">{MODIFIER_LABELS[modifier.kind]}</span>
            <label className="flex items-center gap-2 text-sm">
              <input type="checkbox" aria-label="Soft box on" disabled={readOnly} checked={modifier.enabled} className="size-11" onChange={(e) => setModifier(id, { enabled: e.target.checked })} />
              On
            </label>
          </div>
          <div className="flex flex-wrap gap-1">
            <Button aria-expanded={picking === 'replace'} disabled={readOnly} onClick={() => toggle('replace')}>
              Replace
            </Button>
            <Button disabled={readOnly} onClick={() => resetModifier(id)}>
              Reset to defaults
            </Button>
            <Button variant="destructive" disabled={readOnly} onClick={() => removeModifier(id)}>
              Remove
            </Button>
          </div>
          {picking === 'replace' && (
            <KindPicker
              readOnly={readOnly}
              onPick={(kind) => {
                setPicking(null)
                replaceModifier(id, kind)
              }}
            />
          )}
          {modifier.kind === 'softbox' && <SoftboxSettings node={node} box={modifier} readOnly={readOnly} />}
        </>
      )}
    </div>
  )
}
