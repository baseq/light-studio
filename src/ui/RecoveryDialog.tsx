import { useState } from 'react'
import { Button } from './components/ui/button'
import { Modal } from './Modal'

export type Recovery = {
  sceneId: string
  reason: 'not-json' | 'invalid' | 'newer-version'
  message: string
  rawText: string
  /** The title from the stored summary, when it could be read. */
  title: string | null
  /** The last delete attempt failed. */
  deleteFailed?: boolean
}

const REASON_TEXT: Record<Recovery['reason'], string> = {
  'not-json': 'The file is not valid scene data.',
  invalid: 'The scene data is damaged or incomplete.',
  'newer-version': 'It was saved by a newer version of Light Studio.',
}

function download(name: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type: 'application/json' }))
  const a = document.createElement('a')
  a.href = url
  a.download = name
  document.body.appendChild(a)
  a.click()
  a.remove()
  setTimeout(() => URL.revokeObjectURL(url), 0)
}

export function RecoveryDialog({ recovery, onStartNew, onDelete }: { recovery: Recovery; onStartNew: () => void; onDelete: () => void }) {
  const [confirming, setConfirming] = useState(false)
  if (confirming) {
    return (
      <Modal title="Delete this scene?" onCancel={() => setConfirming(false)}>
        <p>
          The damaged scene{' '}
          {recovery.title !== null ? <span className="font-medium">“{recovery.title}”</span> : <span className="break-all font-mono text-sm">{recovery.sceneId}</span>} will be deleted from this device. This cannot be undone.
        </p>
        <div className="flex justify-end gap-2">
          <Button onClick={() => setConfirming(false)}>Cancel</Button>
          <Button
            variant="destructive"
            onClick={() => {
              setConfirming(false)
              onDelete()
            }}
          >
            Delete
          </Button>
        </div>
      </Modal>
    )
  }
  return (
    <Modal title="This scene could not be opened">
      <p>{REASON_TEXT[recovery.reason]}</p>
      <p className="text-sm text-muted-foreground">The damaged file has not been changed.</p>
      {recovery.deleteFailed && (
        <p role="alert" className="text-sm text-destructive">
          That scene could not be deleted. It may be open in another tab.
        </p>
      )}
      <details className="text-sm">
        <summary className="flex min-h-11 cursor-pointer items-center">Details</summary>
        <pre className="max-h-40 overflow-auto whitespace-pre-wrap break-words rounded bg-background p-2 text-xs">{recovery.message}</pre>
      </details>
      <div className="flex flex-wrap justify-end gap-2">
        <Button onClick={() => download(`${recovery.sceneId}.scene.json`, recovery.rawText)}>Download the file</Button>
        {recovery.reason !== 'newer-version' && (
          <Button variant="destructive" onClick={() => setConfirming(true)}>
            Delete this scene
          </Button>
        )}
        <Button variant="active" onClick={onStartNew}>
          Start a new scene
        </Button>
      </div>
    </Modal>
  )
}
