import { useEffect } from 'react'
import { announce } from './announcer'
import { DARK_PILL_EDGE } from './darkPillEdge'
import { useDocumentStore } from '../store/documentStore'
import { useEditorStore } from '../store/editorStore'
import { Button } from './components/ui/button'

/** How long a notice stays (ms) before it goes by itself. */
export const NOTICE_MS = 5000

/**
 * A short notice over the bottom of the scene (`notice`, set by an action such as Release aim, aim-lock design rule 9): its text, and an
 * Undo button when the action can be undone, which undoes it and closes the notice. It goes by itself after `NOTICE_MS`; a new notice
 * starts the time again. `bottom` is its distance from the window's bottom in CSS pixels: above the bottom sheet while one is open, so it
 * never covers the sheet's fields (old minor D8).
 */
export function EditorNotice({ bottom = 80 }: { bottom?: number }) {
  const notice = useEditorStore((s) => s.notice)
  useEffect(() => {
    if (!notice) return
    // Read out through the page's live region (old minor E1): this pill mounts with its text, which many screen readers would not read.
    announce(notice.text)
    const timer = setTimeout(() => useEditorStore.getState().clearNotice(), NOTICE_MS)
    // Any later change to the document (the top bar's Undo, another edit) closes it: its Undo must only ever undo the step it reports.
    const unsubscribe = useDocumentStore.subscribe((s, before) => {
      if (s.doc !== before.doc) useEditorStore.getState().clearNotice()
    })
    return () => {
      clearTimeout(timer)
      unsubscribe()
    }
  }, [notice])
  if (!notice) return null
  return (
    <div
      role="status"
      aria-label="Notice"
      aria-live="off"
      style={{ bottom }}
      className={`fixed left-1/2 z-30 flex -translate-x-1/2 items-center gap-3 rounded-full bg-black/80 py-1 pl-4 pr-1 text-sm font-medium text-white shadow-md ${DARK_PILL_EDGE}`}
    >
      <span>{notice.text}</span>
      {notice.undo && (
        <Button
          variant="ghost"
          // Named with what it undoes: the top bar has an Undo of its own.
          aria-label={`Undo: ${notice.text}`}
          className="h-11 min-w-11 rounded-full bg-white text-black hover:bg-white/90"
          onClick={() => {
            useDocumentStore.getState().undo()
            useEditorStore.getState().clearNotice()
          }}
        >
          Undo
        </Button>
      )}
    </div>
  )
}
