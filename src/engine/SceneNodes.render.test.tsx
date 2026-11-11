;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { addNode, setTransform } from '../core/scene/edit'
import { createEmptyScene, createProp } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { SceneNodes } from './SceneNodes'

const renders = vi.hoisted(() => new Map<string, number>())
vi.mock('./PropMesh', () => ({
  PropMesh: ({ node }: { node: { id: string } }) => {
    renders.set(node.id, (renders.get(node.id) ?? 0) + 1)
    return <mesh />
  },
}))

it('editing one node does not re-render an unrelated sibling', async () => {
  const store = useDocumentStore.getState()
  store.load(createEmptyScene('t', 0))
  store.apply((d) => {
    addNode(d, { ...createProp('box', 'A'), id: 'A' })
    addNode(d, { ...createProp('box', 'B'), id: 'B' })
  })
  const r = await ReactThreeTestRenderer.create(<SceneNodes />)
  expect(renders.get('A')).toBe(1)
  expect(renders.get('B')).toBe(1)
  const t = { position: { x: 3, y: 0, z: 0 }, rotation: { x: 0, y: 0, z: 0, w: 1 }, scale: { x: 1, y: 1, z: 1 } }
  await ReactThreeTestRenderer.act(async () => store.apply((d) => setTransform(d, null, 'A', t)))
  expect(renders.get('A')).toBe(2)
  expect(renders.get('B')).toBe(1)
  await r.unmount()
})
