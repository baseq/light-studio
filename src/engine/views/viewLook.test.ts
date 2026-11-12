import * as THREE from 'three'
import { applyClay, clayMaterialFor } from '../clay'
import { EDITOR_ONLY } from '../metering'
import { createSavedLook, enterCameraLook, leaveCameraLook, setLitEnvironment } from './viewLook'

function scene() {
  const s = new THREE.Scene()
  const paint = new THREE.MeshStandardMaterial({ color: 'red' })
  const mesh = new THREE.Mesh(new THREE.BoxGeometry(), paint)
  const helper = new THREE.Group()
  helper.userData[EDITOR_ONLY] = true
  helper.add(new THREE.Mesh(new THREE.BoxGeometry(), new THREE.MeshBasicMaterial()))
  const hiddenHelper = new THREE.Group()
  hiddenHelper.userData[EDITOR_ONLY] = true
  hiddenHelper.visible = false
  s.add(mesh, helper, hiddenHelper)
  s.background = new THREE.Color('#1f2328') // the editor view in Layout
  s.environment = null
  return { s, mesh, paint, helper, hiddenHelper }
}

afterEach(() => setLitEnvironment({ environment: null, environmentIntensity: 1, background: new THREE.Color('#222222'), backgroundIntensity: 1 }))

it('puts the Lit environment, real materials and no editor objects on for the camera view, and takes them all off again', () => {
  const { s, mesh, paint, helper, hiddenHelper } = scene()
  const sky = new THREE.Texture()
  setLitEnvironment({ environment: sky, environmentIntensity: 5000, background: sky, backgroundIntensity: 5000 })
  applyClay(mesh, true)
  const saved = createSavedLook()
  enterCameraLook(s, saved)
  expect(s.environment).toBe(sky)
  expect(s.background).toBe(sky)
  expect([s.environmentIntensity, s.backgroundIntensity]).toEqual([5000, 5000])
  expect(mesh.material).toBe(paint) // clay is the editor view's only
  expect(helper.visible).toBe(false)
  leaveCameraLook(s, saved)
  expect(s.environment).toBeNull()
  expect((s.background as THREE.Color).getHexString()).toBe('1f2328')
  expect([s.environmentIntensity, s.backgroundIntensity]).toEqual([1, 1])
  expect(mesh.material).toBe(clayMaterialFor(paint))
  expect(helper.visible).toBe(true)
  expect(hiddenHelper.visible).toBe(false) // what was hidden before stays hidden
  expect(saved.hidden).toHaveLength(0)
  applyClay(mesh, false)
})

it('a plain-colour Lit background lights nothing: the scene gets no background and the colour is kept to show where nothing is drawn', () => {
  const { s } = scene()
  setLitEnvironment({ environment: null, environmentIntensity: 1, background: new THREE.Color('#222222'), backgroundIntensity: 1 })
  const saved = createSavedLook()
  enterCameraLook(s, saved)
  expect(s.background).toBeNull()
  expect(saved.plainBackground.getHexString()).toBe('222222')
  leaveCameraLook(s, saved)
  expect((s.background as THREE.Color).getHexString()).toBe('1f2328')
})
