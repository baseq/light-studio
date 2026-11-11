import { useSyncExternalStore } from 'react'
import { Button } from './components/ui/button'

export type SaveStatus = 'saved' | 'dirty' | 'saving' | 'error'
export type SaveSource = {
  getStatus(): SaveStatus
  subscribe(listener: (s: SaveStatus) => void): () => void
  flush(): Promise<void>
}

const TEXT: Record<SaveStatus, string> = {
  saved: 'Saved',
  dirty: 'Unsaved changes',
  saving: 'Saving…',
  error: 'Not saved',
}

export function SaveIndicator({ autosave }: { autosave: SaveSource }) {
  const status = useSyncExternalStore(
    (cb) => autosave.subscribe(cb),
    () => autosave.getStatus(),
  )
  return (
    <div className="flex items-center gap-2 text-sm" role="status">
      <span className={status === 'error' ? 'text-destructive' : 'text-muted-foreground'}>{TEXT[status]}</span>
      {status === 'error' && <Button onClick={() => void autosave.flush()}>Retry</Button>}
    </div>
  )
}
