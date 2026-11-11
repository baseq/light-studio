import { useId, type ReactNode } from 'react'

/** A modal dialog: a dimmed backdrop with a centred panel. Buttons inside decide how it closes. */
export function Modal({ title, children }: { title: string; children: ReactNode }) {
  const headingId = useId()
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
      <div role="dialog" aria-modal="true" aria-labelledby={headingId} className="flex w-full max-w-md flex-col gap-3 rounded-lg border border-border bg-card p-4 shadow-xl">
        <h2 id={headingId} className="text-lg font-semibold">
          {title}
        </h2>
        {children}
      </div>
    </div>
  )
}
