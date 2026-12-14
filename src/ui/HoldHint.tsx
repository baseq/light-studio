import { X } from 'lucide-react'
import { DARK_PILL_EDGE } from './darkPillEdge'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'

/** The hint's words (findable-tools design, rule 4). */
export const HOLD_HINT_TEXT = 'Tap + to add a set piece · Hold on the floor or an object for more'

/**
 * A one-line hint on an empty scene that can be edited (findable-tools design, rules 4 and 5): how to add, and that a hold opens more. It
 * goes for good when closed or after the first ring opened by a hold, remembered on this device. Only its close button takes a tap. It
 * stands just below the top bar (`top`: both its rows on a narrow window), and steps aside while walls are drawn or a drawer is open.
 */
export function HoldHint({ top }: { top: number }) {
  const done = useEditorStore((s) => s.holdHintDone)
  // Out of the way of the wall tool's own pill and of an open drawer, which both stand where it would.
  const busy = useEditorStore((s) => s.wallMode || s.drawer === 'open')
  const empty = useDocumentStore((s) => s.doc.nodeOrder.length === 0)
  const readOnly = useDocumentStore((s) => s.readOnly)
  if (done || !empty || readOnly || busy) return null
  return (
    <div
      role="note"
      style={{ top }}
      className={`pointer-events-none fixed left-1/2 z-20 flex max-w-[calc(100vw-32px)] -translate-x-1/2 items-center gap-2 rounded-full bg-black/70 py-1 pl-4 pr-1 text-sm font-medium text-white shadow-md ${DARK_PILL_EDGE}`}
    >
      <span>{HOLD_HINT_TEXT}</span>
      <button
        type="button"
        aria-label="Close hint"
        className="pointer-events-auto flex h-11 min-w-11 items-center justify-center rounded-full hover:bg-white/15"
        onClick={() => useEditorStore.getState().endHoldHint()}
      >
        <X className="size-4" aria-hidden="true" />
      </button>
    </div>
  )
}
