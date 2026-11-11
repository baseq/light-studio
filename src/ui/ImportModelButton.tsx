import { useState } from 'react'
import { useDocumentStore } from '../store/documentStore'
import { buttonVariants } from './components/ui/button'
import type { ImportResult } from './importModel'
import { cn } from './lib/utils'

/** "Import model": a file picker styled as a button (a label around the input, so a tap opens the native chooser). */
export function ImportModelButton({ onImport }: { onImport: ((file: File) => Promise<ImportResult>) | null }) {
  const readOnly = useDocumentStore((s) => s.readOnly)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState<string | null>(null)
  const disabled = readOnly || busy || onImport === null
  return (
    <>
      <label className={cn(buttonVariants(), 'relative h-11 cursor-pointer', disabled && 'pointer-events-none opacity-40')}>
        Import model
        <input
          type="file"
          accept=".glb,.gltf"
          aria-label="Import model"
          disabled={disabled}
          className="absolute inset-0 size-full min-h-11 min-w-11 cursor-pointer opacity-0"
          onChange={(e) => {
            const input = e.currentTarget
            const file = input.files?.[0]
            input.value = '' // so picking the same file again still fires
            if (!file || !onImport) return
            setBusy(true)
            setMessage(null)
            onImport(file)
              .then((r) => setMessage(r.ok ? null : r.message))
              .catch((e: unknown) => {
                console.error(e)
                setMessage('That file could not be read as a 3D model.')
              })
              .finally(() => setBusy(false))
          }}
        />
      </label>
      {message && (
        <span role="alert" className="text-sm text-destructive">
          {message}
        </span>
      )}
    </>
  )
}
