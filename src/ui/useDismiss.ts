import { useEffect } from 'react'

/** While `open`, calls `close` on Escape. (A press outside is handled by `MenuBackdrop`, which swallows the whole gesture.) */
export function useDismiss(open: boolean, close: () => void): void {
  useEffect(() => {
    if (!open) return
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && close()
    document.addEventListener('keydown', onKey)
    return () => document.removeEventListener('keydown', onKey)
  }, [open, close])
}
