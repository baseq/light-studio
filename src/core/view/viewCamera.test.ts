import { describe, expect, it } from 'vitest'
import { createCamera, createEmptyScene, createProp } from '../schema/factory'
import type { CameraNode, PropNode, SceneDocument } from '../schema/types'
import { camerasInOrder, viewCameraId, viewCameraOf } from './viewCamera'

const at = (x: number, y: number, z: number) => ({ x, y, z })
const cams = [
  { id: 'a', position: at(0, 1.6, 5) },
  { id: 'b', position: at(4, 1.6, 0) },
  { id: 'c', position: at(-4, 1.6, 0) },
]

describe('which camera the split view and the small inset show (owner C1-11)', () => {
  it('the selected camera, when a camera is selected', () => {
    expect(viewCameraId(cams, { id: 'c', position: at(-4, 1.6, 0) })).toBe('c')
    expect(viewCameraId(cams, { id: 'b', position: at(100, 0, 100) })).toBe('b')
  })
  it('otherwise the camera closest to the selected object, by the distance between world positions', () => {
    expect(viewCameraId(cams, { id: 'box', position: at(3, 0.5, 0.5) })).toBe('b')
    expect(viewCameraId(cams, { id: 'box', position: at(-2.9, 0.5, 0) })).toBe('c')
    expect(viewCameraId(cams, { id: 'box', position: at(0, 0, 4) })).toBe('a')
    // A tie goes to the camera added first.
    expect(viewCameraId(cams, { id: 'box', position: at(0, 1.6, 0) })).toBe('b')
  })
  it('otherwise, with nothing selected, the first camera added', () => {
    expect(viewCameraId(cams, null)).toBe('a')
    expect(viewCameraId([], null)).toBeNull()
    expect(viewCameraId([], { id: 'box', position: at(0, 0, 0) })).toBeNull()
  })
})

describe('from a scene document', () => {
  function scene(): SceneDocument {
    const doc = createEmptyScene('t', 0)
    const add = (n: CameraNode | PropNode, x: number, z: number) => {
      n.transform.position = at(x, n.kind === 'camera' ? 1.6 : 0.5, z)
      doc.nodes[n.id] = n
      doc.nodeOrder.push(n.id)
      return n.id
    }
    add(createCamera('Camera 1'), 0, 5)
    add(createProp('box', 'Box 1'), 3.5, 0)
    add(createCamera('Camera 2'), 4, 0)
    add(createCamera('Camera 3'), -4, 0)
    return doc
  }
  it('cameras in the order they were added (the document’s node order), at their world positions', () => {
    const doc = scene()
    expect(camerasInOrder(doc, null).map((c) => doc.nodes[c.id]!.name)).toEqual(['Camera 1', 'Camera 2', 'Camera 3'])
    // The node order, not the order of the nodes' keys.
    doc.nodeOrder.reverse()
    expect(camerasInOrder(doc, null).map((c) => doc.nodes[c.id]!.name)).toEqual(['Camera 3', 'Camera 2', 'Camera 1'])
    doc.nodeOrder.reverse()
    expect(camerasInOrder(doc, null)[1]!.position).toEqual(at(4, 1.6, 0))
  })
  it('the three cases, as the document has them', () => {
    const doc = scene()
    const id = (name: string) => Object.values(doc.nodes).find((n) => n.name === name)!.id
    expect(viewCameraOf(doc, null, null)).toBe(id('Camera 1'))
    expect(viewCameraOf(doc, null, id('Camera 3'))).toBe(id('Camera 3'))
    expect(viewCameraOf(doc, null, id('Box 1'))).toBe(id('Camera 2'))
    // A selection that is gone counts as none.
    expect(viewCameraOf(doc, null, 'missing')).toBe(id('Camera 1'))
  })
})
