import { addNode, addShot, reparent, updateNode } from '../core/scene/edit'
import { createEmptyScene, createLight, createProp } from '../core/schema/factory'
import type { LightNode, SceneDocument, PlacedNode } from '../core/schema/types'
import { resolvedLights, shadowCasterIdsOf } from './shadowCasters'

function scene(): SceneDocument {
  const doc = createEmptyScene('t', 0)
  addNode(doc, { ...createProp('box', 'parent'), id: 'parent' })
  addNode(doc, { ...createProp('box', 'grand'), id: 'grand' })
  reparent(doc, 'grand', 'parent', (doc.nodes.grand as PlacedNode).transform)
  return doc
}

const addSpot = (doc: SceneDocument, id: string, parentId: string | null = null) => {
  addNode(doc, { ...createLight('spot', id), id })
  if (parentId) reparent(doc, id, parentId, (doc.nodes[id] as PlacedNode).transform)
}

it('a light under a hidden parent is not visible and takes no slot', () => {
  const doc = scene()
  addSpot(doc, 'a', 'grand')
  for (const id of ['b', 'c', 'd', 'e']) addSpot(doc, id)
  updateNode(doc, null, 'parent', { visible: false })
  expect(resolvedLights(doc, null).find((l) => l.id === 'a')?.visible).toBe(false)
  expect(shadowCasterIdsOf(doc, null)).toEqual(['b', 'c', 'd', 'e'])
  updateNode(doc, null, 'parent', { visible: true })
  expect(shadowCasterIdsOf(doc, null)).toEqual(['a', 'b', 'c', 'd'])
})

it('uses the shot\'s visibility of the parent chain', () => {
  const doc = scene()
  addSpot(doc, 'a', 'grand')
  addShot(doc, { id: 's', name: 'S', notes: '', cameraId: null, overrides: {} }, null)
  updateNode(doc, 's', 'parent', { visible: false })
  expect(shadowCasterIdsOf(doc, null)).toEqual(['a'])
  expect(shadowCasterIdsOf(doc, 's')).toEqual([])
})

it('leaves a visible light as it is', () => {
  const doc = scene()
  addSpot(doc, 'a')
  expect((resolvedLights(doc, null)[0] as LightNode).visible).toBe(true)
})
