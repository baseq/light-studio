;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import ReactThreeTestRenderer from '@react-three/test-renderer'
import { addNode } from '../core/scene/edit'
import { createEmptyScene, createLight, createProp, createWall } from '../core/schema/factory'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { getObstacleBoxes, ObstacleBoxesRegistrar } from './obstacleBoxes'
import { SceneNodes } from './SceneNodes'

const S = () => useDocumentStore.getState()
const round = (b: { min: { x: number; y: number; z: number }; max: { x: number; y: number; z: number } }) =>
  [b.min.x, b.min.y, b.min.z, b.max.x, b.max.y, b.max.z].map((v) => Math.round(v * 1e6) / 1e6 + 0)

beforeEach(() => {
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
  S().load(createEmptyScene('t', 0))
})

it('is null without a canvas', () => {
  expect(getObstacleBoxes()).toBeNull()
})

it('gives the world boxes of the visible props, without hidden ones, lights or their helpers', async () => {
  S().apply((d) => {
    addNode(d, { ...createProp('box', 'Box'), id: 'B' }) // 1 m box resting on the floor at the origin
    const ball = createProp('sphere', 'Ball')
    addNode(d, { ...ball, id: 'S', transform: { ...ball.transform, position: { x: 3, y: 1, z: 0 }, scale: { x: 0.5, y: 0.5, z: 0.5 } } })
    addNode(d, { ...createProp('box', 'Hidden'), id: 'H', visible: false })
    addNode(d, { ...createLight('point', 'Bulb'), id: 'L' })
  })
  const r = await ReactThreeTestRenderer.create(
    <>
      <SceneNodes />
      <ObstacleBoxesRegistrar />
    </>,
  )
  const boxes = getObstacleBoxes()!
  expect(boxes.map(round)).toEqual([
    [-0.5, 0, -0.5, 0.5, 1, 0.5],
    [2.75, 0.75, -0.25, 3.25, 1.25, 0.25],
  ])
  await r.unmount()
  expect(getObstacleBoxes()).toBeNull()
})

it('gives a wall’s world box too, marked as a wall (a new light is not aimed at one); props and models are marked as such', async () => {
  S().apply((d) => {
    addNode(d, { ...createProp('box', 'Box'), id: 'B' })
    addNode(d, { ...createWall({ x: 1, z: 2 }, { x: 4, z: 2 }, 'Wall 1')!, id: 'W' })
  })
  const r = await ReactThreeTestRenderer.create(
    <>
      <SceneNodes />
      <ObstacleBoxesRegistrar />
    </>,
  )
  const boxes = getObstacleBoxes()!
  expect(boxes.map((b) => b.kind)).toEqual(['prop', 'wall'])
  expect(round(boxes[1]!)).toEqual([1, 0, 1.95, 4, 2.5, 2.05])
  await r.unmount()
})
