import { createEmptyScene, createModel } from '../../core/schema/factory'
import { addAsset, addNode } from '../../core/scene/edit'
import { serializeScene } from '../../core/schema/parse'
import type { SceneDocument } from '../../core/schema/types'

/** Test helper: a scene with one model node per asset id. */
export function sceneWith(title: string, assetIds: string[]): SceneDocument {
  const doc = createEmptyScene(title, 1)
  for (const id of assetIds) {
    addAsset(doc, { id, kind: 'model', name: id.slice(0, 4), ext: 'glb', bytes: 1 })
    addNode(doc, createModel(id, `Model ${id.slice(0, 4)}`))
  }
  return doc
}

export const sceneTextWith = (title: string, assetIds: string[]) => serializeScene(sceneWith(title, assetIds))
