import { useShallow } from 'zustand/react/shallow'
import { shadowCasterIds } from '../core/light/photometry'
import { applyOverride } from '../core/scene/resolve'
import type { LightNode, SceneDocument } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { liveShotId } from '../store/resolvedNode'

/** Every light of the scene as seen in the shot (null: the base scene), in document order. */
export function resolvedLights(doc: SceneDocument, shotId: string | null): LightNode[] {
  const live = liveShotId(doc, shotId)
  const overrides = live === null ? undefined : doc.shots[live]?.overrides
  const out: LightNode[] = []
  for (const id of doc.nodeOrder) {
    const node = Object.hasOwn(doc.nodes, id) ? doc.nodes[id] : undefined
    if (node?.kind !== 'light') continue
    const resolved = applyOverride(node, overrides && Object.hasOwn(overrides, id) ? overrides[id] : undefined)
    if (resolved.kind === 'light') out.push(resolved)
  }
  return out
}

/** The ids of the lights that cast shadows in the shot: the one place that decides, for the renderer and the inspector alike. */
export function shadowCasterIdsOf(doc: SceneDocument, shotId: string | null): string[] {
  return shadowCasterIds(resolvedLights(doc, shotId))
}

/** `shadowCasterIdsOf` for the active shot, as a live value that keeps its identity until the ids change. */
export function useShadowCasterIds(): string[] {
  const shotId = useEditorStore((s) => s.activeShotId)
  return useDocumentStore(useShallow((s) => shadowCasterIdsOf(s.doc, shotId)))
}

/** How many lights other than `id` cast shadows in the shot: four means `id` cannot be one more. */
export function otherShadowCasterCount(doc: SceneDocument, shotId: string | null, id: string): number {
  return shadowCasterIds(resolvedLights(doc, shotId).filter((l) => l.id !== id)).length
}
