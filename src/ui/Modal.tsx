import { useEffect, useId, useRef, type ReactNode } from 'react'
import { LiveAnnouncer } from './announcer'
import { createPortal } from 'react-dom'

const FOCUSABLE = 'button:not([disabled]), input:not([disabled]), select:not([disabled]), textarea:not([disabled]), a[href], summary, [tabindex]:not([tabindex="-1"])'

/** True while a modal dialog is open; keyboard shortcuts stand down then. */
export function isModalOpen(): boolean {
  return document.querySelector('[role="dialog"][aria-modal="true"]') !== null
}

/**
 * A modal dialog: a dimmed backdrop with a centred panel. Buttons inside decide how it closes; with
 * `onCancel`, Escape cancels too. Focus moves into the panel, Tab stays inside it, and focus returns on close. Rendered at page level (a
 * portal to `document.body`): inside a scrolling, transformed or backdrop-filtered container (the scene pill) a fixed
 * dialog would take that container's box.
 */
export function Modal({ title, children, onCancel }: { title: string; children: ReactNode; onCancel?: () => void }) {
  const headingId = useId()
  const panel = useRef<HTMLDivElement>(null)
  const cancelRef = useRef(onCancel)
  useEffect(() => {
    cancelRef.current = onCancel
  })

  useEffect(() => {
    const el = panel.current
    if (!el) return
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null
    const focusables = () => [...el.querySelectorAll<HTMLElement>(FOCUSABLE)]
    if (!el.contains(document.activeElement)) (focusables()[0] ?? el).focus()

    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && cancelRef.current) {
        e.preventDefault()
        cancelRef.current()
        return
      }
      if (e.key !== 'Tab') return
      const items = focusables()
      const first = items[0]
      const last = items[items.length - 1]
      if (!first || !last) {
        e.preventDefault()
        return
      }
      const active = document.activeElement
      if (e.shiftKey && (active === first || !el.contains(active))) {
        e.preventDefault()
        last.focus()
      } else if (!e.shiftKey && (active === last || !el.contains(active))) {
        e.preventDefault()
        first.focus()
      }
    }
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('keydown', onKey)
      if (previous?.isConnected) previous.focus()
    }
  }, [])

  return createPortal(
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div ref={panel} tabIndex={-1} role="dialog" aria-modal="true" aria-labelledby={headingId} className="flex w-full max-w-md flex-col gap-3 rounded-lg border border-border bg-card p-4 shadow-xl outline-none">
        <h2 id={headingId} className="text-lg font-semibold">
          {title}
        </h2>
        {children}
        {/* Its own live region: VoiceOver does not read the page behind a modal dialog, so the page's would not be heard (E review). */}
        <LiveAnnouncer />
      </div>
    </div>,
    document.body,
  )
}
