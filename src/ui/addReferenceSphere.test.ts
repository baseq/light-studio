import { createEmptyScene } from '../core/schema/factory'
import type { PropNode } from '../core/schema/types'
import type { Box } from '../core/scene/placement'
import type { CameraPose } from '../engine/cameraPose'
import { useDocumentStore } from '../store/documentStore'
import { EDITOR_DEFAULTS, useEditorStore } from '../store/editorStore'
import { addReferenceSphere } from './actions'

const camera = vi.hoisted(() => ({ pose: null as CameraPose | null }))
vi.mock('../engine/cameraPose', () => ({ getCameraPose: () => camera.pose }))
/** Stands in for the editor camera the canvas would register. */
const setCameraPoseForTest = (pose: Omit<CameraPose, 'rotation' | 'target'> | null) => {
  camera.pose = pose && { ...pose, rotation: { x: 0, y: 0, z: 0, w: 1 }, target: { x: 0, y: 0, z: 0 } }
}
const obstacles = vi.hoisted(() => ({ boxes: null as Box[] | null }))
vi.mock('../engine/obstacleBoxes', () => ({ getObstacleBoxes: () => obstacles.boxes }))

const S = () => useDocumentStore.getState()
const props = () => Object.values(S().doc.nodes).filter((n): n is PropNode => n.kind === 'prop')

beforeEach(() => {
  S().setReadOnly(false)
  S().load(createEmptyScene('t', 0))
  useEditorStore.setState({ ...EDITOR_DEFAULTS })
})
afterEach(() => {
  setCameraPoseForTest(null)
  obstacles.boxes = null
})

it('adds a 25 cm chrome ball resting on the floor where the camera looks, selects it, in one undo step', () => {
  // From (0, 2, 6) looking at (0, 0, 3): the view ray meets the floor at (0, 0, 3).
  const len = Math.hypot(2, 3)
  setCameraPoseForTest({ position: { x: 0, y: 2, z: 6 }, direction: { x: 0, y: -2 / len, z: -3 / len } })
  addReferenceSphere('chrome')
  const [ball] = props()
  expect(ball).toMatchObject({ name: 'Chrome ball 1', shape: 'sphere', surface: 'chrome' })
  expect(ball!.transform.scale).toEqual({ x: 0.25, y: 0.25, z: 0.25 })
  const p = ball!.transform.position
  expect(p.x).toBeCloseTo(0, 9)
  expect(p.y).toBeCloseTo(0.125, 9)
  expect(p.z).toBeCloseTo(3, 9)
  expect(useEditorStore.getState().selectedId).toBe(ball!.id)
  S().undo()
  expect(props()).toHaveLength(0)
})

it('rests the ball on the floor 3 m ahead when the camera looks level, and numbers the balls', () => {
  setCameraPoseForTest({ position: { x: 1, y: 1, z: 0 }, direction: { x: 0, y: 0, z: -1 } })
  addReferenceSphere('grey18')
  addReferenceSphere('grey18')
  const balls = props()
  expect(balls.map((b) => b.name)).toEqual(['Grey ball 1', 'Grey ball 2'])
  expect(balls[0]).toMatchObject({ surface: 'grey18' })
  expect(balls[0]!.transform.position).toEqual({ x: 1, y: 0.125, z: -3 })
})

it('rests the ball at the origin when there is no camera', () => {
  addReferenceSphere('grey18')
  expect(props()[0]!.transform.position).toEqual({ x: 0, y: 0.125, z: 0 })
})

it('moves the ball toward the camera, out of an object standing where the camera looks', () => {
  // The default camera at (4, 3, 6) looking at the origin, where a 1 m box stands.
  const len = Math.hypot(4, 3, 6)
  setCameraPoseForTest({ position: { x: 4, y: 3, z: 6 }, direction: { x: -4 / len, y: -3 / len, z: -6 / len } })
  obstacles.boxes = [{ min: { x: -0.5, y: 0, z: -0.5 }, max: { x: 0.5, y: 1, z: 0.5 } }]
  addReferenceSphere('grey18')
  const p = props()[0]!.transform.position
  expect(p.y).toBeCloseTo(0.125, 9)
  // Four 0.25 m steps along (4, 6) / |(4, 6)|: the first that clears the box by 0.1 m.
  expect(p.x).toBeCloseTo((1 * 4) / Math.hypot(4, 6), 9)
  expect(p.z).toBeCloseTo((1 * 6) / Math.hypot(4, 6), 9)
  S().undo()
  expect(props()).toHaveLength(0) // still one undo step
})
