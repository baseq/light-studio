import { useMemo } from 'react'
import { applyOverride } from '../core/scene/resolve'
import type { SceneDocument, SceneNode } from '../core/schema/types'
import { useDocumentStore } from './documentStore'
import { useEditorStore } from './editorStore'

/** `shotId` if that shot exists in `doc`, else null (the base scene). */
export function liveShotId(doc: SceneDocument, shotId: string | null): string | null {
  return shotId !== null && Object.hasOwn(doc.shots, shotId) ? shotId : null
}

/** The shot edits should target now: the active shot while it still exists, else null (the base scene). */
export function activeShot(): string | null {
  return liveShotId(useDocumentStore.getState().doc, useEditorStore.getState().activeShotId)
}

/**
 * The active shot as a hook: a component that reads `activeShot()` inside a store selector does not render again when the shot changes
 * (old minor D2); one that takes the shot from here does, and its selectors see the new shot.
 */
export function useActiveShot(): string | null {
  const activeShotId = useEditorStore((s) => s.activeShotId)
  return useDocumentStore((s) => liveShotId(s.doc, activeShotId))
}

/**
 * The node as seen in the active shot. The base node and its override are selected separately
 * (both keep their identity until edited) and merged in a memo, so the snapshot is stable.
 * An unknown active shot falls back to the base node.
 */
export function useResolvedNode(id: string): SceneNode | undefined {
  const activeShotId = useEditorStore((s) => s.activeShotId)
  const base = useDocumentStore((s) => (Object.hasOwn(s.doc.nodes, id) ? s.doc.nodes[id] : undefined))
  const override = useDocumentStore((s) => {
    const shotId = liveShotId(s.doc, activeShotId)
    const overrides = shotId === null ? undefined : s.doc.shots[shotId]?.overrides
    return overrides && Object.hasOwn(overrides, id) ? overrides[id] : undefined
  })
  return useMemo(() => (base ? applyOverride(base, override) : undefined), [base, override])
}
