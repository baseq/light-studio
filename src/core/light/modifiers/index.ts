import { z } from 'zod'
import { SoftboxSchema, softboxDefaultsFor } from './softbox'

/**
 * Modifiers fitted to a lamp (design: docs/superpowers/specs/2026-12-11-light-modifiers-softbox-design.md): a union by `kind`, extended by
 * adding members. Only the soft box exists now. Imports nothing from src/core/schema/types.ts, which imports `ModifierSchema` from here.
 */
export const ModifierSchema = z.discriminatedUnion('kind', [SoftboxSchema])
export type Modifier = z.infer<typeof ModifierSchema>
export type ModifierKind = Modifier['kind']

export const MODIFIER_KINDS = ['softbox'] as const satisfies readonly ModifierKind[]

export const MODIFIER_LABELS: Record<ModifierKind, string> = { softbox: 'Soft box' }

/** A new modifier of `kind`, at its defaults (a fresh copy). */
export function defaultModifier(kind: ModifierKind): Modifier {
  switch (kind) {
    case 'softbox':
      return softboxDefaultsFor('rectangle')
  }
}
