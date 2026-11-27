// @vitest-environment jsdom
import * as THREE from 'three'
import { OrbitControls } from 'three-stdlib'
import { gestureElement } from './gesturePointers'
import { orbitPose, restoreOrbitPose } from './orbitPose'

function pointer(type: string, id: number, x: number, y: number): PointerEvent {
  const e = new PointerEvent(type, { bubbles: true, cancelable: true, pointerId: id, pointerType: 'touch', isPrimary: true, clientX: x, clientY: y, button: type === 'pointermove' ? -1 : 0 })
  Object.defineProperty(e, 'pageX', { value: x })
  Object.defineProperty(e, 'pageY', { value: y })
  return e
}

/** The editor's orbit as EditorOrbitControls makes it: damped, through a stand-in. */
function orbit() {
  document.body.innerHTML = ''
  const canvas = document.createElement('div')
  Object.defineProperty(canvas, 'clientWidth', { value: 800 })
  Object.defineProperty(canvas, 'clientHeight', { value: 600 })
  canvas.getBoundingClientRect = () => ({ x: 0, y: 0, left: 0, top: 0, width: 800, height: 600, right: 800, bottom: 600, toJSON: () => ({}) })
  canvas.releasePointerCapture = () => {}
  document.body.append(canvas)
  const camera = new THREE.PerspectiveCamera(50, 800 / 600, 0.05, 500)
  camera.position.set(4, 3, 6)
  const controls = new OrbitControls(camera)
  controls.enableDamping = true
  controls.maxPolarAngle = Math.PI / 2 - 0.02
  const gesture = gestureElement(canvas, { shared: true, tookUp: () => controls.enabled })
  const detach = gesture.attach()
  controls.connect(gesture.element)
  controls.update()
  return { canvas, camera, controls, detach }
}

it('puts a damped orbit back where it was, and nothing it was given before (a wobble, its damping) moves it afterwards', () => {
  const { canvas, camera, controls, detach } = orbit()
  const before = orbitPose(controls)
  const position = camera.position.clone()
  const quaternion = camera.quaternion.clone()
  canvas.dispatchEvent(pointer('pointerdown', 1, 400, 300))
  canvas.dispatchEvent(pointer('pointermove', 1, 406, 304))
  controls.update()
  canvas.dispatchEvent(pointer('pointermove', 1, 402, 309))
  controls.update()
  expect(camera.position.distanceTo(position)).toBeGreaterThan(1e-3)
  const changes = vi.fn()
  restoreOrbitPose(controls, before)
  canvas.dispatchEvent(pointer('pointerup', 1, 402, 309))
  controls.addEventListener('change', changes)
  for (let i = 0; i < 120; i++) controls.update()
  expect(camera.position.distanceTo(position)).toBeLessThan(1e-9)
  // angleTo goes through acos, good to about 1e-8 rad near zero.
  expect(camera.quaternion.angleTo(quaternion)).toBeLessThan(1e-6)
  expect(controls.target.length()).toBeLessThan(1e-12)
  expect(controls.enableDamping).toBe(true)
  expect(changes).not.toHaveBeenCalled()
  detach()
})

it('puts back a panned target too', () => {
  const { camera, controls, detach } = orbit()
  controls.target.set(1, 0, -2)
  controls.update()
  const before = orbitPose(controls)
  const position = camera.position.clone()
  camera.position.add(new THREE.Vector3(0.3, 0.1, 0))
  controls.target.set(1.3, 0.1, -2)
  restoreOrbitPose(controls, before)
  for (let i = 0; i < 10; i++) controls.update()
  expect(camera.position.distanceTo(position)).toBeLessThan(1e-9)
  expect(controls.target.distanceTo(new THREE.Vector3(1, 0, -2))).toBeLessThan(1e-12)
  detach()
})
