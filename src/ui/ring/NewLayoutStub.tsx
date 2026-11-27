import { useDocumentStore } from '../../store/documentStore'
import { useEditorStore } from '../../store/editorStore'
import { editorRectOnPage } from '../../engine/views/viewState'
import { Ring } from './Ring'
import type { RingItem } from './ringLayout'

// Placeholders until the stage screen (M3 Task 2) gives the rings their real items and actions: picking one only closes the ring.
const ADD_ITEMS: RingItem[] = [
  { id: 'box', label: 'Box' },
  { id: 'sphere', label: 'Sphere' },
  { id: 'cylinder', label: 'Cylinder' },
  { id: 'plane', label: 'Plane' },
]
const OBJECT_ITEMS: RingItem[] = [
  { id: 'move', label: 'Move' },
  { id: 'rotate', label: 'Rotate' },
  { id: 'duplicate', label: 'Duplicate' },
  { id: 'delete', label: 'Delete' },
]

/** The editor view's rectangle on the page: where a ring may lie (the whole window when there is no canvas or editor view). */
function ringArea() {
  const canvas = document.querySelector('.light-studio-viewport canvas')
  const r = canvas ? editorRectOnPage(canvas.getBoundingClientRect()) : null
  return r ?? { x: 0, y: 0, width: window.innerWidth, height: window.innerHeight }
}

const close = () => useEditorStore.getState().closeRing()

/**
 * The new layout's stand-in (`?layout=new`), over the classic screen until the stage screen replaces it: shows the open ring from the editor
 * store, an add ring ("Add") on empty space or an object ring named after its node.
 */
export function NewLayoutStub() {
  const ring = useEditorStore((s) => s.ring)
  const nodeName = useDocumentStore((s) => (ring?.nodeId && Object.hasOwn(s.doc.nodes, ring.nodeId) ? s.doc.nodes[ring.nodeId]!.name : null))
  if (!ring) return null
  return (
    <Ring
      label={ring.kind === 'add' ? 'Add' : (nodeName ?? 'Object')}
      items={ring.kind === 'add' ? ADD_ITEMS : OBJECT_ITEMS}
      at={ring.at}
      area={ringArea()}
      onPick={close}
      onClose={close}
      activePointerId={ring.pointerId ?? undefined}
    />
  )
}
