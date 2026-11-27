import { describe, expect, it } from 'vitest'
import { createCamera, createEmptyScene, createProp } from '../schema/factory'
import type { SceneDocument, SceneNode } from '../schema/types'
import { addNode } from './edit'
import { CAMERA_LIMIT_REASON, MAX_CAMERAS, camerasAfterDuplicating, canAddCamera, canDuplicate, cameraCount } from './cameraLimit'

function scene(cameras: number, extra: SceneNode[] = []): SceneDocument {
  const doc = createEmptyScene('t', 0)
  for (let i = 0; i < cameras; i++) addNode(doc, { ...createCamera(`Camera ${i + 1}`), id: `c${i}` })
  for (const n of extra) addNode(doc, n)
  return doc
}

describe('at most four cameras per scene', () => {
  it('the limit is 4, with its reason', () => {
    expect(MAX_CAMERAS).toBe(4)
    expect(CAMERA_LIMIT_REASON).toBe('At most 4 cameras')
  })
  it('counts cameras; a camera can be added below the limit only', () => {
    expect(cameraCount(scene(0, [{ ...createProp('box', 'B'), id: 'b' }]))).toBe(0)
    expect(canAddCamera(scene(3))).toBe(true)
    expect(canAddCamera(scene(4))).toBe(false)
    // A scene that already holds more (made before the limit) is left as it is; it just cannot get another.
    expect(cameraCount(scene(6))).toBe(6)
    expect(canAddCamera(scene(6))).toBe(false)
  })
  it('a duplicate counts the cameras it would copy (the node and everything under it)', () => {
    const doc = scene(3, [{ ...createProp('box', 'B'), id: 'b' }, { ...createCamera('Child'), id: 'k', parentId: 'b' }])
    expect(camerasAfterDuplicating(doc, 'c0')).toBe(5)
    expect(canDuplicate(doc, 'c0')).toBe(false)
    expect(canDuplicate(doc, 'b')).toBe(false)
    const three = scene(3, [{ ...createProp('box', 'B'), id: 'b' }])
    expect(canDuplicate(three, 'c0')).toBe(true)
    expect(canDuplicate(scene(4, [{ ...createProp('box', 'B'), id: 'b' }]), 'b')).toBe(true)
    expect(canDuplicate(scene(4), 'c0')).toBe(false)
    expect(canDuplicate(scene(0), 'missing')).toBe(false)
  })
})
