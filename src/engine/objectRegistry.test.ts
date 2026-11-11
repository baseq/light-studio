import * as THREE from 'three'
import { getObject, registerObject, subscribeRegistry } from './objectRegistry'

it('registers, looks up, notifies and unregisters', () => {
  const o = new THREE.Object3D()
  const seen = vi.fn()
  const off = subscribeRegistry(seen)
  const unregister = registerObject('a', o)
  expect(getObject('a')).toBe(o)
  expect(seen).toHaveBeenCalledTimes(1)
  unregister()
  expect(getObject('a')).toBeUndefined()
  off()
})
