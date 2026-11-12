;(globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true
import ReactThreeTestRenderer from '@react-three/test-renderer'
import type * as THREE from 'three'
import { GridFloor } from './GridFloor'

it('draws the grid without tone mapping, so the exposure does not change it', async () => {
  const r = await ReactThreeTestRenderer.create(<GridFloor />)
  const mesh = r.scene.children[0]!.instance as unknown as THREE.Mesh
  expect((mesh.material as THREE.Material).toneMapped).toBe(false)
  await r.unmount()
})
