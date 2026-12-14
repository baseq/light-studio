import { useCallback, useId, useRef, useState } from 'react'
import { radioKeyDown } from './radioKeys'
import { setTitle } from '../core/scene/edit'
import type { Bounds } from '../core/schema/types'
import { useDocumentStore } from '../store/documentStore'
import { Button } from './components/ui/button'
import { Modal } from './Modal'
import { MenuBackdrop } from './MenuBackdrop'
import { NewSceneDialog } from './NewSceneDialog'
import { Popup } from './Popup'
import { useDismiss } from './useDismiss'
import { useAppearanceStore, type AppearanceChoice } from '../store/appearanceStore'

type SceneSummary = { id: string; title: string; modified: number }
type SceneListing = { list(): Promise<SceneSummary[]> }

type Props = {
  /** Null when the browser allows no storage: the menu then only shows the title. */
  storage: SceneListing | null
  sceneId: string | null
  /** Makes a new scene with the bounds chosen in the New scene dialog. */
  onNew: (bounds: Bounds) => void
  onOpen: (id: string) => void
  /** Called after the user confirmed; the caller removes the scene and opens another. */
  onDelete: () => void
}

type View = 'closed' | 'menu' | 'list'
type Dialog = null | 'new' | 'rename' | 'delete'

const formatDate = (ms: number) => new Date(ms).toLocaleString()

export function SceneMenu({ storage, sceneId, onNew, onOpen, onDelete }: Props) {
  const title = useDocumentStore((s) => s.doc.metadata.title)
  const readOnly = useDocumentStore((s) => s.readOnly)
  const [view, setView] = useState<View>('closed')
  const [dialog, setDialog] = useState<Dialog>(null)
  const [scenes, setScenes] = useState<SceneSummary[]>([])
  const [draft, setDraft] = useState('')

  const anchor = useRef<HTMLButtonElement>(null)
  // Closing by Escape or a tap outside puts focus back on the button that opened the menu.
  const closeMenu = useCallback(() => {
    setView('closed')
    anchor.current?.focus()
  }, [])
  useDismiss(view !== 'closed', closeMenu)

  if (!storage) return <span className="block w-full truncate px-2 text-sm font-medium">{title}</span>

  const close = () => setView('closed')

  async function showList() {
    setView('list')
    try {
      setScenes(await storage!.list())
    } catch {
      setScenes([])
    }
  }

  function submitRename() {
    const next = draft.trim()
    if (next.length === 0) return
    useDocumentStore.getState().apply((d) => setTitle(d, next))
    setDialog(null)
  }

  return (
    <div className={view !== 'closed' ? 'relative z-[35] w-full' : 'relative w-full'}>
      {view !== 'closed' && <MenuBackdrop onClose={closeMenu} />}
      <Button ref={anchor} aria-label={`Scene menu: ${title}`} title={title} aria-haspopup="true" aria-expanded={view !== 'closed'} className="w-full" onClick={() => setView(view === 'closed' ? 'menu' : 'closed')}>
        <span className="truncate">{title}</span>
      </Button>
      {view !== 'closed' && (
        <Popup anchor={anchor} className="flex min-w-56 flex-col gap-1 p-1">
          {view === 'menu' ? (
            <>
              <Button
                onClick={() => {
                  close()
                  setDialog('new')
                }}
              >
                New scene
              </Button>
              <Button onClick={() => void showList()}>Open…</Button>
              <Button
                disabled={readOnly}
                onClick={() => {
                  setDraft(title)
                  setDialog('rename')
                  close()
                }}
              >
                Rename
              </Button>
              <Button
                variant="destructive"
                disabled={readOnly}
                onClick={() => {
                  setDialog('delete')
                  close()
                }}
              >
                Delete scene
              </Button>
              <AppearanceChoice />
            </>
          ) : (
            <>
              {scenes.map((s) => (
                <Button
                  key={s.id}
                  aria-label={`Open ${s.id === sceneId ? title : s.title}`}
                  aria-current={s.id === sceneId ? 'true' : undefined}
                  className="h-auto flex-col items-start py-1"
                  onClick={() => {
                    close()
                    if (s.id !== sceneId) onOpen(s.id)
                  }}
                >
                  <span>{s.id === sceneId ? title : s.title}</span>
                  <span className="text-xs text-muted-foreground">{formatDate(s.modified)}</span>
                </Button>
              ))}
              <Button variant="ghost" onClick={() => setView('menu')}>
                Back
              </Button>
            </>
          )}
        </Popup>
      )}
      {dialog === 'new' && (
        <NewSceneDialog
          onCancel={() => setDialog(null)}
          onCreate={(bounds) => {
            setDialog(null)
            onNew(bounds)
          }}
        />
      )}
      {dialog === 'rename' && (
        <Modal title="Rename scene" onCancel={() => setDialog(null)}>
          <form
            className="flex flex-col gap-3"
            onSubmit={(e) => {
              e.preventDefault()
              submitRename()
            }}
          >
            <label className="flex flex-col gap-1 text-sm">
              Scene name
              <input autoFocus className="h-11 rounded-md border border-input bg-background px-2 text-base" value={draft} onChange={(e) => setDraft(e.target.value)} />
            </label>
            <div className="flex justify-end gap-2">
              <Button onClick={() => setDialog(null)}>Cancel</Button>
              <Button type="submit" variant="active" disabled={draft.trim().length === 0}>
                Save name
              </Button>
            </div>
          </form>
        </Modal>
      )}
      {dialog === 'delete' && (
        <Modal title="Delete this scene?" onCancel={() => setDialog(null)}>
          <p>“{title}” will be deleted from this device. This cannot be undone.</p>
          <div className="flex justify-end gap-2">
            <Button onClick={() => setDialog(null)}>Cancel</Button>
            <Button
              variant="destructive"
              onClick={() => {
                setDialog(null)
                onDelete()
              }}
            >
              Delete
            </Button>
          </div>
        </Modal>
      )}
    </div>
  )
}

const APPEARANCES: { choice: AppearanceChoice; label: string }[] = [
  { choice: 'automatic', label: 'Automatic' },
  { choice: 'light', label: 'Light' },
  { choice: 'dark', label: 'Dark' },
]

/** The interface's appearance (dark-appearance design, rule 1): kept on the device, not in the scene; the menu stays open to compare. */
function AppearanceChoice() {
  const choice = useAppearanceStore((s) => s.choice)
  const choose = useAppearanceStore((s) => s.choose)
  const labelId = useId()
  return (
    <div className="mt-1 flex flex-col gap-1 border-t pt-2">
      <span id={labelId} className="px-2 text-xs font-medium text-muted-foreground">
        Appearance
      </span>
      <div
        role="radiogroup"
        aria-labelledby={labelId}
        className="flex gap-1"
        onKeyDown={(e) =>
          radioKeyDown(
            e,
            APPEARANCES.map((a) => a.choice),
            choice,
            choose,
          )
        }
      >
        {APPEARANCES.map((a) => {
          const on = choice === a.choice
          return (
            <Button key={a.choice} role="radio" aria-checked={on} data-value={a.choice} tabIndex={on ? 0 : -1} variant={on ? 'active' : 'default'} className="flex-1 px-2" onClick={() => choose(a.choice)}>
              {a.label}
            </Button>
          )
        })}
      </div>
    </div>
  )
}
